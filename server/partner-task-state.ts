import type {Approval,Task} from '../shared/types.js';
import {taskNumber} from '../shared/task-number.js';
import {requiresTaskReview} from '../shared/actions.js';
import {taskRequiresResult,businessDay} from '../shared/queues.js';
import {pool,transaction} from './db.js';
import {assert} from './domain.js';
import {withTaskApprovalWatches} from './approval-hierarchy.js';
import type {Partner} from './partner-tasks.js';

// Keep unacknowledged revisions available, but rotate each delivered page to the back.
// Advance past the last queued timestamp even if the server clock moves backwards.
// A socket's cooldown must be applied BEFORE LIMIT, even when other readers also poll.
export async function partnerChanges(source:Partner,recent:string[]=[]){
 return (await pool.query(`WITH page AS (
  SELECT task_id,change_id,greatest(changed_at,offered_at) AS priority FROM partner_tasks
  WHERE source=$1 AND change_id IS NOT NULL AND NOT (change_id=ANY($2::uuid[]))
  ORDER BY priority,task_id LIMIT 50 FOR UPDATE SKIP LOCKED
 ), offered AS (
  UPDATE partner_tasks p SET offered_at=(
   SELECT greatest(clock_timestamp(),max(greatest(changed_at,offered_at))+interval '1 microsecond')
   FROM partner_tasks WHERE source=$1 AND change_id IS NOT NULL
  ) FROM page
  WHERE p.task_id=page.task_id AND p.change_id=page.change_id
  RETURNING p.*,page.priority
 )
 SELECT 'task.changed' AS type,p.external_id AS "externalId",p.change_id AS "changeId",
  p.revision,p.changed_at AS "changedAt",t.version,t.status,t.id AS "taskId"
  FROM offered p JOIN tasks t ON t.id=p.task_id ORDER BY p.priority,p.task_id`,[source.id,recent])).rows;
}

export async function acknowledgePartnerChange(source:Partner,changeId:string){
 const result=await pool.query('UPDATE partner_tasks SET change_id=NULL,acknowledged_at=clock_timestamp() WHERE source=$1 AND change_id=$2',[source.id,changeId]);
 return {type:'change.acknowledged',changeId,cleared:!!result.rowCount};
}

export async function partnerFile(source:Partner,externalId:string,id:string){
 const {rows:[file]}=await pool.query<{name:string;content:Buffer}>(`SELECT f.name,f.content
  FROM partner_tasks p JOIN task_result_files f ON f.task_id=p.task_id
  JOIN task_submissions s ON s.id=f.submission_id AND s.task_id=p.task_id
  WHERE p.source=$1 AND p.external_id=$2 AND f.id=$3 AND s.withdrawn_at IS NULL AND s.state<>'withdrawn'`,
 [source.id,externalId,id]);
 assert(file,404,'Вложение недоступно.');
 return file;
}

export async function partnerTaskState(source:Partner,externalId:string){
 return transaction(async db=>{
  // All sections must describe the exact revision the caller will acknowledge.
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  const {rows:[task]}=await db.query<Task&{revision:string;change_id:string|null;changed_at:string}>(`SELECT t.*,p.revision,p.change_id,p.changed_at
   FROM partner_tasks p JOIN tasks t ON t.id=p.task_id WHERE p.source=$1 AND p.external_id=$2`,[source.id,externalId]);
  assert(task,404,'Задача не связана с источником.');
  const [watched]=await withTaskApprovalWatches(db,[task]);
  const id=task.id;
  const {rows:[plan]}=await db.query(`SELECT revision,planned_at,requires_acceptance,accepted_at FROM personal_task_plans
   WHERE task_id=$1 AND assignment_epoch=$2 AND user_id=$3`,[id,task.assignment_epoch,task.assignee_id]);
  const pendingCreator=await db.query('SELECT 1 FROM task_creator_handoffs WHERE task_id=$1 AND coalesce(previous_creator_id,creator_id)=$2 AND accepted_at IS NULL',[id,task.creator_id]);
  const {rows:approvals}=await db.query<Approval>(`SELECT id,type,requester_id,reason,plan,proposed_deadline,approved_deadline,
   state,current_step,route,action_revision,created_at,canceled_at,cancel_task,clarification_question,clarification_answer,
   clarification_requested_at,clarification_answered_at,deferred_until FROM approvals WHERE task_id=$1 ORDER BY created_at,id`,[id]);
  const {rows:decisions}=await db.query(`SELECT d.id,d.approval_id AS "approvalId",d.actor_id AS "actorId",
   d.step_index AS step,d.decision,d.comment,d.created_at AS "createdAt"
   FROM decisions d JOIN approvals a ON a.id=d.approval_id WHERE a.task_id=$1
   AND NOT EXISTS(SELECT 1 FROM decision_retractions r WHERE r.decision_id=d.id) ORDER BY d.created_at,d.id`,[id]);
  const {rows:messages}=await db.query(`SELECT id,author_id AS "authorId",approval_id AS "approvalId",body,kind,
   revision,created_at AS "createdAt",edited_at AS "editedAt" FROM comments
   WHERE task_id=$1 AND withdrawn_at IS NULL ORDER BY created_at,id`,[id]);
  const {rows:results}=await db.query(`SELECT s.id,s.round,s.author_id AS "authorId",s.result AS body,s.result AS comment,s.state,
   s.reviewer_id AS "reviewerId",s.remark,s.submitted_at AS "submittedAt",s.decided_at AS "decidedAt",
   ARRAY(SELECT json_build_object('id',f.id,'name',f.name,'bytes',octet_length(f.content))
    FROM task_result_files f WHERE f.task_id=s.task_id AND f.submission_id=s.id ORDER BY f.id) AS files
   FROM task_submissions s WHERE s.task_id=$1 AND s.withdrawn_at IS NULL AND s.state<>'withdrawn' ORDER BY s.round`,[id]);
  const {rows:checklist}=await db.query(`SELECT c.id,c.title,c.due_day AS "dueDay",c.revision,
   CASE WHEN child.status IS NULL OR child.status='canceled' THEN c.done ELSE child.status='completed' END AS done
   FROM task_checklist_items c LEFT JOIN tasks child ON child.id=c.action_task_id WHERE c.task_id=$1 ORDER BY c.created_at,c.id`,[id]);
  const users=new Set([task.assignee_id,task.creator_id,task.completion_reviewer_id,...task.deadline_reviewers??[],
   ...task.completion_reviewers??[],...messages.map(m=>m.authorId),...results.flatMap(r=>[r.authorId,r.reviewerId]),
   ...decisions.map(d=>d.actorId),...approvals.flatMap(a=>[a.requester_id,...a.route.map(step=>step.userId)])]);
  const externalIds=new Map(Object.entries(source.users).map(([ref,local])=>[local,ref]));
  const people=(await db.query<{id:string;name:string}>('SELECT id,name FROM users WHERE id=ANY($1) ORDER BY id',[[...users].filter(Boolean)])).rows
   .map(user=>({...user,externalId:externalIds.get(user.id)??null}));
  return {externalId,taskId:id,version:task.version,status:task.status,revision:task.revision,changeId:task.change_id,changedAt:task.changed_at,
   task:{id,number:taskNumber(task),version:task.version,status:task.status,title:task.title,description:task.description,
    creatorId:task.creator_id,assigneeId:task.assignee_id,creatorAcceptancePending:!!pendingCreator.rowCount,
    deadline:task.deadline,originalDeadline:task.original_deadline,transferCount:task.transfer_count,
    plannedStart:task.planned_start,plannedEnd:task.planned_end,fixedStart:task.fixed_start,fixedEnd:task.fixed_end,
    priority:task.priority,critical:task.critical,important:task.important,customerRisk:task.customer_risk,
    price:task.price,priceRequired:task.price_required,code:task.code,branch:task.branch_id,customFields:task.custom_fields,
    resultRequired:taskRequiresResult(task),acceptanceRequired:requiresTaskReview(watched),
    completionReviewerId:task.completion_reviewer_id,completionReviewers:task.completion_reviewers,deadlineReviewers:task.deadline_reviewers,
    createdAt:task.created_at,updatedAt:task.updated_at,completedAt:task.completed_at},
   plan:{epoch:task.assignment_epoch,revision:plan?.revision??0,plannedDay:plan?.planned_at?businessDay(plan.planned_at):null,
    needsAcceptance:!!plan?.requires_acceptance&&!plan.accepted_at,acceptedAt:plan?.accepted_at??null},
   people,checklist,results,messages:messages.map(message=>({...message,authorExternalId:externalIds.get(message.authorId)??null})),decisions,
   approvals:approvals.map(a=>({id:a.id,type:a.type,requesterId:a.requester_id,state:a.state,revision:a.action_revision,
    step:a.current_step,route:a.route.map(({userId,label})=>({userId,label})),cancelTask:a.cancel_task,
    reason:a.reason,plan:a.plan,proposedDeadline:a.proposed_deadline,approvedDeadline:a.approved_deadline,
    createdAt:a.created_at,canceledAt:a.canceled_at,deferredUntil:a.deferred_until,
    question:a.clarification_question,answer:a.clarification_answer,askedAt:a.clarification_requested_at,answeredAt:a.clarification_answered_at}))};
 });
}
