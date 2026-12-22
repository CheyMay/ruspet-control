import {randomUUID} from 'node:crypto';
import {completionPolicySteps} from './approval-policy.js';
import {buildTaskReviewerRoute} from './task-reviewers.js';
import {config} from './service.js';
import {z} from 'zod';
import {cancelTaskApproval} from './approval-updates.js';
import {transaction} from './db.js';
import {assertDelegationDeadline,lockDelegationChain} from './delegation-lock.js';
import {assert,canSee} from './domain.js';
import {MockTaskProvider} from './providers.js';
import {event,notify,notifyTaskAssignment,refreshTaskFindings} from './service.js';
import {canConfigureTaskReviewers} from './task-reviewers.js';
import {isWorkingUser} from '../shared/work-user.js';
import type {Approval,Task,User} from '../shared/types.js';

export const lifecycleInput=z.object({action:z.enum(['withdraw','cancel','reopen']),version:z.number().int().positive(),
 reason:z.string().trim().min(5).max(2000)});

export async function changeTaskLifecycle(actor:User,id:string,input:z.infer<typeof lifecycleInput>){
 return transaction(async db=>{
  await lockDelegationChain(db,id);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(actor,task),404,'Задача недоступна.');
  assert(task.version===input.version,409,'Задача изменилась. Откройте актуальную карточку.');
  const pending=(await db.query<Approval>("SELECT * FROM approvals WHERE task_id=$1 AND state='pending' AND canceled_at IS NULL FOR UPDATE",[id])).rows[0];
  const {action,reason}=input;
  if(action==='withdraw'){
   const submission=(await db.query("SELECT * FROM task_submissions WHERE task_id=$1 AND state='review' AND withdrawn_at IS NULL FOR UPDATE",[id])).rows[0];
   assert(task.status==='review'&&submission,409,'На приёмке уже нет открытой сдачи.');
   assert(!submission.automatic&&(isWorkingUser(actor,submission.author_id)||actor.role==='admin'),403,'Отозвать сдачу может её автор или администратор.');
   assert(!pending||pending.type==='completion'&&!pending.cancel_task&&pending.current_step===0,409,'Решение по сдаче уже принято на одном из этапов.');
  }else{
   assert(canConfigureTaskReviewers(actor,task),403,'Действие доступно постановщику или администратору.');
   assert(action==='cancel'?task.status==='active'||task.status==='review':task.status==='completed'||task.status==='canceled',
    409,'Действие недоступно для текущего статуса задачи.');
  }
  if(action==='reopen'||action==='cancel'){
   const parent=task.delegated_from_id&&(await db.query<Task>('SELECT status FROM tasks WHERE id=$1',[task.delegated_from_id])).rows[0];
   assert(!parent||parent.status==='active'||parent.status==='canceled',409,'Сначала верните основную задачу в работу.');
  }
  if(action==='cancel'){
   assert(!pending?.cancel_task,409,'Отмена уже отправлена на согласование.');
   const requester=[task.creator_id,task.assignee_id].find(id=>isWorkingUser(actor,id))??actor.id;
   const steps=(await completionPolicySteps(db,task,requester,true)).filter(step=>!isWorkingUser(actor,step.userId));
   const {route,additional}=await buildTaskReviewerRoute(db,task,actor,steps,task.completion_reviewers??[],[],'cancel');
   if(route.length){
    if(pending)await cancelTaskApproval(db,pending,actor.id,'Запрошена отмена задачи');
    const approvalId=randomUUID();
    await db.query(`INSERT INTO approvals(id,task_id,requester_id,type,reason,plan,task_version,state,route,route_version,additional_reviewers,cancel_task)
     VALUES($1,$2,$3,'completion',$4,'',$5,'pending',$6,$7,$8,true)`,
    [approvalId,id,requester,reason,task.version,JSON.stringify(route),(await config(db)).version,additional]);
    await event(db,id,actor.id,'approval_requested','Запрошено согласование отмены',{approvalId,route,reason,cancelTask:true});
    await notify(db,id,route[0].userId,'Согласуйте отмену задачи #'+id,'approval:'+approvalId+':0');
    return {state:'pending'};
   }
  }
  if(action==='reopen')await assertDelegationDeadline(db,task,task.deadline);
  if(pending)await cancelTaskApproval(db,pending,actor.id,reason);
  const status=action==='cancel'?'canceled':'active';
  const after=(await db.query<Task>(`UPDATE tasks SET status=$2,completed_at=NULL,version=version+1,updated_at=now(),
   assignment_epoch=assignment_epoch+CASE WHEN $3 THEN 1 ELSE 0 END WHERE id=$1 RETURNING *`,[id,status,action==='reopen'])).rows[0];
  await new MockTaskProvider().applyApprovedChange(db,after,task.version);
  if(task.status==='review')await db.query(`UPDATE task_submissions SET state='withdrawn',remark=$2,decided_at=now(),reviewer_id=$3
   WHERE task_id=$1 AND state='review' AND withdrawn_at IS NULL`,[id,reason,actor.id]);
  if(action==='cancel'){
   await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[id]);
   await db.query('UPDATE task_reminders SET enabled=false WHERE task_id=$1',[id]);
   await db.query('UPDATE task_alerts SET canceled_at=now() WHERE task_id=$1 AND canceled_at IS NULL',[id]);
   await db.query('UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND read_at IS NULL AND withdrawn_at IS NULL',[id]);
   await db.query("UPDATE bitrix_operations SET state='canceled',finished_at=now() WHERE task_id=$1 AND attempts=0 AND state='pending'",[id]);
  }else if(action==='reopen')await notifyTaskAssignment(db,after,actor.id,'Задача снова в работе');
  else await db.query("UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND dedupe_key=$2 AND read_at IS NULL AND withdrawn_at IS NULL",[id,'review:'+id+':'+task.version]);
  await refreshTaskFindings(db,after,actor);
  const messages={withdraw:'Исполнитель отозвал сдачу',cancel:'Задача отменена',reopen:'Задача снова открыта'};
  const kinds={withdraw:'review_withdrawn',cancel:'task_canceled',reopen:'task_reopened'};
  await event(db,id,actor.id,kinds[action],messages[action],{before:task,after,reason});
  for(const person of new Set([task.creator_id,task.assignee_id])){
   if(!isWorkingUser(actor,person))await notify(db,id,person,messages[action]+' #'+id+' · '+reason,`task-lifecycle:${id}:${after.version}:${person}`);
  }
  return {state:after.status};
 });
}
