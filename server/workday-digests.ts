import {pool} from './db.js';
import {managementNotice} from './management-notices.js';
import {makeReport} from './service.js';
import {businessDay} from '../shared/queues.js';
import {localDayStart,nextBusinessDay} from '../shared/report-parameters.js';
import {compactTaskTitle} from '../shared/task-title.js';
import type {Task,User} from '../shared/types.js';
import {analyticsWaits} from './analytics-workflow.js';
import {hasPendingTaskApproval} from './pending-task-work.js';
const weekday=new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long',timeZone:'Europe/Moscow'});

export async function prepareWorkdayDigests(now:Date){
 const day=businessDay(now);
 const evening=await workPlanBodies(now,'evening');
 const people=(await pool.query<User&{plan:boolean;creator:boolean}>(`WITH scope AS (
  SELECT staff_work_ids() ids
 ), work AS (
  SELECT t.assignee_id,t.creator_id,t.status FROM tasks t CROSS JOIN scope s
  WHERE t.creator_id<>t.assignee_id AND (s.ids IS NULL OR t.assignee_id=ANY(s.ids))
   AND (t.status IN ('active','review') OR t.completed_at BETWEEN $1 AND $2)
 )
 SELECT u.*,flags.plan,flags.creator FROM users u CROSS JOIN scope s
 CROSS JOIN LATERAL (SELECT
  EXISTS(SELECT 1 FROM work w WHERE w.assignee_id=u.id AND w.status IN ('active','review')) AS plan,
  EXISTS(SELECT 1 FROM work w WHERE w.creator_id=u.id AND w.assignee_id<>u.id) AS creator
 ) flags
 WHERE (s.ids IS NULL OR u.id=ANY(s.ids)) AND (flags.plan OR flags.creator)
  AND (EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled)
   OR (NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id) AND EXISTS(SELECT 1 FROM telegram_binding b WHERE b.user_id=u.id)))
 ORDER BY u.id`,[localDayStart(day).toISOString(),now.toISOString()])).rows;
 const ids:string[]=[];
 for(const person of people){
  const plan=person.plan?await makeReport(person,'nextday','scheduled-workday-plan',now,{view:'mine'},true):null;
  const placed=person.creator?await makeReport(person,'daily','scheduled-workday-created',now,{view:'created'},true):null;
  const lines=['РУСПЭТ · Итоги рабочего дня'];
  const body=evening.bodies.get(person.id);
  if(body)lines.push('',body);
  if(plan?.summary?.stateAvailable&&(!body||plan.summary.tomorrow.day!==evening.day)){
   const next=plan.summary.tomorrow;
   const date=new Intl.DateTimeFormat('ru-RU',{weekday:'long',day:'numeric',month:'long',timeZone:'Europe/Moscow'}).format(new Date(next.day+'T12:00:00+03:00'));
   lines.push('План · '+date, next.total?`Начать с просрочек · ${next.overdue}. Срок в этот день · ${next.today}.`:'Задач с крайним сроком на этот день или раньше сейчас нет.');
   for(const task of plan.rows.slice(0,3))lines.push('#'+task.id+' · '+compactTaskTitle(task.title,80));
  }
  if(placed?.summary?.stateAvailable&&placed.summary.creatorProgress){
   const p=placed.summary.creatorProgress;
   lines.push('Мои поставленные задачи',
    `Открыто · ${p.openIds.length}. Были действия · ${p.movedIds.length}. Завершено · ${placed.summary.activity.closed}.`,
    `Просрочены без действий · ${p.idleOverdueIds.length}. Ждут моего решения · ${p.myDecisionIds.length}.`);
  }
  if(plan||placed){
   if(lines.length===1)lines.push('Сводка доступна в отчётах.');
   await managementNotice(pool,person.id,lines.join('\n'),'workday:'+day+':'+person.id,
    {kind:'workday',...(body?{workPlanDay:evening.day,needsApproval:evening.approvalCounts.has(person.id)}:{}),...(plan?{planReportId:plan.id}:{}),...(placed?{creatorReportId:placed.id}:{})},now);
   evening.bodies.delete(person.id);
   if(plan)ids.push(plan.id);
   if(placed)ids.push(placed.id);
  }
 }
 await publishWorkPlans(now,'evening',evening);
 return ids;
}

async function workPlanBodies(now:Date,slot:'morning'|'evening'){
 const today=businessDay(now);
 const tomorrow=nextBusinessDay(today);
 const day=slot==='morning'?today:tomorrow;
 const tasks=(await pool.query<{id:string;number:string;user_id:string;title:string;deadline:string|null;plan_day:string|null;fixed_start:string|null;plan_due:boolean}>(
  `SELECT t.id,coalesce(l.external_id::text,'R'||t.local_number,t.id) AS number,t.assignee_id AS user_id,t.title,t.deadline,t.fixed_start,
   to_char(p.planned_at AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD') AS plan_day,
   (p.review_on IS NULL OR p.review_on<=$3::date OR p.requires_acceptance AND p.accepted_at IS NULL) AS plan_due
   FROM ruspet_work_tasks t JOIN ruspet_active_staff u ON u.id=t.assignee_id
   LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
   LEFT JOIN bitrix_task_links l ON l.task_id=t.id
   WHERE t.status='active' AND NOT ${hasPendingTaskApproval} AND (
    t.deadline < ($1::date+1)::timestamp AT TIME ZONE 'Europe/Moscow' OR
    (p.planned_at AT TIME ZONE 'Europe/Moscow')::date=ANY($2::date[]) OR
    (t.fixed_start AT TIME ZONE 'Europe/Moscow')::date=ANY($2::date[]) OR
    (t.fixed_start IS NULL AND (p.planned_at < $3::date::timestamp AT TIME ZONE 'Europe/Moscow'
     OR (p.planned_at IS NULL AND (p.review_on IS NULL OR p.review_on<=$3::date OR p.requires_acceptance AND p.accepted_at IS NULL))))
   ) ORDER BY t.deadline NULLS LAST,t.id`,[day,slot==='morning'?[today]:[today,tomorrow],today])).rows;
 const pending=(await pool.query<Task>(`SELECT t.id,t.status,t.creator_id FROM ruspet_work_tasks t
  WHERE t.status='review' OR (t.status='active' AND ${hasPendingTaskApproval})`)).rows;
 const waits=await analyticsWaits(pool,pending,now);
 const approvalCounts=new Map<string,number>();
 for(const wait of waits.values()){
  if(wait.stage==='approval'||wait.stage==='review')approvalCounts.set(wait.userId,(approvalCounts.get(wait.userId)??0)+1);
 }
 const users=new Map<string,typeof tasks>();
 for(const task of tasks){
  const list=users.get(task.user_id)??[];
  list.push(task);users.set(task.user_id,list);
 }
 for(const id of approvalCounts.keys())if(!users.has(id))users.set(id,[]);
 const bodies=new Map<string,string>();
 for(const [userId,list] of users){
  const lines=[slot==='morning'?'На сегодня':'На следующий рабочий день · '+weekday.format(new Date(day+'T12:00:00+03:00'))];
  const append=(heading:string,rows:typeof list)=>{
   if(!rows.length)return;
   lines.push('',heading+' · '+rows.length,...rows.slice(0,5).map(task=>'#'+task.number+' · '+compactTaskTitle(task.title,78)));
   if(rows.length>5)lines.push('Ещё '+(rows.length-5)+' в календаре');
  };
  append('Крайний срок',list.filter(task=>task.deadline&&businessDay(task.deadline)===day));
  append('Просрочено',list.filter(task=>task.deadline&&businessDay(task.deadline)<today));
  append('Пропущен планируемый день работы',list.filter(task=>!task.fixed_start&&task.plan_day&&task.plan_day<today));
  if(slot==='morning')append('Без планируемого дня работы',list.filter(task=>!task.fixed_start&&!task.plan_day&&task.plan_due));
  append('Планируемый день работы',list.filter(task=>!task.fixed_start&&task.plan_day===day));
  append('Фиксированное время',list.filter(task=>task.fixed_start&&businessDay(task.fixed_start)===day)
   .map(task=>({...task,title:new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'}).format(new Date(task.fixed_start!))+' · '+task.title})));
  if(slot==='evening')append('Осталось по плану сегодня',list.filter(task=>task.plan_day===today||task.fixed_start&&businessDay(task.fixed_start)===today));
  const approvals=approvalCounts.get(userId)??0;
  if(approvals)lines.push('','Ждут вашего решения · '+approvals);
  if(lines.length>1)bodies.set(userId,lines.join('\n'));
 }
 return {day,bodies,approvalCounts};
}

async function publishWorkPlans(now:Date,slot:'morning'|'evening',{day,bodies,approvalCounts}:Awaited<ReturnType<typeof workPlanBodies>>){
 const today=businessDay(now);
 for(const [userId,body] of bodies)await managementNotice(pool,userId,body,
  'work-plan:'+slot+':'+today+':'+userId,{kind:'work-plan',day,needsApproval:approvalCounts.has(userId)},now);
}

export async function notifyWorkPlans(now:Date,slot:'morning'|'evening'){
 await publishWorkPlans(now,slot,await workPlanBodies(now,slot));
}
