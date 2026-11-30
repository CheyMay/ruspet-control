import {branchApprovalLead} from '../shared/branches.js';
import type {User} from '../shared/types.js';
import {mayMonitorPilot} from '../shared/workspace-access.js';
import {branchApprovalLeads} from './branch-approvals.js';
import {pool} from './db.js';
import {assert} from './domain.js';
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
type ManagerRow={id:string;name:string;branch:string;active:number;awaiting:number;unplanned:number;today:number;overdue:number;
 pastDeadline:number;done:number;selfCreated:number;lastAt:string|null;lastKind:Activity|null};
type DelegationRow={branch:string;leadId:string;pending:number;oldestAt:string|null;lastAt:string|null};

export async function pilotMonitoring(actor:User){
 assert(mayMonitorPilot(actor),403,'Мониторинг доступен ответственным за пилот.');
 const [sync,managers,delegation,users,bindings,archive]=await Promise.all([
  taskSyncStatus(),
  pool.query<ManagerRow>(`WITH today AS (
   SELECT date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AT TIME ZONE 'Europe/Moscow' AS start
  ), plans AS (
   SELECT t.*,p.planned_at,p.requires_acceptance,p.accepted_at,
    CASE WHEN jsonb_array_length(COALESCE(p.steps,'[]'::jsonb))>0 THEN
      (SELECT max((j->>'plannedAt')::timestamptz+make_interval(mins=>(j->>'durationMinutes')::int))
       FROM jsonb_array_elements(p.steps) j WHERE j->>'completedAt' IS NULL)
     ELSE p.planned_at+make_interval(mins=>COALESCE(p.duration_minutes,30)) END AS plan_end,
    (p.planned_at>=today.start AND p.planned_at<today.start+interval '24 hours') OR EXISTS(
     SELECT 1 FROM jsonb_array_elements(COALESCE(p.steps,'[]')) j WHERE
     (j->>'plannedAt')::timestamptz>=today.start AND (j->>'plannedAt')::timestamptz<today.start+interval '24 hours'
    ) AS planned_today
   FROM tasks t CROSS JOIN today
   LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.user_id=t.assignee_id AND p.assignment_epoch=t.assignment_epoch
   WHERE t.status='active'
  ), task_counts AS (
   SELECT assignee_id,count(*)::int AS active,
    count(*) FILTER(WHERE requires_acceptance AND accepted_at IS NULL)::int AS awaiting,
    count(*) FILTER(WHERE planned_at IS NULL)::int AS unplanned,
    count(*) FILTER(WHERE planned_today)::int AS today,
    count(*) FILTER(WHERE deadline<=now())::int AS overdue,
    count(*) FILTER(WHERE plan_end>deadline)::int AS "pastDeadline"
    FROM plans GROUP BY assignee_id
  ), actions AS (
   SELECT DISTINCT ON (e.actor_id) e.actor_id,e.kind,e.created_at
    FROM task_events e WHERE e.actor_id IS NOT NULL AND e.kind=ANY($1)
    AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
    ORDER BY e.actor_id,e.created_at DESC,e.id DESC
  ), daily AS (
   SELECT t.assignee_id,count(DISTINCT t.id) FILTER(WHERE e.kind='task_completed' AND t.status='completed')::int AS done,
    count(DISTINCT t.id) FILTER(WHERE e.kind='created' AND t.creator_id=t.assignee_id AND t.delegated_from_id IS NULL)::int AS "selfCreated"
    FROM task_events e JOIN tasks t ON t.id=e.task_id CROSS JOIN today
    WHERE e.created_at>=today.start AND e.kind IN ('created','task_completed')
    AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
    GROUP BY t.assignee_id
  )
  SELECT u.id,u.name,u.branch_id AS branch,COALESCE(c.active,0) AS active,COALESCE(c.awaiting,0) AS awaiting,
   COALESCE(c.unplanned,0) AS unplanned,COALESCE(c.today,0) AS today,COALESCE(c.overdue,0) AS overdue,
   COALESCE(c."pastDeadline",0) AS "pastDeadline",COALESCE(d.done,0) AS done,COALESCE(d."selfCreated",0) AS "selfCreated",
   a.created_at AS "lastAt",a.kind AS "lastKind"
  FROM users u LEFT JOIN task_counts c ON c.assignee_id=u.id LEFT JOIN actions a ON a.actor_id=u.id LEFT JOIN daily d ON d.assignee_id=u.id
  WHERE u.role='employee' AND (u.position ILIKE '%енеджер%' OR c.assignee_id IS NOT NULL OR d.assignee_id IS NOT NULL)
  ORDER BY u.branch_id,u.name,u.id`,[Object.keys(activity)]),
  pool.query<DelegationRow>(`WITH sources AS (
   SELECT t.id,t.branch_id,t.assignee_id,t.created_at,t.status FROM tasks t JOIN users u ON u.id=t.creator_id
    WHERE u.position ILIKE '%налитик%' AND t.delegated_from_id IS NULL
  ), waiting AS (
   SELECT s.branch_id,s.assignee_id,count(*)::int AS pending,min(s.created_at) AS "oldestAt" FROM sources s
   WHERE s.status='active' AND NOT EXISTS(SELECT 1 FROM tasks c WHERE c.delegated_from_id=s.id)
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
 ]);
 const branches=[...new Set([...bindings.map(binding=>binding.branchId),...delegation.rows.map(row=>row.branch)])].sort((a,b)=>a.localeCompare(b,'ru'));
 const byBranch=branches.map(branch=>{
  const lead=branchApprovalLead(branch,users.rows,bindings);
  const row=delegation.rows.find(item=>item.branch===branch&&item.leadId===lead?.id);
  return {branch,lead:lead?.name??null,pending:row?.pending??0,oldestAt:row?.oldestAt??null,lastAt:row?.lastAt??null};
 });
 return {checkedAt:new Date().toISOString(),sync,archive:archive.rows[0],delegation:byBranch,
  managers:managers.rows.map(person=>({...person,lastAction:person.lastKind?activity[person.lastKind]:null}))};
}

export type PilotMonitoringData=Awaited<ReturnType<typeof pilotMonitoring>>;
