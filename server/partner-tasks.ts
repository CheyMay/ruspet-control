import {approvalLetter} from '../shared/approval-policy.js';
import {createHash} from 'node:crypto';
import {z} from 'zod';
import type {Task,User} from '../shared/types.js';
import {transaction,type Db} from './db.js';
import {AppError,assert} from './domain.js';
import {taskInput} from './task-input.js';
import {addComment,answerClarification,changeOwnComment,decide,requestApproval} from './service.js';
import {createTask,editTask,reviewTask,transferTaskRole,acceptCreatorHandoff} from './workflow.js';
import {changeTaskLifecycle,lifecycleInput} from './task-lifecycle.js';
import {resultFileIds,uploadResultFile} from './task-result-files.js';
import {addChecklistItems,newChecklistItems,updateChecklistItem,checklistItemUpdate,removeChecklistItem} from './task-checklist.js';
import {saveTaskPlan,taskPlanInput} from './personal-calendar.js';
import {lockDelegationChain} from './delegation-lock.js';
import {hasTaskApprovalAccess} from './approval-access.js';

export const externalKey=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,149}$/);
export const partnerConfig=z.strictObject({
 id:externalKey, token:z.string().regex(/^[!-~]{32,256}$/),
 setup:z.literal(true).optional(), taskDirectory:z.literal(true).optional(),
 users:z.record(externalKey,z.string().trim().min(1).max(100))
}).refine(({users,setup,taskDirectory})=>setup||taskDirectory?!(setup&&taskDirectory)&&Object.keys(users).length===0:
 Object.keys(users).length>0&&new Set(Object.values(users)).size===Object.keys(users).length);
export type Partner=Pick<z.output<typeof partnerConfig>,'id'|'users'|'taskDirectory'>;

export class PartnerTaskConflict extends AppError {
 constructor(public code:'event_id_reused'|'task_already_linked'|'task_version_changed',message:string,public taskId?:string){
  super(409,message);
 }
}

const version=z.number().int().positive();
const text=z.string().trim().max(4000);
const staffKey=z.union([externalKey,z.number().int().positive().transform(String)]);
const editFields=taskInput.pick({title:true,description:true,assigneeId:true,price:true,important:true,customerRisk:true,
 priority:true,critical:true,customFields:true,acceptanceRequired:true,resultRequirementOverride:true,plannedStart:true,plannedEnd:true})
 .extend({assigneeId:staffKey}).strict();
const creation=editFields.extend({
 title:editFields.shape.title,description:editFields.shape.description.default(''),
 deadline:taskInput.shape.deadline.default(null),deadlineReason:taskInput.shape.deadlineReason,
 important:editFields.shape.important.default(null),customerRisk:editFields.shape.customerRisk.default(null),
 plannedStart:editFields.shape.plannedStart.default(null),plannedEnd:editFields.shape.plannedEnd.default(null),
 priceRequired:taskInput.shape.priceRequired,codeOptions:taskInput.shape.codeOptions,
 checklist:newChecklistItems.optional()
});
const base={eventId:externalKey,externalId:externalKey,actorId:staffKey};
const change={...base,expectedVersion:version};
const approval={...change,approvalId:z.uuid(),expectedRevision:version};
const eventSchema=z.discriminatedUnion('type',[
 z.strictObject({...base,type:z.literal('task.created'),task:creation}),
 z.strictObject({...change,type:z.literal('task.updated'),patch:editFields.partial().refine(value=>Object.keys(value).length>0)}),
 z.strictObject({...change,type:z.literal('task.transferred'),role:z.enum(['creator','assignee']),personId:staffKey}),
 z.strictObject({...change,type:z.literal('creator.accepted')}),
 z.strictObject({...change,type:z.literal('task.planned'),plan:taskPlanInput.strict()}),
 z.strictObject({...change,type:z.literal('deadline.requested'),deadline:z.iso.datetime({offset:true}),reason:text.default('')}),
 z.strictObject({...change,type:z.literal('task.review'),action:z.enum(['record','submit','complete','accept','return']),
  comment:text.default(''),fileIds:resultFileIds.default([]),currentApproval:z.strictObject({id:z.uuid(),revision:version,step:z.number().int().nonnegative()}).optional()}),
 z.strictObject({...change,type:z.literal('task.lifecycle'),action:lifecycleInput.shape.action,reason:lifecycleInput.shape.reason}),
 z.strictObject({...base,type:z.literal('chat.message'),body:text.min(1),approvalId:z.uuid().optional()}),
 z.strictObject({...base,type:z.literal('chat.edited'),commentId:z.uuid(),revision:version,body:text.min(1).nullable()}),
 z.strictObject({...approval,type:z.literal('approval.decision'),expectedStep:z.number().int().nonnegative(),
  decision:z.enum(['approve','reject','later','clarify']),comment:text.default(''),approvedDeadline:z.iso.datetime({offset:true}).optional()}),
 z.strictObject({...approval,type:z.literal('approval.answer'),answer:text.min(5)}),
 z.strictObject({...change,type:z.literal('checklist.added'),items:newChecklistItems}),
 z.strictObject({...change,type:z.literal('checklist.updated'),itemId:z.uuid(),patch:checklistItemUpdate}),
 z.strictObject({...change,type:z.literal('checklist.removed'),itemId:z.uuid(),revision:version}),
]);
type Input=z.output<typeof eventSchema>;

export const partnerStaffSql=`FROM users u JOIN ruspet_active_staff s USING(id)
 WHERE NOT u.root_access
 AND (NOT EXISTS(SELECT 1 FROM login_accounts WHERE user_id=u.id) OR EXISTS(SELECT 1 FROM login_accounts WHERE user_id=u.id AND enabled))
 AND (NOT EXISTS(SELECT 1 FROM staff_directory WHERE user_id=u.id) OR EXISTS(SELECT 1 FROM staff_directory WHERE user_id=u.id AND enabled))`;
export async function employee(db:Db,source:Partner,ref:string){
 const id=Object.hasOwn(source.users,ref)?source.users[ref]:null;
 // A 4xx permanently discards a partner event. Allow a sync or manual match to finish first.
 const status=source.taskDirectory&&/^[1-9]\d*$/.test(ref)?503:422;
 assert(id,status,'Нет сопоставления сотрудника.');
 const {rows:[user]}=await db.query<User>(`SELECT u.* ${partnerStaffSql} AND u.id=$1`,[id]);
 assert(user,status,'Сотрудник недоступен для интеграции.');
 return user;
}

async function linkedTask(db:Db,source:Partner,externalId:string,actor:User){
 const link=(await db.query<{task_id:string}>('SELECT task_id FROM partner_tasks WHERE source=$1 AND external_id=$2',[source.id,externalId])).rows[0];
 assert(link,404,'Задача не связана с источником.');
 await lockDelegationChain(db,link.task_id);
 const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[link.task_id])).rows[0];
 assert([task.creator_id,task.assignee_id,task.completion_reviewer_id].includes(actor.id)||await hasTaskApprovalAccess(db,task,actor),
  403,'Сотрудник не участвует в задаче.');
 return task;
}

export async function uploadPartnerFile(source:Partner,externalId:string,actorId:string,id:string,name:string,content:Buffer){
 return transaction(async db=>{
  const actor=await employee(db,source,actorId);
  const task=await linkedTask(db,source,externalId,actor);
  return uploadResultFile(actor,task.id,id,name,content);
 });
}

async function applyEvent(db:Db,source:Partner,actor:User,input:Input){
 if(input.type==='task.created'){
  const {checklist,...task}=input.task;
  const assignee=await employee(db,source,task.assigneeId);
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
   ['partner-create:'+source.id+':'+input.externalId]);
  const {rows:[existing]}=await db.query<{task_id:string}>('SELECT task_id FROM partner_tasks WHERE source=$1 AND external_id=$2',
   [source.id,input.externalId]);
  if(existing)throw new PartnerTaskConflict('task_already_linked','Задача с этим externalId уже существует. Запросите её состояние.',existing.task_id);
  if(!task.codeOptions&&!approvalLetter(task)&&task.acceptanceRequired==null)task.acceptanceRequired=false;
  const created=await createTask(actor,{...task,assigneeId:assignee.id,parentId:null},undefined,db,
   {source:source.id,externalId:input.externalId});
  if(checklist)await addChecklistItems(actor,created.id,checklist);
  return;
 }
 // Use the same lock order as the editor before reading the current values of omitted fields.
 if(input.type==='task.updated')await db.query('SELECT pg_advisory_xact_lock(431011)');
 const task=await linkedTask(db,source,input.externalId,actor);
 const {id,version}=task;
 if('expectedVersion' in input&&input.expectedVersion!==version)
  throw new PartnerTaskConflict('task_version_changed','Версия задачи изменилась. Запросите актуальное состояние.',id);
 if(input.type==='approval.decision'||input.type==='approval.answer'){
  assert((await db.query('SELECT 1 FROM approvals WHERE task_id=$1 AND id=$2 AND canceled_at IS NULL',[id,input.approvalId])).rowCount,
   404,'Согласование не найдено у этой задачи.');
 }
 switch(input.type){
  case 'task.updated':{
   const patch=input.patch;
   if(!approvalLetter({title:patch.title??task.title})&&patch.acceptanceRequired!==true&&
     (patch.acceptanceRequired===null||task.acceptance_required==null&&task.bitrix_task_control==null))
    patch.acceptanceRequired=false;
   const assigneeId=patch.assigneeId?(await employee(db,source,patch.assigneeId)).id:task.assignee_id;
   await editTask(actor,id,{title:task.title,description:task.description,deadline:task.deadline,important:task.important,
    customerRisk:task.customer_risk,plannedStart:task.planned_start??null,plannedEnd:task.planned_end,parentId:task.parent_id??null,
    ...patch,assigneeId},version,'Изменение из системы согласований');
   break;
  }
  case 'task.transferred':await transferTaskRole(actor,id,input.role,(await employee(db,source,input.personId)).id,version);break;
  case 'creator.accepted':await acceptCreatorHandoff(actor,id);break;
  case 'task.planned':await saveTaskPlan(actor,id,input.plan,db);break;
  case 'deadline.requested':
   await requestApproval(actor,id,{type:'deadline',expectedVersion:version,proposedDeadline:input.deadline,reason:input.reason});
   break;
  case 'task.review':
   await reviewTask(actor,id,input.action,input.comment,version,input.fileIds,[],
    input.action==='accept'||input.action==='return'?input.currentApproval??null:undefined);
   break;
  case 'task.lifecycle':await changeTaskLifecycle(actor,id,{action:input.action,version,reason:input.reason});break;
  case 'chat.message':return addComment(actor,id,input.body,input.approvalId);
  case 'chat.edited':await changeOwnComment(actor,id,input.commentId,input.revision,input.body);break;
  case 'approval.decision':await decide(actor,input.approvalId,input);break;
  case 'approval.answer':await answerClarification(actor,input.approvalId,input.answer,input.expectedRevision);break;
  case 'checklist.added':await addChecklistItems(actor,id,input.items);break;
  case 'checklist.updated':await updateChecklistItem(actor,id,input.itemId,input.patch);break;
  case 'checklist.removed':await removeChecklistItem(actor,id,input.itemId,input.revision);break;
 }
}

export async function receivePartnerEvent(source:Partner,raw:unknown){
 const input=eventSchema.parse(raw);
 const fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['partner-event:'+source.id+':'+input.eventId]);
  const prior=(await db.query('SELECT fingerprint,receipt FROM partner_task_receipts WHERE source=$1 AND event_id=$2',
   [source.id,input.eventId])).rows[0];
  if(prior){
   if(prior.fingerprint!==fingerprint)throw new PartnerTaskConflict('event_id_reused','Этот eventId использован для другого события.');
   return prior.receipt;
  }
  const actor=await employee(db,source,input.actorId);
  const details=await applyEvent(db,source,actor,input);
  const {rows:[state]}=await db.query(`SELECT t.id AS "taskId",t.status,t.version,p.revision
   FROM partner_tasks p JOIN tasks t ON t.id=p.task_id WHERE p.source=$1 AND p.external_id=$2`,[source.id,input.externalId]);
  const receipt={type:'event.applied',eventId:input.eventId,externalId:input.externalId,...state,...details};
  await db.query(`INSERT INTO partner_task_receipts(source,event_id,external_id,fingerprint,receipt,event_type) VALUES($1,$2,$3,$4,$5,$6)`,
   [source.id,input.eventId,input.externalId,fingerprint,receipt,input.type]);
  return receipt;
 });
}
