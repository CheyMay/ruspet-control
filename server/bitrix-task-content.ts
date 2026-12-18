import {isDeepStrictEqual as equal} from 'node:util';
import {z} from 'zod';
import type {BitrixChecklistItem,BitrixTaskMembers} from '../shared/bitrix-task-details.js';
import type {Task,User} from '../shared/types.js';
import {pool,transaction,type Db} from './db.js';
import {assert,canRequest,canSee} from './domain.js';
import {lockDelegationChain} from './delegation-lock.js';
import {bitrixUserIds,excludedBitrixIds} from './bitrix-people.js';
import {fieldValue} from './bitrix-fields.js';
import {bitrixId} from './bitrix-sync.js';
import {BitrixError,type BitrixMethod,type BitrixRequest} from './bitrix-rest.js';
import {normalizeBitrixChecklist,checklistResource,preferencesResource} from './bitrix-task-details.js';
import {queueRefresh} from './bitrix-events.js';
import {event} from './service.js';
import {canTransferTaskRole,newTaskAssignees} from './workflow.js';

const externalId=z.string().regex(/^[1-9]\d{0,17}$/);
const title=z.string().trim().min(1).max(300);
const checklistTarget=z.object({id:externalId,title,done:z.boolean()});
export const bitrixChecklistChange=z.discriminatedUnion('action',[
 z.object({action:z.literal('add'),title,parentId:externalId.nullable().optional()}),
 z.object({action:z.literal('update'),before:checklistTarget,title,done:z.boolean()}),
 z.object({action:z.literal('remove'),before:checklistTarget}),
]);
const localIds=z.array(z.string().min(1).max(100)).max(100);
const memberIds=z.array(externalId).max(250);
const externalMembers=z.object({auditors:memberIds,accomplices:memberIds});
export const bitrixMemberChange=z.object({
 before:externalMembers,editAuditors:localIds,editAccomplices:localIds,
});
export const contentKinds=['bitrix_checklist_change','bitrix_members_change','comment_edited','comment_deleted'];
const sortIds=(ids:string[])=>[...new Set(ids)].sort();
function externalIds(value:unknown){
 if(!Array.isArray(value))return null;
 const ids=value.map(item=>bitrixId(item&&typeof item==='object'?fieldValue(item,'ID'):item));
 return ids.every((id):id is string=>!!id)?sortIds(ids):null;
}
export const normalizeMembers=(members:BitrixTaskMembers)=>({auditors:sortIds(members.auditors),accomplices:sortIds(members.accomplices)});
export function readBitrixMembers(raw:Record<string,unknown>){
 const auditors=externalIds(fieldValue(raw,'AUDITORS'));
 const accomplices=externalIds(fieldValue(raw,'ACCOMPLICES'));
 return auditors&&accomplices?{auditors,accomplices}:null;
}

async function editableLinkedTask(db:Db,actor:User,id:string){
 await lockDelegationChain(db,id);
 const {rows:[task]}=await db.query<Task&{bitrix_id:string;sync_linked_tasks:boolean;raw:Record<string,unknown>|null}>(`SELECT t.*,l.external_id::text bitrix_id,c.sync_linked_tasks,s.raw
  FROM tasks t JOIN bitrix_task_links l ON l.task_id=t.id CROSS JOIN bitrix_live_config c
  LEFT JOIN bitrix_task_snapshots s ON s.external_id=l.external_id
  WHERE t.id=$1 AND c.id=1 FOR UPDATE OF t`,[id]);
 assert(task&&canSee(actor,task),404,'Связанная задача недоступна.');
 assert(task.sync_linked_tasks,409,'Для задачи должен быть включён двусторонний обмен.');
 assert(task.status==='active'&&canRequest(actor,task),403,'Изменения доступны участникам задачи в работе.');
 assert(!(await db.query(`SELECT 1 FROM bitrix_operations WHERE task_id=$1 AND payload->>'kind'=ANY($2)
  AND state NOT IN ('sent','canceled') LIMIT 1`,[id,contentKinds.slice(0,2)])).rowCount,409,'Предыдущее изменение ещё сверяется с Битриксом.');
 const parties=await bitrixUserIds([task.creator_id,task.assignee_id],db);
 const creator=parties.get(task.creator_id),assignee=parties.get(task.assignee_id);
 assert(creator&&assignee,409,'Нужно сопоставить постановщика и исполнителя с Битриксом.');
 return {task,partyIds:{creator,assignee}};
}

const sameItem=(item:BitrixChecklistItem|undefined,target:z.infer<typeof checklistTarget>)=>item?.title===target.title&&item.done===target.done;
export async function queueBitrixChecklistChange(actor:User,id:string,input:z.infer<typeof bitrixChecklistChange>){
 return transaction(async db=>{
  const {partyIds}=await editableLinkedTask(db,actor,id);
  const {rows:[snapshot]}=await db.query<{items:BitrixChecklistItem[]}>('SELECT items FROM bitrix_task_checklists WHERE task_id=$1',[id]);
  assert(snapshot,409,'Сначала загрузите чек-листы Битрикса.');
  if(input.action==='add'&&input.parentId)assert(snapshot.items.some(item=>item.id===input.parentId),409,'Чек-лист изменился. Обновите карточку.');
  if(input.action!=='add'){
   assert(sameItem(snapshot.items.find(item=>item.id===input.before.id),input.before),409,'Пункт изменился. Обновите карточку.');
   if(input.action==='remove')assert(!snapshot.items.some(item=>item.parentId===input.before.id),409,'Удалите вложенные пункты по одному.');
  }
  return {operationId:await event(db,id,actor.id,'bitrix_checklist_change','Запрошено изменение чек-листа Битрикса',{input,partyIds})};
 });
}

export async function queueBitrixMemberChange(actor:User,id:string,input:z.infer<typeof bitrixMemberChange>){
 return transaction(async db=>{
  const {task,partyIds}=await editableLinkedTask(db,actor,id);
  assert(canTransferTaskRole(actor,task),403,'Состав участников меняет постановщик или руководитель.');
  const before=normalizeMembers(input.before);
  const stored=readBitrixMembers(task.raw??{});
  assert(!stored||equal(stored,before),409,'Состав участников изменился. Обновите карточку.');
  const candidates=(await newTaskAssignees(actor,db)).filter(person=>person.id!==task.creator_id&&person.id!==task.assignee_id);
  const allowed=new Set(candidates.map(person=>person.id));
  assert([...input.editAuditors,...input.editAccomplices].every(id=>allowed.has(id)),400,'Выберите сотрудников из доступного списка.');
  const links=await bitrixUserIds(candidates.map(person=>person.id),db);
  const excluded=await excludedBitrixIds([...links.values()],db);
  const editable=new Set([...links.values()].filter(external=>!excluded.has(external)));
  const convert=(people:string[])=>people.map(id=>{
   const mapped=links.get(id);
   assert(mapped&&editable.has(mapped),400,'У выбранного сотрудника нет действующей привязки к Битриксу.');
   return mapped;
  });
  const after=normalizeMembers({
   auditors:[...before.auditors.filter(id=>!editable.has(id)),...convert(input.editAuditors)],
   accomplices:[...before.accomplices.filter(id=>!editable.has(id)),...convert(input.editAccomplices)],
  });
  return {operationId:equal(before,after)?null:await event(db,id,actor.id,'bitrix_members_change','Запрошено изменение участников Битрикса',
   {membersBefore:before,membersAfter:after,partyIds})};
 });
}

type Write=(method:BitrixMethod,body:object)=>Promise<unknown>;
const bits=(done:boolean)=>done?'Y':'N';
const readChecklist=async(request:BitrixRequest,id:string)=>normalizeBitrixChecklist(await request('task.checklistitem.getlist',
 {TASKID:id,ORDER:{SORT_INDEX:'ASC',ID:'ASC'}}),id);

export async function syncBitrixChecklistChange(request:BitrixRequest,external:string,operation:{event_id:string;state:string;result_receipt?:{ids?:string[]}|null},
 input:z.infer<typeof bitrixChecklistChange>,write:Write){
 let items=await readChecklist(request,external);
 if(input.action==='add'){
  if(input.parentId)assert(items.some(item=>item.id===input.parentId),409,'Чек-лист удалён в Битриксе.');
  const previous=operation.result_receipt?.ids??items.map(item=>item.id);
  const identify=(rows:BitrixChecklistItem[])=>rows.filter(item=>!previous.includes(item.id)&&item.title===input.title&&
   (!input.parentId||input.parentId===item.parentId)&&!item.done);
  const found=identify(items);
  if(operation.result_receipt&&found.length>1)throw new BitrixError('В Битриксе найдено несколько одинаковых новых пунктов. Нужна ручная сверка.','uncertain');
  if(found.length!==1){
   if(operation.state==='uncertain')throw new BitrixError('Битрикс пока не подтвердил создание пункта.','uncertain');
   await pool.query('UPDATE bitrix_operations SET result_receipt=$2 WHERE event_id=$1',[operation.event_id,{ids:previous}]);
   const returned=await write('task.checklistitem.add',{TASKID:external,FIELDS:{TITLE:input.title,...(input.parentId?{PARENT_ID:input.parentId}:{})}});
   const created=bitrixId(returned);
   items=await readChecklist(request,external);
   if(!(created?identify(items).some(item=>item.id===created):identify(items).length===1))
    throw new BitrixError('Битрикс не подтвердил создание пункта.','uncertain');
  }
 }else{
  const existing=items.find(item=>item.id===input.before.id);
  const desired=input.action==='update'?{id:input.before.id,title:input.title,done:input.done}:null;
  if(desired?!sameItem(existing,desired):!!existing){
   assert(sameItem(existing,input.before),409,'Битрикс уже изменил этот пункт. Обновите карточку.');
   if(desired)await write('task.checklistitem.update',{TASKID:external,ITEMID:desired.id,FIELDS:{TITLE:desired.title,IS_COMPLETE:bits(desired.done)}});
   else {
    assert(!items.some(item=>item.parentId===input.before.id),409,'В Битриксе есть вложенные пункты.');
    await write('task.checklistitem.delete',{TASKID:external,ITEMID:input.before.id});
   }
   items=await readChecklist(request,external);
   const saved=items.find(item=>item.id===input.before.id);
   assert(desired?sameItem(saved,desired):!saved,409,'Контрольное чтение не подтвердило изменение чек-листа.');
  }
 }
 return items;
}

export async function syncBitrixMembers(request:BitrixRequest,external:string,before:BitrixTaskMembers,after:BitrixTaskMembers,
 raw:Record<string,unknown>,write:Write,read:()=>Promise<Record<string,unknown>>){
 async function members(task:Record<string,unknown>){
  const known=readBitrixMembers(task);
  if(known)return known;
  const latest=await request<{task?:Record<string,unknown>}>('tasks.task.get',{
   id:external,select:['id','auditors.id','accomplices.id']
  },undefined,{rest3:true});
  assert(latest.task&&bitrixId(latest.task.id)===external,409,'Битрикс вернул участников другой задачи.');
  return readBitrixMembers(latest.task);
 }
 const actual=await members(raw);
 if(equal(actual,after))return;
 assert(actual&&equal(actual,before),409,'Битрикс уже изменил участников. Обновите карточку.');
 const fields:Record<string,string[]>={};
 if(!equal(actual.auditors,after.auditors))fields.AUDITORS=after.auditors;
 if(!equal(actual.accomplices,after.accomplices))fields.ACCOMPLICES=after.accomplices;
 await write('tasks.task.update',{taskId:external,fields});
 assert(equal(await members(await read()),after),409,'Битрикс не подтвердил изменение участников.');
}

export async function markBitrixContentSent(db:Db,request:BitrixRequest,operation:{event_id:string;task_id:string},external:string,
 content:'members'|'checklist'|'discussion',items?:BitrixChecklistItem[]){
 if(items)await db.query(`INSERT INTO bitrix_task_checklists(task_id,external_id,items) VALUES($1,$2,$3)
  ON CONFLICT(task_id) DO UPDATE SET external_id=excluded.external_id,items=excluded.items`,[operation.task_id,external,JSON.stringify(items)]);
 await db.query("UPDATE bitrix_operations SET state='sent',phase='done',error=NULL,finished_at=now(),retry_at=NULL WHERE event_id=$1",[operation.event_id]);
 await db.query('UPDATE bitrix_task_links SET checked_at=now(),conflict=NULL WHERE task_id=$1',[operation.task_id]);
 if(request.portal){
  const resource=content==='members'?preferencesResource:content==='checklist'?checklistResource:'task_inbound_comments';
  await queueRefresh(db,request.portal,resource,external);
 }
}
