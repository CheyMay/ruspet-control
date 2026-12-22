import {activeTaskApproval,additionalReviewerLabel} from '../shared/actions.js';
import {lockDelegationChain} from './delegation-lock.js';
import {z} from 'zod';
import {transaction,type Db} from './db.js';
import {assert,canManage,canSee} from './domain.js';
import {isWorkingUser} from '../shared/work-user.js';
import type {Approval,Step,Task,User} from '../shared/types.js';
import {event,notify} from './service.js';
import {completionPolicySteps,withCompletionCreator} from './approval-policy.js';
import {approvalLetter} from '../shared/approval-policy.js';

export const reviewers=z.array(z.string().trim().min(1).max(100)).max(8);
export const reviewerInput=z.object({deadline:reviewers,completion:reviewers,completionReviewerId:z.string().min(1).max(100).nullable().optional(),
 revision:z.number().int().nonnegative()});
export const canConfigureTaskReviewers=(actor:User,task:Task)=>canManage(actor)||isWorkingUser(actor,task.creator_id);
const canAddTaskReviewers=(actor:User,task:Task)=>canConfigureTaskReviewers(actor,task)||isWorkingUser(actor,task.assignee_id);
const keepObserver=(db:Db,taskId:string,userId:string)=>db.query('INSERT INTO task_approval_observers(task_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[taskId,userId]);

export async function reviewerCandidates(db:Db,task:Task){
 return (await db.query<User>(`SELECT u.* FROM users u JOIN ruspet_active_staff s USING(id) WHERE NOT u.root_access
  AND (EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)
   OR (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id)
    AND EXISTS(SELECT 1 FROM telegram_binding b WHERE b.user_id=u.id))) ORDER BY u.name,u.id`)).rows.filter(u=>canSee(u,task)||canManage(u));
}

export async function buildTaskReviewerRoute(db:Db,task:Task,user:User,base:Step[],configured:string[],selected:string[],kind:'completion'|'deadline'|'cancel',preview=false){
 const requester=[task.creator_id,task.assignee_id].find(id=>isWorkingUser(user,id))??user.id;
 const existing=appendTaskReviewers(base,configured,requester);
 const people=preview||selected.length?await reviewerCandidates(db,task):[];
 const candidates=people.filter(person=>person.id!==task.assignee_id&&!isWorkingUser(user,person.id)&&!existing.some(step=>step.userId===person.id));
 assert(selected.every(id=>candidates.some(person=>person.id===id)),422,'Выберите сотрудников вне текущего маршрута.');
 const additional=[...new Set([...configured,...selected])];
 assert(additional.length<=8,422,'В заявке может быть до восьми дополнительных согласующих.');
 const combined=appendTaskReviewers(base,additional,requester);
 const route=kind==='completion'?await withCompletionCreator(db,task,requester,combined):combined;
 await validateAdditionalReviewers(db,task,additional,route,preview||selected.length?people:undefined);
 return {route,additional,candidates:candidates.map(({id,name})=>({id,name})),remaining:8-configured.length};
}

export async function taskReviewerSettings(db:Db,actor:User,task:Task){
 if(!canAddTaskReviewers(actor,task))return null;
 const deadline=task.deadline_reviewers??[],completion=task.completion_reviewers??[];
 const candidates=task.status==='active'||task.status==='review'?await reviewerCandidates(db,task):[];
 const existing=[...new Set([...deadline,...completion])].filter(id=>!candidates.some(user=>user.id===id));
 const people=candidates.map(({id,name})=>({id,name,available:true}));
 if(existing.length){
  const unavailable=(await db.query<Pick<User,'id'|'name'>>('SELECT id,name FROM users WHERE id=ANY($1)',[existing])).rows;
  people.push(...unavailable.map(({id,name})=>({id,name,available:false})));
 }
 return {deadline,completion,revision:task.reviewer_revision??0,editable:task.status==='active'||task.status==='review',
  canReplace:canConfigureTaskReviewers(actor,task),completionReviewerId:task.completion_reviewer_id??null,people};
}

export async function setTaskReviewers(actor:User,id:string,input:z.infer<typeof reviewerInput>){
 return transaction(async db=>{
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(actor,task),404,'Задача недоступна.');
  assert(canAddTaskReviewers(actor,task),403,'Настройки доступны участникам активной задачи.');
  assert(task.status==='active'||task.status==='review',409,'Настройте согласующих для открытой задачи.');
  assert((task.reviewer_revision??0)===input.revision,409,'Согласующие уже изменились. Откройте задачу заново.');
  const deadline=[...new Set(input.deadline)],completion=[...new Set(input.completion)];
  assert(completion.every(id=>id!==task.assignee_id&&id!==task.creator_id),422,'Дополнительную приёмку поручите другому сотруднику.');
  const canReplace=canConfigureTaskReviewers(actor,task);
  const assigned=input.completionReviewerId===undefined?task.completion_reviewer_id??null:input.completionReviewerId;
  assert(!approvalLetter(task)||assigned===(task.completion_reviewer_id??null),422,'Для этой задачи основной согласующий определяется по коду.');
  assert(canReplace||(assigned===(task.completion_reviewer_id??null)&&
   (task.deadline_reviewers??[]).every((id,i)=>deadline[i]===id)&&(task.completion_reviewers??[]).every((id,i)=>completion[i]===id)),
  403,'Исполнитель может добавить согласующего. Для замены или удаления обратитесь к постановщику или руководителю.');
  assert(canReplace||!deadline.includes(actor.id)||(task.deadline_reviewers??[]).includes(actor.id),403,'Выберите другого согласующего.');
  const allowed=new Set((await reviewerCandidates(db,task)).map(user=>user.id));
  assert([...deadline,...completion].every(id=>allowed.has(id)),422,'Выберите сотрудников с действующим доступом к задаче.');
  assert(!assigned||allowed.has(assigned)&&assigned!==task.assignee_id&&assigned!==task.creator_id&&!completion.includes(assigned),422,
   'Выберите другого сотрудника для основного этапа приёмки.');
  await db.query('UPDATE tasks SET deadline_reviewers=$2,completion_reviewers=$3,completion_reviewer_id=$4,reviewer_revision=reviewer_revision+1 WHERE id=$1',
   [id,deadline,completion,assigned]);
  if(assigned!==(task.completion_reviewer_id??null))await keepObserver(db,id,task.completion_reviewer_id??task.creator_id);
  const pending=task.status==='review'?(await db.query<Approval>(
   "SELECT * FROM approvals WHERE task_id=$1 AND state='pending' AND canceled_at IS NULL FOR UPDATE",[id])).rows[0]:undefined;
  if(pending?.type==='completion'&&!pending.cancel_task&&activeTaskApproval(task,pending)){
   // Only additions apply to the live request. Replacements use its versioned editor.
   const added=completion.filter(person=>!task.completion_reviewers?.includes(person)&&
    !pending.route.some(step=>step.userId===person)&&!pending.additional_reviewers?.includes(person));
   if(added.length){
    assert(!added.includes(pending.requester_id),422,'Автор сдачи не может принять собственную работу.');
    await appendOpenReviewers(db,actor,task,pending,added,'Добавлены в карточке задачи');
   }
  }else if(task.status==='review'&&(completion.length||assigned)&&!pending){
   const {rows:[submission]}=await db.query<{author_id:string;result:string}>(`SELECT author_id,result FROM task_submissions
    WHERE task_id=$1 AND state='review' AND withdrawn_at IS NULL ORDER BY round DESC LIMIT 1`,[id]);
   const requester=submission?.author_id??task.assignee_id;
   const route=await withCompletionCreator(db,task,requester,appendTaskReviewers(
    await completionPolicySteps(db,{...task,completion_reviewer_id:assigned},requester),completion,requester));
   assert(route.length&&!route.some(step=>step.userId===requester),422,'Выберите принимающего, который не сдавал эту задачу.');
   const {queueResultApproval}=await import('./workflow.js');
   await queueResultApproval(db,{...task,completion_reviewers:completion,completion_reviewer_id:assigned},requester,submission?.result??'',route);
  }
  if(task.completion_reviewers?.length&&!completion.length){
   await db.query(`INSERT INTO delegation_review_checks(source_id,trigger_task_id)
    SELECT $1,id FROM tasks WHERE delegated_from_id=$1 AND status='completed' ORDER BY completed_at DESC,id LIMIT 1
    ON CONFLICT(source_id) DO NOTHING`,[id]);
  }
  await event(db,id,actor.id,'task_reviewers_changed','Изменены согласующие задачи',{deadline,completion,completionReviewerId:assigned});
  return {ok:true};
 });
}

export function appendTaskReviewers(route:Step[],ids:string[],requester:string){
 const seen=new Set([requester,...route.map(step=>step.userId)]);
 const extra:Step[]=[];
 for(const userId of ids){
  if(seen.has(userId))continue;
  seen.add(userId);extra.push({userId,label:additionalReviewerLabel});
 }
 return [...route,...extra];
}

export async function validateAdditionalReviewers(db:Db,task:Task,ids:string[],route:Step[],people?:User[]){
 const additional=route.filter(step=>step.substituteFor||step.label===additionalReviewerLabel&&ids.includes(step.userId)).map(step=>step.userId);
 if(!additional.length)return;
 const allowed=new Set((people??await reviewerCandidates(db,task)).map(user=>user.id));
 assert(additional.every(id=>allowed.has(id)),422,'У дополнительного согласующего больше нет доступа. Обновите список в карточке.');
}

async function appendOpenReviewers(db:Db,actor:User,task:Task,approval:Approval,ids:string[],reason:string){
 const {id,current_step:step}=approval,revision=approval.action_revision+1;
 assert((approval.additional_reviewers??[]).length+ids.length<=8,422,'В заявке может быть до восьми дополнительных согласующих.');
 const combined=appendTaskReviewers(approval.route,ids,approval.requester_id);
 const route=approval.type==='completion'&&!approval.cancel_task?
  await withCompletionCreator(db,task,approval.requester_id,combined,step):combined;
 await db.query('UPDATE approvals SET route=$2,action_revision=$3,additional_reviewers=additional_reviewers || $4::text[] WHERE id=$1',
  [id,JSON.stringify(route),revision,ids]);
 if(!approval.deferred_until&&(!approval.clarification_requested_at||approval.clarification_answered_at))
  await notify(db,task.id,route[step].userId,'Обновился маршрут согласования · #'+task.id,`approval:${id}:added:${revision}`);
 await event(db,task.id,actor.id,'approval_reviewer_added','Добавлены согласующие в открытое согласование',
  {approvalId:id,reviewerId:ids[0],reviewerIds:ids,reason,previousRoute:approval.route,route});
}

export const reviewerReplacementInput=z.object({userId:z.string().trim().min(1).max(100).optional(),userIds:reviewers.optional(),
 reason:z.string().trim().min(5).max(500),revision:z.number().int().positive(),step:z.number().int().nonnegative(),
 targetStep:z.number().int().nonnegative().optional(),action:z.enum(['replace','append']).default('replace')});

export async function replaceCurrentReviewer(actor:User,id:string,input:z.input<typeof reviewerReplacementInput>){
 const action=input.action??'replace';
 return transaction(async db=>{
  const reference=(await db.query<{task_id:string}>('SELECT task_id FROM approvals WHERE id=$1',[id])).rows[0];
  assert(reference,404,'Согласование недоступно.');
  await lockDelegationChain(db,reference.task_id);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[reference.task_id])).rows[0];
  assert(task&&canSee(actor,task),404,'Согласование недоступно.');
  assert(canAddTaskReviewers(actor,task),403,'Согласование доступно участникам задачи.');
  const approval=(await db.query<Approval>('SELECT * FROM approvals WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(activeTaskApproval(task,approval)&&approval.action_revision===input.revision&&approval.current_step===input.step,
   409,'Этап согласования изменился. Откройте актуальную заявку.');
  const target=input.targetStep??input.step;
  const current=approval.route[target];
  const ids=[...new Set(action==='append'&&input.userIds?input.userIds:input.userId?[input.userId]:[])];
  assert(ids.length&&ids.every(userId=>userId!==approval.requester_id&&userId!==task.assignee_id&&
   !approval.route.some(step=>step.userId===userId)),422,'Выберите сотрудников вне состава этого согласования.');
  if(action==='append')assert(ids.every(userId=>!approval.additional_reviewers?.includes(userId)),422,'Сотрудник уже добавлен в этот запрос.');
  if(action==='replace')assert(current&&target>=input.step&&!current.requiredByPolicy,422,'Этот этап определяется по буквенному коду или важности задачи.');
  const candidates=new Set((await reviewerCandidates(db,task)).map(person=>person.id));
  assert(ids.every(userId=>candidates.has(userId)),422,'У выбранных сотрудников нет действующего доступа.');
  const [userId]=ids;
  if(action==='replace'&&!canConfigureTaskReviewers(actor,task)){
   const details={approvalId:id,step:target,from:current.userId,to:userId,reason:input.reason};
   const request=(await db.query(`SELECT 1 FROM task_events WHERE task_id=$1 AND actor_id=$2 AND kind='approval_reviewer_requested'
    AND data @> $3::jsonb AND data->>'revision'=$4 LIMIT 1`,[task.id,actor.id,JSON.stringify(details),String(input.revision)])).rowCount;
   if(!request){
    const eventId=await event(db,task.id,actor.id,'approval_reviewer_requested','Запрошена замена согласующего',{...details,revision:input.revision});
    await notify(db,task.id,task.creator_id,'Запрошена замена согласующего · #'+task.id+' · '+input.reason,'approval:'+id+':replacement:'+eventId);
   }
   return {ok:true,requested:true};
  }
  const revision=approval.action_revision+1;
  if(action==='append'){
   await appendOpenReviewers(db,actor,task,approval,ids,input.reason);
   return {ok:true};
  }
  const original=current.substituteFor??current.userId;
  const replaced=approval.route.map((step,index)=>index===target?{...step,userId,substituteFor:original}:step);
  const route=approval.type==='completion'&&!approval.cancel_task?
   await withCompletionCreator(db,task,approval.requester_id,replaced,approval.current_step):replaced;
  const change=approval.task_change?{...approval.task_change,routeIssue:false}:null;
  await db.query(`UPDATE approvals SET route=$2,action_revision=$3,
   deferred_until=CASE WHEN $5 THEN NULL ELSE deferred_until END,
   task_change=CASE WHEN $5 THEN $4 ELSE task_change END WHERE id=$1`,
   [id,JSON.stringify(route),revision,change?JSON.stringify(change):null,target===input.step]);
  await keepObserver(db,task.id,current.userId);
  await db.query(`UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND recipient_id=$2 AND withdrawn_at IS NULL
   AND split_part(dedupe_key,':',2)=$3 AND split_part(dedupe_key,':',1) IN ('approval','clarification-answer','defer')`,
  [task.id,current.userId,id]);
  await event(db,task.id,actor.id,'approval_reviewer_replaced',target===input.step?'Заменён согласующий на текущем этапе':'Заменён согласующий на будущем этапе',
   {approvalId:id,step:target,from:current.userId,to:userId,original,reason:input.reason});
  if(target===input.step&&(!approval.clarification_requested_at||approval.clarification_answered_at))
   await notify(db,task.id,route[input.step].userId,'Вам передано согласование по задаче #'+task.id,`approval:${id}:replace:${revision}`);
  return {ok:true};
 });
}
