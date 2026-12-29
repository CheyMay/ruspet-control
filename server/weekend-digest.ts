import {randomUUID} from 'node:crypto';
import {weekendNoticeWindow} from '../shared/notification-time.js';
import {compactTaskTitle} from '../shared/task-title.js';
import type {User} from '../shared/types.js';
import {pool,type Db} from './db.js';
import {approvalNoticeKind,noticeDeliveryTopic,topicOn} from './notifications.js';
import {visibleWeekendAssignmentNotice,visibleControlNotice,visibleDeadlineNotice,visibleOutboxTask} from './pending-task-work.js';
import {validPlanAlert,visiblePlanNotice} from './personal-calendar.js';
import {visibleTasks} from './service.js';

const weekendDigestPrefix='weekend-digest:';
const weekendDigestTitle='РУСПЭТ · уведомления за выходные';
type Window=NonNullable<ReturnType<typeof weekendNoticeWindow>>;
type Channel='telegram'|'push';
type Delivery={since:string|null;updates:boolean;assignments:boolean;workday?:boolean;endpoint?:string};
export const weekendDigestKey=(userId:string,window:Window)=>weekendDigestPrefix+window.day+':'+userId;

export async function collectWeekendReminders(window:Window){
 await pool.query(`INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key,created_at)
  SELECT gen_random_uuid(),a.task_id,a.recipient_id,
   'Напоминание за выходные · '||split_part(a.body,E'\\n',2),'weekend-reminder:'||a.id,a.due_at
  FROM task_alerts a JOIN ruspet_work_tasks t ON t.id=a.task_id AND t.status IN ('active','review')
  WHERE a.kind='task' AND a.personal_plan_epoch IS NULL AND a.due_at>=$1 AND a.due_at<$2
   AND a.acknowledged_at IS NULL AND a.canceled_at IS NULL AND a.dedupe_key NOT LIKE 'fixed-task:%'
   AND (a.reminder_id IS NULL OR EXISTS(SELECT 1 FROM task_reminders r WHERE r.id=a.reminder_id AND r.enabled
    AND (t.assignee_id=a.recipient_id OR r.created_by=a.recipient_id)))
   AND NOT EXISTS(SELECT 1 FROM task_alert_deliveries d WHERE d.alert_id=a.id)
  ON CONFLICT(dedupe_key) DO NOTHING`,[window.start,window.end]);
 await pool.query(`INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key,created_at,personal_plan_alert_id)
  SELECT gen_random_uuid(),a.task_id,a.recipient_id,a.body,'fixed-plan-notice:'||a.id,a.due_at,a.id
  FROM task_alerts a WHERE a.dedupe_key LIKE 'fixed-task:%' AND a.due_at>=$1 AND a.due_at<$2
   AND a.canceled_at IS NULL AND a.acknowledged_at IS NULL AND ${validPlanAlert}
  ON CONFLICT(dedupe_key) DO NOTHING`,[window.start,window.end]);
}

export async function weekendDigestRows(db:Db,user:User,window:Window,channel:Channel,delivery:Delivery){
 const rows=(await db.query<{id:string;task_id:string|null;body:string}>(`SELECT o.id,o.task_id,o.body
  FROM outbox o LEFT JOIN delivery_preferences p ON p.user_id=o.recipient_id
  WHERE o.recipient_id=$1 AND o.created_at>=greatest($2::timestamptz,$4::timestamptz) AND o.created_at<$3
   AND o.read_at IS NULL AND o.withdrawn_at IS NULL AND ${visibleWeekendAssignmentNotice} AND ${visiblePlanNotice}
   AND ${visibleControlNotice} AND ${visibleOutboxTask} AND ${visibleDeadlineNotice}
   AND o.dedupe_key NOT LIKE 'enable-push:%' AND o.dedupe_key NOT LIKE 'weekend-digest:%' AND o.dedupe_key NOT LIKE 'calendar-reminder:%' AND o.task_notice IS NULL
   AND (${channel==='telegram'?`NOT EXISTS(SELECT 1 FROM telegram_delivery d WHERE d.outbox_ids ? o.id::text)
    AND NOT EXISTS(SELECT 1 FROM task_alert_deliveries d WHERE d.alert_id=o.personal_plan_alert_id)`:
    `NOT EXISTS(SELECT 1 FROM web_push_deliveries d
     WHERE d.endpoint=$10 AND (d.notification_id=o.id OR o.task_assignment AND EXISTS(
      SELECT 1 FROM outbox bundle WHERE bundle.id=d.notification_id AND (bundle.task_notice->'assignmentIds') ? o.id::text)))`})
   AND CASE
    WHEN o.task_assignment THEN $6 AND ${topicOn(channel,'assignments')}
    WHEN o.dedupe_key LIKE 'fixed-plan-notice:%' THEN ${topicOn(channel,'fixed')}
    WHEN o.dedupe_key LIKE 'weekend-reminder:%' THEN ${topicOn(channel,'reminders')}
    WHEN o.dedupe_key LIKE 'staff-review:%' THEN $7 AND ${topicOn(channel,'updates')} AND EXISTS(
     SELECT 1 FROM telegram_registrations r WHERE r.id::text=split_part(o.dedupe_key,':',2) AND r.state='review' AND r.expires_at>now())
    WHEN o.management_notice->>'kind'='morning-report' THEN ($5 OR $8) AND ${topicOn(channel,'morning')}
    WHEN o.management_notice->>'kind'='work-plan' OR o.management_notice ? 'workPlanDay' THEN (CASE WHEN o.dedupe_key LIKE 'work-plan:morning:%' THEN ${topicOn(channel,'morning')} ELSE ${topicOn(channel,'digests')} END)
    WHEN o.management_notice->>'kind' IN ('workday','client-requests') THEN $9 AND ${topicOn(channel,'updates')}
    WHEN o.management_notice IS NOT NULL THEN ($5 OR $8) AND ${topicOn(channel,'updates')}
    WHEN ${approvalNoticeKind} THEN ${noticeDeliveryTopic(channel)}
    ELSE $5 AND ${topicOn(channel,'updates')} END
  ORDER BY o.created_at DESC,o.id`,[user.id,window.start,window.end,delivery.since,delivery.updates,delivery.assignments,user.role==='admin',
   ['admin','director','sales_head','branch_manager'].includes(user.role),delivery.workday??false,
   ...(channel==='push'?[delivery.endpoint]:[])])).rows;
 if(!rows.some(row=>row.task_id))return rows;
 const allowed=new Set((await visibleTasks(user,db)).map(task=>task.id));
 return rows.filter(row=>!row.task_id||allowed.has(row.task_id));
}

// Keep one durable delivery key per recipient and weekend, independent of changes to the unread list.
export async function weekendDigestId(db:Db,userId:string,window:Window,now:Date){
 return (await db.query<{id:string}>(`INSERT INTO outbox(id,recipient_id,body,dedupe_key,created_at)
  VALUES($1,$2,$3,$4,$5) ON CONFLICT(dedupe_key) DO UPDATE SET dedupe_key=excluded.dedupe_key RETURNING id`,
 [randomUUID(),userId,weekendDigestTitle,weekendDigestKey(userId,window),now.toISOString()])).rows[0].id;
}

export function weekendDigestText(rows:{body:string}[]){
 const lines=rows.slice(0,5).map(row=>'• '+compactTaskTitle(row.body.replace(/\s+/gu,' '),160));
 if(rows.length>lines.length)lines.push('Остальные события — в уведомлениях.');
 return `${weekendDigestTitle} (${rows.length})\n\n${lines.join('\n')}`;
}
