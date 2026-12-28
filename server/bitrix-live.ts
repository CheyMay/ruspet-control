import {acceptsBitrixReviewDecision,canSendReviewToBitrix,recordBitrixReviewDecision} from './bitrix-acceptance.js';
import {tickBitrixCreations,verifyBitrixCreation} from './bitrix-create-task.js';
import {bitrixChangeAuthor,bitrixUserIds,excludedBitrixIds,excludedBitrixStaff,retainOwnerTaskParties} from './bitrix-people.js';
import {withRuspetTaskReference} from './bitrix-task-reference.js';
import {cancelMismatchedBitrixDeadline,keepTaskApprovals} from './approval-updates.js';
import {lockDelegationChain,requireAcceptedDelegations} from './delegation-lock.js';
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {pool,transaction,type Db} from './db.js';
import {BitrixError,requireBitrixTask,type BitrixRequest} from './bitrix-rest.js';
import {fetchResultRequired,fieldValue,fullSelection,readResultRequired,readTaskControl} from './bitrix-fields.js';
import {bitrixLocalCode} from './bitrix-local-code.js';
import {resultSettingResource} from './bitrix-task-details.js';
import {resultsResource} from './bitrix-results.js';
import {businessDay} from '../shared/queues.js';
import {taskRequiresResult} from '../shared/queues.js';
import {bitrixId,remoteTask,stage} from './bitrix-sync.js';
import {queueRefresh} from './bitrix-events.js';
import {bitrixAllowsDirectCompletion,requiresTaskReview,taskAcceptanceSetting} from '../shared/actions.js';
import {parsePrice,taskPrice} from '../shared/pricing.js';
import {MockTaskProvider} from './providers.js';
import {assert} from './domain.js';
import {bitrixChecklistChange,contentKinds,markBitrixContentSent,syncBitrixChecklistChange,syncBitrixMembers} from './bitrix-task-content.js';
import {syncBitrixCommentChange} from './bitrix-comment-exchange.js';
import {attachmentPhases,publishResultAttachments} from './bitrix-result-attachments.js';
import type {Task} from '../shared/types.js';

type Values={title:string;description:string;deadline:string|null;assignee_id:string;creator_id:string;price:number|null;status:Task['status'];bitrix_task_control:boolean|null;result_required:boolean|null};
type Config={enabled:boolean;group_id:string|null;price_field:string|null;sync_linked_tasks:boolean};
const changeFields=['title','description','deadline','assignee_id','price','status'] as const;
const same=(a:unknown,b:unknown)=>equal(a??null,b??null);
const localValues=(task:Task):Values=>({...task,price:taskPrice(task),bitrix_task_control:taskAcceptanceSetting(task),result_required:taskRequiresResult(task)});
export async function configureLive(groupId:string,priceField:string){
 assert(bitrixId(groupId)&&/^UF_[A-Z0-9_]+$/.test(priceField),400,'Укажите ID проекта и точный код поля цены UF_….');
 const field=(await pool.query('SELECT description FROM bitrix_field_catalog WHERE code=$1',[priceField])).rows[0];
 assert(field,400,'Сначала прочитайте справочник полей; поле цены не найдено.');
 assert(['integer','double','money','string'].includes(field.description.type),400,'Для цены нужно числовое поле или проверяемое числовое значение.');
 assert(!(await pool.query('SELECT 1 FROM bitrix_task_links WHERE live_enabled')).rowCount,409,'Настройки полей и проекта нельзя менять при активированных задачах.');
 await pool.query('UPDATE bitrix_live_config SET group_id=$1,price_field=$2,updated_at=now() WHERE id=1',[groupId,priceField]);
}
async function config():Promise<Config>{
 const cfg=(await pool.query('SELECT * FROM bitrix_live_config WHERE id=1')).rows[0];
 return cfg;
}
export async function enableLinkedExchange(request:BitrixRequest){
 assert(request.mode==='webhook'&&request.portal&&process.env.BITRIX_TRANSPORT==='balancer'&&
  process.env.BITRIX_WRITE_ENABLED==='true'&&process.env.BITRIX_INBOUND_TASKS!=='true',
  409,'Для отправки нужен выделенный обработчик с вебхуком и балансировщиком.');
 const link=(await pool.query<{external_id:string}>(`SELECT l.external_id::text FROM bitrix_task_links l
  JOIN tasks t ON t.id=l.task_id WHERE NOT l.live_enabled AND t.status<>'completed'
  ORDER BY l.checked_at DESC NULLS LAST,l.task_id LIMIT 1`)).rows[0];
 assert(link,409,'Нет подтверждённых связей задач.');
 const result=await request<{task?:Record<string,unknown>}>('tasks.task.get',{taskId:link.external_id,select:['ID']});
 assert(bitrixId(result.task?.id)===link.external_id,409,'Контрольное чтение Битрикс24 не подтверждено.');
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(431025)');
  const ready=(await db.query('SELECT 1 FROM bitrix_event_capture WHERE enabled AND portal=$1 AND verified_at IS NOT NULL',[request.portal])).rowCount;
  assert(ready,409,'Сначала нужно подтвердить работающий приём событий Битрикс24.');
  assert(!(await db.query('SELECT 1 FROM bitrix_task_links WHERE live_enabled LIMIT 1')).rowCount,409,'Сначала завершите обмен старого пилота.');
  await db.query('UPDATE bitrix_live_config SET sync_linked_tasks=true,enabled=true,updated_at=now() WHERE id=1');
  return {enabled:true,scope:'linked'};
 });
}
export async function readLiveTask(request:BitrixRequest,externalId:string){
 const response=await request<{task:Record<string,unknown>}|[]>('tasks.task.get',{taskId:externalId,select:await fullSelection()});
 const raw=requireBitrixTask(response);
 assert(raw,502,'Битрикс24 не вернул данные задачи.');
 const normalized=remoteTask(raw);
 assert(normalized.id===externalId,409,'Битрикс24 вернул другой ID задачи.');
 await stage(normalized,pool,raw);
 return raw;
}
async function remoteValues(raw:Record<string,unknown>,cfg:Config,local?:Pick<Task,'creator_id'|'assignee_id'>):Promise<Values>{
 if(!cfg.sync_linked_tasks){
  assert(cfg.group_id&&cfg.price_field,409,'Не настроены проект и поле цены пилота.');
  assert(String(fieldValue(raw,'GROUP_ID'))===String(cfg.group_id),409,'Задача находится вне выбранного проекта пилота.');
 }
 const status=String(fieldValue(raw,'STATUS')),state=({2:'active',3:'active',4:'review',5:'completed'} as const)[status as '2'];
 assert(state,409,'Этот статус Битрикс24 ещё не поддержан в пилоте: '+status);
 const priceRaw=cfg.price_field?fieldValue(raw,cfg.price_field):null,amount=typeof priceRaw==='string'&&priceRaw.includes('|')?priceRaw.split('|'):null;
 assert(!Array.isArray(priceRaw),409,'Множественное поле цены требует отдельного сопоставления.');
 assert(!amount||amount.length===2&&amount[1]==='RUB',409,'Цена задачи должна быть в рублях.');
 const price=parsePrice(amount?amount[0]:priceRaw);
 assert(cfg.sync_linked_tasks&&(priceRaw==null||priceRaw==='')||price!==null,409,'В Битрикс24 отсутствует корректная обязательная цена задачи.');
 const assignee=String(fieldValue(raw,'RESPONSIBLE_ID')),creator=String(fieldValue(raw,'CREATED_BY'));
 const ids=[assignee,creator].filter(id=>bitrixId(id));
 assert(!(await excludedBitrixIds(ids)).size,409,excludedBitrixStaff);
 const people=(await pool.query('SELECT user_id,external_id FROM bitrix_user_links WHERE external_id=ANY($1::bigint[])',[ids])).rows;
 const owner=people.find(p=>String(p.external_id)===assignee),author=people.find(p=>String(p.external_id)===creator);
 assert(owner&&author,409,'Не сопоставлен исполнитель или постановщик с пользователем Битрикс24.');
 if(!cfg.sync_linked_tasks){
  const participants=(await pool.query('SELECT user_id FROM bitrix_pilot_members WHERE user_id=ANY($1)',[[owner.user_id,author.user_id]])).rows;
  assert(new Set(participants.map(p=>p.user_id)).size===new Set([owner.user_id,author.user_id]).size,409,'Исполнитель или постановщик находятся вне состава пилота.');
 }
 const task=remoteTask(raw);
 return retainOwnerTaskParties({title:task.title,description:task.description,deadline:task.deadline,price,assignee_id:owner.user_id,creator_id:author.user_id,status:state,
  bitrix_task_control:readTaskControl(raw),result_required:readResultRequired(raw)},local);
}
async function applyInbound(db:Db,task:Task,next:Values,raw:Record<string,unknown>,initial=false,previous?:Values){
 if(task.status==='review'&&next.status==='active'&&previous?.status==='active')
  next={...next,status:'review'};
 assert(task.status!=='canceled',409,'Задача отменена в РУСПЭТ. Требуется сверить её статус в Битрикс24.');
 if(acceptsBitrixReviewDecision(task,next))assert(task.assignee_id===next.assignee_id&&task.creator_id===next.creator_id,409,
  'Участники изменились в Битрикс24 вместе с решением о приёмке. Сначала сверьте задачу.');
 assert(!((task.fixed_start||task.deadline_reviewers?.length)&&!same(localValues(task).deadline,next.deadline)),409,
  'Крайний срок меняется через настройки времени или согласование в РУСПЭТ.');
 if(!initial)await cancelMismatchedBitrixDeadline(db,task.id,previous?previous.deadline:task.deadline,next.deadline,true);
 if(next.status!==task.status&&next.status==='review')await requireAcceptedDelegations(db,task.id);
 const owner=(await db.query('SELECT branch_id FROM users WHERE id=$1',[next.assignee_id])).rows[0];
 const changed:string[]=[...changeFields,'creator_id' as const].filter(k=>!same(localValues(task)[k],next[k]));
 const control=next.bitrix_task_control??task.bitrix_task_control??null;
 if(!same(task.bitrix_task_control,control))changed.push('bitrix_task_control');
 const branch=task.assignee_id===next.assignee_id?task.branch_id:owner.branch_id;
 if(branch!==task.branch_id)changed.push('branch_id');if(!changed.length)return;
 const closed=fieldValue(raw,'CLOSED_DATE');
 const updated=(await db.query<Task>(`UPDATE tasks SET title=$2,description=$3,deadline=$4,assignee_id=$5,price=$6,status=$7,
 creator_id=$8,code=$9,branch_id=$10,version=version+1,updated_at=now(),
 transfer_count=transfer_count+CASE WHEN NOT $13 AND deadline IS DISTINCT FROM $4::timestamptz THEN 1 ELSE 0 END,
 completed_at=CASE WHEN $7='completed' THEN $11::timestamptz ELSE NULL END,source_status=$12,bitrix_task_control=$14 WHERE id=$1 RETURNING *`,
 [task.id,next.title,next.description,next.deadline,next.assignee_id,next.price,next.status,next.creator_id,bitrixLocalCode(next.title,next.creator_id===next.assignee_id,control,raw,task.code),branch,typeof closed==='string'&&Number.isFinite(Date.parse(closed))?closed:null,String(fieldValue(raw,'STATUS')),initial,control])).rows[0];
 await new MockTaskProvider().applyApprovedChange(db,updated,task.version);
 const actorId=initial?null:await bitrixChangeAuthor(db,raw);
 const reviewActor=!initial&&changed.includes('status')?await bitrixChangeAuthor(db,raw,true,updated.status==='completed'):null;
 if(!initial&&updated.status!=='review')await recordBitrixReviewDecision(db,task,updated,reviewActor);
 await keepTaskApprovals(db,task,updated,changed,'bitrix',null);
 if(!initial&&updated.status==='review')await recordBitrixReviewDecision(db,task,updated);
 if(next.status==='completed'||task.assignee_id!==next.assignee_id)await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[task.id]);
 const {event,refreshTaskFindings,notifyTaskAssignment}=await import('./service.js');
 await event(db,task.id,actorId,'bitrix_change','Обновлены поля из Битрикс24',{before:task,after:updated,fields:changed,source:'bitrix',silent:initial});
 if(!initial&&updated.status==='active'&&task.assignee_id!==updated.assignee_id)await notifyTaskAssignment(db,updated,actorId,'Вам назначили задачу');
 const actor=(await db.query('SELECT * FROM users WHERE id=$1',[next.creator_id])).rows[0];await refreshTaskFindings(db,updated,actor);
}
export async function activateLiveTask(request:BitrixRequest,id:string,acceptBitrix=false){
 const cfg=await config(),link=(await pool.query('SELECT * FROM bitrix_task_links WHERE task_id=$1',[id])).rows[0];assert(link,404,'Сначала свяжите локальную задачу с ID Битрикс24.');
 assert(!cfg.sync_linked_tasks,409,'Обмен для связанных задач уже настроен централизованно.');
 assert(!link.live_enabled,409,'Задача уже включена в пилот. Повторная активация не сбрасывает очередь.');
 const raw=await readLiveTask(request,String(link.external_id)),remote=await remoteValues(raw,cfg);
 assert(remote.bitrix_task_control===true,409,'Для пилота включите контроль после завершения задачи в Битрикс24.');
 return transaction(async db=>{
  await lockDelegationChain(db,id);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  const members=(await db.query('SELECT user_id FROM bitrix_pilot_members WHERE user_id=ANY($1)',[[remote.assignee_id,remote.creator_id]])).rows;
  assert(new Set(members.map(p=>p.user_id)).size===new Set([remote.assignee_id,remote.creator_id]).size,409,'Исполнитель и постановщик должны быть в подтверждённом составе пилота.');
  const differences:string[]=[...changeFields,'creator_id' as const].filter(k=>!same(localValues(task)[k],remote[k]));
  const owner=(await db.query('SELECT branch_id FROM users WHERE id=$1',[remote.assignee_id])).rows[0];
  if(remote.assignee_id!==task.assignee_id&&owner.branch_id!==task.branch_id)differences.push('branch_id');
  if(differences.length&&!acceptBitrix)return {activated:false,differences};
  assert(!(await db.query("SELECT 1 FROM approvals WHERE task_id=$1 AND state='pending'",[id])).rowCount,409,'Перед активацией завершите текущие локальные согласования.');
  if(differences.length)await applyInbound(db,task,remote,raw,true);
  else if(task.bitrix_task_control!==remote.bitrix_task_control){
   await db.query('UPDATE tasks SET bitrix_task_control=$2 WHERE id=$1',[id,remote.bitrix_task_control]);
   await db.query("UPDATE mock_provider_tasks SET snapshot=jsonb_set(snapshot,'{bitrix_task_control}',to_jsonb($2::boolean)) WHERE id=$1",[id,remote.bitrix_task_control]);
  }
  const result=await db.query('UPDATE bitrix_task_links SET live_enabled=true,live_baseline=$2,checked_at=now(),conflict=NULL WHERE task_id=$1 AND NOT live_enabled',[id,JSON.stringify(remote)]);assert(result.rowCount,409,'Задача уже активирована другим процессом.');
  return {activated:true,differences};
 });
}
export async function deactivateLiveTask(id:string){return transaction(async db=>{
 await lockDelegationChain(db,id);
 assert(!(await db.query('SELECT enabled FROM bitrix_live_config WHERE id=1')).rows[0].enabled,409,'Сначала приостановите пилот.');
 assert(!(await db.query("SELECT 1 FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled')",[id])).rowCount,409,'Сначала завершите или сверьте очередь задачи.');
 const result=await db.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1 AND live_enabled',[id]);assert(result.rowCount,404,'Активная связь не найдена.');return {deactivated:true};
});}
export async function enqueueBitrixOperation(db:Db,eventId:string,taskId:string,kind:string,message:string,data:Record<string,unknown>,actorId:string|null){
 const supported=['created','task_edited','review_submitted','review_returned','result_recorded','review_withdrawn','task_reopened','task_completed','deadline_changed','action_undone','comment','explanation','approval_requested','approval_rejected','approval_later','approval_clarification_requested','approval_clarification_answered','step_approved'];
 const content=contentKinds.includes(kind);
 if(!content&&!supported.includes(kind))return;
 if((kind==='comment_edited'||kind==='comment_deleted')&&!data.originEventId)return;
 if(kind==='task_reopened'&&(data.before as Task|undefined)?.status==='canceled'){
  const prior=(await db.query(`SELECT 1 FROM bitrix_task_links WHERE task_id=$1 UNION ALL SELECT 1 FROM bitrix_operations
   WHERE task_id=$1 AND payload->>'kind'='created' AND state<>'canceled' LIMIT 1`,[taskId])).rowCount;
  if(prior)return;
  kind='created';
 }
 const linked=(await db.query<Config>(`SELECT c.* FROM bitrix_live_config c
  LEFT JOIN bitrix_task_links l ON l.task_id=$1 WHERE c.id=1 AND
  (l.live_enabled OR c.sync_linked_tasks AND (l.task_id IS NOT NULL OR
   $2='created' AND $1 ~ '^L-[0-9a-f]{8}$' OR EXISTS(SELECT 1 FROM bitrix_operations o
    WHERE o.task_id=$1 AND o.payload->>'kind'='created' AND o.state<>'canceled')))
  AND ($2<>'created' OR c.sync_linked_tasks AND l.task_id IS NULL AND $1 ~ '^L-[0-9a-f]{8}$'
   AND NOT EXISTS(SELECT 1 FROM partner_tasks pt WHERE pt.task_id=$1))`,[taskId,kind])).rows[0];
 if(!linked)return;
 if(content&&!linked.sync_linked_tasks)return;
 const after=data.after as Task|undefined;
 const before=data.before as Task|undefined;
 const native=linked.sync_linked_tasks&&!!resultText(kind,data);
 if(!native&&(kind==='approval_requested'&&data.direct===true||kind==='review_submitted'&&after&&(data.localReview||!canSendReviewToBitrix(after))))return;
 if(linked.sync_linked_tasks&&!content&&!native&&!['created','comment'].includes(kind)&&(!before||!after||!writeFields(before,after,linked,data.localReview===true).length))return;
 if(after&&!linked.sync_linked_tasks){const people=(await db.query('SELECT user_id FROM bitrix_pilot_members WHERE user_id=ANY($1)',[[after.assignee_id,after.creator_id]])).rows;assert(new Set(people.map(p=>p.user_id)).size===new Set([after.assignee_id,after.creator_id]).size,409,'Для связанной задачи выбирайте исполнителя и постановщика из участников пилота.');}
 await db.query('INSERT INTO bitrix_operations(event_id,task_id,payload) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[eventId,taskId,JSON.stringify({kind,message,data,actorId})]);
}
export function writeFields(before:Task,after:Task,cfg:Pick<Config,'sync_linked_tasks'|'price_field'>,localReview=false){
 const old=localValues(before),next=localValues(after);
 const settings:(keyof Values)[]=after.acceptance_required!=null&&after.acceptance_required!==before.acceptance_required?['bitrix_task_control']:[];
 if(after.result_required!=null&&old.result_required!==next.result_required)settings.push('result_required');
 if(cfg.sync_linked_tasks&&old.creator_id!==next.creator_id)settings.push('creator_id');
 return [...changeFields,...settings].filter(key=>!same(old[key],next[key])&&
  (key!=='status'||after.status!=='review'||!localReview&&canSendReviewToBitrix(after))&&(!cfg.sync_linked_tasks||
  (key!=='price'||!!cfg.price_field)));
}
type QueueOperation={state:string;phase:string|null;attempts:number;payload:{kind:string;data?:{before?:Task;after?:Task}}};
const commentPhases=['tasks.task.chat.message.send','task.commentitem.add'];
const nativeResultPhase='tasks.task.result.add';
const verifyPhases=[...commentPhases,nativeResultPhase];
function recoverableFieldWrite(op:QueueOperation|undefined,cfg:Config){
 return cfg.sync_linked_tasks&&op?.state==='uncertain'&&op.attempts<8&&(
  contentKinds.includes(op.payload.kind)||attachmentPhases.includes(op.phase??'')||!!op.payload.data?.before&&!!op.payload.data.after&&
  op.payload.kind!=='created'&&!verifyPhases.includes(op.phase??''));
}

function matchesPortalValue(field:keyof Values,observed:Values,expected:Values){
 if(same(observed[field],expected[field]))return true;
 // Bitrix can drop seconds when persisting a deadline supplied by REST.
 if(field==='deadline'&&observed.deadline&&expected.deadline){
  return Date.parse(observed.deadline)===Math.floor(Date.parse(expected.deadline)/60_000)*60_000;
 }
 // The configured price field can store whole roubles even when REST accepts decimals.
 return field==='price'&&expected.price!==null&&observed.price===Math.round(expected.price);
}
function independentDeadline(head:QueueOperation|null,next:QueueOperation|null,cfg:Config):Task|null{
 if(!cfg.sync_linked_tasks||!head||!next||!['uncertain','blocked'].includes(head.state)||next.payload.kind!=='deadline_changed')return null;
 const {before,after}=next.payload.data??{};
 if(!before||!after||!equal(writeFields(before,after,cfg),['deadline'])||
  before.creator_id!==after.creator_id||before.assignee_id!==after.assignee_id||before.status!==after.status)return null;
 if(head.payload.kind==='comment'||head.payload.kind==='approval_requested'&&head.phase===nativeResultPhase)return before;
 const earlier=head.payload.data;
 if(head.payload.kind==='task_edited'&&earlier?.before&&earlier.after&&
  earlier.before.creator_id===earlier.after.creator_id&&earlier.before.assignee_id===earlier.after.assignee_id&&
  earlier.before.status===earlier.after.status&&
  writeFields(earlier.before,earlier.after,cfg).every(field=>field==='title'||field==='description'||field==='price'))return before;
 return null;
}
export function canRestoreLinkedFields(before:Task,after:Task,cfg:Config){
 // These are portal fields we can restore and verify with the existing outbound worker.
 const restore=writeFields(after,before,cfg);
 return cfg.sync_linked_tasks&&restore.length===writeFields(before,after,cfg).length&&restore.length>0&&
  (!restore.includes('price')||taskPrice(before)!==null)&&
  (!restore.includes('status')||before.status==='active');
}
async function outboundFields(before:Task,after:Task,raw:Record<string,unknown>,cfg:Config,recovering=false,portalWasOnReview=false,keepReviewLocal=false){
 const remote=await remoteValues(raw,cfg,before),old=localValues(before),next=localValues(after),changed=writeFields(before,after,cfg,keepReviewLocal);
 const sharedReview=portalWasOnReview&&canSendReviewToBitrix(before);
 const localReview=!sharedReview&&old.status==='review'&&remote.status==='active'&&(cfg.sync_linked_tasks||requiresTaskReview(before));
 const confirmedClosed=remote.status==='completed'&&old.status!=='completed'&&next.status!=='completed';
 if(sharedReview&&!confirmedClosed&&old.status==='review'&&changed.includes('status'))
  assert(remote.status===old.status||remote.status===next.status,409,'В Битрикс24 уже принято другое решение по приёмке. Сверьте задачу.');
 const resultUnavailable=changed.includes('result_required')&&remote.result_required===null;
 const conflicts=changed.filter(k=>!(cfg.sync_linked_tasks&&k==='deadline'?matchesPortalValue(k,remote,old):same(remote[k],old[k]))&&
  !(cfg.sync_linked_tasks?matchesPortalValue(k,remote,next):same(remote[k],next[k]))&&
  !(k==='status'&&(localReview||confirmedClosed)||k==='result_required'&&resultUnavailable));
 assert(cfg.sync_linked_tasks||!conflicts.length,409,'Одновременно изменены поля: '+conflicts.join(', '));
 assert(cfg.sync_linked_tasks||next.creator_id===old.creator_id,409,'Для смены постановщика включите двусторонний обмен.');
 const roleChanged=remote.creator_id!==old.creator_id&&(!changed.includes('creator_id')||remote.creator_id!==next.creator_id)||remote.assignee_id!==old.assignee_id&&
  (!changed.includes('assignee_id')||remote.assignee_id!==next.assignee_id);
 assert(cfg.sync_linked_tasks||remote.creator_id===old.creator_id,409,'Постановщик изменился в Битрикс24. Сначала сверьте права.');
 // A possibly delivered edit must not replace a third value found during recovery.
 const controlOff=next.status==='review'&&remote.status==='active'&&remote.bitrix_task_control!==true;
 const retained=changed.filter(key=>key==='status'&&(controlOff||confirmedClosed)||key==='result_required'&&resultUnavailable||cfg.sync_linked_tasks&&(roleChanged||conflicts.includes(key)&&
  (recovering||key==='assignee_id'||key==='creator_id'||key==='status'||key==='bitrix_task_control'||key==='result_required')));
 const replay=changed.filter(key=>!retained.includes(key));
 const fields:Record<string,unknown>={};
 for(const key of replay){
  if(key==='status'||same(remote[key],next[key])||
   (recovering||cfg.sync_linked_tasks&&key==='deadline')&&matchesPortalValue(key,remote,next))continue;
  if(key==='assignee_id'||key==='creator_id'){
   const externalId=(await bitrixUserIds([next[key]])).get(next[key]);
   assert(externalId,409,key==='creator_id'?'Новый постановщик не сопоставлен с Битрикс24.':'Новый исполнитель не сопоставлен с Битрикс24.');
   assert(!(await excludedBitrixIds([externalId])).size,409,excludedBitrixStaff);
   const field=key==='creator_id'?'CREATED_BY':'RESPONSIBLE_ID';
   if(externalId!==bitrixId(fieldValue(raw,field)))fields[field]=externalId;
  }else if(key==='bitrix_task_control')fields.TASK_CONTROL=next.bitrix_task_control?'Y':'N';
  else if(key==='result_required')fields.SE_PARAMETER=[{CODE:3,VALUE:next.result_required?'Y':'N'}];
  else if(key==='price'){
   assert(cfg.price_field&&next.price!==null,409,'Цена обязательна.');const type=(await pool.query('SELECT description FROM bitrix_field_catalog WHERE code=$1',[cfg.price_field])).rows[0]?.description.type;
   fields[cfg.price_field]=type==='money'?`${next.price}|RUB`:next.price;
  }else if(key==='description'&&/^L-[0-9a-f]{8}$/.test(after.id)&&cfg.sync_linked_tasks){
   fields.DESCRIPTION=withRuspetTaskReference(next.description,after.id);
  }else fields[key.toUpperCase()]=next[key];
 }
 return {fields,next,replay,retained,roleChanged,controlOff,resultUnavailable,rebased:replay.filter(key=>conflicts.includes(key))};
}
async function changeStatus(request:BitrixRequest,externalId:string,raw:Record<string,unknown>,desired:Task['status'],write:(method:Parameters<BitrixRequest>[0],body:object)=>Promise<unknown>,directOnly=false){
 let status=String(fieldValue(raw,'STATUS'));
 if(desired==='active'){
  if(status==='4')await write('tasks.task.disapprove',{taskId:externalId});
  else if(status==='5')await write('tasks.task.renew',{taskId:externalId});
 }else if(desired==='review'&&status!=='4'){
  assert(status!=='5'&&readTaskControl(raw)===true,409,'Сдача на приёмку требует активной задачи с включённым контролем в Битрикс24.');
  await write('tasks.task.complete',{taskId:externalId});
 }else if(desired==='completed'&&status!=='5'){
  const directError='Битрикс24 требует приёмку. Проверьте флаг и завершите задачу через постановщика.';
  if(directOnly)assert(readTaskControl(raw)===false&&status!=='4',409,directError);
  if(status!=='4'){await write('tasks.task.complete',{taskId:externalId});raw=await readLiveTask(request,externalId);status=String(fieldValue(raw,'STATUS'));}
  if(status==='4'){assert(!directOnly,409,directError);await write('tasks.task.approve',{taskId:externalId});}
 }
}
function operationComment(op:any,actorName:string){
 const data=op.payload.data||{},parts=[op.payload.message];
 const labels={body:'Комментарий',comment:'Решение / замечание',reason:'Причина',progress:'Сделано',plan:'План',answer:'Ответ',question:'Уточнение',newDeadline:'Новый срок'};
 for(const [key,label] of Object.entries(labels))if(typeof data[key]==='string'&&data[key].trim())parts.push(label+': '+data[key]);
 return `РУСПЭТ · ${actorName}\n${parts.join('\n')}\n[ruspet:${op.event_id}]`;
}
function resultText(kind:string,data:Record<string,unknown>,actorName='Система'){
 const note=typeof data.comment==='string'?data.comment.trim():'';
 const files=Array.isArray(data.files)?data.files as {id:string;name:string}[]:[];
 if(kind==='approval_requested'&&typeof data.newDeadline==='string'){
  const stamp=(value:unknown)=>typeof value==='string'&&Number.isFinite(Date.parse(value))?businessDay(value).split('-').reverse().join(' '):'Без срока';
  return ['Кто запросил: '+actorName,'Текущий крайний срок: '+stamp(data.oldDeadline),
   'Предложенный крайний срок: '+stamp(data.newDeadline),'Комментарий:',typeof data.reason==='string'?data.reason.trim():''].join('\n');
 }
 if(kind==='review_returned'&&note){
  const at=typeof data.returnedAt==='string'?new Date(data.returnedAt):new Date((data.after as Task).updated_at);
  const stamp=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'}).format(at);
  return [actorName+' · '+stamp,note].join('\n');
 }
 if((kind==='review_submitted'||kind==='task_completed'||kind==='result_recorded')&&(note||files.length)){
  const label=kind==='review_submitted'?'Сдан результат':kind==='result_recorded'?'Промежуточный результат':'Комментарий при завершении';
  const origin=process.env.PUBLIC_ORIGIN;
  const safeOrigin=origin&&/^https:\/\/[a-z\d.-]+(?::\d+)?$/i.test(origin)?origin:null;
  const links=files.map(file=>safeOrigin?safeOrigin+'/api/tasks/'+encodeURIComponent(String((data.after as Task).id))+'/result-files/'+file.id+' · '+file.name:file.name);
  return ['РУСПЭТ · '+actorName,label,note,...links].filter(Boolean).join('\n');
 }
 return null;
}

type ResultReceipt={text:string;previousIds:string[]};
function normalizedResultText(text:string){return text.replace(/\r\n/g,'\n').trim();}
async function readPublishedResults(request:BitrixRequest,externalId:string){
 const evidence=await request<{id:unknown;taskId:unknown;text?:string}[]>('tasks.task.result.list',{taskId:externalId});
 if(!Array.isArray(evidence))throw new BitrixError('Битрикс24 не вернул список результатов.');
 return evidence.map(item=>{
  const id=bitrixId(item?.id);
  if(!id||bitrixId(item?.taskId)!==externalId||typeof item.text!=='string')throw new BitrixError('Битрикс24 вернул неполные данные результата.');
  return {id,text:normalizedResultText(item.text)};
 });
}
async function findPublishedResult(request:BitrixRequest,externalId:string,eventId:string,receipt:ResultReceipt|null){
 const evidence=await readPublishedResults(request,externalId);
 const previousIds=new Set(receipt?.previousIds);
 // Operations queued before receipts were introduced may already have reached the portal.
 const matches=evidence.filter(item=>receipt?
  !previousIds.has(item.id)&&item.text===normalizedResultText(receipt.text):
  item.text.includes('[ruspet:'+eventId+']'));
 assert(matches.length===1,409,'Битрикс24 пока не подтвердил запись результата. Проверьте раздел «Результаты».');
 return matches[0].id;
}
export async function tickLiveSync(request:BitrixRequest,options:{taskIds?:string[];poll?:boolean}={}){
 const lock=await pool.connect();let acquired=false;
 try{
  acquired=(await lock.query('SELECT pg_try_advisory_lock(431025) ok')).rows[0].ok;if(!acquired)return {sent:0,paused:true};
  const cfg=await config();if(!cfg.enabled||process.env.BITRIX_WRITE_ENABLED!=='true')return {sent:0,paused:true};
  // A previous process may have died after the portal accepted a request.
  await pool.query(`UPDATE bitrix_operations SET
   state=CASE WHEN payload->>'kind'='created' AND (created_external_id IS NOT NULL OR phase='reading')
    OR $1 AND phase='reading' AND (payload->>'kind' IN ('approval_requested','review_submitted','task_completed')
     OR payload->>'kind'=ANY($3) AND result_receipt IS NULL)
    THEN 'failed' ELSE 'uncertain' END,
   retry_at=CASE WHEN payload->>'kind'='created' OR $1 AND (phase=ANY($2)
    OR phase='reading' AND payload->>'kind' IN ('approval_requested','review_submitted','task_completed')
    OR payload->>'kind'=ANY($3)) THEN now() ELSE NULL END,
  error='Обработчик прерван. Требуется сверка с Битрикс24.' WHERE state='processing'`,[cfg.sync_linked_tasks,[...verifyPhases,...attachmentPhases],contentKinds]);
  const verification=(await pool.query<{event_id:string}>(`SELECT event_id FROM bitrix_operations
   WHERE state='uncertain' AND verification_requested_at IS NOT NULL AND ($1::text[] IS NULL OR task_id=ANY($1))
   ORDER BY verification_requested_at,event_id LIMIT 1`,[options.taskIds??null])).rows[0];
  if(verification){
   try{await recoverOperation(request,verification.event_id,'verify');}
   catch(error){
    const reason=error instanceof Error&&'status' in error&&error.status===409?error.message:
     'Не удалось подтвердить результат в Битрикс24. Можно запросить сверку повторно.';
    await pool.query("UPDATE bitrix_operations SET error=$2 WHERE event_id=$1 AND state='uncertain'",[verification.event_id,reason]);
   }finally{
    await pool.query('UPDATE bitrix_operations SET verification_requested_at=NULL WHERE event_id=$1',[verification.event_id]);
   }
  }
  let sent=cfg.sync_linked_tasks?await tickBitrixCreations(request,cfg,options.taskIds):0;
  const capture=(await pool.query('SELECT enabled,verified_at FROM bitrix_event_capture WHERE id=1')).rows[0];
  const poll=!cfg.sync_linked_tasks&&(options.poll??!(capture?.enabled&&capture.verified_at));
  const links=(await pool.query(`SELECT l.* FROM bitrix_task_links l LEFT JOIN LATERAL
   (SELECT state,retry_at FROM bitrix_operations WHERE task_id=l.task_id AND state NOT IN ('sent','canceled') ORDER BY sequence LIMIT 1) q ON true
   WHERE (l.live_enabled OR $3 AND q.state IS NOT NULL)
   AND ($1::boolean OR l.task_id=ANY($2::text[]) OR q.state IN ('pending','failed','processing','uncertain','blocked')) ORDER BY coalesce(q.state IN ('pending','failed') AND (q.retry_at IS NULL OR q.retry_at<=now()),false) DESC,l.live_polled_at NULLS FIRST,l.task_id LIMIT 20`,[poll,options.taskIds||[],cfg.sync_linked_tasks])).rows;
  for(const link of links){
   const id=link.task_id,externalId=String(link.external_id);
   await pool.query('UPDATE bitrix_task_links SET live_polled_at=now() WHERE task_id=$1',[id]);
   const op=await transaction(async db=>{
    await lockDelegationChain(db,id);
    const [head,next]=(await db.query("SELECT * FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled') ORDER BY sequence LIMIT 2 FOR UPDATE",[id])).rows;
    const recoverHead=recoverableFieldWrite(head,cfg)&&(!head.retry_at||Date.parse(head.retry_at)<=Date.now());
    const independent=recoverHead?null:independentDeadline(head,next,cfg);
    const candidate=independent?next:head;
    if(!candidate)return null;
    if(cfg.sync_linked_tasks&&candidate.state==='uncertain'&&verifyPhases.includes(candidate.phase)&&
     candidate.retry_at&&Date.parse(candidate.retry_at)<=Date.now())return {...candidate,verifyComment:true};
    const recovering=recoverableFieldWrite(candidate,cfg);
    if(!recovering&&!['pending','failed'].includes(candidate.state)||candidate.retry_at&&Date.parse(candidate.retry_at)>Date.now())return {...candidate,skip:true};
    if(independent){
     const current=(await db.query('SELECT creator_id,assignee_id,status FROM tasks WHERE id=$1',[id])).rows[0];
     if(!current||current.creator_id!==independent.creator_id||current.assignee_id!==independent.assignee_id||
      current.status!==independent.status)return {...candidate,skip:true};
    }
    await db.query("UPDATE bitrix_operations SET state='processing',phase='reading',attempts=attempts+1 WHERE event_id=$1",[candidate.event_id]);
    return {...candidate,independent,recovering};
   });
   if(op?.skip||cfg.sync_linked_tasks&&!op)continue;
   if(op?.verifyComment){
    try{await recoverOperation(request,op.event_id,'verify');sent++;}
    catch{
     await pool.query("UPDATE bitrix_operations SET retry_at=now()+interval '30 minutes' WHERE event_id=$1 AND state='uncertain'",[op.event_id]);
    }
    continue;
   }
   let writing=false;
   try{
    const data=op?.payload.data||{},before=data.before as Task|undefined,after=data.after as Task|undefined;
    const changesResult=!!before&&!!after&&writeFields(before,after,cfg).includes('result_required');
    const fetchCurrent=async()=>{
     const task=await readLiveTask(request,externalId);
     if(!changesResult||readResultRequired(task)!==null)return task;
     const required=await fetchResultRequired(request,externalId);
     return required===null?task:{...task,taskRequireResult:required};
    };
    let raw=await fetchCurrent(),remote=await remoteValues(raw,cfg,before);
    if(!op){
     await transaction(async db=>{
      await lockDelegationChain(db,id);
      const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
      if((await db.query("SELECT 1 FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled')",[id])).rowCount)return;
      const pendingLocalReview=task.status==='review'&&link.live_baseline?.status==='active';
      const changed=changeFields.filter(k=>!(k==='status'&&pendingLocalReview)&&!same(localValues(task)[k],link.live_baseline?.[k]));assert(!changed.length,409,'Локальные поля изменены вне подтверждённой очереди: '+changed.join(', '));
      const currentRemote=await retainOwnerTaskParties(remote,task,db);
      assert(task.creator_id===currentRemote.creator_id,409,'Постановщик изменился в Битрикс24. Требуется сверка прав.');
      await applyInbound(db,task,currentRemote,raw,false,link.live_baseline);await db.query('UPDATE bitrix_task_links SET live_baseline=$2,checked_at=now(),conflict=NULL WHERE task_id=$1',[id,JSON.stringify(currentRemote)]);
     });continue;
    }
    const write=async(method:Parameters<BitrixRequest>[0],body:object)=>{
     if(!(await pool.query('SELECT enabled FROM bitrix_live_config WHERE id=1')).rows[0].enabled)throw new BitrixError('Запись приостановлена администратором.');
     await pool.query('UPDATE bitrix_operations SET phase=$2 WHERE event_id=$1',[op.event_id,method]);writing=true;
     return request(method,body,undefined,{operationId:op.event_id});
    };
    if(op.payload.kind==='bitrix_checklist_change'||op.payload.kind==='bitrix_members_change'){
     const parties=data.partyIds;
     assert(parties&&bitrixId(fieldValue(raw,'CREATED_BY'))===parties.creator&&bitrixId(fieldValue(raw,'RESPONSIBLE_ID'))===parties.assignee&&remote.status==='active',
      409,'В Битриксе изменились участники или статус. Сначала обновите карточку.');
     if(op.payload.kind==='bitrix_checklist_change'){
      const items=await syncBitrixChecklistChange(request,externalId,op,bitrixChecklistChange.parse(data.input),write);
      await transaction(db=>markBitrixContentSent(db,request,op,externalId,'checklist',items));
     }else{
      await syncBitrixMembers(request,externalId,data.membersBefore,data.membersAfter,raw,write,fetchCurrent);
      await transaction(db=>markBitrixContentSent(db,request,op,externalId,'members'));
     }
     sent++;continue;
    }
    if(op.payload.kind==='comment_edited'||op.payload.kind==='comment_deleted'){
     const chatId=bitrixId(fieldValue(raw,'CHAT_ID'));
     await syncBitrixCommentChange(request,id,externalId,chatId,data,write);
     await transaction(db=>markBitrixContentSent(db,request,op,externalId,'discussion'));
     sent++;continue;
    }
    const nativeText=cfg.sync_linked_tasks?resultText(op.payload.kind,data):null;
    const publishResult=async()=>{
     if(!nativeText||op.result_external_id)return;
     await publishResultAttachments(request,id,externalId,data.files,write,fetchCurrent);
     const actor=(await pool.query('SELECT name FROM users WHERE id=$1',[op.payload.actorId])).rows[0];
     const text=resultText(op.payload.kind,data,actor?.name||'Система')!;
     const previous=await readPublishedResults(request,externalId);
     const receipt:ResultReceipt={text,previousIds:previous.map(item=>item.id)};
     await pool.query('UPDATE bitrix_operations SET result_receipt=$2 WHERE event_id=$1',[op.event_id,receipt]);
     const ack=await write(nativeResultPhase,{fields:{taskId:Number(externalId),text}}) as {item?:{id:unknown;taskId:unknown}};
     const resultId=bitrixId(ack?.item?.id);
     if(!resultId||bitrixId(ack?.item?.taskId)!==externalId)
      throw new BitrixError('Битрикс24 не подтвердил номер результата.','uncertain');
     await pool.query('UPDATE bitrix_operations SET result_external_id=$2 WHERE event_id=$1',[op.event_id,resultId]);
    };
    let retained:(keyof Values)[]=[],rebased:(keyof Values)[]=[],roleChanged=false,controlOff=false,resultUnavailable=false;
    if(after){
     assert(before,409,'У операции нет исходного состояния для безопасной сверки.');
     if(op.independent)assert(remote.assignee_id===op.independent.assignee_id&&remote.status===op.independent.status,409,
      'Исполнитель или статус изменились в Битрикс24. Сначала сверьте задачу.');
     const portalWasOnReview=(cfg.sync_linked_tasks?link.baseline?.inbound?.status:link.live_baseline?.status)==='review';
     const plan=await outboundFields(before,after,raw,cfg,op.recovering,portalWasOnReview,data.localReview===true);
     ({retained,rebased,roleChanged,controlOff,resultUnavailable}=plan);
     if(plan.replay.includes('status')&&after.status==='completed'&&before.status==='active'&&
       bitrixAllowsDirectCompletion(before)&&remote.status!=='completed')
      assert(readTaskControl(raw)===false&&remote.status!=='review',409,'Битрикс24 требует приёмку. Проверьте флаг и завершите задачу через постановщика.');
     if(nativeText){
      assert(!roleChanged,409,'Участники задачи изменились в Битрикс24. Сначала сверьте задачу.');
      await publishResult();
     }
     if(Object.keys(plan.fields).length)await write('tasks.task.update',{taskId:externalId,fields:plan.fields});
     if(plan.replay.includes('status'))await changeStatus(request,externalId,raw,after.status,write,
      before.status==='active'&&bitrixAllowsDirectCompletion(before));
     raw=await fetchCurrent();remote=await remoteValues(raw,cfg,after);
     assert(plan.replay.every(k=>cfg.sync_linked_tasks?matchesPortalValue(k,remote,plan.next):same(remote[k],plan.next[k])),
      409,'Контрольное чтение не подтвердило изменения задачи.');
    }else if(nativeText)await publishResult();
    if(!cfg.sync_linked_tasks||op.payload.kind==='comment'){
     const actor=(await pool.query('SELECT name FROM users WHERE id=$1',[op.payload.actorId])).rows[0];
     const text=operationComment(op,actor?.name||'Система');
     const legacy=cfg.sync_linked_tasks?!bitrixId(fieldValue(raw,'CHAT_ID')):process.env.BITRIX_LEGACY_COMMENTS==='true';
     const ack=legacy?
      await write('task.commentitem.add',{TASKID:externalId,FIELDS:{POST_MESSAGE:text}}):
      await write('tasks.task.chat.message.send',{fields:{taskId:Number.isSafeInteger(Number(externalId))?Number(externalId):externalId,text}});
     assert(ack===true||bitrixId(ack)!==null||typeof ack==='object'&&ack!==null&&
      ((ack as Record<string,unknown>).result===true||bitrixId((ack as Record<string,unknown>).id)!==null),502,'Отправка комментария не подтверждена.');
     const commentId=typeof data.commentId==='string'?data.commentId:null;
     const externalComment=bitrixId(ack)??(ack&&typeof ack==='object'?bitrixId((ack as Record<string,unknown>).id):null);
     if(commentId&&externalComment&&cfg.sync_linked_tasks)await pool.query(`INSERT INTO bitrix_comment_links(comment_id,task_id,origin_event_id,external_id,chat_id)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,[commentId,id,op.event_id,externalComment,legacy?null:bitrixId(fieldValue(raw,'CHAT_ID'))]);
    }
    await transaction(async db=>{
     await lockDelegationChain(db,id);
     const current=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
     assert(cfg.sync_linked_tasks||current.creator_id===remote.creator_id,409,'Постановщик изменился во время отправки. Требуется сверка.');
     const discarded=retained.length>0&&after&&writeFields(before!,after,cfg).every(field=>retained.includes(field));
     await db.query("UPDATE bitrix_operations SET state=$2,phase=$3,error=NULL,finished_at=now(),retry_at=NULL WHERE event_id=$1",
      [op.event_id,discarded?'canceled':'sent',retained.length?'reconciled':'done']);
     if(retained.length||rebased.length)await db.query(`INSERT INTO task_events(id,task_id,kind,message,data)
      VALUES($1,$2,'bitrix_reconciled',$3,$4)`,[randomUUID(),id,
      controlOff?'Приёмка остаётся в РУСПЭТ. В Битрикс24 не подтверждён контроль после завершения.':
       resultUnavailable?'Битрикс24 не вернул признак обязательного результата. Другие изменения сверены.':
       roleChanged?'Участники изменились в Битрикс24. Применено состояние портала.':'Поля задачи сверены с Битрикс24',
      JSON.stringify({operationId:op.event_id,retained,rebased})]);
     if(cfg.sync_linked_tasks){
      await db.query(`UPDATE bitrix_task_links SET checked_at=now(),conflict=NULL,
       baseline=CASE WHEN $2 AND baseline->'inbound' IS NOT NULL
       THEN jsonb_set(jsonb_set(baseline,'{status}','"review"'),'{inbound,status}','"review"') ELSE baseline END WHERE task_id=$1`,
       [id,after?.status==='review'&&remote.status==='review'&&!retained.includes('status')]);
      if(op.payload.kind==='comment')await queueRefresh(db,request.portal!,'task_inbound_comments',externalId);
      else await queueRefresh(db,request.portal!,'task_inbound',externalId);
      if(nativeText)await queueRefresh(db,request.portal!,resultsResource,externalId);
     }else{
      if(!(await db.query("SELECT 1 FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled')",[id])).rowCount)await applyInbound(db,current,remote,raw,false,link.live_baseline);
      await db.query('UPDATE bitrix_task_links SET live_baseline=$2,checked_at=now(),conflict=NULL WHERE task_id=$1',[id,JSON.stringify(remote)]);
     }
     if(changesResult&&remote.result_required!==null){
      await db.query('UPDATE tasks SET bitrix_result_required=$2 WHERE id=$1',[id,remote.result_required]);
      if(request.portal)await queueRefresh(db,request.portal,resultSettingResource,externalId);
     }
     if(after)await db.query("UPDATE task_sync_queue SET state='sent',attempts=attempts+1,retry_at=NULL WHERE task_id=$1 AND task_version=$2 AND state IN ('pending','failed')",[id,after.version]);
    });sent++;
   }catch(error){
    const message=error instanceof BitrixError||error instanceof Error&&'status' in error?error.message:'Не удалось сверить задачу с Битрикс24.';
    if(op){
     const uncertain=writing&&(!(error instanceof BitrixError)||error.disposition==='uncertain')||
      !writing&&op.recovering&&error instanceof BitrixError&&(
       error.disposition==='uncertain'||attachmentPhases.includes(op.phase)||
       op.payload.kind==='bitrix_checklist_change'&&!!op.result_receipt);
     const denied=error instanceof BitrixError&&['ACCESS_DENIED','insufficient_scope','NO_AUTH_FOUND','ERROR_TASK_NOT_FOUND','ERROR_METHOD_NOT_FOUND','TASK_NOT_VISIBLE'].includes(error.code??'');
     const state=uncertain?'uncertain':denied||error instanceof Error&&'status' in error?'blocked':'failed';
     await pool.query('UPDATE bitrix_operations SET state=$2,error=$3,retry_at=$4,phase=coalesce($5,phase) WHERE event_id=$1',
      [op.event_id,state,message,new Date(Date.now()+Math.min(3600000,30000*2**Math.min(op.attempts,7))).toISOString(),
       uncertain&&!writing?op.phase:null]);
    }
    await pool.query('UPDATE bitrix_task_links SET conflict=$2,checked_at=now() WHERE task_id=$1',[id,message]);
   }
  }
  return {sent,paused:false};
 }finally{if(acquired)await lock.query('SELECT pg_advisory_unlock(431025)');lock.release();}
}

export async function retryBitrixOperation(id:string){
 const result=await pool.query(`UPDATE bitrix_operations SET state='pending',retry_at=NULL,error=NULL,verification_requested_at=NULL
  WHERE event_id=$1 AND state IN ('failed','blocked')`,[id]);
 if(!result.rowCount){
  const exists=await pool.query('SELECT 1 FROM bitrix_operations WHERE event_id=$1',[id]);
  assert(exists.rowCount,404,'Операция не найдена.');
  assert(false,409,'Операция уже изменилась или её исход неизвестен. Для неизвестного исхода запустите сверку.');
 }
 return {state:'pending'};
}

/** Retrying an uncertain comment is forbidden without positive portal evidence. */
export async function recoverOperation(request:BitrixRequest,id:string,mode:'retry'|'verify'){
 if(mode==='retry')return retryBitrixOperation(id);
 const op=(await pool.query('SELECT o.*,l.external_id FROM bitrix_operations o LEFT JOIN bitrix_task_links l USING(task_id) WHERE event_id=$1',[id])).rows[0];assert(op,404,'Операция не найдена.');
 assert(op.state==='uncertain',409,'Сверка требуется операции с неизвестным результатом.');
 const cfg=await config();
 if(op.payload.kind==='created')return verifyBitrixCreation(request,op,cfg);
 if(contentKinds.includes(op.payload.kind)||attachmentPhases.includes(op.phase)){
  await pool.query("UPDATE bitrix_operations SET retry_at=now(),attempts=least(attempts,7) WHERE event_id=$1 AND state='uncertain'",[id]);
  return {state:'pending'};
 }
 if(op.phase===nativeResultPhase){
  const resultId=op.result_external_id??await findPublishedResult(request,String(op.external_id),id,op.result_receipt);
  const result=await pool.query(`UPDATE bitrix_operations SET result_external_id=$2,state='pending',
   phase='reading',error=NULL,retry_at=NULL WHERE event_id=$1 AND state='uncertain'`,[id,resultId]);
  assert(result.rowCount,409,'Операция уже изменилась.');
  return {state:'pending'};
 }
 const before=op.payload.data.before as Task|undefined,after=op.payload.data.after as Task|undefined;
 const raw=await readLiveTask(request,String(op.external_id)),remote=await remoteValues(raw,cfg,after??before);
 if(op.phase!=='reading'&&after){
  const changed=writeFields(before!,after,cfg),expected=localValues(after);
  assert(changed.every(k=>cfg.sync_linked_tasks&&k==='deadline'?matchesPortalValue(k,remote,expected):same(remote[k],expected[k])),
   409,'Битрикс24 пока не подтверждает все поля операции. Сверьте её вручную.');
 }
 const commentPhase=['tasks.task.chat.message.send','task.commentitem.add'].includes(op.phase);
 if(commentPhase){
  const {syncActivity}=await import('./bitrix-sync.js');
  await syncActivity(request,op.task_id,undefined,{commentsOnly:true,legacyFallback:cfg.sync_linked_tasks});
  const found=(await pool.query("SELECT 1 FROM bitrix_task_activity WHERE task_id=$1 AND kind='comment' AND position($2 in body)>0",[op.task_id,`[ruspet:${op.event_id}]`])).rowCount;
  assert(found,409,'Комментарий с маркером операции не найден в загруженном обсуждении. Автоповтор запрещён. Проверьте чат и при необходимости загрузите старшие страницы.');
 }
 await transaction(async db=>{
  await lockDelegationChain(db,op.task_id);
  const result=await db.query("UPDATE bitrix_operations SET state=$2,error=NULL,retry_at=NULL,finished_at=CASE WHEN $2='sent' THEN now() ELSE NULL END WHERE event_id=$1 AND state='uncertain'",[id,commentPhase?'sent':'pending']);assert(result.rowCount,409,'Операция уже изменена.');
  if(commentPhase&&cfg.sync_linked_tasks)await queueRefresh(db,request.portal!,'task_inbound_comments',String(op.external_id));
  else if(commentPhase){
   const current=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[op.task_id])).rows[0];assert(current.creator_id===remote.creator_id,409,'Постановщик изменился. Требуется сверка.');
   if(!(await db.query("SELECT 1 FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled')",[op.task_id])).rowCount)await applyInbound(db,current,remote,raw);
   await db.query('UPDATE bitrix_task_links SET live_baseline=$2,conflict=NULL,checked_at=now() WHERE task_id=$1',[op.task_id,JSON.stringify(remote)]);if(after)await db.query("UPDATE task_sync_queue SET state='sent',attempts=attempts+1,retry_at=NULL WHERE task_id=$1 AND task_version=$2",[op.task_id,after.version]);
  }
 });
 return {state:commentPhase?'sent':'pending'};
}
