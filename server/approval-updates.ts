import {appendTaskReviewers} from './task-reviewers.js';
import {lowBudgetDeadlineRoute,withBranchReview} from './branch-approvals.js';
import {isDeepStrictEqual} from 'node:util';
import {approvalHierarchy,configuredApprovalRoute,creatorFirstRoute,withTaskApprovalWatches} from './approval-hierarchy.js';
import type {Db} from './db.js';
import {config,event,legacyDeadlineSteps,notify} from './service.js';
import {taskPrice} from '../shared/pricing.js';
import {additionalReviewerLabel,completionApprovalRoute,isSelfTask} from '../shared/actions.js';
import {completionPolicySteps,policyApprovalSteps,withCompletionCreator} from './approval-policy.js';
import {taskApprovalPolicy} from '../shared/approval-policy.js';
import {AppError} from './domain.js';
import type {Approval,ApprovalTaskChange,Step,Task} from '../shared/types.js';

const editableFields=['title','description','assignee_id','branch_id','planned_start','planned_end',
 'important','customer_risk','parent_id','price','custom_fields','company_id','priority','critical','result_required'] as const;

function fieldValue(task:Task,field:string){
 const raw=field==='price'?taskPrice(task):task[field as keyof Task];
 return raw instanceof Date?raw.toISOString():raw??null;
}

export function editedApprovalFields(before:Task,after:Task){
 return editableFields.filter(field=>!isDeepStrictEqual(fieldValue(before,field),fieldValue(after,field)));
}

export async function carryApprovalBatch(db:Db,approvalId:string,step:number,oldRevision:number,newRevision:number){
 await db.query(`INSERT INTO director_approval_batch_items(batch_id,approval_id,step,revision)
  SELECT batch_id,approval_id,step,$4 FROM director_approval_batch_items
  WHERE approval_id=$1 AND step=$2 AND revision=$3 ON CONFLICT DO NOTHING`,[approvalId,step,oldRevision,newRevision]);
}

export async function cancelTaskApproval(db:Db,approval:Approval,actorId:string|null,reason:string,context:object={}){
 await db.query("UPDATE approvals SET state='stale',canceled_at=now(),deferred_until=NULL,action_revision=action_revision+1 WHERE id=$1",[approval.id]);
 await db.query(`UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND withdrawn_at IS NULL
  AND split_part(dedupe_key,':',1) IN ('approval','clarify','clarification','clarification-answer','defer')
  AND split_part(dedupe_key,':',2)=$2`,[approval.task_id,approval.id]);
 await event(db,approval.task_id,actorId,'approval_canceled',reason,{...context,approvalId:approval.id});
}

// Call under the task lock. Confirmed portal reads also check the request's original baseline.
export async function cancelMismatchedBitrixDeadline(db:Db,taskId:string,previousDeadline:string|null,deadline:string|null,recheck=false){
 const timestamp=(value:string|null)=>value===null?null:Date.parse(value);
 const newlyObserved=timestamp(previousDeadline)!==timestamp(deadline);
 if(!newlyObserved&&!recheck)return;
 const {rows}=await db.query<Approval&{portalDeadlineAtRequest:string|null;hasPortalBaseline:boolean;confirmedChange:boolean}>(`SELECT a.*,
  request.data->>'portalDeadlineAtRequest' AS "portalDeadlineAtRequest",
  coalesce(request.data ? 'portalDeadlineAtRequest',false) AS "hasPortalBaseline",
  EXISTS(SELECT 1 FROM (
   SELECT h.occurred_at,h.to_deadline FROM bitrix_deadline_history h WHERE h.task_id=a.task_id
   ORDER BY h.occurred_at DESC,h.external_id DESC LIMIT 1
  ) latest WHERE latest.occurred_at>=a.created_at AND latest.to_deadline IS NOT DISTINCT FROM $2::timestamptz) AS "confirmedChange"
  FROM approvals a LEFT JOIN LATERAL (
   SELECT e.data FROM task_events e WHERE e.task_id=a.task_id AND e.kind='approval_requested'
    AND e.data->>'approvalId'=a.id::text ORDER BY e.created_at DESC LIMIT 1
  ) request ON true WHERE a.task_id=$1 AND a.state='pending' AND a.canceled_at IS NULL AND a.type='deadline'
  FOR UPDATE OF a`,[taskId,deadline]);
 for(const approval of rows){
  if(deadline!==null&&timestamp(deadline)===timestamp(approval.approved_deadline??approval.proposed_deadline))continue;
  const changedSinceRequest=approval.hasPortalBaseline?
   timestamp(approval.portalDeadlineAtRequest)!==timestamp(deadline):approval.confirmedChange;
  if(!newlyObserved&&!changedSinceRequest)continue;
  await cancelTaskApproval(db,approval,null,'Запрос на перенос снят: в Битрикс24 изменён крайний срок',
   {source:'bitrix',previousDeadline,deadline,proposedDeadline:approval.proposed_deadline});
  await notify(db,taskId,approval.requester_id,'Запрос снят: в Битрикс24 уже изменён крайний срок задачи.',
   'approval-canceled-bitrix:'+approval.id);
 }
}

export async function savedPolicyRoute(db:Db,task:Task,approval:Approval):Promise<Step[]>{
 const policyBase=approval.type==='completion'?await completionPolicySteps(db,task,approval.requester_id,!!approval.cancel_task):
  await policyApprovalSteps(db,task,approval.requester_id,async()=>{
   const {routes,lowBudgetApprovalLimit}=(await config(db)).config;
   return legacyDeadlineSteps(db,task,approval.requester_id,routes.deadline,lowBudgetApprovalLimit);
  });
 const base=await withBranchReview(db,task,approval.requester_id,policyBase,approval.branch_review_user_id)??[];
 const route=appendTaskReviewers(base,approval.additional_reviewers??[],approval.requester_id).map(step=>{
  if(step.requiredByPolicy)return step;
  const replacement=approval.route.find(saved=>saved.substituteFor===step.userId);
  return replacement&&replacement.userId!==task.assignee_id&&replacement.userId!==approval.requester_id&&
   !base.some(item=>item.userId===replacement.userId)?{...step,userId:replacement.userId,substituteFor:step.userId}:step;
 });
 return approval.type==='completion'&&!approval.cancel_task?withCompletionCreator(db,task,approval.requester_id,route):route;
}

export async function reconcileLetterApprovals(db:Db,{taskId=null,includeLegacy=false}:{taskId?:string|null;includeLegacy?:boolean}={}){
 const head=includeLegacy?(await approvalHierarchy(db))?.sales_head_id:null;
 const {rows}=await db.query<Approval&{task:Task}>(`SELECT a.*,row_to_json(t) AS task FROM approvals a JOIN tasks t ON t.id=a.task_id
  WHERE a.state='pending' AND a.canceled_at IS NULL AND a.task_version=t.version AND t.status IN ('active','review')
  AND ($1::text IS NULL OR t.id=$1) ORDER BY t.id FOR UPDATE OF a`,[taskId]);
 for(const a of rows){
  const policy=taskApprovalPolicy(a.task);
  const implicitHead=head&&a.route.slice(a.current_step).some(step=>step.userId===head&&!step.requiredByPolicy&&
   !step.substituteFor&&step.label!=='Постановщик'&&step.label!==additionalReviewerLabel&&a.branch_review_user_id!==head);
  if(!(includeLegacy&&taskId)&&!implicitHead&&!policy.letter&&!policy.sales)continue;
  let route:Step[];
  try{route=await savedPolicyRoute(db,a.task,a);}
  catch(error){
   if(!(error instanceof AppError)||error.status!==422)throw error;
   await db.query("UPDATE approvals SET task_change=$2,action_revision=action_revision+1 WHERE id=$1",[a.id,
    JSON.stringify({source:'ruspet',at:new Date().toISOString(),fields:[],routeChanged:false,routeIssue:true})]);
   await db.query("UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND withdrawn_at IS NULL AND dedupe_key LIKE $2",[a.task_id,'approval:'+a.id+':%']);
   await event(db,a.task_id,null,'approval_route_changed','Требуется настроить маршрут согласования',{approvalId:a.id,reason:error.message});
   continue;
  }
  const acted=a.route.slice(0,a.current_step);
  const done=new Set(acted.map(step=>step.userId));
  route=[...acted,...route.filter(step=>!done.has(step.userId))];
  if(route.length===acted.length){
   await cancelTaskApproval(db,a,null,'Заявка снята по новому правилу маршрута');
   await notify(db,a.task_id,a.requester_id,'Заявка снята после изменения маршрута. Откройте карточку задачи, чтобы продолжить.','approval-route-closed:'+a.id);
   continue;
  }
  const changed=route.length!==a.route.length||route.some((step,index)=>step.userId!==a.route[index]?.userId)||!!a.task_change?.routeIssue;
  if(!changed){
   if(!isDeepStrictEqual(a.route,route))await db.query('UPDATE approvals SET route=$2 WHERE id=$1',[a.id,JSON.stringify(route)]);
   continue;
  }
  await db.query(`UPDATE approvals SET route=$2,action_revision=action_revision+1,task_change=$3,
   deferred_until=NULL,approved_deadline=CASE WHEN current_step>0 THEN approved_deadline END,
   clarification_question=NULL,clarification_answer=NULL,
   clarification_requested_at=NULL,clarification_answered_at=NULL WHERE id=$1`,[a.id,JSON.stringify(route),
   JSON.stringify({source:'ruspet',at:new Date().toISOString(),fields:[],routeChanged:true})]);
  await db.query(`UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND withdrawn_at IS NULL
   AND split_part(dedupe_key,':',1) IN ('approval','clarify','clarification','clarification-answer','defer')
   AND split_part(dedupe_key,':',2)=$2`,[a.task_id,a.id]);
  await event(db,a.task_id,null,'approval_route_changed','Маршрут пересчитан по буквенному коду и важности',
   {approvalId:a.id,previousRoute:a.route,route});
  await notify(db,a.task_id,route[a.current_step].userId,'Проверьте новый маршрут согласования задачи #'+a.task_id,`approval:${a.id}:policy:${a.action_revision+1}`);
 }
 const previouslySubmitted=(await db.query<Task&{reviewAuthor:string|null;reviewResult:string|null}>(`SELECT t.*,
  s.author_id AS "reviewAuthor",s.result AS "reviewResult" FROM tasks t LEFT JOIN LATERAL (
   SELECT author_id,result FROM task_submissions WHERE task_id=t.id AND state='review' AND withdrawn_at IS NULL
   ORDER BY round DESC LIMIT 1
  ) s ON true WHERE t.status='review' AND ($1::text IS NULL OR t.id=$1)
  AND NOT EXISTS(SELECT 1 FROM approvals a WHERE a.task_id=t.id AND a.state='pending')`,[taskId])).rows;
 for(const task of await withTaskApprovalWatches(db,previouslySubmitted)){
  const {letter,sales}=taskApprovalPolicy(task);
  if(!letter&&!sales&&!task.completion_reviewers?.length&&!task.completion_reviewer_id)continue;
  const author=task.reviewAuthor??task.assignee_id,extra=task.completion_reviewers??[];
  let route:Step[];
  try{route=await withCompletionCreator(db,task,author,appendTaskReviewers(await completionPolicySteps(db,task,author),extra,author));}
  catch(error){if(!(error instanceof AppError)||error.status!==422)throw error;continue;}
  if(route.length)await (await import('./workflow.js')).queueResultApproval(db,task,author,task.reviewResult??'',route,extra);
 }
}

// Call with the task locked and in the transaction that applies the new version.
export async function keepTaskApprovals(db:Db,before:Task,after:Task,fields:readonly string[],source:ApprovalTaskChange['source'],actorId:string|null){
 if(source==='bitrix'&&fields.includes('deadline'))
  await cancelMismatchedBitrixDeadline(db,after.id,before.deadline,after.deadline);
 const {rows}=await db.query<Approval>(`SELECT * FROM approvals WHERE task_id=$1
  AND state='pending' AND canceled_at IS NULL AND task_version=$2 FOR UPDATE`,[after.id,before.version]);
 if(!rows.length)return;
 const hierarchy=await approvalHierarchy(db);
 const {lowBudgetApprovalLimit}=(await config(db)).config;
 const changes=fields.map(field=>{
  const value=(t:Task)=>{const v=fieldValue(t,field);return typeof v==='string'||typeof v==='number'||typeof v==='boolean'?v:null;};
  return {field,before:value(before),after:value(after)};
 });
 for(const approval of rows){
  const beforePolicy=taskApprovalPolicy(before),afterPolicy=taskApprovalPolicy(after);
  const policyApplies=!!(beforePolicy.letter||beforePolicy.sales||afterPolicy.letter||afterPolicy.sales||
   approval.route.some(step=>step.requiredByPolicy==='sales'));
  const submitted=approval.type==='deadline'&&before.status==='active'&&after.status==='review';
  if(after.status==='completed'||submitted||approval.type==='completion'&&(!policyApplies&&isSelfTask(after)&&!approval.additional_reviewers?.length||before.status==='review'&&after.status==='active')){
   const reason=after.status==='completed'?'Задача уже завершена':submitted?'Запрос на перенос снят при сдаче результата':
    isSelfTask(after)?'Постановщик может завершить свою задачу':'Результат уже возвращён в работу';
   await cancelTaskApproval(db,approval,actorId,reason,{source,fields});
   continue;
  }
  if(!changes.length){
   await db.query('UPDATE approvals SET task_version=$2 WHERE id=$1',[approval.id,after.version]);
   continue;
  }
  const recheck=fields.some(field=>['price','assignee_id','creator_id','branch_id'].includes(field));
  const low=!policyApplies&&recheck&&approval.type==='deadline'?lowBudgetDeadlineRoute(after,approval.requester_id,lowBudgetApprovalLimit):undefined;
  if(low===null&&!approval.additional_reviewers?.length){await cancelTaskApproval(db,approval,actorId,'Постановщик может изменить срок низкобюджетной задачи без дополнительного этапа',{source,fields});continue;}
  const calculated=policyApplies?null:approval.type==='completion'?completionApprovalRoute(after):
   low===null?[]:low!==undefined?await withBranchReview(db,after,approval.requester_id,low,approval.branch_review_user_id):
   hierarchy&&recheck?(hierarchy.creator_first?await creatorFirstRoute(db,hierarchy,after,approval.requester_id,approval.branch_review_user_id,lowBudgetApprovalLimit):configuredApprovalRoute(hierarchy,after,approval.requester_id,lowBudgetApprovalLimit)):null;
  let policyRoute:Step[]|null=null,policyIssue=false;
  if(policyApplies){
   try{policyRoute=await savedPolicyRoute(db,after,approval);}
   catch(error){if(!(error instanceof AppError)||error.status!==422)throw error;policyIssue=true;}
   if(policyRoute?.length===0){await cancelTaskApproval(db,approval,actorId,'Действие по новому правилу доступно напрямую',{source,fields});continue;}
  }
  const regular=calculated?await policyApprovalSteps(db,after,approval.requester_id,async()=>calculated):null;
  const next=policyRoute??(regular?appendTaskReviewers(regular,approval.additional_reviewers??[],approval.requester_id).map(step=>{
   const replacement=approval.route.find(saved=>saved.substituteFor===step.userId);
   if(replacement&&replacement.userId!==after.assignee_id&&!regular.some(base=>base.userId===replacement.userId))
    return {...step,userId:replacement.userId,substituteFor:step.userId};
   return step;
  }):null);
  let route=next?.length?next:approval.route;
  const priceReview=approval.type==='completion'&&!approval.cancel_task&&changes.some(c=>c.field==='price'&&c.before!==c.after);
  if(approval.type==='completion'&&!approval.cancel_task&&!priceReview){
   // A change of importance or oversight cannot invalidate a decision already made.
   const acted=approval.route.slice(0,approval.current_step);
   const completed=new Set(acted.map(step=>step.userId));
   route=[...acted,...route.filter(step=>!completed.has(step.userId))];
   if(route.length===acted.length)route=approval.route;
  }
  const routeIssue=policyIssue||next?.length===0||!policyApplies&&approval.type==='deadline'&&
   (recheck?route.some(step=>step.userId===approval.requester_id):!!approval.task_change?.routeIssue);
  const routeChanged=route.length!==approval.route.length||route.some((step,i)=>step.userId!==approval.route[i].userId);
  const change:ApprovalTaskChange={source,at:new Date().toISOString(),fields:changes,routeChanged,routeIssue};
  const revision=approval.action_revision+1;
  await db.query(`UPDATE approvals SET task_change=$2,task_version=$3,action_revision=$4,route=$5,
   current_step=CASE WHEN $8 OR $6 AND (type<>'completion' OR cancel_task) THEN 0 ELSE current_step END,
   deferred_until=CASE WHEN $6 OR $7 THEN NULL ELSE deferred_until END,
   approved_deadline=CASE WHEN $6 THEN NULL ELSE approved_deadline END,
   clarification_question=CASE WHEN $6 THEN NULL ELSE clarification_question END,
   clarification_answer=CASE WHEN $6 THEN NULL ELSE clarification_answer END,
   clarification_requested_at=CASE WHEN $6 THEN NULL ELSE clarification_requested_at END,
   clarification_answered_at=CASE WHEN $6 THEN NULL ELSE clarification_answered_at END WHERE id=$1`,
   [approval.id,JSON.stringify(change),after.version,revision,JSON.stringify(route),routeChanged||priceReview,routeIssue,priceReview]);
  if(routeChanged||routeIssue||priceReview){
   await db.query("UPDATE outbox SET withdrawn_at=now() WHERE dedupe_key LIKE $1 AND withdrawn_at IS NULL",['approval:'+approval.id+':%']);
  }
  if(!routeChanged&&!routeIssue&&!priceReview)await carryApprovalBatch(db,approval.id,approval.current_step,approval.action_revision,revision);
  const current=route[approval.type==='completion'&&!approval.cancel_task&&!priceReview?approval.current_step:0];
  if((routeChanged||priceReview)&&!routeIssue&&(priceReview||current.userId!==actorId))
   await notify(db,after.id,current.userId,(priceReview?'Цена изменилась. Повторно проверьте результат задачи #':'Маршрут согласования изменился. Проверьте задачу #')+after.id,
    `approval:${approval.id}:route:${revision}`);
  await event(db,after.id,actorId,'approval_task_changed',source==='bitrix'?'Задача обновлена в Битрикс24 во время согласования':'Задача изменена в РУСПЭТ во время согласования',
   {approvalId:approval.id,change,previousRoute:approval.route,route,priceReview,previousStep:approval.current_step});
 }
}

// One-time repair: keep the original request, completed steps and all other reviewers.
export async function restorePendingCompletionCreators(db:Db){
 const {rows}=await db.query<Approval&{task:Task}>(`SELECT a.*,row_to_json(t) AS task
  FROM approvals a JOIN tasks t ON t.id=a.task_id
  WHERE a.type='completion' AND NOT a.cancel_task AND a.state='pending' AND a.canceled_at IS NULL
   AND t.status='review' AND a.task_version=t.version ORDER BY t.id FOR UPDATE OF a,t`);
 for(const a of rows){
  const route=await withCompletionCreator(db,a.task,a.requester_id,a.route,a.current_step);
  if(route===a.route)continue;
  const previous=a.route[a.current_step].userId,current=route[a.current_step].userId;
  await db.query(`UPDATE approvals SET route=$2,action_revision=action_revision+1,
   deferred_until=CASE WHEN $3 THEN NULL ELSE deferred_until END WHERE id=$1`,
   [a.id,JSON.stringify(route),previous!==current]);
  if(previous!==current){
   await db.query(`UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND recipient_id=$2
    AND withdrawn_at IS NULL AND split_part(dedupe_key,':',2)=$3
    AND split_part(dedupe_key,':',1) IN ('approval','clarification-answer','defer')`,[a.task_id,previous,a.id]);
   if(!a.task_change?.routeIssue&&(!a.clarification_requested_at||a.clarification_answered_at))
    await notify(db,a.task_id,current,'Проверьте результат перед руководителем продаж · #'+a.task_id,
     `approval:${a.id}:restore-creator:${a.action_revision+1}`);
  }
  await event(db,a.task_id,null,'approval_route_changed','Восстановлена приёмка постановщиком перед руководителем продаж',
   {approvalId:a.id,previousRoute:a.route,route});
 }
}
