import {planNewTaskAutomatically} from './personal-calendar.js';
import {acceptsBitrixReviewDecision,recordBitrixReviewDecision} from './bitrix-acceptance.js';
import {deadlineCommentsResource,deadlineHistoryResource,refreshDeadlineHistory,refreshPastDeadlineComments} from './deadline-history.js';
import {linkCreatedTaskFromEvent} from './bitrix-create-task.js';
import {writeFields} from './bitrix-live.js';
import {cancelMismatchedBitrixDeadline,keepTaskApprovals} from './approval-updates.js';
import {isDeepStrictEqual as equal} from 'node:util';
import {pool,releaseSessionLock,transaction,type Db} from './db.js';
import {assert,AppError} from './domain.js';
import {lockDelegationChain,requireAcceptedDelegations} from './delegation-lock.js';
import {MockTaskProvider} from './providers.js';
import {event,notifyTaskAssignment,refreshTaskFindings} from './service.js';
import {fieldValue,readTaskControl} from './bitrix-fields.js';
import {bitrixLocalCode} from './bitrix-local-code.js';
import {bitrixChangeAuthor,excludedBitrixIds,excludedBitrixStaff,missingBitrixStaff,retainOwnerTaskParties} from './bitrix-people.js';
import {bitrixId,remoteTask,stage,syncActivity} from './bitrix-sync.js';
import {BitrixError,bitrixTaskNotVisible,requireBitrixTask,type BitrixRequest} from './bitrix-rest.js';
import {refreshBitrixResults,resultsResource} from './bitrix-results.js';
import {checklistResource,preferencesResource,refreshBitrixChecklist,refreshBitrixPreferences,refreshBitrixResultSetting,resultSettingResource} from './bitrix-task-details.js';
import {refreshTaskBitrixFile,taskFileResource} from './bitrix-task-files.js';
import {namesMatch} from './staff-import.js';
import {parsePrice,taskPrice} from '../shared/pricing.js';
import {unassignedBranch} from '../shared/branches.js';
import type {Task,User} from '../shared/types.js';

const statuses:Record<string,Task['status']>={'2':'active','3':'active','4':'review','5':'completed'};
const unknownStatus='Статус задачи Битрикс24 требует отдельного сопоставления.';
const properties=['title','description','deadline','status','assignee_id','creator_id','planned_start','planned_end','completed_at','price','bitrix_task_control'] as const;
type Property=typeof properties[number];
type Values=Pick<Task,Property>;
type Person={ID:string;NAME?:string;LAST_NAME?:string;SECOND_NAME?:string};
type QueueRow={resource:string;external_id:string;generation:string;delete_hint:boolean};
const taskResource='task_inbound',newTaskResource='task_inbound_new',commentsResource='task_inbound_comments';
const missingDiscussionLink='Сначала нужно подтвердить связь задачи с Битрикс24.';
const outsideRoster='Исполнитель вне подтверждённого состава обмена.';
const readFields=['ID','TITLE','DESCRIPTION','STATUS','RESPONSIBLE_ID','CREATED_BY','DEADLINE','START_DATE_PLAN',
 'END_DATE_PLAN','CLOSED_DATE','CLOSED_BY','STATUS_CHANGED_BY','CHANGED_BY','CHAT_ID','CREATED_DATE','CHANGED_DATE','UF_CRM_TASK','TASK_CONTROL',
 'AUDITORS','ACCOMPLICES','TAGS','GROUP_ID','STAGE_ID','FLOW_ID','PARENT_ID','RELATED_TASKS','UF_TASK_WEBDAV_FILES',
 'PRIORITY','ALLOW_CHANGE_DEADLINE','MATCH_WORK_TIME','ALLOW_TIME_TRACKING','TIME_ESTIMATE','TIME_SPENT_IN_LOGS','REPLICATE'];
const selection=()=>[...readFields,...(process.env.BITRIX_INBOUND_PRICE_FIELD?[process.env.BITRIX_INBOUND_PRICE_FIELD]:[])];

function localValues(task:Task):Values{
 const {title,description,deadline,status,assignee_id,creator_id,planned_start,planned_end,completed_at}=task;
 return {title,description,deadline,status,assignee_id,creator_id,planned_start:planned_start??null,planned_end,completed_at,price:taskPrice(task),bitrix_task_control:task.bitrix_task_control??null};
}
function readDate(raw:Record<string,unknown>,key:string){
 const value=fieldValue(raw,key);
 if(value==null||value==='')return null;
 assert(typeof value==='string'&&Number.isFinite(Date.parse(value)),409,'Битрикс24 вернул некорректную дату.');
 return new Date(value).toISOString();
}
async function peopleFor(request:BitrixRequest,raw:Record<string,unknown>,db:Db=pool){
 const task=remoteTask(raw),ids=[...new Set([task.responsibleId,task.createdBy])];
 assert(ids.every(id=>id!==null),409,'В Битрикс24 не указан исполнитель или постановщик.');
 const linked=(await db.query('SELECT external_id::text,user_id FROM bitrix_user_links WHERE external_id=ANY($1::bigint[])',[ids])).rows;
 const known=new Map<string,string>(linked.map(row=>[row.external_id,row.user_id]));
 const missing=ids.filter(id=>!known.has(id!));
 if(!missing.length)return known;
 const candidates=(await db.query(`SELECT DISTINCT s.bitrix_id::text,s.user_id,u.name FROM staff_directory s
  JOIN users u ON u.id=s.user_id WHERE s.enabled AND NOT u.root_access AND s.bitrix_id=ANY($1::text[])
  AND NOT EXISTS(SELECT 1 FROM bitrix_user_links b WHERE b.user_id=s.user_id)`,[missing])).rows;
 for(const id of missing)assert(candidates.filter(row=>row.bitrix_id===id).length===1,409,missingBitrixStaff(id!));
 const people=await request<Person[]>('user.get',{FILTER:{ID:missing},select:['ID','NAME','LAST_NAME','SECOND_NAME']});
 assert(Array.isArray(people),409,'Битрикс24 не вернул профили участников задачи.');
 for(const id of missing){
  const matches=people.filter(person=>bitrixId(person.ID)===id);
  const local=candidates.find(row=>row.bitrix_id===id);
  assert(matches.length===1&&namesMatch(local.name,[matches[0].LAST_NAME,matches[0].NAME,matches[0].SECOND_NAME].filter(Boolean).join(' ')),
   409,'Профиль Битрикс24 не совпал с сотрудником в справочнике.');
  known.set(id!,local.user_id);
 }
 assert(new Set(known.values()).size===known.size,409,'В справочнике один сотрудник связан с несколькими ID Битрикс24.');
 return known;
}
async function applyTask(request:BitrixRequest,raw:Record<string,unknown>,adopt=false,historical=false){
 const remote=remoteTask(raw);
 const parties=[remote.responsibleId,remote.createdBy].filter((id):id is string=>!!id);
 if((await excludedBitrixIds(parties)).size){
  // Keep the observed parties of an already known task so it stays outside
  // the working lists even while a later notification is being processed.
  await pool.query(`UPDATE bitrix_task_snapshots SET snapshot=snapshot||$2::jsonb WHERE external_id=$1`,
   [remote.id,JSON.stringify({responsibleId:remote.responsibleId,createdBy:remote.createdBy})]);
  return {ignored:excludedBitrixStaff};
 }
 if(await linkCreatedTaskFromEvent(request.portal!,raw))return {changed:false,conflict:false,linkedCreation:true};
 if(adopt&&remote.responsibleId){
  const scope=await pool.query(`SELECT 1 FROM bitrix_user_links WHERE external_id=$1::text::bigint
   UNION ALL SELECT 1 FROM staff_directory WHERE bitrix_id=$1::text AND enabled AND user_id IS NOT NULL LIMIT 1`,[remote.responsibleId]);
  if(!scope.rowCount){
   const known=await pool.query('SELECT 1 FROM bitrix_task_links WHERE external_id=$1::bigint',[remote.id]);
   if(!known.rowCount)return {ignored:outsideRoster};
  }
 }
 const control=readTaskControl(raw);
 const state=Object.hasOwn(statuses,remote.status??'')?statuses[remote.status!]:undefined;
 assert(state,409,unknownStatus);
 const people=await peopleFor(request,raw);
 const field=process.env.BITRIX_INBOUND_PRICE_FIELD;
 const amount=field?fieldValue(raw,field):undefined;
 assert(!field||amount!==undefined,409,'Поле цены не вернулось из Битрикс24.');
 const number=typeof amount==='string'&&amount.endsWith('|RUB')?amount.slice(0,-4):amount;
 const price=parsePrice(number);
 assert(amount==null||amount===''||price!==null,409,'Поле цены в Битрикс24 требует проверки.');
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock_shared(431008)');
  if((await excludedBitrixIds(parties,db)).size)return {ignored:excludedBitrixStaff};
  const linked=(await db.query('SELECT task_id FROM bitrix_task_links WHERE external_id=$1',[remote.id])).rows[0];
  const id=linked?.task_id??remote.id;
  await lockDelegationChain(db,id);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  const link=(await db.query('SELECT * FROM bitrix_task_links WHERE task_id=$1 FOR UPDATE',[id])).rows[0];
  if(task&&historical)return {changed:false,conflict:false};
  assert(task?(link?String(link.external_id)===remote.id&&!link.live_enabled:String(task.source_fields?.ID)===id):adopt&&!link,
   409,'Связь задачи с исходной выгрузкой не подтверждена.');
  const sourceDate=readDate(raw,'CREATED_DATE');
  assert(task?(link||sourceDate===task.created_at):sourceDate,409,'Дата создания задачи отсутствует или расходится с выгрузкой.');
  for(const [external,local] of people){
   await db.query('INSERT INTO bitrix_user_links(user_id,external_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[local,external]);
   const match=(await db.query('SELECT 1 FROM bitrix_user_links WHERE user_id=$1 AND external_id=$2',[local,external])).rowCount;
   assert(match,409,'ID сотрудника уже сопоставлен с другим профилем.');
  }
  if(!task){
   const owner=(await db.query<User>('SELECT * FROM users WHERE id=$1',[people.get(remote.responsibleId!)])).rows[0];
   const differentBranch=await db.query(`SELECT 1 FROM tasks WHERE assignee_id=$1 AND branch_id<>$2
    AND source_fields->>'ID'=id LIMIT 1`,[owner.id,owner.branch_id]);
   const branch=differentBranch.rowCount?unassignedBranch:owner.branch_id;
   const created=(await db.query<Task>(`INSERT INTO tasks(id,title,description,branch_id,assignee_id,creator_id,deadline,
    original_deadline,planned_start,planned_end,status,priority,code,created_at,updated_at,completed_at,price,source_fields,source_status,bitrix_task_control)
    VALUES($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10,'normal',$11,$12,coalesce($13::timestamptz,$12),$14,$15,jsonb_build_object('ID',$1::text),$16,$17)
    RETURNING *`,[id,remote.title,remote.description,branch,owner.id,people.get(remote.createdBy!),remote.deadline,
     readDate(raw,'START_DATE_PLAN'),readDate(raw,'END_DATE_PLAN'),state,bitrixLocalCode(remote.title,owner.id===people.get(remote.createdBy!),control,raw),sourceDate,readDate(raw,'CHANGED_DATE'),
     state==='completed'?readDate(raw,'CLOSED_DATE'):null,price,remote.status,control])).rows[0];
   await db.query('INSERT INTO mock_provider_tasks(id,snapshot,revision) VALUES($1,$2,$3)',[id,JSON.stringify(created),created.version]);
   const baseline=localValues(created);
   await stage(remote,db,raw);
   await db.query('INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version,checked_at) VALUES($1,$2,$3,$4,now())',
    [id,remote.id,JSON.stringify({...baseline,inbound:baseline}),created.version]);
   if(process.env.BITRIX_INBOUND_TASKS==='true')await db.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id)
    VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[request.portal,resultSettingResource,remote.id]);
   await resumeInboundDiscussion(db,request.portal!,remote.id);
   await event(db,id,null,'imported',historical?'Задача восстановлена при сверке с Битрикс24':'Новая задача получена из Битрикс24',
    {source:'bitrix24',initialSnapshot:created});
   if(!historical&&created.status==='active'){
    await planNewTaskAutomatically(db,created);
    await notifyTaskAssignment(db,created,created.creator_id);
   }
   await refreshTaskFindings(db,created,owner);
   return {changed:true,conflict:false,created:true};
  }
  const baselineEvent=link?null:(await db.query(`SELECT CASE kind WHEN 'source_refreshed' THEN data->'after' ELSE data->'initialSnapshot' END AS snapshot
   FROM task_events WHERE task_id=$1 AND kind IN ('source_refreshed','imported') ORDER BY created_at DESC,id DESC LIMIT 1`,[id])).rows[0]?.snapshot as Task|undefined;
  assert(link?.baseline?.inbound||baselineEvent,409,'Нет исходного снимка задачи для безопасной сверки.');
  const local=localValues(task);
  const storedBase:Values=link?.baseline?.inbound??localValues(baselineEvent!);
  const base={...storedBase,bitrix_task_control:storedBase.bitrix_task_control??null};
  const exchange=link?(await db.query('SELECT sync_linked_tasks,price_field FROM bitrix_live_config WHERE id=1')).rows[0]:null;
  const linkedExchange=!!exchange?.sync_linked_tasks;
  const previousRaw=link?(await db.query('SELECT raw FROM bitrix_task_snapshots WHERE external_id=$1',[remote.id])).rows[0]?.raw:null;
  const held=new Set<Property>();
  let reopening=false;
  if(linkedExchange){
   const last=previousRaw&&readDate(previousRaw,'CHANGED_DATE'),current=readDate(raw,'CHANGED_DATE');
   if(last&&current&&current<last)return {changed:false,conflict:false};
   const queued=(await db.query<{before:Task;after:Task}>(`SELECT payload#>'{data,before}' AS before,payload#>'{data,after}' AS after
    FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled') AND payload#>'{data,before}' IS NOT NULL
    AND payload#>'{data,after}' IS NOT NULL`,[id])).rows;
   for(const operation of queued){
    if(operation.before.status==='completed'&&operation.after.status==='active')reopening=true;
    for(const key of writeFields(operation.before,operation.after,exchange))
     if(key!=='result_required')held.add(key);
   }
   if(held.has('status'))held.add('completed_at');
  }
  const authoritative=!linkedExchange&&process.env.BITRIX_INBOUND_AUTHORITATIVE==='true';
  const next:Values=await retainOwnerTaskParties({title:remote.title,description:remote.description,deadline:remote.deadline,status:state,
   assignee_id:people.get(remote.responsibleId!)!,creator_id:people.get(remote.createdBy!)!,
   planned_start:fieldValue(raw,'START_DATE_PLAN')===undefined?local.planned_start:readDate(raw,'START_DATE_PLAN'),
   planned_end:fieldValue(raw,'END_DATE_PLAN')===undefined?local.planned_end:readDate(raw,'END_DATE_PLAN'),
   completed_at:state==='completed'?readDate(raw,'CLOSED_DATE'):null,price:field?price:local.price,
   bitrix_task_control:control??local.bitrix_task_control},local,db);
  const workflowFields:Property[]=['status','assignee_id','creator_id','completed_at'];
  const permissionConflict=!authoritative&&workflowFields.some(key=>!equal(local[key],base[key])&&!equal(local[key],next[key]));
  // Result review can be local until the creator decides it. Keep it while the portal
  // stays in its previously known active state and the participants are unchanged.
  const localReview=local.status==='review'&&next.status==='active'&&base.status==='active'&&
   next.assignee_id===local.assignee_id&&next.creator_id===local.creator_id;
  const protectedFields=new Set<Property>();
  if(task.status==='canceled'){protectedFields.add('status');protectedFields.add('completed_at');}
  if(task.acceptance_required!=null&&task.acceptance_required!==next.bitrix_task_control)protectedFields.add('bitrix_task_control');
  if(task.fixed_start||task.deadline_reviewers?.length)protectedFields.add('deadline');
  const portalCompleted=!reopening&&next.status==='completed'&&(local.status==='active'||local.status==='review');
  if(acceptsBitrixReviewDecision(task,next)&&(local.assignee_id!==next.assignee_id||local.creator_id!==next.creator_id))
   for(const key of workflowFields)protectedFields.add(key);
  const changed=properties.filter(key=>!equal(next[key],local[key])&&!protectedFields.has(key)&&
   (portalCompleted&&(key==='status'||key==='completed_at')||!held.has(key)&&
    (linkedExchange?key!=='status'||!localReview:authoritative||equal(local[key],base[key])&&
     !(permissionConflict&&workflowFields.includes(key)))));
  const conflicts=properties.filter(key=>!equal(next[key],local[key])&&!held.has(key)&&
   (protectedFields.has(key)&&!(key==='status'&&localReview)||!linkedExchange&&!equal(next[key],base[key])&&!changed.includes(key)));
  if(link&&fieldValue(raw,'DEADLINE')!==undefined){
   const previousDeadline=previousRaw&&fieldValue(previousRaw,'DEADLINE')!==undefined?readDate(previousRaw,'DEADLINE'):base.deadline;
   await cancelMismatchedBitrixDeadline(db,id,previousDeadline,next.deadline,true);
  }
  const merged={...local,...Object.fromEntries(changed.map(key=>[key,next[key]]))};
  const owner=(await db.query<User>('SELECT * FROM users WHERE id=$1',[merged.assignee_id])).rows[0];
  if(changed.length){
   if(changed.includes('status')&&merged.status==='review')await requireAcceptedDelegations(db,id);
   const updated=(await db.query<Task>(`UPDATE tasks SET title=$2,description=$3,deadline=$4,status=$5,assignee_id=$6,
    creator_id=$7,planned_start=$8,planned_end=$9,completed_at=$10,price=$11,code=$12,branch_id=$13,
    source_status=$14,bitrix_task_control=$17,version=version+1,updated_at=now(),
    source_fields=CASE WHEN $15 THEN source_fields-'Цена задачи' ELSE source_fields END,
    transfer_count=transfer_count+CASE WHEN $16 AND deadline IS DISTINCT FROM $4::timestamptz THEN 1 ELSE 0 END
    WHERE id=$1 RETURNING *`,[id,merged.title,merged.description,merged.deadline,merged.status,merged.assignee_id,merged.creator_id,
    merged.planned_start,merged.planned_end,merged.completed_at,merged.price,bitrixLocalCode(merged.title,merged.creator_id===merged.assignee_id,merged.bitrix_task_control,raw,task.code),
    task.branch_id,changed.includes('status')?remote.status:task.source_status,
    changed.includes('price')&&merged.price===null,!!link,merged.bitrix_task_control])).rows[0];
   await new MockTaskProvider().applyApprovedChange(db,updated,task.version);
   const actorId=await bitrixChangeAuthor(db,raw);
   const reviewActor=changed.includes('status')?await bitrixChangeAuthor(db,raw,true,updated.status==='completed'):null;
   if(updated.status!=='review')await recordBitrixReviewDecision(db,task,updated,reviewActor);
   await keepTaskApprovals(db,task,updated,changed,'bitrix',null);
   if(updated.status==='review')await recordBitrixReviewDecision(db,task,updated);
   if(updated.status==='completed'||changed.includes('assignee_id'))await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[id]);
   await event(db,id,actorId,'bitrix_change','Обновлено из Битрикс24',{before:task,after:updated,fields:changed,source:'bitrix'});
   if(updated.status==='active'&&changed.includes('assignee_id'))await notifyTaskAssignment(db,updated,actorId,'Вам назначили задачу');
   await refreshTaskFindings(db,updated,owner);
  }
  const carriedBase={...base,...Object.fromEntries(properties.filter(key=>equal(local[key],next[key])||changed.includes(key)).map(key=>[key,next[key]]))};
  await stage(remote,db,raw);
  const reason=conflicts.length?'Есть локальные изменения и расхождение с Битрикс24: '+conflicts.join(', '):null;
  await db.query(`INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version,checked_at,conflict)
   VALUES($1,$2,$3,$4,now(),$5) ON CONFLICT(task_id) DO UPDATE SET baseline=excluded.baseline,checked_at=now(),conflict=excluded.conflict`,
   [id,remote.id,JSON.stringify({...carriedBase,inbound:carriedBase}),task.version,reason]);
  if(!link)await resumeInboundDiscussion(db,request.portal!,remote.id);
  return {changed:changed.length>0,conflict:!!reason};
 });
}

async function resumeInboundDiscussion(db:Db,portal:string,externalId:string){
 await db.query(`UPDATE bitrix_refresh_queue SET generation=generation+1,state='pending',error=NULL,retry_at=NULL,updated_at=now()
  WHERE portal=$1 AND resource=$2 AND external_id=$3 AND (state='ignored' OR state='blocked' AND error=$4)`,
  [portal,commentsResource,externalId,missingDiscussionLink]);
}

export async function enqueueInboundSnapshot(portal:string,id?:string,comments=false){
 if(id)assert(bitrixId(id),400,'Нужен числовой ID задачи.');
 const result=await pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id)
  SELECT $1,$2,coalesce(l.external_id::text,t.id) FROM tasks t LEFT JOIN bitrix_task_links l ON l.task_id=t.id
  WHERE t.source_fields->>'ID'=t.id AND t.id ~ '^[1-9][0-9]{0,17}$' AND ($3::text IS NULL OR t.id=$3)
  AND NOT coalesce(l.live_enabled,false) AND (NOT $4 OR l.external_id IS NOT NULL AND ($3::text IS NOT NULL OR t.status<>'completed'))
  ON CONFLICT(portal,resource,external_id) DO UPDATE SET generation=bitrix_refresh_queue.generation+1,
  state='pending',retry_at=NULL,error=NULL,updated_at=now()`,[portal,comments?commentsResource:taskResource,id??null,comments]);
 return result.rowCount;
}

/** Restore missing historical tasks without reopening the assignment workflow. */
export async function backfillInboundTasks(request:BitrixRequest,taskIds:string[]){
 const portal=request.portal;
 assert(request.mode==='webhook'&&portal&&taskIds.length>0&&taskIds.every(bitrixId),400,'Укажите список ID задач Битрикс24.');
 const ids=[...new Set(taskIds)];
 let restored=0,alreadyPresent=0,ignored=0;
 const inaccessible:string[]=[],failed:{id:string;reason:string}[]=[];
 for(let offset=0;offset<ids.length;offset+=40){
  const group=ids.slice(offset,offset+40);
  const result=await request<{tasks:Record<string,unknown>[]}>('tasks.task.list',{
   filter:{ID:group},select:selection(),order:{ID:'asc'}
  });
  assert(Array.isArray(result.tasks)&&result.tasks.length<=group.length,502,'Битрикс24 не вернул ожидаемый список для восстановления.');
  const byId=new Map<string,Record<string,unknown>>();
  for(const raw of result.tasks){
   const id=bitrixId(fieldValue(raw,'ID'));
   assert(id&&group.includes(id)&&!byId.has(id),502,'Битрикс24 вернул неожиданный ID при восстановлении.');
   byId.set(id,raw);
  }
  for(const id of group){
   const raw=byId.get(id);
   if(!raw){inaccessible.push(id);continue;}
   try{
    const applied=await applyTask(request,raw,true,true);
    if('created' in applied&&applied.created)restored++;
    else if('ignored' in applied)ignored++;
    else alreadyPresent++;
   }catch(error){
    if(error instanceof BitrixError&&error.disposition==='uncertain')throw error;
    failed.push({id,reason:error instanceof AppError||error instanceof BitrixError?error.message:'Ошибка локальной сверки задачи.'});
   }
  }
 }
 return {restored,alreadyPresent,ignored,inaccessible,failed};
}

export async function reconcileInboundTasks(request:BitrixRequest,betweenBatches?:()=>Promise<void>,signal?:AbortSignal){
 const portal=request.portal;
 assert(request.mode==='webhook'&&portal,409,'Нужен входящий вебхук Битрикс24.');
 const excluded=await excludedBitrixIds();
 // Recheck the blocker against the list response before spending a separate GET.
 // Webhooks and manual refreshes still go straight to the queue.
 const blocked=new Map((await pool.query<{external_id:string;error:string;probe:boolean}>(`SELECT external_id,error,
  updated_at<=now()-interval '24 hours' AS probe FROM bitrix_refresh_queue
  WHERE portal=$1 AND resource=$2 AND state='blocked' AND error IS NOT NULL`,
  [portal,taskResource])).rows.map(row=>[row.external_id,row]));
 const known=new Set(blocked.size?(await pool.query<{id:string}>(`SELECT external_id::text AS id FROM bitrix_user_links
  UNION SELECT d.bitrix_id::text FROM staff_directory d JOIN users u ON d.user_id=u.id
   WHERE d.enabled AND NOT u.root_access AND d.bitrix_id IS NOT NULL
   AND NOT EXISTS(SELECT 1 FROM bitrix_user_links b WHERE b.user_id=d.user_id)
   GROUP BY d.bitrix_id HAVING count(DISTINCT d.user_id)=1`)).rows.map(row=>row.id):[]);
 const tracked=(await pool.query<{id:string;raw:Record<string,unknown>|null}>(`SELECT coalesce(l.external_id::text,t.id) id,s.raw FROM tasks t
  LEFT JOIN bitrix_task_links l ON l.task_id=t.id
  LEFT JOIN bitrix_task_snapshots s ON s.external_id=l.external_id
  WHERE NOT coalesce(l.live_enabled,false) AND
   (t.id ~ '^[1-9][0-9]{0,17}$' AND t.source_fields->>'ID'=t.id OR l.task_id IS NOT NULL AND EXISTS(
    SELECT 1 FROM approvals a WHERE a.task_id=t.id AND a.type='deadline' AND a.state='pending' AND a.canceled_at IS NULL
   ))
  ORDER BY t.id`)).rows;
 let queued=0;
 for(let offset=0;offset<tracked.length;offset+=40){
  signal?.throwIfAborted();
  const batch=tracked.slice(offset,offset+40),ids=batch.map(task=>task.id);
  const result=await request<{tasks:Record<string,unknown>[]}>('tasks.task.list',{
   filter:{ID:ids},select:['ID','CHANGED_DATE','DEADLINE','RESPONSIBLE_ID','CREATED_BY','STATUS'],order:{ID:'asc'}
  });
  assert(Array.isArray(result.tasks),502,'Битрикс24 не вернул список задач для сверки.');
  const seen=new Map<string,Record<string,unknown>>();
  for(const remote of result.tasks){
   const id=bitrixId(fieldValue(remote,'ID'));
   assert(id&&ids.includes(id)&&!seen.has(id),502,'Битрикс24 вернул неожиданный ID при сверке.');
   seen.set(id,remote);
  }
  const changed=batch.filter(task=>{
   const remote=seen.get(task.id);
   if(remote&&['RESPONSIBLE_ID','CREATED_BY'].some(field=>excluded.has(bitrixId(fieldValue(remote,field))??'')))return false;
   const {error:reason,probe=false}=blocked.get(task.id)??{};
   if(reason===bitrixTaskNotVisible)return probe||!!remote;
   if(reason===unknownStatus&&remote){
    const status=fieldValue(remote,'STATUS');
    return probe||status==null||Object.hasOwn(statuses,String(status));
   }
   const employee=reason?.match(/#(\d+)/)?.[1];
   if(employee&&reason===missingBitrixStaff(employee)){
    return probe||!remote||known.has(employee)||!['RESPONSIBLE_ID','CREATED_BY'].some(field=>bitrixId(fieldValue(remote,field))===employee);
   }
   if(!task.raw||!remote)return true;
   const snapshot=task.raw;
   const observed=readDate(remote,'CHANGED_DATE');
   return !observed||observed!==readDate(snapshot,'CHANGED_DATE')||
    fieldValue(remote,'DEADLINE')!==undefined&&readDate(remote,'DEADLINE')!==readDate(snapshot,'DEADLINE')||
    ['RESPONSIBLE_ID','CREATED_BY'].some(field=>{
     const current=bitrixId(fieldValue(remote,field));
     return current!==null&&current!==bitrixId(fieldValue(snapshot,field));
    });
  }).map(task=>task.id);
  if(changed.length)queued+=(await pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id)
   SELECT $1,$2,id FROM unnest($3::text[]) AS x(id)
   ON CONFLICT(portal,resource,external_id) DO UPDATE SET generation=bitrix_refresh_queue.generation+1,
    state='pending',error=NULL,retry_at=NULL,updated_at=now()
   WHERE bitrix_refresh_queue.state IN ('done','blocked')
   OR bitrix_refresh_queue.state='ignored' AND bitrix_refresh_queue.error=$4`,[portal,taskResource,changed,excludedBitrixStaff])).rowCount??0;
  await betweenBatches?.();
 }
 return {tracked:tracked.length,queued};
}

export async function discoverInboundTasks(request:BitrixRequest,since:string,ownerId?:string,by:'created'|'changed'='created',signal?:AbortSignal){
 const portal=request.portal;
 assert(request.mode==='webhook'&&portal&&Number.isFinite(Date.parse(since)),400,'Укажите дату начала сверки и входящий вебхук.');
 const people=(await pool.query<{id:string}>(`SELECT id FROM (
  SELECT external_id::text id FROM bitrix_user_links
  UNION SELECT bitrix_id id FROM staff_directory WHERE enabled AND user_id IS NOT NULL AND bitrix_id ~ '^[1-9][0-9]{0,17}$'
 ) roster WHERE NOT EXISTS(SELECT 1 FROM bitrix_staff_exclusions x WHERE x.external_id::text=roster.id) ORDER BY id`)).rows.map(person=>person.id);
 if(ownerId)assert(people.includes(ownerId),409,'Сначала подтвердите связь сотрудника с Битрикс24.');
 const selected=ownerId?[ownerId]:people;
 const timestampField=by==='changed'?'CHANGED_DATE':'CREATED_DATE';
 let queued=0;
 for(let offset=0;offset<selected.length;offset+=40){
  const owners=selected.slice(offset,offset+40);
  let cursor='0',complete=false;
  for(let page=0;page<20;page++){
   signal?.throwIfAborted();
   const result=await request<{tasks:Record<string,unknown>[]}>('tasks.task.list',{
    filter:{RESPONSIBLE_ID:owners,['>='+timestampField]:since,'>ID':cursor},select:['ID','RESPONSIBLE_ID',timestampField,...(ownerId?['STATUS']:[])],order:{ID:'asc'},start:0
   });
   assert(Array.isArray(result.tasks)&&result.tasks.length<=50,502,'Битрикс24 не вернул страницу новых задач.');
   const ids=result.tasks.flatMap(task=>{
    const id=bitrixId(fieldValue(task,'ID')),owner=bitrixId(fieldValue(task,'RESPONSIBLE_ID')),timestamp=readDate(task,timestampField);
    assert(id&&BigInt(id)>BigInt(cursor)&&owner&&owners.includes(owner)&&timestamp&&Date.parse(timestamp)>=Date.parse(since),502,
     'Битрикс24 вернул задачу вне заданного периода или состава сотрудников.');
    cursor=id;
    return !ownerId||['2','3','4'].includes(String(fieldValue(task,'STATUS')))?[id]:[];
   });
   if(ids.length)queued+=(await pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id)
    SELECT $1,$2,x.id FROM unnest($3::text[]) x(id)
    WHERE NOT EXISTS(SELECT 1 FROM tasks t WHERE t.id=x.id) AND
     NOT EXISTS(SELECT 1 FROM bitrix_task_links l WHERE l.external_id=x.id::bigint)
    ON CONFLICT(portal,resource,external_id) DO UPDATE SET generation=bitrix_refresh_queue.generation+1,
    state='pending',error=NULL,retry_at=NULL,updated_at=now() WHERE bitrix_refresh_queue.state='ignored'`,[portal,newTaskResource,ids])).rowCount??0;
   if(result.tasks.length<50){complete=true;break;}
  }
  assert(complete,409,'Достигнут предел страниц для поиска новых задач. Сузьте период.');
 }
 return {owners:selected.length,queued};
}

async function refreshTask(request:BitrixRequest,item:QueueRow){
 const id=item.external_id;
 try{
  const result=await request<{task:Record<string,unknown>}|[]>('tasks.task.get',{taskId:id,select:selection()});
  const task=requireBitrixTask(result);
  assert(task&&bitrixId(fieldValue(task,'ID'))===id,409,'Битрикс24 вернул другой ID задачи.');
  return await applyTask(request,task,item.resource===newTaskResource);
 }catch(error){
  if(!item.delete_hint||!(error instanceof BitrixError)||error.code!=='ERROR_TASK_NOT_FOUND')throw error;
  await pool.query(`UPDATE bitrix_task_links SET conflict='Битрикс24 сообщил об удалении. Локальная задача сохранена.',checked_at=now()
   WHERE external_id=$1 AND NOT live_enabled`,[id]);
  return {changed:false,conflict:false,deleted:true};
 }
}
async function refreshComments(request:BitrixRequest,id:string){
 const result=(await pool.query(`SELECT l.task_id,s.snapshot FROM bitrix_task_links l JOIN bitrix_task_snapshots s USING(external_id)
  WHERE l.external_id=$1 AND NOT l.live_enabled`,[id])).rows[0];
 if(!result){
  const outOfScope=await pool.query("SELECT 1 FROM bitrix_refresh_queue WHERE portal=$1 AND resource=$2 AND external_id=$3 AND state='ignored'",[request.portal,newTaskResource,id]);
  if(outOfScope.rowCount)return {ignored:outsideRoster};
  assert(result,409,missingDiscussionLink);
 }
 const {sync_linked_tasks:legacyFallback}=(await pool.query('SELECT sync_linked_tasks FROM bitrix_live_config WHERE id=1')).rows[0];
 return syncActivity(request,result.task_id,undefined,{task:result.snapshot,commentsOnly:true,legacyFallback,notifyNew:true});
}
export async function tickInboundTasks(request:BitrixRequest,id?:string){
 const portal=request.portal;
 assert(request.mode==='webhook'&&portal,409,'Нужен входящий вебхук Битрикс24.');
 const lock=await pool.connect();
 let acquired=false;
 try{
  acquired=(await lock.query('SELECT pg_try_advisory_lock(431043) ok')).rows[0].ok;
  if(!acquired)return null;
  const item=(await pool.query<QueueRow>(`SELECT resource,external_id,generation,delete_hint FROM bitrix_refresh_queue
   WHERE portal=$1 AND resource=ANY($2) AND state IN ('pending','failed') AND generation>done_generation
   AND (retry_at IS NULL OR retry_at<=now()) AND ($3::text IS NULL OR external_id=$3 OR resource=$6 AND split_part(external_id,':',1)=$3)
   ORDER BY CASE WHEN resource=ANY($4) THEN 0 WHEN resource=ANY($5) THEN 1 ELSE 2 END,updated_at,external_id LIMIT 1`,[portal,
   [taskResource,newTaskResource,commentsResource,resultsResource,deadlineHistoryResource,deadlineCommentsResource,checklistResource,resultSettingResource,preferencesResource,taskFileResource],
   id??null,[taskResource,newTaskResource],[commentsResource,resultsResource,deadlineHistoryResource,deadlineCommentsResource],taskFileResource])).rows[0];
  if(!item)return null;
  const args=[portal,item.resource,item.external_id,item.generation];
  try{
   const result=item.resource===deadlineCommentsResource?await refreshPastDeadlineComments(request,item.external_id):
    item.resource===deadlineHistoryResource?await refreshDeadlineHistory(request,item.external_id):
    item.resource===resultsResource?await refreshBitrixResults(request,item.external_id):
    item.resource===checklistResource?await refreshBitrixChecklist(request,item.external_id):
    item.resource===resultSettingResource?await refreshBitrixResultSetting(request,item.external_id):
    item.resource===preferencesResource?await refreshBitrixPreferences(request,item.external_id):
    item.resource===taskFileResource?await refreshTaskBitrixFile(request,item.external_id):
    item.resource===commentsResource?await refreshComments(request,item.external_id):await refreshTask(request,item);
   const ignored='ignored' in result?result.ignored:null;
   await pool.query(`UPDATE bitrix_refresh_queue SET done_generation=$4,state=CASE WHEN generation=$4 THEN $5 ELSE 'pending' END,
    error=CASE WHEN generation=$4 THEN $6 ELSE NULL END,retry_at=NULL,
    updated_at=CASE WHEN generation=$4 THEN now() ELSE updated_at END WHERE portal=$1 AND resource=$2 AND external_id=$3`,[...args,ignored?'ignored':'done',ignored]);
   if(ignored&&item.resource===newTaskResource)await pool.query(`UPDATE bitrix_refresh_queue
    SET done_generation=generation,state='ignored',error=$4,retry_at=NULL
    WHERE portal=$1 AND resource=$2 AND external_id=$3 AND state='blocked' AND error=$5`,
    [portal,commentsResource,item.external_id,ignored,missingDiscussionLink]);
   return {resource:item.resource,id:item.external_id,result};
  }catch(cause){
   let error=cause;
   const detail=[commentsResource,checklistResource,preferencesResource].includes(item.resource);
   if(detail&&cause instanceof BitrixError&&cause.http?.layer==='balancer'&&cause.http.status===500){
    try{
     requireBitrixTask(await request<{task?:Record<string,unknown>}|[]>('tasks.task.get',{taskId:item.external_id,select:['ID']}));
    }catch(check){
     if(check instanceof BitrixError&&['TASK_NOT_VISIBLE','ERROR_TASK_NOT_FOUND','ACCESS_DENIED'].includes(check.code??''))error=check;
    }
   }
   const transient=!(error instanceof AppError)&&(!(error instanceof BitrixError)||
    error.disposition==='uncertain'||['QUERY_LIMIT_EXCEEDED','OPERATION_TIME_LIMIT','OVERLOAD_LIMIT'].includes(error.code??''));
   const message=error instanceof BitrixError||error instanceof AppError?error.message:'Ошибка локальной сверки задачи.';
   await pool.query(`UPDATE bitrix_refresh_queue SET state=$5,error=$6,
    retry_at=CASE WHEN $5='failed' THEN now()+make_interval(mins=>$7::int) END
    WHERE portal=$1 AND resource=$2 AND external_id=$3 AND generation=$4`,[...args,transient?'failed':'blocked',message,detail?10:2]);
   return {resource:item.resource,id:item.external_id,error:message,transient};
  }
 }finally{
  await releaseSessionLock(lock,431043,acquired);
 }
}
