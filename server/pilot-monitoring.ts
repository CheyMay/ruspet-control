import {branchApprovalLead} from '../shared/branches.js';
import type {Task,User} from '../shared/types.js';
import {mayMonitorPilot} from '../shared/workspace-access.js';
import {branchApprovalLeads} from './branch-approvals.js';
import {pool} from './db.js';
import {assert,canSee} from './domain.js';
import {linkedTaskNumber} from './task-numbers.js';
import {taskNumber} from '../shared/task-number.js';
import {businessDay} from '../shared/queues.js';
import {actingManager} from './org.js';
import {taskSyncStatus} from './task-sync.js';

const activity={
 assignment_accepted:'Ознакомление',
 personal_plan_changed:'Изменение плана',
 personal_step_changed:'Отметка шага',
 created:'Постановка задачи',
 comment:'Комментарий',
 review_submitted:'Сдача результата',
 review_returned:'Возврат результата',
 task_completed:'Завершение задачи',
 task_delegated:'Делегирование',
} as const;
type Activity=keyof typeof activity;
export const managerMetrics=['active','awaiting','unplanned','today','done','selfCreated','overdue','pastDeadline'] as const;
type ManagerMetric=typeof managerMetrics[number];
type ManagerRow={id:string;name:string;branch:string;lastAt:string|null;lastKind:Activity|null};
type DelegationSource=Task&{analyst:boolean;taken:boolean;hasChild:boolean;hasCanceledChild:boolean;cancellationReason:string|null;clarification:string|null};
const takenWork=`EXISTS(SELECT 1 FROM task_events e WHERE e.task_id=t.id AND e.kind='task_delegation_taken'
 AND e.actor_id=t.assignee_id AND e.data->>'epoch'=t.assignment_epoch::text)`;
const delegationFields=`creator.position ILIKE '%налитик%' AND t.delegated_from_id IS NULL AS analyst,
 EXISTS(SELECT 1 FROM tasks c WHERE c.delegated_from_id=t.id AND c.status<>'canceled') AS "hasChild",
 EXISTS(SELECT 1 FROM tasks c WHERE c.delegated_from_id=t.id AND c.status='canceled') AS "hasCanceledChild",
 canceled.reason AS "cancellationReason",cl.reason AS clarification,${takenWork} AS taken`;
const delegationJoins=`LEFT JOIN task_delegation_clarifications cl ON cl.task_id=t.id AND cl.resolved_at IS NULL
 LEFT JOIN LATERAL (SELECT e.data->>'reason' AS reason FROM tasks c JOIN task_events e ON e.task_id=c.id AND e.kind='task_canceled'
  WHERE c.delegated_from_id=t.id AND c.status='canceled' AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
  ORDER BY e.created_at DESC,e.id DESC LIMIT 1) canceled ON true`;
const compact=(task:Task)=>({id:task.id,number:taskNumber(task),title:task.title,branch:task.branch_id,deadline:task.deadline,createdAt:task.created_at});
function delegationReason(task:DelegationSource,defaultReason='Ждёт делегирования'){
 if(task.clarification)return 'На уточнении у постановщика';
 if(!task.hasCanceledChild)return defaultReason;
 return 'Поручение отменено'+(task.cancellationReason?' · '+task.cancellationReason:'')+' · нужно делегировать заново';
}

export async function delegationIntake(actor:User){
 assert(actor.role!=='employee',403,'Разбор поручений доступен руководителям.');
 const {rows}=await pool.query<DelegationSource>(`SELECT t.*, ${linkedTaskNumber}, ${delegationFields}
  FROM ruspet_work_tasks t JOIN users creator ON creator.id=t.creator_id ${delegationJoins}
  WHERE t.status='active' AND creator.position ILIKE '%налитик%' AND t.delegated_from_id IS NULL
  AND (t.assignee_id=$1 OR EXISTS(SELECT 1 FROM org_substitutions s WHERE s.manager_id=t.assignee_id
   AND s.deputy_id=$1 AND s.revoked_at IS NULL AND s.starts_at<=now() AND s.ends_at>now()))
  AND NOT ${takenWork}
  AND NOT EXISTS(SELECT 1 FROM tasks c WHERE c.delegated_from_id=t.id AND c.status<>'canceled')
  ORDER BY t.created_at,t.id`,[actor.id]);
 const entries=[];
 for(const task of rows){
  if(!await actingManager(actor,task))continue;
  entries.push({...compact(task),reason:delegationReason(task),clarification:task.clarification,canDelegate:!task.clarification,canTake:!task.clarification&&task.assignee_id===actor.id,version:task.version});
 }
 return entries;
}

type DelegationRow={branch:string;leadId:string;pending:number;oldestAt:string|null;lastAt:string|null};

export async function pilotMonitoring(actor:User,checkDay?:string){
 assert(mayMonitorPilot(actor),403,'Мониторинг доступен ответственным за пилот.');
 const now=new Date(),day=businessDay(now);
 const answerDay=checkDay??day;
 assert(answerDay<=day,400,'Ответы за будущий день недоступны.');
 const [sync,managers,delegation,users,bindings,archive,work,clientChecks,automation,daily]=await Promise.all([
  taskSyncStatus(),
  pool.query<ManagerRow>(`WITH actions AS (
   SELECT DISTINCT ON (e.actor_id) e.actor_id,e.kind,e.created_at
    FROM task_events e WHERE e.actor_id IS NOT NULL AND e.kind=ANY($1)
    AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
    ORDER BY e.actor_id,e.created_at DESC,e.id DESC
  ) SELECT u.id,u.name,u.branch_id AS branch,a.created_at AS "lastAt",a.kind AS "lastKind"
  FROM users u JOIN ruspet_active_staff s USING(id) LEFT JOIN actions a ON a.actor_id=u.id WHERE u.role='employee'
  ORDER BY u.branch_id,u.name,u.id`,[Object.keys(activity)]),
  pool.query<DelegationRow>(`WITH sources AS (
   SELECT t.id,t.branch_id,t.assignee_id,t.created_at,t.status FROM ruspet_work_tasks t JOIN users u ON u.id=t.creator_id
    WHERE u.position ILIKE '%налитик%' AND t.delegated_from_id IS NULL
  ), waiting AS (
   SELECT s.branch_id,s.assignee_id,count(*)::int AS pending,min(s.created_at) AS "oldestAt" FROM sources s
   WHERE s.status='active' AND NOT EXISTS(SELECT 1 FROM tasks c WHERE c.delegated_from_id=s.id AND c.status<>'canceled')
   GROUP BY s.branch_id,s.assignee_id
  ), previous AS (
   SELECT s.branch_id,s.assignee_id,max(e.created_at) AS "lastAt"
    FROM sources s JOIN task_events e ON e.task_id=s.id AND e.kind='task_delegated'
    WHERE NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
    GROUP BY s.branch_id,s.assignee_id
  )
  SELECT COALESCE(w.branch_id,p.branch_id) AS branch,COALESCE(w.assignee_id,p.assignee_id) AS "leadId",
   COALESCE(w.pending,0) AS pending,w."oldestAt",p."lastAt" FROM waiting w FULL JOIN previous p USING (branch_id,assignee_id)`),
  pool.query<User>('SELECT * FROM users'),
  branchApprovalLeads(pool),
  pool.query<{fileName:string|null;importedAt:string|null;sourceRows:number|null;unlinked:number;lastSnapshot:string|null}>(`
   SELECT b.file_name AS "fileName",b.imported_at AS "importedAt",b.row_count AS "sourceRows",
    (SELECT count(*)::int FROM bitrix_task_snapshots s WHERE NOT EXISTS(SELECT 1 FROM bitrix_task_links l WHERE l.external_id=s.external_id)) AS unlinked,
    (SELECT max(fetched_at) FROM bitrix_task_snapshots) AS "lastSnapshot"
   FROM (SELECT 1) a LEFT JOIN LATERAL (SELECT file_name,imported_at,row_count FROM import_batches ORDER BY imported_at DESC LIMIT 1) b ON true`),
  pool.query<DelegationSource&{assignmentAt:string|null;awaiting:boolean;plan_reason:string|null;review_on:string|null;effectivePlan:string|null}>(`SELECT t.*,${linkedTaskNumber},
   p.plan_reason,p.review_on,COALESCE(t.fixed_start,p.planned_at) AS "effectivePlan",${delegationFields},
   o.created_at AS "assignmentAt",COALESCE(p.requires_acceptance AND p.accepted_at IS NULL,false) AS awaiting
   FROM ruspet_work_tasks t JOIN users creator ON creator.id=t.creator_id
   LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
   ${delegationJoins}
   LEFT JOIN LATERAL (SELECT created_at FROM outbox WHERE task_id=t.id AND recipient_id=t.assignee_id AND task_assignment
    AND withdrawn_at IS NULL ORDER BY created_at DESC LIMIT 1) o ON true
   WHERE t.status='active' ORDER BY t.created_at,t.id`),
  pool.query<{id:string;name:string;branch:string;requestedAt:string;answeredAt:string|null;hasRequests:boolean|null;taskIds:string[]}>(`SELECT u.id,u.name,u.branch_id AS branch,
   c.requested_at AS "requestedAt",c.answered_at AS "answeredAt",c.has_requests AS "hasRequests",c.task_ids AS "taskIds"
   FROM client_request_checks c JOIN users u ON u.id=c.user_id WHERE c.day=$1 ORDER BY u.branch_id,u.name`,[answerDay]),
  pool.query<{morning:string;evening:string}>('SELECT morning,evening FROM automation_config WHERE id=1'),
  pool.query<Task&{done:boolean;selfCreated:boolean}>(`SELECT t.*,${linkedTaskNumber},
   bool_or(e.kind='task_completed') AND t.status='completed' AS done,
   bool_or(e.kind='created') AND t.creator_id=t.assignee_id AND t.delegated_from_id IS NULL AS "selfCreated"
   FROM task_events e JOIN tasks t ON t.id=e.task_id
   WHERE e.created_at>=$1 AND e.kind IN ('created','task_completed')
   AND NOT EXISTS(SELECT 1 FROM ruspet_excluded_tasks excluded WHERE excluded.id=t.id)
   AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
   GROUP BY t.id ORDER BY t.created_at,t.id`,[day+'T00:00:00+03:00']),
 ]);
 const visible=work.rows.filter(task=>canSee(actor,task));
 const people=new Map(users.rows.map(person=>[person.id,person]));
 const employeeIds=new Set(managers.rows.map(person=>person.id));
 const byManager=new Map<string,Map<string,ReturnType<typeof compact>&{metrics:ManagerMetric[]}>>();
 function addMetrics(task:Task,metrics:ManagerMetric[]){
  if(!metrics.length||!employeeIds.has(task.assignee_id))return;
  const list=byManager.get(task.assignee_id)??new Map();
  const entry=list.get(task.id);
  if(entry)entry.metrics.push(...metrics);
  else list.set(task.id,{...compact(task),metrics});
  byManager.set(task.assignee_id,list);
 }
 for(const task of visible){
  const plannedDay=task.effectivePlan?businessDay(task.effectivePlan):null;
  const metrics:ManagerMetric[]=['active'];
  if(task.awaiting)metrics.push('awaiting');
  if(!plannedDay)metrics.push('unplanned');
  if(plannedDay===day)metrics.push('today');
  if(task.deadline&&Date.parse(task.deadline)<=+now)metrics.push('overdue');
  if(plannedDay&&task.deadline&&plannedDay>businessDay(task.deadline))metrics.push('pastDeadline');
  addMetrics(task,metrics);
 }
 for(const task of daily.rows.filter(task=>canSee(actor,task))){
  const metrics:ManagerMetric[]=[];
  if(task.done)metrics.push('done');
  if(task.selfCreated)metrics.push('selfCreated');
  addMetrics(task,metrics);
 }
 const delegationItems=visible.filter(task=>task.analyst&&!task.hasChild&&!task.taken).map(task=>{
  const lead=branchApprovalLead(task.branch_id,users.rows,bindings);
  const reason=delegationReason(task,!lead?'Рукфил не назначен':lead.id!==task.assignee_id?'Назначена не рукфилу':'Ждёт делегирования');
  return {...compact(task),reason,clarification:task.clarification};
 });
 const morning=automation.rows[0]?.morning??'09:00';
 const reviewAt=(time:string)=>new Date(day+'T'+time.slice(0,5)+':00+03:00').toISOString();
 const delayed=(task:{assignmentAt:string|null;created_at:string})=>new Date(Date.parse(task.assignmentAt??task.created_at)+60*60000).toISOString();
 const controls={
  morning:visible.filter(t=>t.deadline&&Date.parse(t.deadline)<=+now).map(t=>({...compact(t),reason:'Разобрать просрочку',nextAt:reviewAt(morning)})),
  day:visible.filter(t=>t.awaiting).map(t=>({...compact(t),reason:'Ждёт ознакомления',nextAt:delayed(t)})),
  planning:visible.filter(t=>t.review_on&&!t.fixed_start).sort((a,b)=>a.review_on!.localeCompare(b.review_on!))
   .map(t=>({...compact(t),reason:t.plan_reason??'Требуется заново выбрать планируемый день работы',nextAt:new Date(t.review_on+'T'+morning.slice(0,5)+':00+03:00').toISOString()})),
  evening:clientChecks.rows.filter(row=>row.hasRequests===null||row.hasRequests&&!row.taskIds.length).map(row=>({...row,nextAt:new Date(Date.parse(row.requestedAt)+30*60000).toISOString()})),
 };
 const checkTaskIds=[...new Set(clientChecks.rows.flatMap(row=>row.taskIds))];
 const linked=checkTaskIds.length?(await pool.query<Task>(`SELECT t.*,${linkedTaskNumber} FROM ruspet_work_tasks t WHERE t.id=ANY($1)`,[checkTaskIds])).rows.filter(t=>canSee(actor,t)):[];
 const checks=clientChecks.rows.map(row=>({...row,tasks:row.taskIds.flatMap(id=>{
  const match=linked.find(t=>t.id===id);return match?[compact(match)]:[];
 })}));
 const branches=[...new Set([...bindings.map(binding=>binding.branchId),...delegation.rows.map(row=>row.branch),...delegationItems.map(row=>row.branch)])].sort((a,b)=>a.localeCompare(b,'ru'));
 const byBranch=branches.map(branch=>{
  const lead=branchApprovalLead(branch,users.rows,bindings);
  const row=delegation.rows.find(item=>item.branch===branch&&item.leadId===lead?.id);
  const items=delegationItems.filter(task=>task.branch===branch);
  return {branch,lead:lead?.name??null,pending:items.length,oldestAt:items[0]?.createdAt??null,lastAt:row?.lastAt??null,items};
 });
 return {checkedAt:now.toISOString(),sync,archive:archive.rows[0],delegation:byBranch,answerDay,controls,checks,
  managers:managers.rows.filter(person=>byManager.has(person.id)||/менеджер/iu.test(people.get(person.id)?.position??'')).map(person=>{
   const tasks=[...(byManager.get(person.id)?.values()??[])];
   const counts=Object.fromEntries(managerMetrics.map(metric=>[metric,0])) as Record<ManagerMetric,number>;
   for(const task of tasks)for(const metric of task.metrics)counts[metric]++;
   return {...person,...counts,tasks,lastAction:person.lastKind?activity[person.lastKind]:null};
  })};
}

export type DelegationIntake=Awaited<ReturnType<typeof delegationIntake>>;
export type PilotMonitoringData=Awaited<ReturnType<typeof pilotMonitoring>>;
