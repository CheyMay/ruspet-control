import type {Task} from '../shared/types.js';
import {parsePrice,taskPrice} from '../shared/pricing.js';
import {pool} from './db.js';
import {assert} from './domain.js';
import {fieldValue,readTaskControl} from './bitrix-fields.js';
import {bitrixUserIds} from './bitrix-people.js';
import {BitrixError,type BitrixRequest} from './bitrix-rest.js';
import {bitrixId,taskFields} from './bitrix-sync.js';
import {stripRuspetTaskReference} from './bitrix-task-reference.js';

type LocalTask=Pick<Task,'id'|'title'|'description'|'deadline'|'status'|'creator_id'|'assignee_id'|
 'price'|'source_fields'|'bitrix_task_control'|'acceptance_required'>&{
 external_id:string;
 previous_status:Task['status']|null;
 checked_at:string|null;
 conflict:string|null;
 inbound_state:string|null;
 inbound_error:string|null;
 inbound_updated_at:string|null;
 outbound_state:string|null;
};
type FieldValue=string|number|boolean|null;
type FieldCheck={field:string;local:FieldValue;bitrix?:FieldValue;state:'match'|'different'|'unknown'|'local_policy'};
const portalStatuses:Record<string,Task['status']>={'2':'active','3':'active','4':'review','5':'completed'};
const inaccessibleCodes=new Set(['ACCESS_DENIED','ERROR_TASK_NOT_FOUND','ERROR_NOT_FOUND','NOT_FOUND']);

function date(value:unknown){
 if(value===null||value==='')return null;
 if(typeof value==='string'&&Number.isFinite(Date.parse(value)))return new Date(value).toISOString();
 return undefined;
}

function compareTask(task:LocalTask,remote:Record<string,unknown>,people:Map<string,string>,priceField?:string){
 const read=(code:string)=>fieldValue(remote,code);
 const fields:FieldCheck[]=[];
 const compare=(field:string,local:FieldValue|undefined,bitrix:FieldValue|undefined,localPolicy=false)=>{
  const state=local===undefined||bitrix===undefined?'unknown':bitrix===local?'match':localPolicy?'local_policy':'different';
  fields.push({field,local:local??null,bitrix,state});
 };
 const assignee=people.get(task.assignee_id);
 const creator=people.get(task.creator_id);
 const remoteAssignee=bitrixId(read('RESPONSIBLE_ID'));
 const remoteCreator=bitrixId(read('CREATED_BY'));
 compare('assignee',assignee,remoteAssignee??undefined);
 compare('creator',creator,remoteCreator??undefined);
 const title=read('TITLE');
 const description=read('DESCRIPTION');
 compare('title',task.title,typeof title==='string'?title:undefined);
 compare('description',task.description,typeof description==='string'?stripRuspetTaskReference(description):undefined);
 compare('deadline',task.deadline,date(read('DEADLINE')));
 const status=portalStatuses[String(read('STATUS'))];
 const localReview=task.status==='review'&&task.previous_status==='active'&&status==='active'&&
  assignee===remoteAssignee&&creator===remoteCreator;
 compare('status',task.status,status,localReview||task.status==='canceled');
 const control=readTaskControl(remote);
 compare('taskControl',task.acceptance_required??task.bitrix_task_control??null,control??undefined,task.acceptance_required!=null);
 if(priceField){
  const raw=read(priceField);
  const price=parsePrice(typeof raw==='string'?raw.replace(/\|RUB$/i,''):raw);
  compare('price',taskPrice(task),raw===null||raw===''?null:price??undefined);
 }
 return fields;
}

export async function auditBitrixTasks(request:BitrixRequest,id?:string,priceField?:string){
 assert(request.mode==='webhook'&&request.portal,409,'Нужен входящий вебхук Битрикс24.');
 const {rows:tasks}=await pool.query<LocalTask>(`SELECT t.id,t.title,t.description,t.deadline,t.status,t.creator_id,t.assignee_id,
  t.price,t.source_fields,t.bitrix_task_control,t.acceptance_required,
  l.external_id::text,l.checked_at,l.conflict,l.baseline#>>'{inbound,status}' AS previous_status,
  incoming.state AS inbound_state,incoming.error AS inbound_error,incoming.updated_at AS inbound_updated_at,
  outgoing.state AS outbound_state
  FROM bitrix_task_links l JOIN tasks t ON t.id=l.task_id
  LEFT JOIN LATERAL (
   SELECT state,error,updated_at FROM bitrix_refresh_queue
   WHERE portal=$1 AND external_id=l.external_id::text
   AND (l.live_enabled AND resource='task' OR NOT l.live_enabled AND resource IN ('task_inbound','task_inbound_new'))
   ORDER BY updated_at DESC,resource LIMIT 1
  ) incoming ON true
  LEFT JOIN LATERAL (
   SELECT state FROM bitrix_operations WHERE task_id=t.id AND state NOT IN ('sent','canceled') ORDER BY sequence LIMIT 1
  ) outgoing ON true
  WHERE $2::bigint IS NULL OR l.external_id=$2::bigint ORDER BY l.external_id`,[request.portal,id??null]);
 if(id&&!tasks.length)return {id,linked:false};
 const recentEvents=id?(await pool.query(`SELECT event,occurred_at AS "occurredAt",received_at AS "receivedAt" FROM bitrix_event_inbox
  WHERE portal=$1 AND data->>'taskId'=$2 ORDER BY received_at DESC,id DESC LIMIT 5`,[request.portal,id])).rows:undefined;
 const people=await bitrixUserIds([...new Set(tasks.flatMap(task=>[task.assignee_id,task.creator_id]))]);
 const selection=[...taskFields,'CHANGED_DATE','TASK_CONTROL',...(priceField?[priceField]:[])];
 const findings=[];
 const byField:Record<string,number>={};
 const byInboundState:Record<string,number>={},byOutboundState:Record<string,number>={};
 const summary={linked:tasks.length,checked:0,withDifferences:0,withUnknownFields:0,withLocalPolicy:0,missing:0,
  byField,byInboundState,byOutboundState};
 for(let offset=0;offset<tasks.length;offset+=40){
  const batch=tasks.slice(offset,offset+40);
  const ids=new Set(batch.map(task=>task.external_id));
  const records=new Map<string,Record<string,unknown>>();
  if(id){
   try{
    const result=await request<{task?:Record<string,unknown>}>('tasks.task.get',{taskId:id,select:selection});
    assert(result.task&&bitrixId(fieldValue(result.task,'ID'))===id,502,'Битрикс24 вернул другой ID при сверке.');
    records.set(id,result.task);
   }catch(error){
    if(!(error instanceof BitrixError&&error.code&&inaccessibleCodes.has(error.code)))throw error;
   }
  }else{
   const result=await request<{tasks?:Record<string,unknown>[]}>('tasks.task.list',{
    filter:{ID:[...ids]},select:selection,order:{ID:'asc'}
   },metadata=>assert(!metadata.next,502,'Битрикс24 вернул неполную страницу при сверке.'));
   assert(Array.isArray(result.tasks),502,'Битрикс24 не вернул список задач для сверки.');
   for(const record of result.tasks){
    const key=bitrixId(fieldValue(record,'ID'));
    assert(key&&ids.has(key)&&!records.has(key),502,'Битрикс24 вернул неожиданный ID при сверке.');
    records.set(key,record);
   }
  }
  for(const task of batch){
   const remote=records.get(task.external_id);
   const fields=remote?compareTask(task,remote,people,priceField):[];
   const differences=fields.filter(field=>field.state==='different');
   const unknown=fields.filter(field=>field.state==='unknown');
   const localPolicy=fields.filter(field=>field.state==='local_policy');
   if(remote)summary.checked++;
   else summary.missing++;
   if(differences.length){
    summary.withDifferences++;
    const incoming=task.inbound_state??'none',outgoing=task.outbound_state??'none';
    byInboundState[incoming]=(byInboundState[incoming]??0)+1;
    byOutboundState[outgoing]=(byOutboundState[outgoing]??0)+1;
   }
   if(unknown.length)summary.withUnknownFields++;
   if(localPolicy.length)summary.withLocalPolicy++;
   for(const field of differences)byField[field.field]=(byField[field.field]??0)+1;
   if(id||!remote||differences.length||unknown.length){
    findings.push({
     id:task.external_id,taskId:task.id,bitrixAvailable:!!remote,lastSync:task.checked_at,
     bitrixChangedAt:remote?date(fieldValue(remote,'CHANGED_DATE'))??null:null,
     inboundState:task.inbound_state,inboundError:task.inbound_error,inboundUpdatedAt:task.inbound_updated_at,
     outboundState:task.outbound_state,hasSyncConflict:!!task.conflict,
     differences:differences.map(field=>field.field),unknown:unknown.map(field=>field.field),
     ...(id?{fields:fields.map(field=>field.field==='description'?{field:field.field,state:field.state}:field)}:{})
    });
   }
  }
 }
 return {summary,findings,...(id?{recentEvents}:{})};
}
