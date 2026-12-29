import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {businessDay} from '../shared/queues.js';
import {isMoscowWeekend,releasedNoticeSql,weekendNoticeSql} from '../shared/notification-time.js';
import {notificationTopics,type NotificationPreferences} from '../shared/notification-settings.js';
import {pool,transaction,type Db} from './db.js';
import {event,visibleTasks} from './service.js';
import {visiblePlanNotice} from './personal-calendar.js';
import {hasPendingTaskAcceptance,visibleAssignmentNotice,visibleControlNotice,visibleDeadlineNotice,visibleWeekendAssignmentNotice} from './pending-task-work.js';
import {assert,canSee} from './domain.js';
import {resolveBranchApprovalLead} from './branch-approvals.js';
import type {Notification,Task,User} from '../shared/types.js';

export const pushInvitationPrefix='enable-push:';
export const needsPush=(userId:string)=>`NOT EXISTS(
 SELECT 1 FROM web_push_subscriptions s JOIN sessions a ON a.token_hash=s.session_hash AND a.expires_at>now()
 LEFT JOIN delivery_preferences n ON n.user_id=s.user_id
 WHERE s.user_id=${userId} AND COALESCE(n.push_enabled,true))`;

export async function generatePushInvitations(now:Date){
 if(isMoscowWeekend(now))return;
 const day=businessDay(now);
 await pool.query(`UPDATE outbox o SET withdrawn_at=$1 WHERE o.withdrawn_at IS NULL
  AND o.dedupe_key LIKE 'enable-push:%' AND (o.dedupe_key NOT LIKE $2 OR NOT (${needsPush('o.recipient_id')}))`,
 [now.toISOString(),pushInvitationPrefix+day+':%']);
 const hour=new Date(+now+3*3600000).getUTCHours();
 if(hour<10||hour>=19)return;
 await pool.query(`INSERT INTO outbox(id,recipient_id,body,dedupe_key,created_at)
  SELECT gen_random_uuid(),u.id,$2,'enable-push:'||$1||':'||u.id,$3 FROM users u JOIN ruspet_active_staff s USING(id)
  WHERE (EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)
   OR EXISTS(SELECT 1 FROM telegram_binding b WHERE b.user_id=u.id) AND NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id))
   AND ${needsPush('u.id')}
  ON CONFLICT(dedupe_key) DO NOTHING`,[day,'Разрешите push-уведомления РУСПЭТ, чтобы получать напоминания о задачах и сроках.',now.toISOString()]);
}

export const importantNotice=`(o.task_assignment OR
 split_part(o.dedupe_key,':',1) IN ('approval','clarify','clarification-answer','defer','control','remind','task-edit-request','staff-review','branch-review','delegation-clarification','plan-review','fixed-plan-notice','work-plan','task-fields','rejected','review-return','role-transfer','role-transfer-confirmed')
 OR (o.dedupe_key LIKE 'review:%' AND (o.body LIKE 'Работа передана на приёмку%' OR o.body LIKE 'Задача возвращена в работу%'))
 OR COALESCE(o.management_notice->>'kind' IN ('director-approvals','approval-batch-ready','weekly-deadline-watch','inactivity'),false))`;

export async function notifyTaskBranchLead(actor:User,id:string,version:number,note:string){
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock_shared(431036)');
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(actor,task),404,'Задача недоступна.');
  assert(task.creator_id===actor.id,403,'Уведомление руководителю отправляет постановщик.');
  assert(task.version===version,409,'Задача изменилась. Откройте актуальную карточку.');
  const lead=await resolveBranchApprovalLead(db,task);
  assert(lead.id!==actor.id,409,'Вы уже назначены руководителем этого филиала.');
  const body=actor.name+' просит руководителя филиала посмотреть задачу #'+id+(note?' · '+note:'');
  const inserted=await db.query(`INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key)
   VALUES($1,$2,$3,$4,$5) ON CONFLICT(dedupe_key) DO NOTHING`,
   [randomUUID(),id,lead.id,body,'branch-review:'+id+':'+version+':'+lead.id]);
  if(inserted.rowCount)await event(db,id,actor.id,'branch_review_requested','Постановщик уведомил руководителя филиала',{recipientId:lead.id,note});
  return {sent:!!inserted.rowCount,recipient:lead.name};
 });
}

export async function personalNotifications(user:User,unread=false,db:Db=pool){
 const tasks=(await visibleTasks(user,db)).map(task=>task.id);
 return taskNotifications(user.id,tasks,db,{unread});
}
export async function taskNotifications(userId:string,tasks:string[],db:Db,{unread=false,includePersonal=true,now=new Date()}={}){
 return (await db.query<Notification>(`WITH candidates AS MATERIALIZED (
  SELECT o.* FROM outbox o
  WHERE o.recipient_id=$1 AND o.withdrawn_at IS NULL
   AND (o.task_id IS NULL OR o.task_id IN (SELECT task_id FROM unnest($2::text[]) AS scope(task_id)))
   AND (NOT $3 OR o.read_at IS NULL) AND ($4 OR o.personal_plan_alert_id IS NULL)
   AND o.dedupe_key NOT LIKE 'weekend-digest:%'
   AND (o.dedupe_key NOT LIKE 'calendar-reminder:%' AND ${releasedNoticeSql('o.created_at','$5::timestamptz')}
    OR o.dedupe_key LIKE 'calendar-reminder:%' AND o.created_at<=$5::timestamptz)
 ), recent AS MATERIALIZED (
  SELECT o.* FROM candidates o
  WHERE ${visiblePlanNotice}
   AND (${visibleAssignmentNotice} OR ${weekendNoticeSql('o.created_at')} AND o.task_assignment AND ${visibleWeekendAssignmentNotice})
   AND ${visibleControlNotice} AND ${visibleDeadlineNotice}
   AND (o.task_id IS NULL OR o.task_id NOT IN (SELECT e.id FROM ruspet_excluded_tasks e WHERE e.id IS NOT NULL))
  ORDER BY o.created_at DESC,o.id DESC LIMIT 150
 )
 SELECT o.id,o.task_id,o.recipient_id,
   CASE WHEN t.local_number IS NOT NULL THEN replace(o.body,'#'||o.task_id,'#'||number.display)
    WHEN o.task_assignment THEN replace(o.body,'#'||o.task_id||' ·','#'||number.display||' ·') ELSE o.body END AS body,
   o.state,o.created_at,o.read_at,o.task_notice,o.management_notice,
   (o.task_assignment AND ${hasPendingTaskAcceptance}) AS task_assignment,o.dedupe_key LIKE 'staff-review:%' AS staff_review,
   o.dedupe_key LIKE 'enable-push:%' AS push_invitation, ${importantNotice} AS important,
   number.display AS task_number
  FROM recent o LEFT JOIN tasks t ON t.id=o.task_id LEFT JOIN bitrix_task_links l ON l.task_id=o.task_id
  CROSS JOIN LATERAL (SELECT coalesce(l.external_id::text,'R'||t.local_number,o.task_id) AS display) number
  ORDER BY o.created_at DESC,o.id DESC`,[userId,tasks,unread,includePersonal,now.toISOString()])).rows;
}

export async function readNotifications(user:User,ids:string[]){
 const tasks=(await visibleTasks(user)).map(task=>task.id);
 const result=await pool.query(`UPDATE outbox SET read_at=now()
  WHERE recipient_id=$1 AND id=ANY($2) AND read_at IS NULL AND withdrawn_at IS NULL
   AND (task_id IS NULL OR task_id=ANY($3))`,[user.id,ids,tasks]);
 return {count:result.rowCount??0};
}

const topics=z.partialRecord(z.enum(Object.keys(notificationTopics) as [keyof typeof notificationTopics,...(keyof typeof notificationTopics)[]]),z.boolean());
export const notificationPreferenceInput=z.object({
 telegramDigest:z.boolean(),pushEnabled:z.boolean().optional(),fixedLeadMinutes:z.union([z.literal(5),z.literal(10),z.literal(15),z.literal(30),z.literal(60),z.literal(120)]).optional(),telegramTopics:topics.optional(),pushTopics:topics.optional()
});
export const approvalNoticeKind="split_part(o.dedupe_key,':',1) IN ('approval','clarify','clarification','clarification-answer','approved','approved-assignee','rejected','defer','review','review-return','review-accepted','bitrix-review','approval-route','approval-route-closed','task-fields','role-transfer','role-transfer-confirmed','assignee-change','assignee-change-decision','branch-review','delegation-clarification')";
export const noticeDeliveryTopic=(channel:'telegram'|'push')=>`CASE
 WHEN split_part(o.dedupe_key,':',1) IN ('review','review-return','review-accepted','bitrix-review') OR
  (split_part(o.dedupe_key,':',1) IN ('approval','defer') AND EXISTS(
   SELECT 1 FROM approvals a WHERE a.id::text=split_part(o.dedupe_key,':',2) AND a.type='completion' AND NOT a.cancel_task
  )) THEN ${topicOn(channel,'acceptance')}
 WHEN split_part(o.dedupe_key,':',1) IN ('task-fields','clarify','clarification','clarification-answer','rejected','branch-review','delegation-clarification') THEN ${topicOn(channel,'changes')}
 WHEN split_part(o.dedupe_key,':',1) IN ('role-transfer','role-transfer-confirmed','assignee-change','assignee-change-decision') THEN ${topicOn(channel,'assignments')}
 ELSE ${topicOn(channel,'approvals')} END`;
export const topicOn=(channel:'telegram'|'push',topic:keyof typeof notificationTopics)=>`COALESCE((p.${channel}_topics->>'${topic}')::boolean,${topic==='acceptance'||topic==='changes'?
  `(p.${channel}_topics->>'approvals')::boolean`:topic==='fixed'||topic==='digests'?`(p.${channel}_topics->>'reminders')::boolean`:'NULL'},true)`;

function normalizedTopics(value:NotificationPreferences['telegramTopics']={}){
 return {morning:value.digests??value.reminders,acceptance:value.approvals,changes:value.approvals,fixed:value.reminders,digests:value.reminders,...value};
}

export async function notificationPreference(user:User):Promise<NotificationPreferences>{
 const result=await pool.query('SELECT telegram_digest,push_enabled,telegram_topics,push_topics,fixed_lead_minutes FROM notification_preferences WHERE user_id=$1',[user.id]);
 const row=result.rows[0];
 const locks:NonNullable<NotificationPreferences['locks']>={telegramTopics:{},pushTopics:{}};
 for(const r of (await pool.query('SELECT channel,topic FROM notification_locks')).rows)
  locks[r.channel==='telegram'?'telegramTopics':'pushTopics'][r.topic as keyof typeof notificationTopics]=true;
 const canLock=user.role==='admin';
 const showRules=canLock||Object.keys(locks.telegramTopics).length||Object.keys(locks.pushTopics).length;
 return {...(showRules?{locks,canLock}:{}),telegramDigest:row?.telegram_digest??true,pushEnabled:row?.push_enabled??true,
  telegramTopics:{...normalizedTopics(row?.telegram_topics),...locks.telegramTopics},
  pushTopics:{...normalizedTopics(row?.push_topics),...locks.pushTopics},fixedLeadMinutes:row?.fixed_lead_minutes??30};
}
export async function setNotificationLock(user:User,body:unknown){
 assert(user.role==='admin',403,'Только администратор может менять обязательные уведомления.');
 const {channel,topic,locked}=z.object({channel:z.enum(['telegram','push']),topic:z.enum(Object.keys(notificationTopics) as [string,...string[]]),locked:z.boolean()}).parse(body);
 if(locked)await pool.query('INSERT INTO notification_locks(channel,topic,changed_by) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[channel,topic,user.id]);
 else await pool.query('DELETE FROM notification_locks WHERE channel=$1 AND topic=$2',[channel,topic]);
 return notificationPreference(user);
}
export async function saveNotificationPreference(user:User,pref:z.infer<typeof notificationPreferenceInput>){
 await pool.query(`INSERT INTO notification_preferences AS p(user_id,telegram_digest,push_enabled,telegram_topics,push_topics,fixed_lead_minutes)
  VALUES($1,$2,COALESCE($3,true),personal_topics('telegram','{}',COALESCE($4,'{}'::jsonb)),
    personal_topics('push','{}',COALESCE($5,'{}'::jsonb)),COALESCE($6,30))
  ON CONFLICT(user_id) DO UPDATE SET telegram_digest=$2,push_enabled=COALESCE($3,p.push_enabled),
  telegram_topics=personal_topics('telegram',p.telegram_topics,COALESCE($4,p.telegram_topics)),
  push_topics=personal_topics('push',p.push_topics,COALESCE($5,p.push_topics)),fixed_lead_minutes=COALESCE($6,p.fixed_lead_minutes)`,
  [user.id,pref.telegramDigest,pref.pushEnabled??null,pref.telegramTopics?JSON.stringify(pref.telegramTopics):null,pref.pushTopics?JSON.stringify(pref.pushTopics):null,pref.fixedLeadMinutes??null]);
 return notificationPreference(user);
}
