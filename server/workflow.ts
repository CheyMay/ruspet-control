import {saveFixedTime} from './fixed-task-time.js';
import {dealForNewTask,retainedClientDeal} from './client-deals.js';
import {formattedTaskCode,titleWithTaskCode,taskCode} from '../shared/queues.js';
import {bitrixLocalCode} from './bitrix-local-code.js';
import {linkedTaskNumber} from './task-numbers.js';
import {taskNumber} from '../shared/task-number.js';
import {linkChecklistAction} from './task-checklist.js';
import type {DelegationInput,DelegationPart} from '../shared/company-responsibility.js';
import {buildTaskReviewerRoute,canConfigureTaskReviewers} from './task-reviewers.js';
import {validateDeadlinePolicy} from './task-input.js';
import {groupTask,groupCompanyTask} from './task-groups.js';
import {queueDeadlineHistories} from './deadline-history.js';
import {cancelTaskApproval,editedApprovalFields,keepTaskApprovals} from './approval-updates.js';
import {canEditTaskPrice} from '../shared/task-edit.js';
import {taskPrice} from '../shared/pricing.js';
import {plannedInterval} from '../shared/analytics.js';
import {lockDelegationChain} from './delegation-lock.js';
import {changeDelegationDeadline,checkDelegationExtension} from './delegation-deadline.js';
import {taskEditAccess,useTaskEditPermission} from './task-edit-permissions.js';
import {approvalHierarchy,approvalScope,withTaskApprovalWatches} from './approval-hierarchy.js';
import {bitrixAllowsDirectCompletion,activeTaskApproval,canComplete,canReview} from '../shared/actions.js';
import {titleForAcceptance,taskApprovalPolicy} from '../shared/approval-policy.js';
import {completionPolicySteps} from './approval-policy.js';
import {hasTaskApprovalAccess} from './approval-access.js';
import {findDelegationClients,resolveCompanyResponsibility} from './company-responsibility.js';
import {actingManager,delegatesFor} from './org.js';
import {recordTaskAction,recordTaskBarrier} from './undo-record.js';
import {createHash,randomUUID} from 'node:crypto';
import {pool,transaction,type Db} from './db.js';
import {assert,canRequest,canSee,canManage,globalAccess} from './domain.js';
import {branchCovers,unassignedBranch} from '../shared/branches.js';
import {resultRequiredByCode,taskRequiresResult} from '../shared/queues.js';
import {attachResultFiles} from './task-result-files.js';
import {config,decideCore,event,notify,notifyTaskAssignment,refreshTaskFindings} from './service.js';
import {assignmentWorkload,checkAssignmentPlanDeadline,checkPersonalPlanDay,planNewTaskAutomatically,requireTaskAcceptance,saveTaskPlan,suggestWorkDay} from './personal-calendar.js';
import {getCompany} from './okb.js';
import {MockTaskProvider} from './providers.js';
import type {Approval,Step,Task,User} from '../shared/types.js';
import type {TaskInput} from './task-input.js';
import {accountUserId,isWorkingUser} from '../shared/work-user.js';
export type {TaskInput} from './task-input.js';
const provider=new MockTaskProvider();
const activeStaff='EXISTS(SELECT 1 FROM ruspet_active_staff a WHERE a.id=u.id)';
const newAssigneeAllowed=`(u.id=$1 OR NOT u.root_access AND (
 EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)
 OR NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id))
 AND (NOT EXISTS(SELECT 1 FROM staff_directory s WHERE s.user_id=u.id)
  OR EXISTS(SELECT 1 FROM staff_directory s WHERE s.user_id=u.id AND s.enabled)))`;

export async function newTaskAssignees(actor:User,db:Db=pool){
 return (await db.query<User>(`SELECT u.id,u.name,u.role,u.branch_id,u.position FROM users u
  WHERE ${activeStaff} AND ${newAssigneeAllowed} ORDER BY u.name,u.id`,[actor.id])).rows;
}

export async function validateTaskAssignment(db:Db,u:User,input:TaskInput,id?:string,currentOwner?:string,creator?:string){
 const owner=(await db.query<User&{canAssignNew:boolean;active:boolean}>(`SELECT u.*, ${activeStaff} AS active, ${newAssigneeAllowed} AS "canAssignNew" FROM users u WHERE u.id=$2`,
  [u.id,input.assigneeId])).rows[0];
 assert(owner,400,'Исполнитель не найден.');
 assert(owner.id===currentOwner||owner.active,403,'Этот сотрудник недоступен для назначения. Выберите другого исполнителя.');
 if(id)assert(owner.id===currentOwner||creator===u.id||globalAccess(u)||owner.id===u.id||(u.role==='branch_manager'&&branchCovers(u.branch_id,owner.branch_id)),403,'Этот исполнитель вне вашей области доступа.');
 else assert(owner.canAssignNew,403,'Этот сотрудник недоступен для назначения. Выберите другого исполнителя.');
 if(input.plannedStart&&input.plannedEnd)assert(new Date(input.plannedEnd)>=new Date(input.plannedStart),400,'Плановое окончание раньше начала.');
 if(input.parentId){assert(input.parentId!==id,400,'Задача не может быть своим родителем.');const parent=(await db.query('SELECT * FROM tasks WHERE id=$1',[input.parentId])).rows[0];assert(parent&&canSee(u,parent),400,'Родительская задача не найдена или недоступна.');
 const chain=(await db.query('WITH RECURSIVE tree AS (SELECT id,parent_id,ARRAY[id] path FROM tasks WHERE id=$1 UNION ALL SELECT t.id,t.parent_id,tree.path||t.id FROM tasks t JOIN tree ON t.id=tree.parent_id WHERE NOT(t.id=ANY(tree.path))) SELECT id FROM tree',[input.parentId])).rows;assert(!chain.some(t=>t.id===id),400,'Возникнет цикл родительских задач.');}
 return owner!;
}
export async function resolveTaskBranch(db:Db,actor:User,owner:User,branchId?:string,source?:Task|null){
 const fallback=source?.assignee_id===owner.id?source.branch_id:owner.branch_id;
 if(branchId===undefined||branchId===fallback)return fallback;
 assert(globalAccess(actor),403,'Филиал задачи указывает руководство.');
 assert(branchId!==unassignedBranch&&(await db.query('SELECT 1 FROM users WHERE branch_id=$1 LIMIT 1',[branchId])).rowCount,400,'Выберите существующий филиал или подразделение.');
 return branchId;
}
export async function classifyTaskBranch(actor:User,id:string,branchId:string,version:number){
 assert(globalAccess(actor),403,'Филиал задачи указывает руководство.');
 return transaction(async db=>{
  await lockDelegationChain(db,id);
  const before=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(before&&canSee(actor,before),404,'Задача недоступна.');
  assert(before.version===version&&before.branch_id===unassignedBranch,409,'Задача изменилась. Обновите карточку.');
  assert(branchId!==unassignedBranch&&(await db.query('SELECT 1 FROM users WHERE branch_id=$1 LIMIT 1',[branchId])).rowCount,400,'Выберите существующий филиал или подразделение.');
  assert(!(await db.query("SELECT 1 FROM approvals WHERE task_id=$1 AND state='pending'",[id])).rowCount,409,'Сначала завершите активное согласование.');
  const after=(await db.query<Task>('UPDATE tasks SET branch_id=$2,version=version+1 WHERE id=$1 RETURNING *',[id,branchId])).rows[0];
  await provider.applyApprovedChange(db,after,before.version);
  await event(db,id,actor.id,'task_branch_assigned','Уточнён филиал задачи',{before,after});
  return {id};
 });
}
type PartnerLink={source:string;externalId:string};
export async function createTask(u:User,input:TaskInput&{checklistItemId?:string;clientDealId?:string},recurrenceDay?:string,connection?:Db,partner?:PartnerLink){
 async function create(db:Db){
  if(input.checklistItemId){
   assert(input.parentId,400,'Для шага выберите исходную задачу.');
   await lockDelegationChain(db,input.parentId);
  }
  const deal=input.clientDealId?await dealForNewTask(u,input.clientDealId,input.companyId,db):null;
  const created=await insertTask(db,u,deal?{...input,companyId:deal.companyId}:input,undefined,u,deal?.id,partner);
  if(recurrenceDay){
   const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[created.id])).rows[0];
   await planNewTaskAutomatically(db,task,recurrenceDay);
  }
  if(input.checklistItemId)await linkChecklistAction(db,u,input.parentId!,input.checklistItemId,created.id);
  return created;
 }
 return connection?create(connection):transaction(create);
}
export async function createTaskCopy(actor:User,id:string,requestId:string,input:TaskInput){
 return transaction(async db=>{
  const accountId=accountUserId(actor);
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['task-copy:'+accountId+':'+requestId]);
  const source=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
  assert(source&&canSee(actor,source),404,'Задача недоступна.');
  const fingerprint=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const receipt=(await db.query('SELECT source_id,task_id,fingerprint FROM task_copy_receipts WHERE actor_id=$1 AND request_id=$2',[accountId,requestId])).rows[0];
  if(receipt){
   assert(receipt.source_id===id&&receipt.fingerprint===fingerprint,409,'Копия уже сохранена как #'+receipt.task_id+'. Откройте её для дальнейших изменений.');
   return {id:receipt.task_id};
  }
  const created=await insertTask(db,actor,{...input,companyId:input.companyId===undefined?source.company_id:input.companyId},{kind:'copy',task:source});
  await db.query('INSERT INTO task_copy_receipts(actor_id,request_id,source_id,task_id,fingerprint) VALUES($1,$2,$3,$4,$5)',[accountId,requestId,id,created.id,fingerprint]);
  return created;
 });
}
async function insertTask(db:Db,u:User,input:TaskInput,origin?:{kind:'delegation'|'copy';task:Task;part?:string},performer=u,clientDealId?:string,partner?:PartnerLink){
 if(input.codeOptions){
  const {frequency,route,size}=input.codeOptions;
  const title=titleWithTaskCode(input.title,formattedTaskCode(frequency,route,size));
  assert(title.length<=500,400,'Сократите название с учётом буквенного кода.');
  input={...input,title};
 }
 if(origin?.kind!=='delegation'&&input.acceptanceRequired!=null&&!(input.important&&input.acceptanceRequired))
  input={...input,title:titleForAcceptance(input.title,input.acceptanceRequired)};
 const delegated=origin?.kind==='delegation'?origin.task:null,copy=origin?.kind==='copy'?origin.task:null;
 if(!delegated||input.deadline!==delegated.deadline)validateDeadlinePolicy(input.deadline,input.deadlineReason);
 if((!delegated||input.deadline!==delegated.deadline)&&input.deadline&&(input.plannedEnd||input.plannedStart))checkAssignmentPlanDeadline((input.plannedEnd||input.plannedStart)!,input.deadline);
 if(input.companyId&&!delegated&&input.companyId!==copy?.company_id)await getCompany(u,input.companyId);
 const owner=delegated?(await db.query<User>('SELECT * FROM users WHERE id=$1',[input.assigneeId])).rows[0]:await validateTaskAssignment(db,u,input),id='L-'+randomUUID().slice(0,8);
 assert(!input.workDay||!input.fixedTime,400,'Выберите планируемый день работы или фиксированное время.');
 if(input.workDay||input.fixedTime)assert(isWorkingUser(u,owner.id)&&!delegated,403,'Запланировать при создании можно задачу для себя.');
 const source=delegated??copy;
 const priceRequired=input.priceRequired??(source?source.price_required??null:input.price===undefined?false:null);
 if(input.priceRequired===true)assert(input.price!==undefined,400,'Укажите цену или снимите требование к цене.');
 const branch=delegated?.branch_id??await resolveTaskBranch(db,u,owner,input.branchId,copy);
 const task=(await db.query("INSERT INTO tasks(id,title,description,branch_id,assignee_id,creator_id,price,deadline,original_deadline,planned_start,planned_end,status,priority,code,important,customer_risk,parent_id,custom_fields,company_id,delegated_from_id,result_required,critical,delegation_part,client_deal_id,price_required) VALUES($1,$2,$3,$4,$5,$6,$14,$7,$7,$8,$9,'active',$18,$10,$11,$12,$13,$15,$16,$17,$19,$20,$21,$22,$23) RETURNING *",[id,input.title,input.description,branch,owner.id,u.id,input.deadline,input.plannedStart,input.plannedEnd,delegated?.code??input.title.split(/\s/)[0],input.important,input.customerRisk,input.parentId,input.price??null,JSON.stringify(input.customFields??[]),input.companyId??null,delegated?.id??null,input.priority??copy?.priority??'normal',resultRequiredByCode(input.title)??input.resultRequired??copy?.result_required??true,input.critical??copy?.critical??false,origin?.part??null,clientDealId??null,priceRequired])).rows[0];
 if(input.groupId)await groupTask(u,id,input.groupId,db,task);
 if(input.companyEpicId)await groupCompanyTask(u,id,input.companyEpicId,db,task);
 if(delegated){
  await db.query('INSERT INTO company_task_epic_items(task_id,epic_id) SELECT $1,epic_id FROM company_task_epic_items WHERE task_id=$2',[id,delegated.id]);
  await db.query('INSERT INTO task_group_items(user_id,task_id,group_id) SELECT user_id,$1,group_id FROM task_group_items WHERE task_id=$2 AND user_id=$3',[id,delegated.id,u.id]);
 }
 if(input.acceptanceRequired!=null&&!delegated){
  await db.query('UPDATE tasks SET acceptance_required=$2 WHERE id=$1',[id,input.acceptanceRequired]);
  task.acceptance_required=input.acceptanceRequired;
 }
 const requirement=input.resultRequirementOverride??delegated?.result_requirement_override??copy?.result_requirement_override;
 if(requirement!=null){
  await db.query('UPDATE tasks SET result_requirement_override=$2,result_required=$2 WHERE id=$1',[id,requirement]);
  task.result_requirement_override=requirement;
  task.result_required=requirement;
 }
 if(partner)await db.query('INSERT INTO partner_tasks(source,external_id,task_id) VALUES($1,$2,$3)',[partner.source,partner.externalId,id]);
 const message=partner?'Создана задача из системы согласований':delegated?'Создано поручение из задачи #'+delegated.id:copy?'Создана копия задачи #'+copy.id:'Создана локальная задача';
 await db.query('INSERT INTO mock_provider_tasks(id,snapshot,revision) VALUES($1,$2,1)',[id,JSON.stringify(task)]);await refreshTaskFindings(db,task,u);
 await event(db,id,performer.id,'created',message,{after:task,partner,delegatedFrom:delegated?.id,copiedFrom:copy?.id,...(input.deadlineReason?{deadlineReason:input.deadlineReason}:{})});
 if(input.workDay)await saveTaskPlan(u,id,{epoch:task.assignment_epoch??1,revision:0,plannedDay:input.workDay,accept:false},db);
 if(input.fixedTime)await saveFixedTime(u,id,{...input.fixedTime,version:task.version,revision:task.fixed_revision??0},db);
 if(!input.workDay&&!input.fixedTime)await planNewTaskAutomatically(db,task);
 await notifyTaskAssignment(db,task,performer.id,delegated?'Вам делегировали задачу':'Вам поставили задачу');
 await recordTaskBarrier(db,performer,id,delegated?'Делегирование задачи':'Создание задачи');return {id};
}

export async function canDelegateTask(actor:User,task:Task){
 if(!await actingManager(actor,task))return false;
 return !(await pool.query('SELECT 1 FROM task_delegation_clarifications WHERE task_id=$1 AND resolved_at IS NULL',[task.id])).rowCount;
}
export async function delegationLinks(actor:User,id:string){
 const task=(await pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
 assert(task&&canSee(actor,task),404,'Задача недоступна.');
 const links=(await pool.query<Task>(`SELECT t.*,${linkedTaskNumber} FROM tasks t WHERE t.id=$1 OR t.delegated_from_id=$2
  ORDER BY (t.status IN ('completed','canceled')),t.updated_at DESC,t.id`,[task.delegated_from_id??null,id])).rows
  .filter(item=>canSee(actor,item)).map(item=>({id:item.id,number:taskNumber(item),title:item.title,status:item.status,assignee_id:item.assignee_id,part:item.delegation_part??null}));
 const taken=await takenDelegation(pool,task);
 const pending=links.some(item=>item.id!==task.delegated_from_id&&item.status!=='canceled');
 const canDelegate=await canDelegateTask(actor,task);
 return {canDelegate,canTake:canDelegate&&task.assignee_id===actor.id&&!pending&&!taken,taken,source:links.find(item=>item.id===task.delegated_from_id)??null,copies:links.filter(item=>item.id!==task.delegated_from_id)};
}
function availableDelegate(actor:User,manager:User,person:User){
 return person.id!==actor.id&&(actor.id===manager.id||globalAccess(actor)||branchCovers(actor.branch_id,person.branch_id));
}
async function delegationContext(actor:User,id:string,db:Db){
 const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
 assert(task&&canSee(actor,task),404,'Задача недоступна.');
 const manager=await actingManager(actor,task,db);
 assert(manager,403,'Делегировать можно свою задачу в работе или задачу руководителя, которого вы замещаете.');
 const team=(await delegatesFor(manager,db)).filter(person=>availableDelegate(actor,manager,person));
 const people=(await newTaskAssignees(actor,db)).filter(person=>person.id!==actor.id);
 return {task,team,people};
}
export async function delegationTargets(actor:User,id:string,companyId?:string,db:Db=pool,allStaff=false){
 const {task,team,people}=await delegationContext(actor,id,db);
 const responsibility=await resolveCompanyResponsibility(task,team,db,companyId);
 if(companyId&&!globalAccess(actor))assert(responsibility.managerId,403,'Выберите клиента, с которым работает ваш подчинённый.');
 const recipients=[actor,...team];
 const rows=(await db.query<{id:string;active:number;overdue:number;today:number}>(`SELECT t.assignee_id AS id,count(*)::int active,
  count(*) FILTER(WHERE t.deadline<now())::int overdue,
  count(*) FILTER(WHERE (p.planned_at AT TIME ZONE 'Europe/Moscow')::date=(now() AT TIME ZONE 'Europe/Moscow')::date)::int today
  FROM tasks t LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.user_id=t.assignee_id AND p.assignment_epoch=t.assignment_epoch
  WHERE t.status='active' AND t.assignee_id=ANY($1) GROUP BY t.assignee_id`,[recipients.map(person=>person.id)])).rows;
 const calendar=await assignmentWorkload(db,recipients.map(person=>person.id),id,task.deadline);
 const workload=Object.fromEntries(recipients.map(person=>{
  const days=calendar[person.id];
  return [person.id,{...(rows.find(row=>row.id===person.id)??{active:0,overdue:0,today:0}),days,suggestedDay:suggestWorkDay(days)}];
 }));
 return {version:task.version,people:allStaff?people:team,selfId:actor.id,responsibility,workload};
}
export async function delegationClients(actor:User,id:string,query:string,db:Db=pool){
 const {task,team}=await delegationContext(actor,id,db);
 if(task.company_id)return [];
 return findDelegationClients(task,team,query,globalAccess(actor),db);
}
export async function requestDelegationClarification(actor:User,id:string,expectedVersion:number,reason:string){
 return transaction(async db=>{
  const source=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(source&&canSee(actor,source),404,'Задача недоступна.');
  assert(await actingManager(actor,source,db),403,'Уточнение запрашивает руководитель, которому назначена задача.');
  assert(source.creator_id!==actor.id&&source.creator_id!==source.assignee_id,409,'Запросить уточнение можно у другого постановщика.');
  assert(source.version===expectedVersion,409,'Задача изменилась. Откройте её заново.');
  const inserted=await db.query(`INSERT INTO task_delegation_clarifications(task_id,requested_by,reason) VALUES($1,$2,$3)
   ON CONFLICT(task_id) DO UPDATE SET requested_by=EXCLUDED.requested_by,reason=EXCLUDED.reason,requested_at=now(),resolved_at=NULL,resolved_event_id=NULL
   WHERE task_delegation_clarifications.resolved_at IS NOT NULL`,[id,actor.id,reason]);
  if(inserted.rowCount){
   const eventId=await event(db,id,actor.id,'delegation_clarification_requested','Руководитель запросил уточнение постановки',{reason,creatorId:source.creator_id});
   await notify(db,id,source.creator_id,actor.name+' просит уточнить постановку задачи #'+id+' · '+reason,'delegation-clarification:'+eventId);
  }
  return {sent:!!inserted.rowCount};
 });
}
export async function takenDelegation(db:Db,task:Task){
 return !!(await db.query(`SELECT 1 FROM task_events e WHERE e.task_id=$1 AND e.kind='task_delegation_taken'
  AND e.actor_id=$2 AND e.data->>'epoch'=$3 LIMIT 1`,[task.id,task.assignee_id,String(task.assignment_epoch??1)])).rowCount;
}
export async function takeDelegation(actor:User,id:string,version:number){
 return transaction(async db=>{
  await lockDelegationChain(db,id);
  const {rows:[source]}=await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id]);
  assert(source&&canSee(actor,source),404,'Задача недоступна.');
  assert(await actingManager(actor,source,db)&&source.assignee_id===actor.id,403,'Взять задачу целиком может её исполнитель.');
  assert(source.version===version,409,'Задача изменилась. Откройте её заново.');
  assert(!(await db.query('SELECT 1 FROM task_delegation_clarifications WHERE task_id=$1 AND resolved_at IS NULL',[id])).rowCount,
   409,'Сначала дождитесь уточнения от постановщика.');
  assert(!(await db.query("SELECT 1 FROM tasks WHERE delegated_from_id=$1 AND status<>'canceled'",[id])).rowCount,
   409,'По задаче уже выданы поручения.');
  if(!await takenDelegation(db,source))await event(db,id,actor.id,'task_delegation_taken','Руководитель взял исходную задачу в работу',{epoch:source.assignment_epoch??1});
  return {id};
 });
}
async function issueDelegations(actor:User,id:string,options:{expectedVersion:number;companyId?:string;responsibilityToken?:string},
 parts:DelegationPart[],allowSelf:boolean){
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock_shared(431036)');
  await lockDelegationChain(db,id);
  const {rows:[source]}=await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id]);
  assert(source&&canSee(actor,source),404,'Задача недоступна.');
  const manager=await actingManager(actor,source,db);
  assert(manager,403,'Делегировать можно свою задачу в работе или задачу руководителя, которого вы замещаете.');
  assert(source.version===options.expectedVersion,409,'Задача изменилась. Откройте её заново.');
  assert(!(await db.query('SELECT 1 FROM task_delegation_clarifications WHERE task_id=$1 AND resolved_at IS NULL',[id])).rowCount,409,'Сначала дождитесь уточнения от постановщика.');
  const team=(await delegatesFor(manager,db)).filter(p=>availableDelegate(actor,manager,p));
  const available=allowSelf?(await newTaskAssignees(actor,db)).filter(person=>person.id!==actor.id):team;
  const responsibility=options.companyId||parts.some(part=>!part.assigneeId)?
   await resolveCompanyResponsibility(source,team,db,options.companyId):null;
  assert(!options.responsibilityToken||parts.every(part=>!part.assigneeId),400,'Выберите автоматическое назначение или укажите исполнителя.');
  assert(!options.responsibilityToken||options.responsibilityToken===responsibility?.token,409,'Ответственный компании изменился. Откройте делегирование заново.');
  if(options.companyId&&!globalAccess(actor))assert(responsibility?.managerId,403,'Выберите клиента, с которым работает ваш подчинённый.');
  const {rows:open}=await db.query<Pick<Task,'id'|'assignee_id'|'delegation_part'>>(
   "SELECT id,assignee_id,delegation_part FROM tasks WHERE delegated_from_id=$1 AND status IN ('active','review')",[id]);
  let latestExtension:{deadline:string;reason:string}|null=null;
  for(const part of parts){
   if(part.chooseDeadline){
    assert(source.deadline,400,'Сначала укажите крайний срок основной задачи.');
    assert(part.deadline===undefined||part.deadline===source.deadline,400,'Крайний срок поручения выберет исполнитель.');
   }else if(source.deadline){
    assert(part.deadline!==null,400,'Укажите крайний срок поручения.');
    if(part.deadline&&Date.parse(part.deadline)>Date.parse(source.deadline)){
     checkDelegationExtension(source.deadline,part.deadline,part.deadlineReason);
     if(!latestExtension||Date.parse(part.deadline)>Date.parse(latestExtension.deadline)){
      latestExtension={deadline:part.deadline,reason:part.deadlineReason?.trim()||'Указан срок поручения.'};
     }
    }
   }
  }
  if(latestExtension)await changeDelegationDeadline(db,actor,source,latestExtension.deadline,latestExtension.reason,true);
  const created=[];
  for(const part of parts){
   if(!part.assigneeId)assert(responsibility?.managerId,422,responsibility?.reason||'Выберите исполнителя вручную.');
   const targetId=part.assigneeId||responsibility?.managerId;
   const target=allowSelf&&targetId===actor.id?actor:available.find(person=>person.id===targetId);
   assert(target,403,'Выберите себя или сотрудника из доступного списка.');
   const title=part.title?.trim()||null;
   const duplicate=open.find(copy=>copy.assignee_id===target.id&&(!allowSelf||
    (copy.delegation_part??'').toLocaleLowerCase('ru')===(title??'').toLocaleLowerCase('ru')));
   assert(!duplicate,409,duplicate?'У сотрудника уже есть такое поручение #'+duplicate.id+'.':'');
   const instruction=part.instruction?.trim()??'';
   const deadline=part.deadline===undefined?source.deadline:part.deadline;
   if(part.proposedDay)checkPersonalPlanDay(part.proposedDay,deadline);
   const inherited=plannedInterval(source),planLimit=inherited.end??inherited.start;
   const plan=title||deadline&&source.deadline!==deadline&&planLimit&&Date.parse(planLimit)>Date.parse(deadline)?
    {start:null,end:null}:inherited;
   const description=[source.description,title?'Часть работы: '+title:null,instruction?'Уточнение руководителя: '+instruction:null].filter(Boolean).join('\n\n');
   const code=taskCode(source.title);
   const partTitle=title?(code.valid||taskApprovalPolicy(source).letter?code.code+' '+title:'Поручение · '+title):source.title;
   const copy=await insertTask(db,manager,{title:partTitle,description,assigneeId:target.id,
    price:taskPrice(source)??undefined,deadline,deadlineReason:part.deadlineReason,plannedStart:plan.start,plannedEnd:plan.end,
    important:source.important,customerRisk:source.customer_risk,priority:source.priority,critical:source.critical,resultRequired:source.result_required,
    parentId:source.parent_id??null,companyId:source.company_id??responsibility?.confirmedCompanyId??null,customFields:source.custom_fields},
    {kind:'delegation',task:source,part:title??undefined},actor);
   if(part.checklistItemId)await linkChecklistAction(db,actor,source.id,part.checklistItemId,copy.id);
   if(part.proposedDay||part.chooseDeadline){
    assert(!part.chooseDeadline||target.id!==manager.id,400,'При делегировании себе укажите крайний срок сразу.');
    const base=part.chooseDeadline?source.deadline:null;
    await db.query(`INSERT INTO personal_task_plans AS p(task_id,assignment_epoch,user_id,proposed_day,delegated_deadline_base,requires_acceptance)
     VALUES($1,1,$2,$3,$4,$4::timestamptz IS NOT NULL) ON CONFLICT(task_id,assignment_epoch) DO UPDATE SET
      proposed_day=EXCLUDED.proposed_day,delegated_deadline_base=EXCLUDED.delegated_deadline_base,
      requires_acceptance=p.requires_acceptance OR EXCLUDED.requires_acceptance`,[copy.id,target.id,part.proposedDay??null,base]);
    if(base){
     const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[copy.id])).rows[0];
     await notifyTaskAssignment(db,task,actor.id,'Вам делегировали задачу');
    }
   }
   await event(db,source.id,actor.id,'task_delegated','Создано поручение #'+copy.id+' для '+target.name,
    {delegatedTaskId:copy.id,assigneeId:target.id,part:title,instruction,onBehalfOf:manager.id,responsibility,proposedDay:part.proposedDay});
   created.push(copy);
   open.push({id:copy.id,assignee_id:target.id,delegation_part:title});
  }
  return created;
 });
}
export async function delegateTask(actor:User,id:string,input:DelegationPart&{expectedVersion:number;companyId?:string;responsibilityToken?:string}){
 const [created]=await issueDelegations(actor,id,input,[input],false);
 return created;
}
export async function delegateTasks(actor:User,id:string,input:DelegationInput){
 return {tasks:await issueDelegations(actor,id,input,input.parts,true)};
}
async function editTaskCore(u:User,id:string,input:TaskInput,version:number,reason:string){return transaction(async db=>{
 await db.query('SELECT pg_advisory_xact_lock(431011)');
 const before=(await db.query('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0] as Task;
 assert(before&&canSee(u,before),404,'Задача недоступна.');assert(reason?.trim().length>=5&&reason.length<=4000,400,'Укажите причину изменения, минимум 5 символов.');assert(before.status==='active',409,'Редактировать можно только задачу в работе.');assert(before.version===version,409,'Задача изменилась. Обновите карточку.');
 const editPermissionId=await useTaskEditPermission(db,u,before);
 if(input.codeOptions){
  assert(u.role==='admin'||isWorkingUser(u,before.creator_id),403,'Буквенный код задаёт постановщик или администратор.');
  assert(!taskCode(before.title).valid&&(await db.query('SELECT 1 FROM bitrix_task_links WHERE task_id=$1',[id])).rowCount,
   409,'Добавить код этим способом можно связанной задаче из Битрикс24 без буквенного кода.');
  const {frequency,route,size}=input.codeOptions;
  input={...input,title:titleWithTaskCode(input.title,formattedTaskCode(frequency,route,size)),
   acceptanceRequired:input.important===true||route!=='З'};
 }
 if(input.acceptanceRequired!=null&&!(input.important&&input.acceptanceRequired)){
  const title=titleForAcceptance(input.title,input.acceptanceRequired);
  if(title!==input.title)assert(canConfigureTaskReviewers(u,before),403,'Приёмку настраивает постановщик или руководитель.');
  input={...input,title};
 }
 const changedLetter=taskApprovalPolicy(before).letter!==taskApprovalPolicy(input).letter;
 // Switching acceptance must not silently enable or remove a required result.
 if(changedLetter&&input.acceptanceRequired!=null&&input.resultRequirementOverride===undefined&&before.result_requirement_override==null){
  input={...input,resultRequirementOverride:input.resultRequired??taskRequiresResult(before)};
 }
 if(input.resultRequirementOverride!==undefined&&input.resultRequirementOverride!==(before.result_requirement_override??null))
  assert(u.role==='admin'||isWorkingUser(u,before.creator_id),403,'Обязательность результата меняет постановщик или администратор.');
 if(input.acceptanceRequired!==undefined&&input.acceptanceRequired!==(before.acceptance_required??null)){
  assert(canConfigureTaskReviewers(u,before),403,'Приёмку настраивает постановщик или администратор.');
  assert(before.status==='active',409,'Настройка приёмки доступна для задачи в работе.');
 }
 if(resultRequiredByCode(input.title)===undefined&&input.resultRequired!==undefined&&input.resultRequired!==(before.result_required??true))
  assert(u.id===before.creator_id||u.role==='admin',403,'Обязательность результата меняет постановщик или администратор.');
 assert(input.deadline===before.deadline,400,'Крайний срок меняется через запрос согласования.');
 if(before.deadline&&(input.plannedEnd!==before.planned_end||input.plannedStart!==before.planned_start)){
  const end=input.plannedEnd||input.plannedStart;
  if(end)checkAssignmentPlanDeadline(end,before.deadline);
 }
 const owner=await validateTaskAssignment(db,u,input,id,before.assignee_id,before.creator_id);
 assert(owner.id!==before.completion_reviewer_id,422,'Назначьте другого принимающего перед передачей задачи этому сотруднику.');
 const companyId=input.companyId===undefined?before.company_id??null:input.companyId;
 if(companyId!==(before.company_id??null)){
  if(companyId)await getCompany(u,companyId);
  else if(before.company_id&&!globalAccess(u))await getCompany(u,before.company_id);
 }
 const dealId=companyId===(before.company_id??null)?before.client_deal_id??null:
  await retainedClientDeal(db,before.client_deal_id,companyId);
 const branch=await resolveTaskBranch(db,u,owner,input.branchId,before);
 const after=(await db.query('UPDATE tasks SET title=$2,description=$3,assignee_id=$4,branch_id=$5,planned_start=$6,planned_end=$7,important=$8,customer_risk=$9,parent_id=$10,code=$11,price=COALESCE($12,price),custom_fields=COALESCE($13,custom_fields),company_id=$14,result_required=COALESCE($15,result_required),priority=COALESCE($16,priority),critical=COALESCE($17,critical),client_deal_id=$18,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[id,input.title,input.description,owner.id,branch,input.plannedStart,input.plannedEnd,input.important,input.customerRisk,input.parentId,before.source_fields?.ID||before.bitrix_id?bitrixLocalCode(input.title,before.creator_id===owner.id,input.acceptanceRequired??before.bitrix_task_control,{},before.code):input.title.split(/\s/)[0],input.price??null,input.customFields===undefined?null:JSON.stringify(input.customFields),companyId,resultRequiredByCode(input.title)??input.resultRequired??null,input.priority??null,input.critical??null,dealId])).rows[0];
 if(input.acceptanceRequired!==undefined){
  await db.query('UPDATE tasks SET acceptance_required=$2 WHERE id=$1',[id,input.acceptanceRequired]);
  after.acceptance_required=input.acceptanceRequired;
 }
 const resultOverride=input.resultRequirementOverride===undefined?before.result_requirement_override??null:input.resultRequirementOverride;
 if(resultOverride!==null||before.result_requirement_override!=null){
  const resolved=resultOverride??resultRequiredByCode(after.title)??input.resultRequired??after.result_required??true;
  await db.query('UPDATE tasks SET result_requirement_override=$2,result_required=$3 WHERE id=$1',[id,resultOverride,resolved]);
  after.result_requirement_override=resultOverride;
  after.result_required=resolved;
 }
 await provider.applyApprovedChange(db,after,before.version);
 await keepTaskApprovals(db,before,after,editedApprovalFields(before,after),'ruspet',u.id);
 if(before.assignee_id!==after.assignee_id){
  await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[id]);
  await notifyTaskAssignment(db,after,u.id,'Вам назначили задачу');
 }
 if(isWorkingUser(u,before.creator_id)&&(before.title!==after.title||before.description!==after.description)){
  const answered=await db.query<{requested_by:string}>(`UPDATE task_delegation_clarifications SET resolved_at=now()
   WHERE task_id=$1 AND resolved_at IS NULL RETURNING requested_by`,[id]);
  if(answered.rows[0]){
   const reply=await event(db,id,u.id,'delegation_clarification_answered','Постановщик уточнил задачу для делегирования');
   await db.query('UPDATE task_delegation_clarifications SET resolved_event_id=$2 WHERE task_id=$1',[id,reply]);
   for(const recipient of new Set([answered.rows[0].requested_by,after.assignee_id])){
    if(!isWorkingUser(u,recipient))await notify(db,id,recipient,'Постановщик уточнил задачу #'+id+'. Можно вернуться к делегированию.','delegation-answer:'+reply+':'+recipient);
   }
  }
 }
 await refreshTaskFindings(db,after,u);
 await event(db,id,u.id,'task_edited','Изменены параметры задачи, проверки обновлены.',{before,after,reason,editPermissionId});return {id};
});}
export async function editTaskPrice(u:User,id:string,price:number,version:number,reason=''){
 return recordTaskAction(u,id,'Изменение цены задачи',()=>transaction(async db=>{
  const before=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(before&&canSee(u,before),404,'Задача недоступна.');
  assert(canEditTaskPrice(u,before),403,'Цену открытой задачи может менять постановщик или администратор.');
  assert(before.version===version,409,'Задача изменилась. Обновите карточку.');
  if(taskPrice(before)===price)return {id};
  const after=(await db.query<Task>('UPDATE tasks SET price=$2,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[id,price])).rows[0];
  await provider.applyApprovedChange(db,after,before.version);
  await keepTaskApprovals(db,before,after,['price'],'ruspet',u.id);
  await refreshTaskFindings(db,after,u);
  await event(db,id,u.id,'task_edited','Изменена цена задачи',{before,after,reason});
  return {id};
 }));
}

export async function queueResultApproval(db:Db,task:Task,requesterId:string,result:string,route:Step[],additional=task.completion_reviewers??[]){
 const approvalId=randomUUID(),cfg=await config(db);
 await db.query(`INSERT INTO approvals(id,task_id,requester_id,type,reason,plan,task_version,state,route,route_version,additional_reviewers)
  VALUES($1,$2,$3,'completion',$4,$5,$6,'pending',$7,$8,$9)`,[approvalId,task.id,requesterId,'Результат передан на приёмку',result,task.version,JSON.stringify(route),cfg.version,additional]);
 await event(db,task.id,requesterId,'approval_requested','Результат передан на приёмку',{approvalId,route,plan:result});
 await queueDeadlineHistories(db,[task.id]);
 if(route[0].userId!==requesterId)await notify(db,task.id,route[0].userId,'Проверьте результат по задаче #'+task.id,`approval:${approvalId}:0`);
}
async function reviewTaskCore(u:User,id:string,action:'submit'|'accept'|'return'|'complete'|'record',comment:string,version:number,fileIds:string[]=[],selected:string[]=[],
 expectedApproval?:{id:string;step:number;revision:number}|null,reuseResultId?:string){return transaction(async db=>{
 const [before]=await withTaskApprovalWatches(db,(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows);
 const deciding=action==='accept'||action==='return';
 assert(before&&(canSee(u,before)||deciding&&await hasTaskApprovalAccess(db,before,u)),404,'Задача недоступна.');
 assert(before.version===version,409,'Задача изменилась. Обновите карточку.');
 if(reuseResultId)assert(!deciding&&action!=='record'&&!comment.trim()&&!fileIds.length,400,'Выберите сохранённый результат либо введите новый.');
 if(action==='record'){
  assert(before.status==='active'&&canRequest(u,before),403,'Добавить результат можно к задаче в работе.');
  assert(!selected.length&&(comment.trim().length>=5||fileIds.length),400,'Опишите результат или приложите файл.');
  const resultId=randomUUID();
  await db.query(`INSERT INTO task_submissions(id,task_id,round,result,author_id,state)
   SELECT $1,$2,coalesce(max(round),0)+1,$3,$4,'recorded' FROM task_submissions WHERE task_id=$2`,[resultId,id,comment,u.id]);
  const files=await attachResultFiles(db,u,id,resultId,fileIds);
  await event(db,id,u.id,'result_recorded','Добавлен промежуточный результат',{before,after:before,comment,files});
  if(!isWorkingUser(u,before.creator_id))await notify(db,id,before.creator_id,'Добавлен результат по задаче #'+id,'result-recorded:'+resultId);
  return {state:before.status};
 }
 if(action==='submit'||action==='complete')await requireTaskAcceptance(u,before,db);
 const hierarchy=action==='submit'||action==='complete'?await approvalHierarchy(db,true):null;
 const policy=taskApprovalPolicy(before),hasPolicy=!!policy.letter||policy.sales;
 const scope=approvalScope(hierarchy);
 if(selected.length){
  assert((action==='complete'||action==='submit')&&before.status==='active'&&canRequest(u,before),403,'Допсогласующих можно выбрать при сдаче открытой задачи.');
  action='submit';
 }
 if(action==='submit'){
  assert(canRequest(u,before),403,'Нет права сдавать задачу.');
  assert(before.status==='active',409,'Задача уже передана или завершена.');
  assert(selected.length||!bitrixAllowsDirectCompletion(before),409,'Приёмка отключена в Битрикс24. Выберите «Завершить задачу».');
  if(!hasPolicy&&!selected.length&&before.creator_id===before.assignee_id&&before.acceptance_required===true)
   assert(before.completion_reviewer_id||before.completion_reviewers?.length,409,'Назначьте другого принимающего в согласованиях задачи.');
 }
 else if(action==='complete')assert(canComplete(u,before,scope),403,'Завершите свою задачу или примите результат на приёмке.');
 else assert(before.status==='review',409,'Задача не ожидает приёмки.');
 const requester=[before.creator_id,before.assignee_id].find(id=>isWorkingUser(u,id))??u.id;
 const extras=before.completion_reviewers??[];
 const {route,additional}=action==='submit'&&(hasPolicy||selected.length||extras.length||before.completion_reviewer_id||before.acceptance_required===true||hierarchy)?
  await buildTaskReviewerRoute(db,before,u,(await completionPolicySteps(db,before,requester))
   .filter(step=>!selected.length||step.userId!==requester),extras,selected,'completion'):{route:[],additional:extras};
 if(action==='submit'&&!route.length){
  if(hasPolicy){
   if(policy.letter==='З'&&!policy.sales)assert(isWorkingUser(u,before.assignee_id),403,'Задачу с кодом «З» завершает исполнитель.');
   action='complete';
  }else if(extras.length||before.completion_reviewer_id)assert(false,422,'Выберите другого согласующего для этой задачи.');
 }
 if(action==='return')assert(comment.trim().length>=5,400,'Укажите причину возврата, минимум 5 символов.');
 assert(!fileIds.length||action==='submit'||action==='complete',400,'Добавляйте файлы при сдаче результата или закрытии задачи.');
 const saved=(action==='submit'||action==='complete')&&!comment.trim()&&!fileIds.length?
  (await db.query<{id:string;result:string}>(`SELECT id,result FROM task_submissions
   WHERE task_id=$1 AND withdrawn_at IS NULL AND (state='recorded' AND $2::uuid IS NULL OR id=$2 AND state IN ('recorded','returned','accepted'))
   ORDER BY round DESC LIMIT 1`,[id,reuseResultId??null])).rows[0]:undefined;
 if(reuseResultId)assert(saved,409,'Сохранённый результат недоступен. Откройте актуальную карточку.');
 if(saved)comment=saved.result;
 if((action==='submit'||action==='complete')&&taskRequiresResult(before))
  assert(comment.trim().length>=5||fileIds.length||saved&&
   (await db.query('SELECT 1 FROM task_result_files WHERE submission_id=$1 LIMIT 1',[saved.id])).rowCount,
   400,'Укажите результат (минимум 5 символов) или приложите файл.');
 const pending=(await db.query<Approval>("SELECT * FROM approvals WHERE task_id=$1 AND state='pending' AND canceled_at IS NULL FOR UPDATE",[id])).rows[0];
 if(expectedApproval!==undefined)assert(expectedApproval?
  pending?.id===expectedApproval.id&&pending.action_revision===expectedApproval.revision&&pending.current_step===expectedApproval.step:!pending,
  409,'Этап приёмки изменился. Откройте актуальную задачу.');
 if(pending?.type==='completion'&&!pending.cancel_task&&activeTaskApproval(before,pending)&&(action==='accept'||action==='return')){
  const decision=await decideCore(u,pending.id,{decision:action==='accept'?'approve':'reject',comment,
   expectedStep:pending.current_step,expectedRevision:pending.action_revision});
  return {state:decision.state==='approved'?'completed':decision.state==='rejected'?'active':'review'};
 }
 if(action==='accept'||action==='return')assert(canReview(u,before),403,'Результат принимает постановщик задачи.');
 if(pending?.type==='deadline'&&(action==='submit'||action==='complete')){
  await cancelTaskApproval(db,pending,u.id,action==='submit'?'Запрос на перенос снят при сдаче результата':'Запрос на перенос снят при завершении задачи');
 }else assert(!pending,409,'Сначала завершите активное согласование.');
 const completing=action==='accept'||action==='complete';
 const status=action==='submit'?'review':completing?'completed':'active';
 const after=(await db.query("UPDATE tasks SET status=$2,completed_at=CASE WHEN $2='completed' THEN now() ELSE NULL END,version=version+1,updated_at=now() WHERE id=$1 RETURNING *",[id,status])).rows[0];
 await provider.applyApprovedChange(db,after,before.version);
 let files:{id:string;name:string}[]=[];
 if(action==='submit'||action==='complete'&&(comment.trim()||fileIds.length||saved)){
  const submissionId=randomUUID();
  await db.query(`INSERT INTO task_submissions(id,task_id,round,result,author_id,state,decided_at)
   SELECT $1,$2,coalesce(max(round),0)+1,$3,$4,$5,CASE WHEN $5='accepted' THEN clock_timestamp() END FROM task_submissions WHERE task_id=$2`,
   [submissionId,id,comment,u.id,completing?'accepted':'review']);
  files=await attachResultFiles(db,u,id,submissionId,fileIds);
  if(saved)files=(await db.query<{id:string;name:string}>(`INSERT INTO task_result_files(id,task_id,owner_id,submission_id,name,content)
   SELECT gen_random_uuid(),task_id,owner_id,$2,name,content FROM task_result_files WHERE submission_id=$1 RETURNING id,name`,[saved.id,submissionId])).rows;
 }
 else await db.query("UPDATE task_submissions SET state=$2,reviewer_id=$3,remark=$4,decided_at=now() WHERE task_id=$1 AND state='review' AND withdrawn_at IS NULL",[id,completing?'accepted':'returned',u.id,comment||null]);
 const labels={submit:'Работа передана на приёмку',accept:'Результат принят, задача завершена',return:'Задача возвращена в работу',complete:isWorkingUser(u,before.creator_id)?'Задача завершена постановщиком':'Задача завершена исполнителем'};
 if(comment.trim())await db.query("INSERT INTO comments(id,task_id,author_id,body,kind) VALUES($1,$2,$3,$4,'review')",[randomUUID(),id,u.id,comment]);
 await event(db,id,u.id,completing?'task_completed':action==='submit'?'review_submitted':'review_returned',labels[action],
  {before,after,comment,files,...(saved?{reusedResultId:saved.id}:{}),...(route.length?{waitingForApproval:true,
   localReview:route.length>1||route[0].userId!==after.creator_id||additional.length>0||before.approval_watch_required===true}:{})});
 await refreshTaskFindings(db,after,u);
 if(completing)await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[id]);
 if(route.length)await queueResultApproval(db,after,u.id,comment,route,additional);
 else if(!isWorkingUser(u,action==='submit'?before.creator_id:before.assignee_id))await notify(db,id,action==='submit'?before.creator_id:before.assignee_id,`${labels[action]} · #${id} · ${u.name}${comment.trim()?': '+comment:''}`,`review:${id}:${after.version}`);
 return {state:status};
});}

export async function taskAssignees(u:User,id:string,db:Db=pool){
 const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
 assert(task&&canSee(u,task),404,'Задача недоступна.');
 assert((await taskEditAccess(u,task,db)).canEdit,403,'Нет права редактировать задачу.');
 return (await db.query<User>(`SELECT u.id,u.name,u.role,u.branch_id,u.position FROM users u
  WHERE ${activeStaff} OR u.id=$1 ORDER BY u.name`,[task.assignee_id])).rows
  .filter(person=>u.id===task.creator_id||globalAccess(u)||person.id===task.assignee_id||person.id===u.id||u.role==='branch_manager'&&branchCovers(u.branch_id,person.branch_id));
}

export async function editTask(...args:Parameters<typeof editTaskCore>){return recordTaskAction(args[0],args[1],'Изменение параметров задачи',()=>editTaskCore(...args));}

export async function reviewTask(...args:Parameters<typeof reviewTaskCore>){
 return recordTaskAction(args[0],args[1],'Приёмка / сдача результата',()=>reviewTaskCore(...args),args[2]==='accept'||args[2]==='return');
}

export function canTransferTaskRole(actor:User,task:Task){
 return task.status==='active'&&(isWorkingUser(actor,task.creator_id)||canManage(actor)&&canSee(actor,task));
}
async function applyTaskRole(db:Db,actor:User,task:Task,role:'assignee'|'creator',personId:string){
 const after=(await db.query<Task>(`UPDATE tasks SET
  creator_id=CASE WHEN $2='creator' THEN $3 ELSE creator_id END,
  assignee_id=CASE WHEN $2='assignee' THEN $3 ELSE assignee_id END,
  version=version+1,updated_at=now() WHERE id=$1 RETURNING *`,[task.id,role,personId])).rows[0];
 await provider.applyApprovedChange(db,after,task.version);
 await keepTaskApprovals(db,task,after,[role==='creator'?'creator_id':'assignee_id'],'ruspet',actor.id);
 if(role==='creator'){
  await db.query('INSERT INTO task_approval_observers(task_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[task.id,task.creator_id]);
 }else{
  await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[task.id]);
  await notifyTaskAssignment(db,after,actor.id,'Вам передали задачу');
 }
 await refreshTaskFindings(db,after,actor);
 await event(db,task.id,actor.id,'task_edited',role==='creator'?'Задача передана другому постановщику':'Задача передана другому исполнителю',{before:task,after});
 await recordTaskBarrier(db,actor,task.id,'Передача роли в задаче');
 return after;
}

export async function transferTaskRole(actor:User,id:string,role:'assignee'|'creator',personId:string,version:number){
 return transaction(async db=>{
  await lockDelegationChain(db,id);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(actor,task),404,'Задача недоступна.');
  assert(canTransferTaskRole(actor,task),403,'Передать роль может постановщик или руководитель с доступом к задаче в работе.');
  if(role==='assignee')assert(actor.role==='admin'||!isWorkingUser(actor,task.assignee_id)||isWorkingUser(actor,task.creator_id),
   403,'Запросите смену исполнителя у постановщика.');
  assert(task.version===version,409,'Задача изменилась. Откройте актуальную карточку.');
  const previous=role==='creator'?task.creator_id:task.assignee_id;
  if(personId===previous)return {id};
  const candidate=(await newTaskAssignees(actor,db)).find(user=>user.id===personId);
  assert(candidate,400,'Этот сотрудник недоступен для назначения.');
  assert(role==='creator'||personId!==task.completion_reviewer_id,422,'Сначала назначьте другого принимающего.');
  if(role==='creator'){
   const same=isWorkingUser(actor,personId);
   await db.query(`INSERT INTO task_creator_handoffs(task_id,creator_id,previous_creator_id,accepted_at)
    VALUES($1,$2,$3,CASE WHEN $4 THEN now() END) ON CONFLICT(task_id) DO UPDATE
    SET creator_id=excluded.creator_id,previous_creator_id=excluded.previous_creator_id,accepted_at=excluded.accepted_at,created_at=now()`,[id,personId,previous,same]);
   await db.query("UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND dedupe_key LIKE 'role-transfer:%' AND read_at IS NULL",[id]);
   if(!same){
    await event(db,id,actor.id,'creator_handoff_requested','Запрошена передача роли постановщика',{from:previous,to:personId});
    await notify(db,id,personId,actor.name+' предлагает вам стать постановщиком задачи #'+id,'role-transfer:'+id+':'+randomUUID());
    return {id,pending:true};
   }
   await applyTaskRole(db,actor,task,role,personId);
  }else{
   await applyTaskRole(db,actor,task,role,personId);
  }
  return {id};
 });
}

export async function acceptCreatorHandoff(actor:User,id:string){
 return transaction(async db=>{
  await lockDelegationChain(db,id);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  const handoff=(await db.query<{creator_id:string;previous_creator_id:string|null;accepted_at:string|null}>(
   'SELECT creator_id,previous_creator_id,accepted_at FROM task_creator_handoffs WHERE task_id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&handoff&&isWorkingUser(actor,handoff.creator_id),404,'Передача роли недоступна.');
  if(handoff.accepted_at)return {ok:true};
  assert(task.creator_id===(handoff.previous_creator_id??handoff.creator_id)&&task.status==='active',409,'Задача изменилась. Попросите постановщика отправить новый запрос.');
  if(handoff.previous_creator_id){
   await applyTaskRole(db,actor,task,'creator',handoff.creator_id);
   await notify(db,id,handoff.previous_creator_id,actor.name+' принял роль постановщика задачи #'+id,'role-transfer-confirmed:'+id+':'+task.version);
  }
  await db.query('UPDATE task_creator_handoffs SET accepted_at=now() WHERE task_id=$1',[id]);
  await db.query("UPDATE outbox SET read_at=coalesce(read_at,now()) WHERE task_id=$1 AND recipient_id=$2 AND dedupe_key LIKE 'role-transfer:%'",[id,handoff.creator_id]);
  await event(db,id,actor.id,'creator_handoff_accepted','Новый постановщик принял роль');
  return {ok:true};
 });
}
export async function requestAssigneeChange(actor:User,id:string,personId:string,version:number,reason:string){
 return transaction(async db=>{
  await lockDelegationChain(db,id);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&task.status==='active'&&isWorkingUser(actor,task.assignee_id),404,'Запрос может отправить текущий исполнитель.');
  assert(task.version===version,409,'Задача изменилась. Откройте актуальную карточку.');
  assert(!isWorkingUser(actor,task.creator_id)&&personId!==task.assignee_id&&personId!==task.completion_reviewer_id,422,'Выберите другого исполнителя.');
  assert((await newTaskAssignees(actor,db)).some(user=>user.id===personId),400,'Этот сотрудник недоступен для назначения.');
  const revision=randomUUID();
  await db.query(`INSERT INTO task_assignee_requests(task_id,assignee_id,creator_id,proposed_id,reason,revision)
   VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(task_id) DO UPDATE SET
   assignee_id=excluded.assignee_id,creator_id=excluded.creator_id,proposed_id=excluded.proposed_id,reason=excluded.reason,
   revision=excluded.revision,created_at=now(),decision=NULL`,[id,task.assignee_id,task.creator_id,personId,reason,revision]);
  await db.query("UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND dedupe_key LIKE 'assignee-change:%' AND read_at IS NULL",[id]);
  await event(db,id,actor.id,'assignee_change_requested','Исполнитель предложил переназначить задачу',{personId,reason,revision});
  await notify(db,id,task.creator_id,actor.name+' просит сменить исполнителя задачи #'+id,'assignee-change:'+revision);
  return {id,pending:true};
 });
}

export async function decideAssigneeChange(actor:User,id:string,revision:string,decision:'approve'|'reject'){
 return transaction(async db=>{
  await lockDelegationChain(db,id);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&isWorkingUser(actor,task.creator_id),404,'Решение принимает постановщик.');
  const {rows:[request]}=await db.query<{assignee_id:string;creator_id:string;proposed_id:string;decision:string|null}>(`SELECT
   assignee_id,creator_id,proposed_id,decision FROM task_assignee_requests WHERE task_id=$1 AND revision=$2 FOR UPDATE`,[id,revision]);
  assert(request&&task.status==='active'&&task.assignee_id===request.assignee_id&&task.creator_id===request.creator_id&&!request.decision,409,'Запрос уже обработан или участники задачи изменились.');
  if(decision==='approve'){
   assert(request.proposed_id!==task.completion_reviewer_id&&(await newTaskAssignees(actor,db)).some(user=>user.id===request.proposed_id),
    422,'Предложенного сотрудника сейчас нельзя назначить.');
   await applyTaskRole(db,actor,task,'assignee',request.proposed_id);
  }
  await db.query('UPDATE task_assignee_requests SET decision=$2 WHERE task_id=$1',[id,decision]);
  await db.query('UPDATE outbox SET read_at=coalesce(read_at,now()) WHERE dedupe_key=$1',['assignee-change:'+revision]);
  await event(db,id,actor.id,'assignee_change_decision',decision==='approve'?'Постановщик согласовал смену исполнителя':'Постановщик отклонил смену исполнителя',{revision,decision});
  await notify(db,id,request.assignee_id,actor.name+(decision==='approve'?' согласовал':' отклонил')+' смену исполнителя задачи #'+id,'assignee-change-decision:'+revision);
  return {id,decision};
 });
}
