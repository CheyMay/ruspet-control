import {pool,type Db} from './db.js';
import {assert,canManage,canSee} from './domain.js';
import {accountUserId,isWorkingUser} from '../shared/work-user.js';
import {businessDay} from '../shared/queues.js';
import {taskNumber} from '../shared/task-number.js';
import {linkedTaskNumber} from './task-numbers.js';
import {mayMonitorPilot} from '../shared/workspace-access.js';
import type {DailyPlanFact,PlanFactTask} from '../shared/personal-calendar.js';
import type {Task,User} from '../shared/types.js';

type Candidate=Task&{
 selectedPlan:boolean;nextPlan:string|null;revisionReason:string|null;fixed:boolean;
 factState:Task['status']|null;factAt:string|null;factEvent:string|null;
};
const planKinds=['assignment_accepted','personal_plan_changed','personal_plan_set'];
const stateKinds=['created','task_completed','review_submitted','review_returned','completion_withdrawn',
 'review_withdrawn','task_reopened','task_canceled','action_undone','external_change','source_changed','bitrix_change','imported','approval_rejected'];
const planEventDay=(side:'before'|'after')=>`COALESCE(e.data->'${side}'->>'plannedDay',
 (NULLIF(e.data->'${side}'->>'plannedAt','')::timestamptz AT TIME ZONE 'Europe/Moscow')::date::text)`;
const planBefore=planEventDay('before'),planAfter=planEventDay('after');
const eventAssignee="COALESCE(e.data->>'assigneeId',e.data->'after'->>'assignee_id',e.data->'before'->>'assignee_id',e.actor_id)";

export async function dailyPlanFact(actor:User,day:string,personId?:string,db:Db=pool):Promise<DailyPlanFact>{
 const today=businessDay(new Date());
 assert(day<=today,400,'План–факт доступен за сегодня и прошедшие дни.');
 const own=!personId||isWorkingUser(actor,personId);
 assert(own||canManage(actor)||mayMonitorPilot(actor),403,'План другого сотрудника доступен руководителю.');
 const people=own?[actor.id,accountUserId(actor)]:[personId];
 const {rows}=await db.query<Candidate>(`WITH bounds AS (
  SELECT $1::text::date AS day,$1::text::date::timestamp AT TIME ZONE 'Europe/Moscow' AS start,
   ($1::text::date+1)::timestamp AT TIME ZONE 'Europe/Moscow' AS finish
 ), plan_ids AS (
  SELECT p.task_id FROM personal_task_plans p CROSS JOIN bounds b WHERE p.user_id=ANY($2) AND p.planned_at>=b.start AND p.planned_at<b.finish
  UNION SELECT e.task_id FROM task_events e CROSS JOIN bounds b WHERE e.kind=ANY($3) AND ${eventAssignee}=ANY($2) AND e.created_at<b.finish
   AND (${planBefore}=$1 OR ${planAfter}=$1)
   AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
 ), fixed_ids AS (
  SELECT t.id FROM tasks t CROSS JOIN bounds b WHERE t.assignee_id=ANY($2) AND t.fixed_start>=b.start AND t.fixed_start<b.finish
 ), fact_ids AS (
  SELECT DISTINCT e.task_id FROM task_events e JOIN tasks t ON t.id=e.task_id CROSS JOIN bounds b
   WHERE e.kind IN ('review_submitted','review_returned','task_completed') AND e.created_at>=b.start AND e.created_at<b.finish
   AND COALESCE(e.data->'after'->>'assignee_id',t.assignee_id)=ANY($2)
   AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
  UNION SELECT t.id FROM tasks t CROSS JOIN bounds b WHERE t.assignee_id=ANY($2) AND t.completed_at>=b.start AND t.completed_at<b.finish
 ), ids AS (
  SELECT task_id AS id FROM plan_ids UNION SELECT id FROM fixed_ids UNION SELECT task_id AS id FROM fact_ids
 )
 SELECT t.*,${linkedTaskNumber},p.task_id IS NOT NULL OR f.id IS NOT NULL AS "selectedPlan",f.id IS NOT NULL AS fixed,
  CASE WHEN f.id IS NOT NULL THEN $1
   WHEN live.review_on<=b.day AND live.planned_at IS NULL AND live.plan_reason IS NOT NULL
    AND (latest.created_at IS NULL OR live.review_on>=(latest.created_at AT TIME ZONE 'Europe/Moscow')::date) THEN NULL
   WHEN latest.created_at IS NOT NULL THEN latest.planned_day
   ELSE (live.planned_at AT TIME ZONE 'Europe/Moscow')::date::text END AS "nextPlan",
  COALESCE(latest.reason,CASE WHEN live.review_on<=b.day THEN live.plan_reason END) AS "revisionReason",
  COALESCE(work.state,CASE WHEN t.updated_at<b.finish THEN t.status END) AS "factState",
  work.created_at AS "factAt",work.kind AS "factEvent"
 FROM ids JOIN tasks t ON t.id=ids.id CROSS JOIN bounds b
 LEFT JOIN plan_ids p ON p.task_id=t.id LEFT JOIN fixed_ids f ON f.id=t.id
 LEFT JOIN LATERAL (
  SELECT p.* FROM personal_task_plans p WHERE p.task_id=t.id AND p.user_id=ANY($2)
  ORDER BY (p.assignment_epoch=t.assignment_epoch) DESC,p.assignment_epoch DESC LIMIT 1
 ) live ON true
 LEFT JOIN LATERAL (
  SELECT ${planAfter} AS planned_day,e.data->'after'->>'planReason' AS reason,e.created_at FROM task_events e
   WHERE e.task_id=t.id AND e.kind=ANY($3) AND ${eventAssignee}=ANY($2) AND e.created_at<b.finish
   AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
   ORDER BY e.created_at DESC,e.id DESC LIMIT 1
 ) latest ON true
 LEFT JOIN LATERAL (
  SELECT COALESCE(e.data->'after'->>'status',CASE e.kind WHEN 'task_completed' THEN 'completed'
   WHEN 'review_submitted' THEN 'review' WHEN 'task_canceled' THEN 'canceled' WHEN 'created' THEN 'active'
   WHEN 'review_returned' THEN 'active' WHEN 'task_reopened' THEN 'active' END) AS state,e.created_at,e.kind
  FROM task_events e WHERE e.task_id=t.id AND e.kind=ANY($4) AND e.created_at<b.finish
   AND (e.data->'after'->>'status' IS NOT NULL OR e.kind IN ('created','task_completed','review_submitted','review_returned','task_canceled','task_reopened'))
   AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
  ORDER BY e.created_at DESC,e.id DESC LIMIT 1
 ) work ON true
 ORDER BY t.deadline NULLS LAST,t.id`,[day,people,planKinds,stateKinds]);
 const tasks:PlanFactTask[]=rows.filter(task=>canSee(actor,task)).map(task=>{
  const outcome:PlanFactTask['outcome']=task.factState==='completed'?'completed':task.factState==='review'?'review':
   task.factState==='canceled'?'canceled':task.selectedPlan&&task.nextPlan!==day?'moved':
    task.factEvent==='review_returned'&&task.factAt&&businessDay(task.factAt)===day?'returned':'pending';
  return {id:task.id,number:taskNumber(task),title:task.title,planned:task.selectedPlan,outcome,
   nextDay:task.nextPlan,fixed:task.fixed,nextReason:task.revisionReason,at:task.factAt};
 }).filter(task=>task.planned||task.outcome==='completed'||task.outcome==='review'||task.outcome==='returned');
 return {day,tasks};
}
