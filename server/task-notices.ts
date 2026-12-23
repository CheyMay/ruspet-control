import {assignmentPlanLabel} from '../shared/personal-calendar.js';
import {isMoscowWeekend,weekendNoticeSql} from '../shared/notification-time.js';
import {randomUUID} from 'node:crypto';
import {pool,transaction,type Db} from './db.js';
import {canSee} from './domain.js';
import {controlsTask,staffWorkIds} from './staff-rollout.js';
import {button,htmlScreen} from './bot-ui.js';
import {botDue} from './bot-presentation.js';
import {businessDay} from '../shared/queues.js';
import {compactTaskTitle} from '../shared/task-title.js';
import {workQueueTitle} from '../shared/work-queue.js';
import {escapeHtml as h} from '../shared/report-links.js';
import type {Task,User} from '../shared/types.js';
import {linkedTaskNumber} from './task-numbers.js';
import {taskNumber} from '../shared/task-number.js';
import {taskPersonalPlan} from './personal-calendar.js';
import {topicOn} from './notifications.js';
import {hasPendingTaskAcceptance,hasPendingTaskApproval,latestTaskAssignment} from './pending-task-work.js';

const minute=60_000,repeatEvery=30*minute,assignmentWindow=10*minute;
type TodaySlot='morning'|'afternoon'|'last_hour'|'prepare'|'last_call';
type NoticeRecord={created_at:string;task_notice:{overdue:boolean;today:TodaySlot[]}};
type Assignment={id:string;task_id:string;created_at:string};
type Delivery={deadlines:boolean;assignments:boolean;since:string|null};
type TaskNotice={overdue:Task[];elapsedToday:Task[];today:Task[];assignments:Task[];prepare?:'prepare'|'last_call';waiting?:number};

function deadlinePlan(tasks:Task[],now:Date,previous:NoticeRecord[]){
 const day=businessDay(now),moscow=new Date(+now+3*60*minute),hour=moscow.getUTCHours();
 const workingHours=hour>=9&&hour<19&&moscow.getUTCDay()!==0&&moscow.getUTCDay()!==6;
 const recent=previous.filter(row=>Date.parse(row.created_at)>+now-repeatEvery);
 const dated=tasks.filter(task=>task.deadline).sort((a,b)=>a.deadline!.localeCompare(b.deadline!)||a.id.localeCompare(b.id));
 const late=workingHours&&!recent.some(row=>row.task_notice.overdue)?dated.filter(task=>Date.parse(task.deadline!)<=+now):[];
 const today=workingHours?dated.filter(task=>businessDay(task.deadline!)===day&&Date.parse(task.deadline!)>+now):[];
 const sent=new Set(previous.flatMap(row=>row.task_notice.today));
 const todaySlots:TodaySlot[]=[];
 const clock=hour*60+moscow.getUTCMinutes();
 const prepare:TaskNotice['prepare']=clock>=14*60+30&&clock<15*60?'last_call':clock>=13*60&&clock<14*60+30?'prepare':undefined;
 const hasWork=dated.some(task=>businessDay(task.deadline!)<=day);
 const checkpoint=workingHours&&prepare&&hasWork&&!sent.has(prepare)&&!recent.length?prepare:undefined;
 if(today.length&&!recent.some(row=>row.task_notice.today.length)){
  const part=hour<14?'morning':'afternoon';
  if(!sent.has(part))todaySlots.push(part);
  if(Date.parse(today[0].deadline!)<=+now+60*minute&&!sent.has('last_hour'))todaySlots.push('last_hour');
 }
 if(checkpoint)todaySlots.push(checkpoint);
 return {
  overdue:late.filter(task=>businessDay(task.deadline!)<day),
  elapsedToday:late.filter(task=>businessDay(task.deadline!)===day),
  today:todaySlots.length?today:[],
  todaySlots,checkpoint
 };
}

function readyAssignments(rows:Assignment[],now:Date){
 if(!rows.length)return [];
 const closes=Date.parse(rows[0].created_at)+assignmentWindow;
 if(+now<closes)return [];
 // After downtime, deliver matured batches together.
 const cutoff=Math.max(closes,+now-assignmentWindow);
 return rows.filter(row=>Date.parse(row.created_at)<=cutoff);
}

async function planNotice(db:Db,user:User,now:Date,previous:NoticeRecord[],channel:'web'|'telegram',delivery:Delivery){
  const tasks=(await db.query<Task&{awaiting_decision:boolean}>(`SELECT t.*,${linkedTaskNumber},${hasPendingTaskApproval} AS awaiting_decision,${hasPendingTaskAcceptance} AS assignment_pending
   FROM ruspet_work_tasks t WHERE t.assignee_id=$1 AND t.status IN ('active','review')`,[user.id])).rows.filter(task=>canSee(user,task));
  if(!tasks.length)return null;

  const stamp=now.toISOString(),byId=new Map(tasks.filter(task=>task.status==='active'&&(!task.awaiting_decision||task.assignment_pending)).map(task=>[task.id,task]));
  const acceptanceIds=[...byId.values()].filter(task=>task.assignment_pending).map(task=>task.id);
  const scope=await staffWorkIds(db);
  const controlled=delivery.deadlines?tasks.filter(task=>controlsTask(task,scope)):[];
  const actionable=controlled.filter(task=>task.status==='active'&&!task.awaiting_decision);
  const {overdue,elapsedToday,today,todaySlots,checkpoint}=deadlinePlan(actionable,now,previous);
  const waiting=controlled.filter(task=>task.status==='review'||task.awaiting_decision).length;
  const alreadyDelivered=channel==='telegram'?'SELECT 1 FROM telegram_delivery d WHERE d.outbox_ids ? o.id::text':
   "SELECT 1 FROM outbox d WHERE d.task_notice IS NOT NULL AND (d.task_notice->'assignmentIds') ? o.id::text";
  const rows=delivery.assignments?(await db.query<Assignment>(`SELECT o.id,o.task_id,o.created_at FROM outbox o
   WHERE o.task_assignment AND o.recipient_id=$1 AND o.task_id=ANY($2) AND o.withdrawn_at IS NULL
    AND o.created_at<=$4 AND (o.task_id=ANY($5::text[]) OR o.read_at IS NULL AND o.created_at>=greatest($3::timestamptz,$4::timestamptz-interval '2 days'))
    AND NOT (${weekendNoticeSql('o.created_at')}) AND ${latestTaskAssignment} AND NOT EXISTS(${alreadyDelivered})
   ORDER BY o.created_at,o.id`,[user.id,[...byId.keys()],delivery.since,stamp,acceptanceIds])).rows:[];
  const pendingIds=new Set(acceptanceIds);
  const matured=readyAssignments(rows,now);
  const ready=[...matured.filter(row=>pendingIds.has(row.task_id)).slice(0,3),...matured.filter(row=>!pendingIds.has(row.task_id))];
  const hasOverdue=!!(overdue.length||elapsedToday.length);
  if(!hasOverdue&&!today.length&&!ready.length&&!checkpoint)return null;

  const assignments=[...new Set(ready.map(row=>row.task_id))].map(taskId=>byId.get(taskId)!);
  return {notice:{overdue,elapsedToday,today,assignments,prepare:checkpoint,waiting},overdue:hasOverdue,today:todaySlots,assignmentRows:ready};
}

export async function claimTelegramTaskNotice(user:User,chatId:string,now:Date):Promise<(TaskNotice&{id:string})|null>{
 if(isMoscowWeekend(now))return null;
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['telegram-task-notice:'+user.id]);
  const settings=(await db.query<Delivery>(`SELECT greatest(b.paired_at,s.task_delivery_enabled_at) AS since,
    (s.task_delivery AND ${topicOn('telegram','assignments')}) AS assignments,
    (s.deadline_delivery AND ${topicOn('telegram','deadlines')}) AS deadlines
   FROM telegram_binding b JOIN telegram_settings s ON s.id=1 AND s.enabled AND (s.task_delivery OR s.deadline_delivery)
   LEFT JOIN notification_preferences p ON p.user_id=b.user_id
   WHERE b.user_id=$1 AND b.chat_id=$2 AND COALESCE(p.telegram_digest,true)
    AND (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=b.user_id)
     OR EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=b.user_id AND a.enabled))`,[user.id,chatId])).rows[0];
  if(!settings||!settings.assignments&&!settings.deadlines)return null;
  const stamp=now.toISOString(),dayStart=businessDay(now)+'T00:00:00+03:00';
  const previous=(await db.query<NoticeRecord>(`SELECT created_at,task_notice FROM telegram_delivery
   WHERE chat_id=$1 AND task_notice IS NOT NULL AND task_notice->>'userId'=$2 AND created_at BETWEEN $3 AND $4`,[chatId,user.id,dayStart,stamp])).rows;
  const plan=await planNotice(db,user,now,previous,'telegram',settings);
  if(!plan)return null;
  const id=randomUUID();
  await db.query(`INSERT INTO telegram_delivery(id,chat_id,outbox_ids,state,created_at,task_notice)
   VALUES($1,$2,$3,'sending',$4,$5)`,[id,chatId,JSON.stringify(plan.assignmentRows.map(row=>row.id)),stamp,
   JSON.stringify({userId:user.id,overdue:plan.overdue,today:plan.today})]);
  return {id,...plan.notice};
 });
}

function noticeContent(notice:TaskNotice,now:Date){
 const deadlines=[...notice.overdue,...notice.elapsedToday,...notice.today];
 const topDeadlines=[...notice.overdue.slice(0,3),...notice.elapsedToday.slice(0,3),...notice.today.slice(0,3)];
 const assigned=new Set(notice.assignments.map(task=>task.id)),shown=new Set(topDeadlines.map(task=>task.id));
 const needsAcceptance=notice.assignments.filter(task=>task.assignment_pending);
 const ordinary=notice.assignments.filter(task=>!task.assignment_pending);
 const onlyNew=ordinary.filter(task=>!shown.has(task.id));
 const sections:{heading:string;lines:string[]}[]=[];
 if(notice.prepare)sections.push({heading:notice.prepare==='last_call'?'До 15:00 осталось меньше получаса':'Подготовьте задачи к 15:00',
  lines:['Сдайте готовый результат. Если срок нужно перенести, отправьте запрос с новой датой.',...(notice.waiting?['Уже ждут решения или приёмки · '+notice.waiting]:[])]});
 const add=(label:string,tasks:Task[],total=tasks.length,listedAbove=0)=>{
  if(!total)return;
  const lines=tasks.slice(0,3).map(task=>{
   const facts=['#'+taskNumber(task),compactTaskTitle(task.title,84)];
   if(task.deadline)facts.push(botDue(task,now));
   if(assigned.has(task.id)&&shown.has(task.id))facts.push('новая');
   return facts.join(' · ');
  });
  if(tasks.length>3)lines.push('Ещё '+(tasks.length-3)+' в списке');
  if(listedAbove)lines.push(listedAbove+' уже в списке сроков выше');
  sections.push({heading:label+' · '+total,lines});
 };
 if(needsAcceptance.length){
  sections.push({heading:needsAcceptance.length===1?'У вас новая задача':'У вас новые задачи',
   lines:needsAcceptance.map(task=>'#'+taskNumber(task)+' · '+compactTaskTitle(task.title,180))});
 }
 add('Просрочены с прошлых дней',notice.overdue);
 add('Время истекло сегодня',notice.elapsedToday);
 add('Крайний срок сегодня',notice.today);
 add('Новые задачи',onlyNew,ordinary.length,ordinary.length-onlyNew.length);

 const taskIds=[...new Set([...notice.assignments.slice(0,3),...topDeadlines].map(task=>task.id))].slice(0,5);
 return {sections,taskIds,deadlineTaskIds:deadlines.map(t=>t.id),hasDeadlines:!!deadlines.length||!!notice.prepare,hasAssignments:!!assigned.size,needsAcceptance:needsAcceptance.length>0};
}

export async function taskNoticeScreen(user:User,ch:string,notice:TaskNotice,now:Date){
 const {sections,taskIds,hasDeadlines,hasAssignments,needsAcceptance}=noticeContent(notice,now);
 const accept=await Promise.all(notice.assignments.filter(task=>task.assignment_pending).slice(0,3).map(async task=>{
  const plan=await taskPersonalPlan(user,task);
  const label=assignmentPlanLabel(task,now);
  if(label==='Открыть задачу')return {id:task.id,button:button('Открыть #'+taskNumber(task),'task',{id:task.id})};
  return plan?.needsAcceptance?{id:task.id,button:button(label+' #'+taskNumber(task),'ack_assignment',{
   id:task.id,kind:'accept_assignment',version:plan.epoch,revision:plan.revision,list:{op:'personal_plan',filter:'awaiting'}
  })}:null;
 }));
 const direct=accept.filter(item=>item!==null);
 const tasks=[...notice.assignments,...notice.overdue,...notice.elapsedToday,...notice.today];
 const numbers=new Map(tasks.map(task=>[task.id,taskNumber(task)]));
 const buttons=taskIds.filter(id=>!direct.some(item=>item.id===id)).map(id=>button('#'+(numbers.get(id)??id),'task',{id}));
 return htmlScreen(user,ch,sections.map(s=>'<b>'+h(s.heading)+'</b>\n'+s.lines.map(h).join('\n')).join('\n\n'),[
  ...direct.map(item=>[item.button]),
  ...(needsAcceptance?[[button('Все новые задачи','personal_plan',{filter:'awaiting'})]]:[]),
  ...Array.from({length:Math.ceil(buttons.length/3)},(_,i)=>buttons.slice(i*3,i*3+3)),
  [...(hasDeadlines?[notice.prepare?button('Задачи к 15:00','tasks',{filter:'my_due'}):button(workQueueTitle,'inbox')]:[]),
   ...(hasAssignments&&!needsAcceptance?[button('Мои задачи','tasks',{filter:'mine'})]:[])]
 ]);
}

export async function generateWebTaskNotices(now=new Date()){
 if(isMoscowWeekend(now))return;
 const users=(await pool.query<User>(`SELECT u.* FROM users u
  WHERE EXISTS(SELECT 1 FROM ruspet_work_tasks t WHERE t.assignee_id=u.id AND t.status='active')
   AND (EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)
    OR (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id)
     AND EXISTS(SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.expires_at>now())))`)).rows;
 for(const user of users)await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['web-task-notice:'+user.id]);
  const stamp=now.toISOString(),dayStart=businessDay(now)+'T00:00:00+03:00';
  const previous=(await db.query<NoticeRecord>(`SELECT created_at,task_notice FROM outbox
   WHERE recipient_id=$1 AND task_notice IS NOT NULL AND withdrawn_at IS NULL AND created_at BETWEEN $2 AND $3`,[user.id,dayStart,stamp])).rows;
  const plan=await planNotice(db,user,now,previous,'web',{deadlines:true,assignments:true,since:null});
  if(!plan)return;
  const pending=plan.notice.assignments.filter(task=>task.assignment_pending);
  const regular=plan.notice.assignments.filter(task=>!task.assignment_pending);
  const bundles=[
   {notice:{...plan.notice,assignments:regular},acceptanceOnly:false},
   {notice:{overdue:[],elapsedToday:[],today:[],assignments:pending},acceptanceOnly:true}
  ];
  for(const {notice,acceptanceOnly} of bundles){
   const {sections,taskIds,deadlineTaskIds,hasDeadlines,hasAssignments}=noticeContent(notice,now);
   if(!sections.length)continue;
   const taskSet=new Set(notice.assignments.map(task=>task.id));
   const id=randomUUID(),body=sections.map(section=>[section.heading,...section.lines].join('\n')).join('\n\n');
   const metadata={overdue:!acceptanceOnly&&plan.overdue,today:acceptanceOnly?[]:plan.today,
    assignmentIds:plan.assignmentRows.filter(row=>taskSet.has(row.task_id)).map(row=>row.id),
    taskIds,deadlineTaskIds,hasDeadlines,hasAssignments,acceptanceOnly};
   await db.query('INSERT INTO outbox(id,recipient_id,body,dedupe_key,created_at,task_notice) VALUES($1,$2,$3,$4,$5,$6)',
    [id,user.id,body,'web-task-notice:'+id,stamp,JSON.stringify(metadata)]);
  }
 });
}
