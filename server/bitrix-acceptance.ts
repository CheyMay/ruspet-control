import {taskAcceptanceSetting} from '../shared/actions.js';
import {taskApprovalPolicy} from '../shared/approval-policy.js';
import type {Approval,Task} from '../shared/types.js';
import type {Db} from './db.js';
import {event,noticeAuthor,notify} from './service.js';
import {cancelTaskApproval,reconcileLetterApprovals} from './approval-updates.js';

const pendingCompletion=(db:Db,id:string)=>db.query<Approval>(`SELECT * FROM approvals
 WHERE task_id=$1 AND type='completion' AND state='pending' AND canceled_at IS NULL FOR UPDATE`,[id]);

export function canSendReviewToBitrix(task:Task){
 const {letter,sales}=taskApprovalPolicy(task);
 return !sales&&letter!=='З'&&task.creator_id!==task.assignee_id&&!task.completion_reviewers?.length&&
  (letter==='П'||!task.completion_reviewer_id)&&taskAcceptanceSetting(task)!==false;
}

export function acceptsBitrixReviewDecision(before:Task,after:Pick<Task,'status'>){
 return before.status==='review'&&after.status==='active';
}

// Call under the task lock after applying a confirmed portal status.
export async function recordBitrixReviewDecision(db:Db,before:Task,after:Task,actorId:string|null=null){
 if(before.status===after.status)return;
 if(after.status==='review'){
  await reconcileLetterApprovals(db,{taskId:after.id});
  return;
 }
 if(after.status!=='completed'&&!acceptsBitrixReviewDecision(before,after))return;
 const accepted=after.status==='completed';
 const state=accepted?'approved':'rejected';
 const note=accepted?(before.status==='review'?'Результат принят в Битрикс24.':'Задача завершена в Битрикс24.'):
  'Результат возвращён в работу в Битрикс24.';
 const approval=(await pendingCompletion(db,before.id)).rows[0];
 if(approval?.cancel_task){
  await cancelTaskApproval(db,approval,null,'В Битрикс24 уже принято решение по задаче',{source:'bitrix'});
 }else if(approval){
  await db.query('UPDATE approvals SET state=$2,deferred_until=NULL,action_revision=action_revision+1 WHERE id=$1',[approval.id,state]);
  await db.query(`UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND withdrawn_at IS NULL
   AND split_part(dedupe_key,':',1) IN ('approval','clarify','clarification','clarification-answer','defer')
   AND split_part(dedupe_key,':',2)=$2`,[before.id,approval.id]);
 }
 if(accepted){
  const {rows}=await db.query<Approval>(`SELECT * FROM approvals WHERE task_id=$1 AND type='deadline'
   AND state='pending' AND canceled_at IS NULL FOR UPDATE`,[before.id]);
  for(const request of rows)await cancelTaskApproval(db,request,null,'Запрос на перенос снят: задача завершена в Битрикс24',{source:'bitrix'});
 }
 await db.query(`UPDATE task_submissions SET state=$2,remark=$3,decided_at=now()
  WHERE task_id=$1 AND state='review' AND withdrawn_at IS NULL`,[before.id,accepted?'accepted':'returned',note]);
 await event(db,before.id,actorId,accepted?'task_completed':'review_returned',note,
  {before,after,source:'bitrix',approvalId:approval?.id});
 const author=await noticeAuthor(db,actorId);
 for(const recipient of new Set([after.assignee_id,...(approval?[approval.requester_id]:[])]))if(!author.ids.has(recipient))
  await notify(db,before.id,recipient,(author.name?author.name+' · ':'')+note+' #'+before.id,`bitrix-review:${before.id}:${after.version}:${recipient}`);
}
