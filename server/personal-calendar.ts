import {weekendNoticeSql} from '../shared/notification-time.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {AppError,assert,canSee} from './domain.js';
import {pool,transaction,type Db} from './db.js';
import {displayTaskNumber,linkedTaskNumber} from './task-numbers.js';
import {hasPendingTaskApproval} from './pending-task-work.js';
import {calendarReminders} from './calendar-reminders.js';
import {event} from './service.js';
import {lockDelegationChain} from './delegation-lock.js';
import {changeDelegationDeadline,checkDelegationExtension} from './delegation-deadline.js';
import {businessDay} from '../shared/queues.js';
import {completionBlockedByAcceptance} from '../shared/actions.js';
import {compactTaskTitle} from '../shared/task-title.js';
import {accountUserId,isWorkingUser} from '../shared/work-user.js';
import {lastDeferralDay,canLogStaffWork,isSalesManager,type CalendarTask,type PersonalCalendarMonth,type PlanningIntent,type PlanningQueues,type StaffWorkDay,type TaskPersonalPlan} from '../shared/personal-calendar.js';
import type {Task,User} from '../shared/types.js';

type PlanRow={assignment_epoch:number;revision:number;requires_acceptance:boolean;proposed_day?:string|null;plan_reason?:string|null;review_on?:string|null;deferred_from?:string|null;accepted_at:string|null;planned_at:string|null;delegated_deadline_base?:string|null};
const taskEpoch=(task:Task)=>task.assignment_epoch??1;
const planReminderTime=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const emptyPlan=(task:Task):TaskPersonalPlan=>({epoch:taskEpoch(task),revision:0,needsAcceptance:false,acceptedAt:null,plannedDay:null,plannedAt:null});
const ownPlan=(p:PlanRow):TaskPersonalPlan=>({epoch:p.assignment_epoch,revision:p.revision,
 needsAcceptance:p.requires_acceptance&&!p.accepted_at,acceptedAt:p.accepted_at,plannedAt:p.planned_at,
 plannedDay:p.planned_at?businessDay(p.planned_at):null,planReason:p.plan_reason??null,reviewOn:p.review_on??null,deferredFrom:p.deferred_from??null,
 delegatedDeadlineBase:p.accepted_at?null:p.delegated_deadline_base??null});
const planDayInput=z.iso.date().refine(day=>day.startsWith('20'),'Укажите день в пределах текущего века.');
export const taskPlanInput=z.object({epoch:z.number().int().positive(),revision:z.number().int().nonnegative(),
 plannedDay:planDayInput.optional(),plannedAt:z.iso.datetime({offset:true}).optional(),accept:z.boolean(),
 delegatedDeadline:z.iso.datetime({offset:true}).optional(),delegatedDeadlineReason:z.string().trim().max(1000).optional(),
 deferral:z.object({reason:z.string().trim().min(5).max(500),reviewOn:z.iso.date()}).optional()});
export const bulkPlanInput=z.object({ids:z.array(z.string().trim().min(1).max(100)).min(1).max(30),plannedDay:planDayInput,reschedule:z.boolean().optional(),
 missedIds:z.array(z.string().trim().min(1).max(100)).max(30).optional()});
export const staffWorkInput=z.object({minutes:z.number().int().min(0).max(1440).nullable(),
 note:z.string().trim().max(2000),revision:z.number().int().nonnegative()});

export async function planNewTaskAutomatically(db:Db,task:Task,recurrenceDay?:string){
 if(task.status!=='active'||task.fixed_start)return false;
 const deadlineDay=task.deadline?businessDay(task.deadline):null;
 const sameDay=deadlineDay!==null&&businessDay(task.created_at)===deadlineDay;
 const day=sameDay?deadlineDay:recurrenceDay;
 if(!day||deadlineDay&&deadlineDay<day)return false;
 const result=await db.query(`INSERT INTO personal_task_plans AS p(task_id,assignment_epoch,user_id,planned_at,revision)
  VALUES($1,$2,$3,$4::date::timestamp AT TIME ZONE 'Europe/Moscow',1)
  ON CONFLICT(task_id,assignment_epoch) DO UPDATE SET planned_at=EXCLUDED.planned_at,revision=p.revision+1,
   requires_acceptance=p.requires_acceptance AND NOT $5::boolean
   WHERE p.user_id=EXCLUDED.user_id AND p.planned_at IS NULL AND p.plan_reason IS NULL`,
 [task.id,taskEpoch(task),task.assignee_id,day,sameDay]);
 if(result.rowCount)await event(db,task.id,null,'personal_plan_changed',
  sameDay?'Задача запланирована на день постановки':'Ежедневная задача добавлена в план',
  {after:{plannedDay:day},assigneeId:task.assignee_id,automatic:true});
 return !!result.rowCount;
}

export async function registerTaskAcceptance(db:Db,task:Task){
 if(task.status!=='active'||task.assignee_id===task.creator_id)return false;
 const user=(await db.query<User>('SELECT * FROM users WHERE id=$1',[task.assignee_id])).rows[0];
 if(!user||user.root_access||!canSee(user,task))return false;
 if(!isSalesManager(user)&&!/^тестовый менеджер$/iu.test(user.position.trim())&&
  !/руководитель филиала|руководител\p{L}* отдела управления продажами|координатор отдела продаж/iu.test(user.position))return false;
 const result=await db.query(`INSERT INTO personal_task_plans(task_id,assignment_epoch,user_id,requires_acceptance)
  VALUES($1,$2,$3,true) ON CONFLICT(task_id,assignment_epoch) DO NOTHING`,[task.id,taskEpoch(task),user.id]);
 return !!result.rowCount||(await taskPersonalPlan(user,task,db))?.needsAcceptance===true;
}

export function checkAssignmentPlanDeadline(plannedAt:string,deadline:string|null){
 if(deadline)assert(Date.parse(plannedAt)<=Date.parse(deadline),400,
  'План должен завершиться до крайнего срока '+planReminderTime.format(new Date(deadline))+' МСК.');
}

export function checkPersonalPlanDay(day:string,deadline:string|null,now=new Date()){
 const maxDay=deadline?businessDay(deadline):null;
 assert(day>=businessDay(now),400,'Выберите сегодня или будущий день.');
 assert(!deadline||Date.parse(deadline)>+now,400,'Крайний срок уже прошёл. Сначала согласуйте новый срок.');
 if(maxDay)assert(day<=maxDay,400,'Планируемый день работы должен быть не позже '+maxDay.split('-').reverse().join('.')+'.');
}

export async function assignmentWorkload(db:Db,users:string[],excludeId:string,deadline:string|null,now=new Date()){
 const today=businessDay(now),last=deadline?businessDay(deadline):null;
 const days=Array.from({length:14},(_,i)=>businessDay(new Date(+now+i*86400000)))
  .filter(day=>(!last||day<=last)&&!(deadline&&Date.parse(deadline)<=+now));
 const rows=days.length?(await db.query<{userId:string;day:string;count:number;fixed:import('../shared/personal-calendar.js').DayWorkload['fixed']}>(`WITH slots AS (
  SELECT t.assignee_id,((coalesce(t.fixed_start,p.planned_at)) AT TIME ZONE 'Europe/Moscow')::date AS day,t.fixed_start,t.fixed_end
  FROM ruspet_work_tasks t LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
  WHERE t.assignee_id=ANY($1) AND t.id<>$2 AND t.status='active'
 )
 SELECT assignee_id AS "userId",day,count(*)::int,
  coalesce(jsonb_agg(jsonb_build_object('start',fixed_start,'end',fixed_end) ORDER BY fixed_start) FILTER (WHERE fixed_start IS NOT NULL),'[]') AS fixed
 FROM slots WHERE day BETWEEN $3::date AND $4::date GROUP BY assignee_id,day`,[users,excludeId,today,days.at(-1)])).rows:[];
 return Object.fromEntries(users.map(id=>[id,days.map(day=>{
  const slot=rows.find(row=>row.userId===id&&row.day===day);
  return {day,tasks:slot?.count??0,fixed:slot?.fixed??[]};
 })])) as Record<string,import('../shared/personal-calendar.js').DayWorkload[]>;
}
export function suggestWorkDay(days:import('../shared/personal-calendar.js').DayWorkload[]){
 const duration=(day:import('../shared/personal-calendar.js').DayWorkload)=>day.fixed.reduce((total,slot)=>total+Date.parse(slot.end)-Date.parse(slot.start),0);
 const weekdays=days.filter(({day})=>[1,2,3,4,5].includes(new Date(day+'T12:00:00Z').getUTCDay()));
 return (weekdays.length?weekdays:days).slice().sort((a,b)=>a.tasks-b.tasks||duration(a)-duration(b)||a.day.localeCompare(b.day))[0]?.day??null;
}

async function assignmentPlanRow(task:Task,db:Db){
 return (await db.query<PlanRow>('SELECT * FROM personal_task_plans WHERE task_id=$1 AND assignment_epoch=$2 AND user_id=$3',
  [task.id,taskEpoch(task),task.assignee_id])).rows[0];
}
export async function taskPersonalPlan(user:User,task:Task,db:Db=pool,withSuggestion=false){
 if(!isWorkingUser(user,task.assignee_id))return null;
 const row=await assignmentPlanRow(task,db);
 const plan=row?ownPlan(row):emptyPlan(task);
 if(withSuggestion&&task.status==='active'&&!task.fixed_start){
  const days=(await assignmentWorkload(db,[task.assignee_id],task.id,task.deadline))[task.assignee_id];
  const proposed=row?.proposed_day;
  plan.suggestedByManager=!!proposed&&proposed>=businessDay(new Date())&&
   (!task.deadline||Date.now()<Date.parse(task.deadline)&&proposed<=businessDay(task.deadline));
  plan.suggestedDay=plan.suggestedByManager?proposed:suggestWorkDay(days);
 }
 return task.status==='active'&&(!user.root_access||task.assignee_id!==accountUserId(user))?plan:{...plan,needsAcceptance:false};
}
export async function taskAssignmentSummary(task:Task,plan:TaskPersonalPlan|null,db:Db){
 const row=plan??await assignmentPlanRow(task,db).then(value=>value?ownPlan(value):null);
 const receipt=row&&(row.acceptedAt||row.needsAcceptance&&task.status==='active')?
  {state:row.needsAcceptance?'pending' as const:'accepted' as const,acceptedAt:row.acceptedAt}:null;
 return {assignmentReceipt:receipt,workDay:row?.plannedDay??null};
}

export async function requireTaskAcceptance(user:User,task:Task,db:Db){
 if(isWorkingUser(user,task.assignee_id))
  assert(!completionBlockedByAcceptance(task,(await taskPersonalPlan(user,task,db))?.needsAcceptance),409,'Сначала запланируйте задачу или подтвердите фиксированное время.');
}
export async function pendingAssignmentTasks(user:User,taskIds:string[],db:Db){
 if(user.root_access&&!user.owner_account_id||!taskIds.length)return [];
 return (await db.query<{id:string}>(`SELECT t.id FROM personal_task_plans p
  JOIN ruspet_work_tasks t ON t.id=p.task_id AND t.assignment_epoch=p.assignment_epoch AND t.assignee_id=p.user_id
  WHERE p.user_id=$1 AND t.id=ANY($2) AND t.status='active' AND p.requires_acceptance AND p.accepted_at IS NULL ORDER BY t.id`,
 [user.id,taskIds])).rows.map(row=>row.id);
}

export async function saveTaskPlan(user:User,id:string,input:z.infer<typeof taskPlanInput>,connection?:Db,approvedBy?:string){
 async function save(db:Db){
  if(input.delegatedDeadline)await lockDelegationChain(db,id);
  let task=(await db.query<Task>('SELECT * FROM ruspet_work_tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(user,task),404,'Задача недоступна.');
  const current=await taskPersonalPlan(user,task,db);
  assert(current,403,'План задачи может заполнить только исполнитель.');
  assert(task.status==='active',409,'План можно изменить, пока задача в работе.');
  assert(current.epoch===input.epoch,409,'Исполнитель задачи изменился. Откройте актуальную карточку.');

  const now=new Date(),today=businessDay(now);
   const plannedDay=input.plannedDay??(input.plannedAt?businessDay(input.plannedAt):null);
  const reviewOn=input.deferral?.reviewOn??null,planReason=input.deferral?.reason??null;
  assert(!input.deferral||!plannedDay&&!task.fixed_start&&reviewOn!>=today,400,'Укажите причину и актуальную дату проверки без планируемого дня работы.');
  const samePlan=current.plannedDay===plannedDay&&(current.planReason??null)===planReason&&(current.reviewOn??null)===reviewOn;
  if(current.revision===input.revision+1&&samePlan&&(!input.accept||current.acceptedAt)&&
   (!input.delegatedDeadline||Date.parse(input.delegatedDeadline)===Date.parse(task.deadline??'')))return current;
  assert(current.revision===input.revision,409,'План уже изменился. Обновите карточку.');
  assert(current.needsAcceptance===input.accept,409,current.needsAcceptance?'Откройте задачу и сохраните план.':'План уже изменился. Обновите карточку.');
  if(input.delegatedDeadline){
   const base=current.delegatedDeadlineBase;
   assert(base&&input.accept&&task.delegated_from_id&&!task.fixed_start&&plannedDay,403,'Крайний срок можно выбрать при планировании делегированной задачи.');
   assert(Date.parse(input.delegatedDeadline)>+now,400,'Выберите будущий крайний срок.');
   checkDelegationExtension(base,input.delegatedDeadline,input.delegatedDeadlineReason);
   const source=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[task.delegated_from_id])).rows[0];
   assert(source?.status==='active',409,'Основная задача уже вышла из работы.');
   const reason=input.delegatedDeadlineReason||'Крайний срок выбрал исполнитель поручения.';
   if(source.deadline&&Date.parse(input.delegatedDeadline)>Date.parse(source.deadline)){
    await changeDelegationDeadline(db,user,source,input.delegatedDeadline,reason,true);
   }
   if(Date.parse(input.delegatedDeadline)!==Date.parse(task.deadline??'')){
    task=await changeDelegationDeadline(db,user,task,input.delegatedDeadline,reason,false);
   }
  }
  if(plannedDay){
   if(task.fixed_start)assert(plannedDay===businessDay(task.fixed_start),400,'Планируемый день работы задан фиксированным временем задачи.');
   checkPersonalPlanDay(plannedDay,task.deadline,now);
   if(samePlan&&!input.accept)return current;
  }else{
   assert(input.deferral||input.accept&&(!!task.deadline&&Date.parse(task.deadline)<=+now||!!task.fixed_end&&Date.parse(task.fixed_end)<=+now),400,'Выберите планируемый день работы.');
  }

  const deferredFrom=input.deferral?current.deferredFrom??today:null;
  if(deferredFrom){
   assert(!task.deadline||Date.parse(task.deadline)>+now,400,'Крайний срок прошёл. Запросите перенос или завершите задачу.');
   assert(!current.deferredFrom||!current.reviewOn||current.reviewOn>today,400,'Пора выбрать планируемый день работы. Повторно отложить нельзя.');
   const limit=lastDeferralDay(deferredFrom,task.deadline);
   assert(reviewOn&&reviewOn<=limit,400,'Отложить можно на два дня и не позже крайнего срока. Последний день — '+limit.split('-').reverse().join('.')+'.');
  }
  const plannedAt=plannedDay?new Date(plannedDay+'T00:00:00+03:00'):null;
  const row=(await db.query<PlanRow>(`INSERT INTO personal_task_plans AS p(task_id,assignment_epoch,user_id,planned_at,revision,accepted_at,plan_reason,review_on,deferred_from)
   VALUES($1,$2,$3,$4,1,CASE WHEN $5 THEN clock_timestamp() END,$6,$7,$8) ON CONFLICT(task_id,assignment_epoch) DO UPDATE SET
   planned_at=excluded.planned_at,plan_reason=excluded.plan_reason,review_on=excluded.review_on,deferred_from=excluded.deferred_from,proposed_day=NULL,
   revision=p.revision+1,accepted_at=coalesce(p.accepted_at,excluded.accepted_at) RETURNING *`,
  [id,current.epoch,task.assignee_id,plannedAt,input.accept,planReason,reviewOn,deferredFrom])).rows[0];

  await db.query(`UPDATE task_alerts SET canceled_at=now() WHERE task_id=$1 AND recipient_id=$2
   AND personal_plan_epoch=$3 AND acknowledged_at IS NULL AND canceled_at IS NULL`,[id,task.assignee_id,current.epoch]);
  await db.query(`UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND recipient_id=$2
   AND personal_plan_alert_id IS NOT NULL AND read_at IS NULL AND withdrawn_at IS NULL`,[id,task.assignee_id]);

  if(input.accept){
   await db.query(`UPDATE outbox SET read_at=coalesce(read_at,now()) WHERE task_assignment AND task_id=$1 AND recipient_id=$2
    AND withdrawn_at IS NULL`,[id,task.assignee_id]);
  }
  await event(db,id,approvedBy??user.id,input.accept?'assignment_accepted':'personal_plan_changed',
   approvedBy?'Сохранён планируемый день работы из согласованного запроса':
    input.accept?(plannedDay?'Исполнитель ознакомился с задачей и выбрал планируемый день работы':'Исполнитель ознакомился без плана'):'Исполнитель изменил планируемый день работы',
   {before:{plannedDay:current.plannedDay},after:{plannedDay,planReason,reviewOn},assigneeId:task.assignee_id,...(approvedBy?{origin:'approved_deadline'}:{})});
  return ownPlan(row);
 }
 return connection?save(connection):transaction(save);
}

export async function capturePlanningIntent(db:Db,user:User,task:Task,day:string,deadline:string){
 const current=await taskPersonalPlan(user,task,db);
 assert(current&&task.status==='active'&&!task.fixed_start,403,'Дата работы доступна исполнителю активной задачи без фиксированного времени.');
 checkPersonalPlanDay(day,deadline);
 return {day,epoch:current.epoch,revision:current.revision,assigneeId:task.assignee_id};
}

export async function applyPlanningIntent(db:Db,task:Task,intent:PlanningIntent|null|undefined,approvedBy:string){
 if(!intent||task.status!=='active'||task.fixed_start||task.assignee_id!==intent.assigneeId)return false;
 const today=businessDay(new Date());
 if(intent.day<today||task.deadline&&(Date.parse(task.deadline)<=Date.now()||intent.day>businessDay(task.deadline)))return false;
 const {rows:[owner]}=await db.query<User>('SELECT * FROM users WHERE id=$1',[intent.assigneeId]);
 if(!owner)return false;
 const current=await taskPersonalPlan(owner,task,db);
 if(!current||current.epoch!==intent.epoch||current.revision!==intent.revision)return false;
 if(current.needsAcceptance){
  await db.query('UPDATE personal_task_plans SET proposed_day=$3,revision=revision+1 WHERE task_id=$1 AND assignment_epoch=$2',
   [task.id,current.epoch,intent.day]);
  return true;
 }
 await saveTaskPlan(owner,task.id,{epoch:current.epoch,revision:current.revision,accept:false,plannedDay:intent.day},db,approvedBy);
 return true;
}

export async function personalPlanningQueues(user:User,now=new Date(),db:Db=pool):Promise<PlanningQueues>{
 const today=businessDay(now);
 const {rows}=await db.query<Task&Partial<PlanRow>>(`SELECT t.*, ${linkedTaskNumber},
  p.requires_acceptance,p.accepted_at,p.planned_at,p.revision,p.plan_reason,p.review_on,p.deferred_from
  FROM ruspet_work_tasks t LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
  WHERE t.assignee_id=ANY($1) AND t.status='active' AND t.fixed_start IS NULL
   AND NOT ${hasPendingTaskApproval}
   AND (p.planned_at IS NULL OR p.planned_at<($2::date+1)::timestamp AT TIME ZONE 'Europe/Moscow')
   AND (p.review_on IS NULL OR p.review_on<=$2::date OR p.planned_at IS NOT NULL OR p.requires_acceptance AND p.accepted_at IS NULL)
  ORDER BY (p.review_on<=$2::date) DESC NULLS LAST,t.deadline NULLS LAST,t.id`,[[user.id,accountUserId(user)],today]);
 const queues:PlanningQueues={unplanned:[],overdue:[],today:[]};
 for(const row of rows.filter(row=>canSee(user,row))){
  const {id,bitrix_id,local_number,title,deadline,status}=row;
  const plan=row.revision===undefined||row.revision===null?emptyPlan(row):ownPlan(row as Task&PlanRow);
  const bucket=plan.plannedDay?plan.plannedDay<today?'overdue':'today':'unplanned';
  queues[bucket].push({id,bitrix_id,local_number,title,deadline,status,plan});
 }
 return queues;
}

export async function bulkPlanTasks(user:User,input:z.infer<typeof bulkPlanInput>){
 const ids=[...new Set(input.ids)];
 const {rows}=await pool.query<Task>(`SELECT * FROM ruspet_work_tasks WHERE id=ANY($1) AND assignee_id=ANY($2) AND status='active'
  ORDER BY deadline NULLS LAST,(priority='high') DESC,id`,[ids,[user.id,accountUserId(user)]]);
 const results:{id:string;plannedDay?:string|null;error?:string}[]=ids.filter(id=>!rows.some(task=>task.id===id)).map(id=>({id,error:'Задача недоступна для планирования.'}));
 for(const task of rows){
  try{
   const plan=await taskPersonalPlan(user,task);
   assert(plan,403,'План задачи доступен исполнителю.');
   const missed=!!plan.plannedDay&&plan.plannedDay<businessDay(new Date())&&input.missedIds?.includes(task.id);
   assert(input.reschedule||missed||!plan.plannedDay,409,'Для задачи уже есть план. Измените его в карточке.');
   const saved=await saveTaskPlan(user,task.id,{epoch:plan.epoch,revision:plan.revision,accept:plan.needsAcceptance,plannedDay:input.plannedDay});
   results.push({id:task.id,plannedDay:saved.plannedDay});
  }catch(error){
   if(!(error instanceof AppError))throw error;
   results.push({id:task.id,error:error.message});
  }
 }
 return results;
}

export const calendarMonthInput=z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/);
export async function personalCalendar(user:User,month:string,db:Db=pool,now=new Date()):Promise<PersonalCalendarMonth>{
 const first=calendarMonthInput.parse(month)+'-01';
 const identities=[user.id,accountUserId(user)];
 const plans=(await db.query<Task&PlanRow>(`SELECT t.*,${linkedTaskNumber},p.requires_acceptance,p.accepted_at,p.planned_at,p.revision
  FROM personal_task_plans p JOIN ruspet_work_tasks t ON t.id=p.task_id AND t.assignment_epoch=p.assignment_epoch AND t.assignee_id=p.user_id
  WHERE p.user_id=ANY($1) AND t.status='active' AND (p.planned_at >= $2::date::timestamp AT TIME ZONE 'Europe/Moscow'
   AND p.planned_at < ($2::date+interval '1 month') AT TIME ZONE 'Europe/Moscow'
   OR p.requires_acceptance AND p.accepted_at IS NULL AND t.status='active')
  ORDER BY p.planned_at NULLS LAST,t.updated_at DESC,t.id`,[identities,first])).rows.filter(task=>canSee(user,task));
 const deadlines=(await db.query<Task>(`SELECT t.*,${linkedTaskNumber} FROM ruspet_work_tasks t WHERE assignee_id=ANY($1) AND status='active'
  AND deadline >= $2::date::timestamp AT TIME ZONE 'Europe/Moscow'
  AND deadline < ($2::date+interval '1 month') AT TIME ZONE 'Europe/Moscow' ORDER BY deadline,id`,[identities,first])).rows
  .filter(task=>canSee(user,task)).map(({id,bitrix_id,local_number,title,deadline,status,version})=>({id,bitrix_id,local_number,title,deadline,status,version}));
 const fixed=(await db.query<Task>(`SELECT t.*,${linkedTaskNumber} FROM ruspet_work_tasks t WHERE assignee_id=ANY($1) AND status='active'
  AND fixed_start >= $2::date::timestamp AT TIME ZONE 'Europe/Moscow'
  AND fixed_start < ($2::date+interval '1 month') AT TIME ZONE 'Europe/Moscow' ORDER BY fixed_start,id`,[identities,first])).rows
  .filter(task=>canSee(user,task)).map(({id,bitrix_id,local_number,title,deadline,status,version,fixed_start,fixed_end})=>
   ({id,bitrix_id,local_number,title,deadline,status,version,start:fixed_start!,end:fixed_end!}));
 const canLogWork=canLogStaffWork(user);
 const work=canLogWork?(await db.query<StaffWorkDay>(`SELECT work_date date,worked_minutes minutes,note,revision FROM staff_work_days
  WHERE user_id=$1 AND work_date >= $2 AND work_date < $2::date+interval '1 month' ORDER BY work_date`,[user.id,first])).rows:[];
 const compact=(row:Task&PlanRow):CalendarTask=>({id:row.id,bitrix_id:row.bitrix_id,local_number:row.local_number,title:row.title,deadline:row.deadline,status:row.status,version:row.version,plan:ownPlan(row)});
 const scheduled=plans.filter(p=>!p.fixed_start&&p.planned_at&&businessDay(p.planned_at).startsWith(month)).map(compact);
 return {today:businessDay(now),canLogWork,work,deadlines,scheduled,fixed,reminders:await calendarReminders(user,first,db),
  awaiting:user.root_access&&!user.owner_account_id?[]:plans.filter(p=>p.status==='active'&&p.assignee_id===user.id&&p.requires_acceptance&&!p.accepted_at).map(compact)};
}

export async function saveStaffWork(user:User,date:string,input:z.infer<typeof staffWorkInput>){
 assert(canLogStaffWork(user),403,'Учёт часов недоступен для вашей должности.');
 assert(date<=businessDay(new Date()),400,'Фактические часы можно записать за сегодня или прошедший день.');
 const result=await pool.query<StaffWorkDay>(`INSERT INTO staff_work_days AS d(user_id,work_date,worked_minutes,note)
  SELECT $1,$2,$3,$4 WHERE $5=0 OR EXISTS(SELECT 1 FROM staff_work_days WHERE user_id=$1 AND work_date=$2)
  ON CONFLICT(user_id,work_date) DO UPDATE SET worked_minutes=excluded.worked_minutes,note=excluded.note,revision=d.revision+1
  WHERE d.revision=$5 RETURNING work_date date,worked_minutes minutes,note,revision`,[user.id,date,input.minutes,input.note,input.revision]);
 assert(result.rowCount,409,'Часы уже изменились. Обновите календарь.');
 return result.rows[0];
}

export const validPlanAlert=`EXISTS(SELECT 1 FROM ruspet_work_tasks t WHERE t.id=a.task_id AND t.status='active'
 AND t.assignee_id=a.recipient_id AND (
  t.fixed_start IS NULL AND t.assignment_epoch=a.personal_plan_epoch
  OR t.fixed_start IS NOT NULL AND starts_with(a.dedupe_key,'fixed-task:'||t.id||':'||t.fixed_revision||':')
 ))`;
export const visiblePlanNotice=`(o.personal_plan_alert_id IS NULL OR o.read_at IS NOT NULL OR EXISTS(
 SELECT 1 FROM task_alerts a WHERE a.id=o.personal_plan_alert_id
 AND a.canceled_at IS NULL AND ${validPlanAlert}))`;

export async function generateWebPlanNotices(now=new Date()){
 await pool.query(`INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key,created_at,personal_plan_alert_id)
  SELECT gen_random_uuid(),a.task_id,a.recipient_id,a.body,
   'fixed-plan-notice:'||a.id,CASE WHEN ${weekendNoticeSql('a.due_at')} THEN a.due_at ELSE $1 END,a.id
  FROM task_alerts a WHERE a.dedupe_key LIKE 'fixed-task:%' AND a.canceled_at IS NULL AND a.acknowledged_at IS NULL
   AND a.due_at<=$1 AND a.expires_at>$1 AND ${validPlanAlert}
  ON CONFLICT(dedupe_key) DO NOTHING`,[now.toISOString()]);
}
export async function notifyEveningPlan(now:Date){
 const day=businessDay(now);
 await pool.query(`INSERT INTO outbox(id,recipient_id,body,dedupe_key,management_notice,created_at)
  SELECT gen_random_uuid(),t.assignee_id,'На сегодня осталось задач по плану: '||count(*)||'. Проверьте и перенесите незавершённое.',
   'plan-review:'||$2||':'||t.assignee_id,jsonb_build_object('kind','plan-review','day',$2),$1
  FROM ruspet_work_tasks t JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
  WHERE t.status='active' AND t.fixed_start IS NULL AND (p.planned_at AT TIME ZONE 'Europe/Moscow')::date=$2::date
  GROUP BY t.assignee_id ON CONFLICT(dedupe_key) DO NOTHING`,[now.toISOString(),day]);
}
