import {additionalReviewerLabel} from '../shared/actions.js';
import {z} from 'zod';
import {transaction,type Db} from './db.js';
import {assert,canSee} from './domain.js';
import {isWorkingUser} from '../shared/work-user.js';
import type {Step,Task,User} from '../shared/types.js';
import {event} from './service.js';

const reviewers=z.array(z.string().trim().min(1).max(100)).max(8);
export const reviewerInput=z.object({deadline:reviewers,completion:reviewers,revision:z.number().int().nonnegative()});
export const canConfigureTaskReviewers=(actor:User,task:Task)=>actor.role==='admin'||isWorkingUser(actor,task.creator_id);

async function reviewerCandidates(db:Db,task:Task){
 return (await db.query<User>(`SELECT u.* FROM users u WHERE NOT u.root_access
  AND (EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)
   OR (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id)
    AND EXISTS(SELECT 1 FROM telegram_binding b WHERE b.user_id=u.id))) ORDER BY u.name,u.id`)).rows.filter(u=>canSee(u,task));
}

export async function taskReviewerSettings(db:Db,actor:User,task:Task){
 if(!canConfigureTaskReviewers(actor,task))return null;
 const deadline=task.deadline_reviewers??[],completion=task.completion_reviewers??[];
 const candidates=task.status==='active'?await reviewerCandidates(db,task):[];
 const existing=[...new Set([...deadline,...completion])].filter(id=>!candidates.some(user=>user.id===id));
 const people=candidates.map(({id,name})=>({id,name,available:true}));
 if(existing.length){
  const unavailable=(await db.query<Pick<User,'id'|'name'>>('SELECT id,name FROM users WHERE id=ANY($1)',[existing])).rows;
  people.push(...unavailable.map(({id,name})=>({id,name,available:false})));
 }
 return {deadline,completion,revision:task.reviewer_revision??0,editable:task.status==='active',people};
}

export async function setTaskReviewers(actor:User,id:string,input:z.infer<typeof reviewerInput>){
 return transaction(async db=>{
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(actor,task),404,'Задача недоступна.');
  assert(canConfigureTaskReviewers(actor,task),403,'Настройки изменяет постановщик или администратор.');
  assert(task.status==='active',409,'Настройте согласующих для задачи в работе.');
  assert((task.reviewer_revision??0)===input.revision,409,'Согласующие уже изменились. Откройте задачу заново.');
  const deadline=[...new Set(input.deadline)],completion=[...new Set(input.completion)];
  assert(completion.every(id=>id!==task.assignee_id&&id!==task.creator_id),422,'Дополнительную приёмку поручите другому сотруднику.');
  const allowed=new Set((await reviewerCandidates(db,task)).map(user=>user.id));
  assert([...deadline,...completion].every(id=>allowed.has(id)),422,'Выберите сотрудников с действующим доступом к задаче.');
  await db.query('UPDATE tasks SET deadline_reviewers=$2,completion_reviewers=$3,reviewer_revision=reviewer_revision+1 WHERE id=$1',[id,deadline,completion]);
  if(task.completion_reviewers?.length&&!completion.length){
   await db.query(`INSERT INTO delegation_review_checks(source_id,trigger_task_id)
    SELECT $1,id FROM tasks WHERE delegated_from_id=$1 AND status='completed' ORDER BY completed_at DESC,id LIMIT 1
    ON CONFLICT(source_id) DO NOTHING`,[id]);
  }
  await event(db,id,actor.id,'task_reviewers_changed','Изменены дополнительные согласующие для будущих запросов',{deadline,completion});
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

export async function validateAdditionalReviewers(db:Db,task:Task,ids:string[],route:Step[]){
 const additional=ids.filter(id=>route.some(step=>step.userId===id&&step.label===additionalReviewerLabel));
 if(!additional.length)return;
 const allowed=new Set((await reviewerCandidates(db,task)).map(user=>user.id));
 assert(additional.every(id=>allowed.has(id)),422,'У дополнительного согласующего больше нет доступа. Обновите список в карточке.');
}

// Upstream changes cannot supply decisions that exist only in the local route.
export async function blocksExternalCompletion(db:Db,task:Task,status:Task['status']){
 if(status===task.status||status==='active'&&task.status!=='review')return false;
 if(task.completion_reviewers?.length)return true;
 return !!(await db.query(`SELECT 1 FROM approvals WHERE task_id=$1 AND type='completion' AND state='pending'
  AND canceled_at IS NULL AND cardinality(additional_reviewers)>0`,[task.id])).rowCount;
}
