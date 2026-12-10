import {requiresTaskReview,taskAcceptanceSetting} from '../shared/actions.js';
import {taskApprovalPolicy} from '../shared/approval-policy.js';
import type {Approval,Task} from '../shared/types.js';
import type {Db} from './db.js';
import {event,notify} from './service.js';

const pendingCompletion=(db:Db,id:string)=>db.query<Approval>(`SELECT * FROM approvals
 WHERE task_id=$1 AND type='completion' AND state='pending' AND canceled_at IS NULL`,[id]);

export function canSendReviewToBitrix(task:Task){
 const {letter,sales}=taskApprovalPolicy(task);
 return !sales&&letter!=='З'&&task.creator_id!==task.assignee_id&&!task.completion_reviewers?.length&&
  (letter==='П'||!task.completion_reviewer_id)&&taskAcceptanceSetting(task)!==false;
}

export async function blocksExternalCompletion(db:Db,task:Task,status:Task['status']){
 if(status===task.status||status==='active'&&task.status!=='review')return false;
 const {letter,sales}=taskApprovalPolicy(task);
 if(task.completion_reviewers?.length||!letter&&task.completion_reviewer_id)return true;
 if(sales||letter&&status==='completed'&&task.status==='active'&&requiresTaskReview(task))return true;
 const {rows:[approval]}=await pendingCompletion(db,task.id);
 if(!approval)return false;
 const step=approval.route[approval.current_step];
 return approval.task_version!==task.version||!!approval.additional_reviewers?.length||approval.route.length!==1||
  step?.userId!==task.creator_id||!!step.substituteFor||!!approval.task_change?.routeIssue||
  !!approval.clarification_requested_at&&!approval.clarification_answered_at;
}

export function acceptsBitrixReviewDecision(before:Task,after:Pick<Task,'status'>){
 return before.status==='review'&&(after.status==='active'||after.status==='completed');
}

// Called only after a trusted portal transition with unchanged participants, while the task is locked.
export async function recordBitrixReviewDecision(db:Db,before:Task,after:Task){
 if(!acceptsBitrixReviewDecision(before,after))return;
 const accepted=after.status==='completed';
 const state=accepted?'approved':'rejected';
 const note=accepted?'Результат принят в Битрикс24.':'Результат возвращён в работу в Битрикс24.';
 const approval=(await pendingCompletion(db,before.id)).rows[0];
 if(approval){
  await db.query('UPDATE approvals SET state=$2,deferred_until=NULL,action_revision=action_revision+1 WHERE id=$1',[approval.id,state]);
  await db.query(`UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND withdrawn_at IS NULL
   AND split_part(dedupe_key,':',1) IN ('approval','clarify','clarification','clarification-answer','defer')
   AND split_part(dedupe_key,':',2)=$2`,[before.id,approval.id]);
 }
 await db.query(`UPDATE task_submissions SET state=$2,remark=$3,decided_at=now()
  WHERE task_id=$1 AND state='review' AND withdrawn_at IS NULL`,[before.id,accepted?'accepted':'returned',note]);
 await event(db,before.id,null,accepted?'task_completed':'review_returned',note,
  {before,after,source:'bitrix',approvalId:approval?.id});
 for(const recipient of new Set([before.assignee_id,...(approval?[approval.requester_id]:[])]))
  await notify(db,before.id,recipient,note+' #'+before.id,`bitrix-review:${before.id}:${after.version}:${recipient}`);
}
