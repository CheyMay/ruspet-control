import {readFileSync} from 'node:fs';
import webpush from 'web-push';
import {z} from 'zod';
import {pool,transaction} from './db.js';
import {assert} from './domain.js';
import {publicOrigin} from './report-content.js';
import {generateWebTaskNotices} from './task-notices.js';
import {refreshFixedTaskAlerts} from './fixed-task-time.js';
import {generateWebPlanNotices,visiblePlanNotice} from './personal-calendar.js';
import {approvalNoticeKind,generatePushInvitations,noticeDeliveryTopic,topicOn} from './notifications.js';
import {hasPendingTaskAcceptance,visibleDeadlineNotice,visibleOutboxTask} from './pending-task-work.js';
import type {ManagementNotice,User} from '../shared/types.js';
import {accountUserId} from '../shared/work-user.js';
import {isMoscowWeekend,weekendNoticeSql,weekendNoticeWindow} from '../shared/notification-time.js';
import {collectWeekendReminders,weekendDigestId,weekendDigestKey,weekendDigestRows} from './weekend-digest.js';

function pushHost(value:string){
 try{
  const url=new URL(value),host=url.hostname;
  return url.protocol==='https:'&&!url.port&&!url.username&&!url.password&&(
   ['fcm.googleapis.com','android.googleapis.com','updates.push.services.mozilla.com'].includes(host)||
   host.endsWith('.push.apple.com')||host.endsWith('.notify.windows.com'));
 }catch{return false;}
}
const endpoint=z.string().max(2048).refine(pushHost,'Этот сервис push-уведомлений пока не поддерживается.');
export const webPushSubscription=z.object({endpoint,keys:z.object({
 p256dh:z.string().regex(/^[A-Za-z0-9_-]+$/).length(87),
 auth:z.string().regex(/^[A-Za-z0-9_-]+$/).length(22)
}),enableDelivery:z.boolean().optional()});
export const webPushEndpoint=z.object({endpoint});
type Subscription=z.infer<typeof webPushSubscription>;
type Keys={publicKey:string;privateKey:string;subject:string};
let keys:Keys|null|undefined;
function vapidKeys(){
 if(keys!==undefined)return keys;
 try{
  const subject=new URL('/',publicOrigin()).href;
  assert(subject.startsWith('https:'),500,'Для push нужен HTTPS.');
  const value=z.object({publicKey:z.string().length(87),privateKey:z.string().length(43)})
   .parse(JSON.parse(readFileSync(process.env.WEB_PUSH_KEYS_FILE||'.secrets/web-push.json','utf8')));
  keys={subject,...value};
 }catch{keys=null;}
 return keys;
}

export async function webPushStatus(user:User,sessionHash:string){
 const active=(await pool.query('SELECT 1 FROM web_push_subscriptions WHERE user_id=$1 AND session_hash=$2 LIMIT 1',[user.id,sessionHash])).rowCount;
 const enabled=(await pool.query('SELECT push_enabled FROM delivery_preferences WHERE user_id=$1',[user.id])).rows[0]?.push_enabled??true;
 return {publicKey:vapidKeys()?.publicKey??null,active:!!active,enabled};
}
export async function saveWebPush(user:User,sessionHash:string,subscription:Subscription){
 assert(vapidKeys(),503,'Push-уведомления на сервере пока не настроены.');
 const {endpoint,keys,enableDelivery}=subscription;
 return transaction(async db=>{
 const result=await db.query(`INSERT INTO web_push_subscriptions(endpoint,session_hash,user_id,p256dh,auth)
  SELECT $1,token_hash,$3,$4,$5 FROM sessions WHERE token_hash=$2 AND user_id=$6 AND expires_at>now()
  ON CONFLICT(endpoint) DO UPDATE SET session_hash=excluded.session_hash,user_id=excluded.user_id,p256dh=excluded.p256dh,auth=excluded.auth,
   created_at=CASE WHEN web_push_subscriptions.user_id<>excluded.user_id THEN now() ELSE web_push_subscriptions.created_at END`,
  [endpoint,sessionHash,user.id,keys.p256dh,keys.auth,accountUserId(user)]);
 assert(result.rowCount,401,'Войдите в систему снова.');
 if(enableDelivery){
  await db.query(`INSERT INTO notification_preferences(user_id,push_enabled) VALUES($1,true)
   ON CONFLICT(user_id) DO UPDATE SET push_enabled=true`,[user.id]);
  await db.query("UPDATE outbox SET withdrawn_at=now() WHERE recipient_id=$1 AND dedupe_key LIKE 'enable-push:%' AND withdrawn_at IS NULL",[user.id]);
 }
 return {active:true};
 });
}
export async function removeWebPush(user:User,endpoint:string){
 await pool.query('DELETE FROM web_push_subscriptions WHERE user_id=$1 AND endpoint=$2',[user.id,endpoint]);
 return {active:false};
}

export async function testDevicePush(user:User,sessionHash:string,endpoint:string){
 const config=vapidKeys();
 assert(config,503,'Push-уведомления на сервере пока не настроены.');
 const row=(await pool.query('SELECT p256dh,auth FROM web_push_subscriptions WHERE user_id=$1 AND session_hash=$2 AND endpoint=$3',
  [user.id,sessionHash,endpoint])).rows[0];
 assert(row,409,'Сначала включите уведомления на этом устройстве.');
 try{
  await webpush.sendNotification({endpoint,keys:row},JSON.stringify({body:'Уведомления на этом устройстве работают.',tag:'ruspet-push-test'}),
   {vapidDetails:config,TTL:60,urgency:'normal',timeout:6000});
 }catch(error){
  const status=(error as {statusCode?:number}).statusCode;
  if(status===404||status===410){
   await removeWebPush(user,endpoint);
   return {sent:false,expired:true};
  }
  assert(false,502,'Сервис уведомлений не подтвердил отправку. Попробуйте ещё раз.');
 }
 return {sent:true,expired:false};
}

const readyAcceptancePush=`(o.task_notice->>'acceptanceOnly' IS DISTINCT FROM 'true' OR EXISTS(
 SELECT 1 FROM outbox a JOIN tasks t ON t.id=a.task_id AND t.assignee_id=o.recipient_id
 WHERE (o.task_notice->'assignmentIds') ? a.id::text AND a.withdrawn_at IS NULL AND ${hasPendingTaskAcceptance}
))`;

type PushRow={body:string;weekend?:boolean;acceptance:boolean;approval:boolean;id:string;endpoint:string;p256dh:string;auth:string;staff_review:boolean;personal_plan:boolean;
 fixed_plan:boolean;management_notice:ManagementNotice|null;task_notice:{hasDeadlines:boolean;hasAssignments:boolean}|null};
export async function deliverWebPush(now=new Date()){
 const weekendDay=isMoscowWeekend(now);
 const config=vapidKeys();
 if(!config)return;
 const weekend=weekendNoticeWindow(now);
 const rows=(await pool.query<PushRow>(`SELECT o.id,o.body,s.endpoint,s.p256dh,s.auth,CASE WHEN o.task_notice IS NOT NULL THEN jsonb_build_object(
   'hasAssignments',COALESCE((o.task_notice->>'hasAssignments')::boolean,false) AND ${topicOn('push','assignments')},
   'hasDeadlines',COALESCE((o.task_notice->>'hasDeadlines')::boolean,false) AND ${topicOn('push','deadlines')}) END task_notice,
   o.management_notice,o.dedupe_key LIKE 'staff-review:%' AS staff_review,
  o.personal_plan_alert_id IS NOT NULL AS personal_plan,o.dedupe_key LIKE 'fixed-plan-notice:%' AS fixed_plan,(${approvalNoticeKind}) AS approval,
  (o.task_notice->>'acceptanceOnly'='true') AS acceptance
  FROM outbox o JOIN web_push_subscriptions s ON s.user_id=o.recipient_id AND o.created_at>=s.created_at
  JOIN sessions live ON live.token_hash=s.session_hash AND live.expires_at>now()
  JOIN users login_user ON login_user.id=live.user_id AND (login_user.id=s.user_id OR login_user.root_access AND login_user.owner_work_profile_id=s.user_id)
  LEFT JOIN delivery_preferences p ON p.user_id=o.recipient_id
  WHERE COALESCE(p.push_enabled,true) AND (
   o.task_notice IS NOT NULL AND (
    COALESCE((o.task_notice->>'hasAssignments')::boolean,false) AND ${topicOn('push','assignments')}
    OR COALESCE((o.task_notice->>'hasDeadlines')::boolean,false) AND ${topicOn('push','deadlines')})
   OR (o.management_notice->>'kind' IN ('work-plan','morning-report') OR o.management_notice ? 'workPlanDay') AND
      (CASE WHEN o.dedupe_key LIKE 'work-plan:morning:%' OR o.management_notice->>'kind'='morning-report'
       THEN ${topicOn('push','morning')} ELSE ${topicOn('push','digests')} END)
   OR o.management_notice->>'kind'='calendar-reminder' AND ${topicOn('push','reminders')}
   OR (o.management_notice IS NOT NULL AND NOT (o.management_notice ? 'workPlanDay')
      AND o.management_notice->>'kind' NOT IN ('work-plan','calendar-reminder','morning-report') OR o.dedupe_key LIKE 'staff-review:%') AND ${topicOn('push','updates')}
   OR o.dedupe_key LIKE 'fixed-plan-notice:%' AND ${topicOn('push','fixed')}
   OR (${approvalNoticeKind}) AND ${noticeDeliveryTopic('push')})
   AND o.withdrawn_at IS NULL AND o.read_at IS NULL AND ${visiblePlanNotice} AND ${visibleOutboxTask} AND ${visibleDeadlineNotice} AND ${readyAcceptancePush}
   AND (o.management_notice->>'kind'='calendar-reminder' OR NOT $2 AND NOT (${weekendNoticeSql('o.created_at')}))
   AND o.created_at BETWEEN $1::timestamptz-interval '10 minutes' AND $1
   AND (o.dedupe_key NOT LIKE 'staff-review:%' OR EXISTS(SELECT 1 FROM telegram_registrations r
    WHERE r.id::text=split_part(o.dedupe_key,':',2) AND r.state='review' AND r.expires_at>$1))
   AND NOT EXISTS(SELECT 1 FROM web_push_deliveries d WHERE d.notification_id=o.id AND d.endpoint=s.endpoint)
   AND (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=s.user_id)
    OR EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=s.user_id AND a.enabled))
  ORDER BY o.created_at LIMIT 20`,[now.toISOString(),weekendDay])).rows;
 if(weekend)rows.unshift(...await weekendPushRows(weekend,now));
 for(const row of rows){
  if(!pushHost(row.endpoint))continue;
  const claim=await pool.query(`INSERT INTO web_push_deliveries(notification_id,endpoint,state)
   SELECT $1,s.endpoint,'sending' FROM web_push_subscriptions s JOIN sessions a ON a.token_hash=s.session_hash AND a.expires_at>now()
   LEFT JOIN delivery_preferences p ON p.user_id=s.user_id
   WHERE s.endpoint=$2 AND s.p256dh=$3 AND s.auth=$4 AND COALESCE(p.push_enabled,true)
    AND s.user_id=(SELECT o.recipient_id FROM outbox o WHERE o.id=$1 AND o.read_at IS NULL AND o.withdrawn_at IS NULL AND ${visibleOutboxTask} AND ${visibleDeadlineNotice} AND ${readyAcceptancePush})
   ON CONFLICT DO NOTHING`,[row.id,row.endpoint,row.p256dh,row.auth]);
  if(!claim.rowCount)continue;
  try{
   const hasAssignments=row.task_notice?.hasAssignments,hasDeadlines=row.task_notice?.hasDeadlines;
   const body=row.weekend||row.management_notice?.kind==='calendar-reminder'?row.body.slice(0,220):row.acceptance?'Примите новые задачи и выберите планируемый день работы.':row.approval?row.body.slice(0,220):
    row.fixed_plan?row.body.slice(0,200):row.personal_plan?'На сегодня запланирована задача.':
    (row.management_notice?.kind==='work-plan'||row.management_notice?.kind==='workday'&&row.management_notice.workPlanDay)?row.body.slice(0,220):row.management_notice?.kind==='plan-review'?'Проверьте, что осталось из плана на сегодня.':row.management_notice?'Поступило рабочее уведомление.':
    row.staff_review?'Поступила заявка на подключение.':hasAssignments&&hasDeadlines?'Проверьте сроки и новые задачи.':
    hasAssignments?'Вам поставили новые задачи.':'Проверьте крайние сроки задач.';
   await webpush.sendNotification({endpoint:row.endpoint,keys:{p256dh:row.p256dh,auth:row.auth}},
    JSON.stringify({body,tag:row.management_notice?.kind==='calendar-reminder'?'ruspet-reminder-'+row.id:row.weekend?'ruspet-weekend':row.acceptance?'ruspet-task-acceptance':row.approval?'ruspet-approvals':row.fixed_plan?'ruspet-fixed-time':
     row.personal_plan?'ruspet-personal-plan':row.management_notice?.kind==='plan-review'?'ruspet-plan-review':
     row.management_notice?'ruspet-management':row.staff_review?'ruspet-staff-review':hasAssignments?'ruspet-assignments':'ruspet-deadlines'}),
    {vapidDetails:config,TTL:600,urgency:row.fixed_plan?'high':'normal',timeout:6000});
   await pool.query("UPDATE web_push_deliveries SET state='sent' WHERE notification_id=$1 AND endpoint=$2",[row.id,row.endpoint]);
  }catch(error){
   const code=(error as {statusCode?:number}).statusCode;
   if(code===404||code===410)await pool.query('DELETE FROM web_push_subscriptions WHERE endpoint=$1 AND p256dh=$2 AND auth=$3',[row.endpoint,row.p256dh,row.auth]);
   else await pool.query('UPDATE web_push_deliveries SET state=$3 WHERE notification_id=$1 AND endpoint=$2',[row.id,row.endpoint,code?'failed':'uncertain']);
  }
 }
}

async function weekendPushRows(window:NonNullable<ReturnType<typeof weekendNoticeWindow>>,now:Date):Promise<PushRow[]>{
 const devices=(await pool.query<{endpoint:string;p256dh:string;auth:string;created_at:string;recipient:User}>(`SELECT
  s.endpoint,s.p256dh,s.auth,s.created_at::text,row_to_json(u) AS recipient
  FROM web_push_subscriptions s JOIN sessions a ON a.token_hash=s.session_hash AND a.expires_at>now()
  JOIN users u ON u.id=s.user_id JOIN ruspet_active_staff staff ON staff.id=u.id
  LEFT JOIN delivery_preferences p ON p.user_id=u.id
  WHERE COALESCE(p.push_enabled,true) AND s.created_at<$2 AND EXISTS(
   SELECT 1 FROM outbox o WHERE o.recipient_id=u.id AND o.created_at>=greatest($1::timestamptz,s.created_at) AND o.created_at<$2
    AND o.withdrawn_at IS NULL AND o.read_at IS NULL)
   AND NOT EXISTS(SELECT 1 FROM outbox o JOIN web_push_deliveries d ON d.notification_id=o.id
    WHERE o.dedupe_key=$3||u.id AND d.endpoint=s.endpoint)
   AND (NOT EXISTS(SELECT 1 FROM login_accounts l WHERE l.user_id=u.id)
    OR EXISTS(SELECT 1 FROM login_accounts l WHERE l.user_id=u.id AND l.enabled))
  ORDER BY u.id,s.endpoint`,[window.start,window.end,weekendDigestKey('',window)])).rows;
 const result:PushRow[]=[];
 for(const {recipient,created_at,endpoint,p256dh,auth} of devices){
  if(!pushHost(endpoint))continue;
  const entries=await weekendDigestRows(pool,recipient,window,'push',{since:created_at,updates:true,assignments:true,workday:true,endpoint});
  if(!entries.length)continue;
  const id=await weekendDigestId(pool,recipient.id,window,now);
  result.push({id,endpoint,p256dh,auth,body:'Новых уведомлений за выходные · '+entries.length,weekend:true,
   acceptance:false,approval:false,staff_review:false,personal_plan:false,fixed_plan:false,management_notice:null,task_notice:null});
  if(result.length>=20)break;
 }
 return result;
}

export function startWebTaskNotices(){
 let running=false;
 const run=async()=>{
  if(running)return;
  running=true;
  try{
   const now=new Date(),weekend=weekendNoticeWindow(now);
   await refreshFixedTaskAlerts(now);
   await generateWebPlanNotices(now);
   if(weekend)await collectWeekendReminders(weekend);
   if(!isMoscowWeekend(now)){
    await generateWebTaskNotices(now);
    if(vapidKeys())await generatePushInvitations(now);
   }
   await deliverWebPush(now);
  }
  catch{console.error('Web task notifications tick failed');}
  finally{running=false;}
 };
 const timer=setInterval(run,30000);timer.unref();void run();
 return ()=>clearInterval(timer);
}
