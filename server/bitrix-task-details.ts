import {pool,transaction} from './db.js';
import {assert,canRequest,canSee} from './domain.js';
import {bitrixBoolean,fieldValue,fetchResultRequired,readResultRequired} from './bitrix-fields.js';
import {bitrixId} from './bitrix-sync.js';
import {BitrixError,type BitrixRequest} from './bitrix-rest.js';
import {lockDelegationChain} from './delegation-lock.js';
import {MockTaskProvider} from './providers.js';
import {keepTaskApprovals} from './approval-updates.js';
import {resultRequiredByCode,taskRequiresResult} from '../shared/queues.js';
import type {Task,User} from '../shared/types.js';
import type {BitrixChecklistItem,BitrixTaskDetails,BitrixTaskReference} from '../shared/bitrix-task-details.js';
import {canTransferTaskRole,newTaskAssignees} from './workflow.js';
import {bitrixUserIds,excludedBitrixIds} from './bitrix-people.js';
import {normalizeMembers} from './bitrix-task-content.js';

export const checklistResource='task_inbound_checklist';
export const resultSettingResource='task_inbound_result_setting';
export const preferencesResource='task_inbound_preferences';

type Raw=Record<string,unknown>;
const object=(value:unknown):Raw=>value&&typeof value==='object'&&!Array.isArray(value)?value as Raw:{};
const text=(value:unknown)=>typeof value==='string'&&value.trim()?value.trim():null;
const ids=(value:unknown)=>Array.isArray(value)?[...new Set(value.map(bitrixId).filter((id):id is string=>!!id))]:[];
const date=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?new Date(value).toISOString():null;

export function normalizeBitrixChecklist(rows:unknown,externalId:string):BitrixChecklistItem[]{
 if(!Array.isArray(rows))throw new BitrixError('Битрикс24 не вернул список пунктов.');
 const seen=new Set<string>();
 return rows.map(raw=>{
  const row=object(raw),id=bitrixId(fieldValue(row,'ID')),title=text(fieldValue(row,'TITLE'));
  const done=bitrixBoolean(fieldValue(row,'IS_COMPLETE'));
  assert(id&&title&&done!==null&&bitrixId(fieldValue(row,'TASK_ID'))===externalId&&!seen.has(id),
   409,'Битрикс24 вернул неверный или повторный пункт чек-листа.');
  seen.add(id);
  const position=Number(fieldValue(row,'SORT_INDEX'));
  return {id,title,done,parentId:bitrixId(fieldValue(row,'PARENT_ID')),position:Number.isFinite(position)?position:0,
   deadline:date(fieldValue(row,'DEADLINE'))};
 }).sort((a,b)=>a.position-b.position||a.id.localeCompare(b.id,'ru',{numeric:true}));
}

export async function refreshBitrixChecklist(request:BitrixRequest,externalId:string){
 const result=await request('task.checklistitem.getlist',{TASKID:externalId,ORDER:{SORT_INDEX:'ASC',ID:'ASC'}});
 const items=normalizeBitrixChecklist(result,externalId);
 const saved=await pool.query(`INSERT INTO bitrix_task_checklists(task_id,external_id,items)
  SELECT task_id,external_id,$2 FROM bitrix_task_links WHERE external_id=$1
  ON CONFLICT(task_id) DO UPDATE SET external_id=excluded.external_id,items=excluded.items`,[externalId,JSON.stringify(items)]);
 return saved.rowCount?{items:items.length}:{ignored:'Связь с задачей снята.'};
}

export async function refreshBitrixPreferences(request:BitrixRequest,externalId:string){
 const result=await request<{task?:Raw}>('tasks.task.get',{id:externalId,select:[
  'id','autocompleteSubTasks','matchesSubTasksTime','allowsChangeDeadline','matchesWorkTime','allowsTimeTracking',
  'group.id','group.name','stage.id','stage.title','flow.id','flow.name','tags.id','tags.name',
  'auditors.id','auditors.name','accomplices.id','accomplices.name',
 ]},undefined,{rest3:true});
 assert(result.task&&bitrixId(result.task.id)===externalId,409,'Битрикс24 вернул параметры другой задачи.');
 const saved=await pool.query(`INSERT INTO bitrix_task_preferences(task_id,external_id,data)
  SELECT task_id,external_id,$2 FROM bitrix_task_links WHERE external_id=$1
  ON CONFLICT(task_id) DO UPDATE SET external_id=excluded.external_id,data=excluded.data`,[externalId,JSON.stringify(result.task)]);
 return saved.rowCount?{available:true}:{ignored:'Связь с задачей снята.'};
}

export async function refreshBitrixResultSetting(request:BitrixRequest,externalId:string){
 const flag=await fetchResultRequired(request,externalId);
 if(flag===null)return {available:false};
 return transaction(async db=>{
  const link=(await db.query('SELECT task_id FROM bitrix_task_links WHERE external_id=$1',[externalId])).rows[0];
  if(!link)return {ignored:'Связь с задачей снята.'};
  await lockDelegationChain(db,link.task_id);
  const {rows:[before]}=await db.query<Task>(`SELECT t.* FROM tasks t JOIN bitrix_task_links l ON l.task_id=t.id
   WHERE t.id=$1 AND l.external_id=$2 FOR UPDATE OF t`,[link.task_id,externalId]);
  if(!before)return {ignored:'Связь с задачей снята.'};
  const queued=(await db.query(`SELECT 1 FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled')
   AND payload#>'{data,before,result_required}' IS DISTINCT FROM payload#>'{data,after,result_required}'
   AND payload#>'{data,before}' IS NOT NULL LIMIT 1`,[before.id])).rowCount;
  if(queued)return {available:true,changed:false};
  const byCode=resultRequiredByCode(before.title);
  const usePortalSetting=before.result_requirement_override==null;
  const updateDefault=usePortalSetting&&byCode===undefined&&before.creator_id!==before.assignee_id&&before.result_required!==flag;
  const changed=updateDefault||usePortalSetting&&byCode===false&&before.bitrix_result_required!==flag;
  const {rows:[after]}=await db.query<Task>(`UPDATE tasks SET bitrix_result_required=$2,
   result_required=CASE WHEN $3 THEN $2 ELSE result_required END,version=version+CASE WHEN $4 THEN 1 ELSE 0 END,
   updated_at=CASE WHEN $4 THEN now() ELSE updated_at END WHERE id=$1 RETURNING *`,[before.id,flag,updateDefault,changed]);
  if(changed){
   await new MockTaskProvider().applyApprovedChange(db,after,before.version);
   await keepTaskApprovals(db,before,after,['result_required'],'bitrix',null);
   const {event}=await import('./service.js');
   await event(db,before.id,null,'bitrix_change','Требование результата обновлено из Битрикс24',
    {before,after,fields:['result_required']});
  }
  return {available:true,changed};
 });
}

export async function bitrixTaskDetails(actor:User,id:string,allowQueue:boolean,expanded:boolean):Promise<BitrixTaskDetails|null>{
 const {rows:[row]}=await pool.query<Task&{external_id:string;portal:string|null;raw:Raw|null;preferences:Raw|null;fetched_at:string|null;items:BitrixChecklistItem[]|null;bitrix_result_required:boolean|null;
  preferences_state:string|null;preferences_due:boolean|null;
  checklist_state:string|null;checklist_due:boolean|null;result_state:string|null;result_due:boolean|null;can_queue:boolean;sync_linked_tasks:boolean}>(`SELECT t.*,
  l.external_id::text,s.raw,s.fetched_at,b.items,p.data AS preferences,coalesce($2,c.portal,g.portal) AS portal,
  (c.enabled OR l.live_enabled) AS can_queue,live.sync_linked_tasks,
  q.state AS checklist_state,q.updated_at<now()-interval '5 minutes' AS checklist_due,
  r.state AS result_state,r.updated_at<now()-interval '5 minutes' AS result_due,
  a.state AS preferences_state,a.updated_at<now()-interval '5 minutes' AS preferences_due
  FROM tasks t LEFT JOIN bitrix_task_links l ON l.task_id=t.id
  LEFT JOIN bitrix_task_snapshots s ON s.external_id=l.external_id
  LEFT JOIN bitrix_task_checklists b ON b.task_id=t.id AND b.external_id=l.external_id
  LEFT JOIN bitrix_task_preferences p ON p.task_id=t.id AND p.external_id=l.external_id
  CROSS JOIN bitrix_event_capture c CROSS JOIN bitrix_rest_gate g CROSS JOIN bitrix_live_config live
  LEFT JOIN bitrix_refresh_queue q ON q.portal=coalesce($2,c.portal,g.portal) AND q.resource=$3 AND q.external_id=l.external_id::text
  LEFT JOIN bitrix_refresh_queue r ON r.portal=coalesce($2,c.portal,g.portal) AND r.resource=$4 AND r.external_id=l.external_id::text
  LEFT JOIN bitrix_refresh_queue a ON a.portal=coalesce($2,c.portal,g.portal) AND a.resource=$5 AND a.external_id=l.external_id::text
  WHERE t.id=$1 AND live.id=1`,[id,process.env.BITRIX_PORTAL??null,checklistResource,resultSettingResource,preferencesResource]);
 assert(row&&canSee(actor,row),404,'Задача недоступна.');
 if(!row.external_id)return null;
 const portal=row.portal&&/^[a-z0-9.-]+$/.test(row.portal)?row.portal:null;
 const raw=row.raw??{};
 const isPending=(state:string|null)=>['pending','failed','processing'].includes(state??'');
 let checklistState:BitrixTaskDetails['checklist']['state']=row.checklist_state==='blocked'?'unavailable':
  isPending(row.checklist_state)?'pending':row.items?'ready':'unavailable';
 let pending=expanded&&(checklistState==='pending'||isPending(row.result_state)||isPending(row.preferences_state));
 if(portal&&allowQueue&&row.can_queue){
  const resources=[
   ...(expanded&&(!row.checklist_state||row.checklist_state==='done'&&row.checklist_due)?[checklistResource]:[]),
   ...(expanded&&(!row.preferences_state||row.preferences_state==='done'&&row.preferences_due)?[preferencesResource]:[]),
   ...(!row.result_state||row.result_state==='done'&&row.result_due?[resultSettingResource]:[])
  ];
  if(resources.length){
   await pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id)
    SELECT $1,unnest($2::text[]),$3 ON CONFLICT(portal,resource,external_id)
    DO UPDATE SET generation=bitrix_refresh_queue.generation+1,state='pending',retry_at=NULL,error=NULL,updated_at=now()
    WHERE bitrix_refresh_queue.state='done' AND bitrix_refresh_queue.updated_at<now()-interval '5 minutes'`,[portal,resources,row.external_id]);
   if(resources.includes(checklistResource))checklistState='pending';
   if(expanded)pending=true;
  }
 }
 const value=(key:string)=>fieldValue(raw,key);
 const preferences=row.preferences??{};
 const actors=(role:'auditors'|'accomplices')=>Array.isArray(preferences[role])?(preferences[role] as unknown[]).map(object):[];
 const audience=ids(value('AUDITORS')??actors('auditors').map(person=>person.id));
 const helpers=ids(value('ACCOMPLICES')??actors('accomplices').map(person=>person.id));
 const editable=expanded&&allowQueue&&row.sync_linked_tasks&&row.status==='active'&&canRequest(actor,row);
 const memberDataAvailable=(Array.isArray(value('AUDITORS'))||Array.isArray(preferences.auditors))&&
  (Array.isArray(value('ACCOMPLICES'))||Array.isArray(preferences.accomplices));
 let members:BitrixTaskDetails['members'];
 if(editable&&memberDataAvailable&&canTransferTaskRole(actor,row)){
  const choices=(await newTaskAssignees(actor)).filter(person=>person.id!==row.creator_id&&person.id!==row.assignee_id);
  const mapped=await bitrixUserIds(choices.map(person=>person.id));
  const excluded=await excludedBitrixIds([...mapped.values()]);
  members={current:normalizeMembers({auditors:audience,accomplices:helpers}),candidates:choices.flatMap(person=>{
   const externalId=mapped.get(person.id);
   return externalId&&!excluded.has(externalId)?[{id:person.id,name:person.name,externalId}]:[];
  })};
 }
 const writeRow=expanded&&row.sync_linked_tasks?(await pool.query<{state:string;error:string|null}>(`SELECT state,error FROM bitrix_operations
  WHERE task_id=$1 AND payload->>'kind' IN ('bitrix_checklist_change','bitrix_members_change')
   AND state NOT IN ('sent','canceled') ORDER BY sequence LIMIT 1`,[id])).rows[0]:undefined;
 const related=object(value('RELATED_TASKS')),parent=bitrixId(value('PARENT_ID'));
 const relatedIds=Array.isArray(value('RELATED_TASKS'))?ids(value('RELATED_TASKS')):Object.keys(related).filter(id=>bitrixId(id));
 const [people,linked,catalog]=await Promise.all([
  pool.query<{id:string;name:string}>(`SELECT b.external_id::text id,u.name FROM bitrix_user_links b JOIN users u ON u.id=b.user_id
   WHERE b.external_id=ANY($1::bigint[])`,[[...new Set([...audience,...helpers])]]),
  pool.query<Task&{external_id:string|null}>(`SELECT t.*,l.external_id::text FROM tasks t
   LEFT JOIN bitrix_task_links l ON l.task_id=t.id
   WHERE l.external_id=ANY($2::bigint[]) OR t.parent_id=$1 OR t.id=$3`,[id,[...relatedIds,...(parent?[parent]:[])],row.parent_id]),
  pool.query<{code:string;description:{title?:string;type?:string}}>(
   `SELECT code,description FROM bitrix_field_catalog WHERE code='PRIORITY' OR code LIKE 'UF\\_%' ESCAPE '\\'`)
 ]);
 const visible=linked.rows.filter(task=>canSee(actor,task));
 const ref=(externalId:string):BitrixTaskReference=>{
  const task=visible.find(t=>t.external_id===externalId);
  return {id:externalId,title:task?.title??null,taskId:task?.id??null};
 };
 const localParent=visible.find(task=>task.id===row.parent_id);
 const summary:(BitrixTaskDetails['settings'])=[];
 const add=(label:string,value:unknown)=>{if(value!==null&&value!==undefined&&value!=='')summary.push({label,value:String(value)});};
 const yesNo=(flag:boolean|null)=>flag===null?null:flag?'Да':'Нет';
 const sourceStatus=String(value('STATUS')??row.source_status??'');
 add('Статус в Битрикс24',({'1':'Новая','2':'Ждёт выполнения','3':'Выполняется','4':'Ждёт контроля',
  '5':'Завершена','6':'Отложена','7':'Отклонена'} as Record<string,string>)[sourceStatus]);
 for(const [key,label] of [['GROUP','Проект'],['STAGE','Стадия'],['FLOW','Поток']]){
  const id=bitrixId(value(key+'_ID')),info=object(preferences[key.toLowerCase()]??value(key));
  add(label,text(fieldValue(info,'NAME'))??text(fieldValue(info,'TITLE'))??(id?'№ '+id:null));
 }
 const tags=value('TAGS')??preferences.tags;
 add('Теги',(Array.isArray(tags)?tags:Object.values(object(tags)))
  .map(tag=>text(tag)??text(fieldValue(object(tag),'TITLE'))??text(fieldValue(object(tag),'NAME'))).filter(Boolean).join(', '));
 const resultRequired=readResultRequired(raw)??row.bitrix_result_required??null;
 add('Требуется результат в Битрикс24',yesNo(resultRequired));
 if(resultRequired!==null&&resultRequired!==taskRequiresResult(row))
  add('Требуется результат в РУСПЭТ',yesNo(taskRequiresResult(row)));
 for(const [key,label,modern] of [['TASK_CONTROL','Контроль после завершения'],['ALLOW_CHANGE_DEADLINE','Исполнителю разрешено менять срок в Битрикс24','allowsChangeDeadline'],
  ['MATCH_WORK_TIME','Пропуск выходных при планировании','matchesWorkTime'],['ALLOW_TIME_TRACKING','Учёт времени','allowsTimeTracking'],['REPLICATE','Регулярная задача']])
  add(label,yesNo(bitrixBoolean(value(key)??(modern?preferences[modern]:null))));
 const options=value('SE_PARAMETER');
 const auto=Array.isArray(options)?options.find(entry=>String(fieldValue(object(entry),'CODE'))==='2'):null;
 add('Автозавершение по подзадачам',yesNo(bitrixBoolean(value('AUTOCOMPLETE_SUB_TASKS')??fieldValue(object(auto),'VALUE')??preferences.autocompleteSubTasks)));
 add('Сроки определяются подзадачами',yesNo(bitrixBoolean(preferences.matchesSubTasksTime)));
 const spent=value('TIME_SPENT_IN_LOGS'),estimate=value('TIME_ESTIMATE');
 if(spent!==null&&spent!==undefined&&Number.isFinite(Number(spent)))add('Учтено времени',Math.floor(Number(spent)/60)+' мин');
 if(estimate&&Number.isFinite(Number(estimate))&&Number(estimate)>0)add('Оценка времени',Math.ceil(Number(estimate)/60)+' мин');
 add('Приоритет в Битрикс24',({'0':'Низкий','1':'Обычный','2':'Высокий'} as Record<string,string>)[String(value('PRIORITY'))]);
 const customFields=catalog.rows.flatMap(({code,description})=>{
  if(!description.title||['UF_CRM_TASK','UF_TASK_WEBDAV_FILES','UF_MAIL_MESSAGE'].includes(code)||
     !/цена|важн|потер.*клиент/i.test(description.title))return [];
  const rawValue=value(code);
  const flag=description.type==='boolean'?bitrixBoolean(rawValue):null;
  if(flag!==null)return [{label:description.title,value:yesNo(flag)!}];
  return typeof rawValue==='string'&&rawValue.trim()||typeof rawValue==='number'?
   [{label:description.title,value:String(rawValue)}]:[];
 });
 return {externalId:row.external_id,portal,expanded,pending,checkedAt:row.fetched_at,
  checklistEditable:editable&&checklistState==='ready',members,
  write:writeRow?{pending:['pending','processing'].includes(writeRow.state),error:writeRow.error}:undefined,
  people:[...audience.map(id=>({role:'auditor' as const,id})),...helpers.map(id=>({role:'accomplice' as const,id}))].map(person=>{
   const names=object(value(person.role==='auditor'?'AUDITORS_DATA':'ACCOMPLICES_DATA'));
   const record=object(names[person.id]);
   const modern=actors(person.role==='auditor'?'auditors':'accomplices').find(u=>bitrixId(u.id)===person.id);
   return {...person,name:people.rows.find(u=>u.id===person.id)?.name??text(fieldValue(record,'NAME'))??text(modern?.name)??'ID '+person.id};
  }),
  references:{parent:parent?ref(parent):localParent?
   {id:localParent.id,title:localParent.title,taskId:localParent.id}:null,
   related:relatedIds.filter(id=>id!==parent&&id!==row.external_id).map(ref),
   children:visible.filter(task=>task.parent_id===id).map(task=>({id:task.external_id??task.id,title:task.title,taskId:task.id}))},
  checklist:{state:checklistState,items:expanded?row.items??[]:[]},
  files:ids(value('UF_TASK_WEBDAV_FILES')).map(id=>({id,name:null,downloadable:true})),settings:summary,customFields};
}
