import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {AppError,assert,canSee} from './domain.js';
import {pool,transaction,type Db} from './db.js';
import {displayTaskNumber,linkedTaskNumber} from './task-numbers.js';
import {event} from './service.js';
import {businessDay} from '../shared/queues.js';
import {completionBlockedByAcceptance} from '../shared/actions.js';
import {compactTaskTitle} from '../shared/task-title.js';
import {canLogStaffWork,isSalesManager,type CalendarTask,type PersonalCalendarMonth,type PlanStep,type StaffWorkDay,type TaskPersonalPlan} from '../shared/personal-calendar.js';
import type {Task,User} from '../shared/types.js';
import {firstWorkSlot,minute,occupiedPlanSlots} from './plan-slots.js';

type PlanRow={assignment_epoch:number;revision:number;requires_acceptance:boolean;accepted_at:string|null;planned_at:string|null;next_step:string;duration_minutes:number|null;steps:PlanStep[]};
const taskEpoch=(task:Task)=>task.assignment_epoch??1;
const planReminderTime=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const emptyPlan=(task:Task):TaskPersonalPlan=>({epoch:taskEpoch(task),revision:0,needsAcceptance:false,acceptedAt:null,plannedAt:null});
const ownPlan=(p:PlanRow):TaskPersonalPlan=>({epoch:p.assignment_epoch,revision:p.revision,
 needsAcceptance:p.requires_acceptance&&!p.accepted_at,acceptedAt:p.accepted_at,plannedAt:p.planned_at,nextStep:p.next_step,durationMinutes:p.duration_minutes,steps:p.steps});
const durationInput=z.number().int().min(5).max(540);
const stepInput=z.object({id:z.uuid(),title:z.string().trim().min(1).max(200),durationMinutes:durationInput});
export const taskPlanInput=z.object({epoch:z.number().int().positive(),revision:z.number().int().nonnegative(),
 plannedAt:z.iso.datetime({offset:true}).optional(),accept:z.boolean(),nextStep:z.string().trim().max(500).optional(),durationMinutes:durationInput.optional(),
 steps:z.array(stepInput).min(1).max(20).refine(steps=>new Set(steps.map(step=>step.id)).size===steps.length).optional()});
export const bulkPlanInput=z.object({ids:z.array(z.string().trim().min(1).max(100)).min(1).max(30),durationMinutes:durationInput});
export const staffWorkInput=z.object({minutes:z.number().int().min(0).max(1440).nullable(),
 note:z.string().trim().max(2000),revision:z.number().int().nonnegative()});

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

async function assignmentPlanRow(task:Task,db:Db){
 return (await db.query<PlanRow>('SELECT * FROM personal_task_plans WHERE task_id=$1 AND assignment_epoch=$2 AND user_id=$3',
  [task.id,taskEpoch(task),task.assignee_id])).rows[0];
}
export async function taskPersonalPlan(user:User,task:Task,db:Db=pool){
 if(task.assignee_id!==user.id)return null;
 const row=await assignmentPlanRow(task,db);
 const plan=row?ownPlan(row):emptyPlan(task);
 return task.status==='active'&&!user.root_access?plan:{...plan,needsAcceptance:false};
}
export async function taskAssignmentReceipt(task:Task,plan:TaskPersonalPlan|null,db:Db){
 const row=plan??await assignmentPlanRow(task,db).then(value=>value?ownPlan(value):null);
 if(!row||!row.acceptedAt&&(!row.needsAcceptance||task.status!=='active'))return null;
 return {state:row.needsAcceptance?'pending' as const:'accepted' as const,acceptedAt:row.acceptedAt};
}

export async function requireTaskAcceptance(user:User,task:Task,db:Db){
 if(user.id===task.assignee_id)
  assert(!completionBlockedByAcceptance(task,(await taskPersonalPlan(user,task,db))?.needsAcceptance),409,'Ознакомьтесь с задачей и укажите длительность для календаря.');
}
export async function pendingAssignmentTasks(user:User,taskIds:string[],db:Db){
 if(user.root_access||!taskIds.length)return [];
 return (await db.query<{id:string}>(`SELECT t.id FROM personal_task_plans p
  JOIN tasks t ON t.id=p.task_id AND t.assignment_epoch=p.assignment_epoch AND t.assignee_id=p.user_id
  WHERE p.user_id=$1 AND t.id=ANY($2) AND t.status='active' AND p.requires_acceptance AND p.accepted_at IS NULL ORDER BY t.id`,
 [user.id,taskIds])).rows.map(row=>row.id);
}

export async function saveTaskPlan(user:User,id:string,input:z.infer<typeof taskPlanInput>){
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(431064,hashtext($1))',[user.id]);
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(user,task),404,'Задача недоступна.');
  const current=await taskPersonalPlan(user,task,db);
  assert(current,403,'План задачи может заполнить только исполнитель.');
  assert(task.status==='active',409,'План можно изменить, пока задача в работе.');
  assert(current.epoch===input.epoch,409,'Исполнитель задачи изменился. Откройте актуальную карточку.');
  assert(input.accept?input.durationMinutes||input.steps:input.plannedAt||input.durationMinutes||input.steps,
   400,input.accept?'Укажите длительность, чтобы подтвердить ознакомление.':'Укажите длительность или плановое время.');
  assert(!input.steps||!input.plannedAt,400,'Время шагов подбирается по календарю.');
  const existingSteps=current.steps??[],nextStep=input.nextStep??current.nextStep??'';
  const duration=input.steps?input.steps.reduce((total,item)=>total+item.durationMinutes,0):input.durationMinutes??current.durationMinutes??30;
  const sameSteps=existingSteps.length===(input.steps?.length??0)&&existingSteps.every((item,index)=>{
   const requested=input.steps?.[index];
   return item.id===requested?.id&&item.title===requested.title&&item.durationMinutes===requested.durationMinutes;
  });
  if(current.revision!==input.revision&&current.revision===input.revision+1&&current.plannedAt&&
   (!input.plannedAt||+new Date(input.plannedAt)===+new Date(current.plannedAt))&&
   (current.durationMinutes??30)===duration&&sameSteps&&nextStep===(current.nextStep??'')&&(!input.accept||current.acceptedAt))return current;
  assert(current.revision===input.revision,409,'План уже изменился. Обновите карточку.');
  assert(current.needsAcceptance===input.accept,409,current.needsAcceptance?'Сначала подтвердите ознакомление с задачей.':'Ознакомление уже подтверждено.');
  assert(!existingSteps.length||input.steps,409,'Измените план с шагами в карточке задачи.');
  const now=Date.now(),busy=await occupiedPlanSlots(db,user.id,id,now);
  const completed=existingSteps.filter(step=>step.completedAt);
  const steps:PlanStep[]=[];
  let plannedAt:string|null=null;
  if(input.steps){
   assert(completed.every(step=>input.steps!.some(item=>item.id===step.id&&item.title===step.title&&item.durationMinutes===step.durationMinutes)),
    409,'Выполненные шаги защищены от изменения.');
   let earliest=now;
   for(const item of input.steps){
    const done=completed.find(step=>step.id===item.id);
    if(done){steps.push(done);continue;}
    const start=firstWorkSlot(earliest,item.durationMinutes,task.deadline,busy);
    assert(start,409,'До крайнего срока не хватает свободного времени для шага «'+item.title+'». Проверьте длительность или запросите перенос.');
    steps.push({...item,plannedAt:start,completedAt:null});
    earliest=Date.parse(start)+item.durationMinutes*minute;
   }
   plannedAt=steps[0].plannedAt;
  }else if(input.plannedAt){
   const start=Date.parse(input.plannedAt),end=start+duration*minute;
   assert(start>now,400,'Выберите будущее плановое время.');
   checkAssignmentPlanDeadline(new Date(end).toISOString(),task.deadline);
   assert(!busy.some(slot=>slot.start<end&&slot.end>start),409,'Выбранное время уже занято в календаре.');
   plannedAt=new Date(start).toISOString();
  }else{
   plannedAt=firstWorkSlot(now,duration,task.deadline,busy);
   assert(plannedAt,409,'До крайнего срока нет свободного рабочего окна. Уточните длительность или запросите перенос.');
  }
  const row=(await db.query<PlanRow>(`INSERT INTO personal_task_plans AS p(task_id,assignment_epoch,user_id,planned_at,revision,next_step,accepted_at,duration_minutes,steps)
   VALUES($1,$2,$3,$4,1,$6,CASE WHEN $5 THEN clock_timestamp() END,$7,$8) ON CONFLICT(task_id,assignment_epoch) DO UPDATE SET
   planned_at=excluded.planned_at,next_step=excluded.next_step,revision=p.revision+1,duration_minutes=excluded.duration_minutes,steps=excluded.steps,
   accepted_at=CASE WHEN $5 THEN clock_timestamp() ELSE p.accepted_at END RETURNING *`,
  [id,current.epoch,user.id,plannedAt,input.accept,nextStep,duration,JSON.stringify(steps)])).rows[0];
  const upcoming=steps.length?steps.find(step=>!step.completedAt)?.plannedAt:plannedAt;
  const when=upcoming?new Date(upcoming):null;
  await db.query(`UPDATE task_alerts SET canceled_at=now() WHERE task_id=$1 AND recipient_id=$2
   AND personal_plan_epoch=$3 AND acknowledged_at IS NULL AND canceled_at IS NULL`,[id,user.id,current.epoch]);
  await db.query(`UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND recipient_id=$2
   AND personal_plan_alert_id IS NOT NULL AND read_at IS NULL AND withdrawn_at IS NULL`,[id,user.id]);
  if(when){
   const lead=+when-now>30*minute?30:+when-now>10*minute?10:0;
   const due=new Date(+when-lead*minute),expires=new Date(+when+60*minute);
   const time=planReminderTime.format(when),step=steps.find(item=>item.plannedAt===upcoming&&!item.completedAt)?.title??nextStep;
   const body=`Ваш план на ${time} МСК\n#${await displayTaskNumber(id,db)} · ${compactTaskTitle(task.title,160)}${step?'\nСледующий шаг: '+step:''}`;
   await db.query(`INSERT INTO task_alerts(id,dedupe_key,recipient_id,task_id,kind,body,due_at,expires_at,personal_plan_epoch)
    VALUES($1,$2,$3,$4,'task',$5,$6,$7,$8)`,[randomUUID(),`personal-plan:${id}:${current.epoch}:${row.revision}`,
    user.id,id,body,due.toISOString(),expires.toISOString(),current.epoch]);
  }
  if(input.accept){
   await db.query(`UPDATE outbox SET read_at=coalesce(read_at,now()) WHERE task_assignment AND task_id=$1 AND recipient_id=$2
    AND withdrawn_at IS NULL`,[id,user.id]);
   await event(db,id,user.id,'assignment_accepted','Исполнитель ознакомился с задачей и запланировал работу');
  }else await event(db,id,user.id,'personal_plan_changed','Исполнитель обновил личный план',{
   before:{plannedAt:current.plannedAt,nextStep:current.nextStep,steps:existingSteps},after:{plannedAt,nextStep,steps}
  });
  return ownPlan(row);
 });
}

export async function markPlanStep(user:User,id:string,stepId:string,revision:number,done:boolean){
 return transaction(async db=>{
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(user,task),404,'Задача недоступна.');
  const plan=await taskPersonalPlan(user,task,db);
  assert(plan&&task.status==='active',403,'Шаги отмечает исполнитель задачи в работе.');
  const step=plan.steps?.find(item=>item.id===stepId);
  assert(step,404,'Шаг не найден.');
  if(!!step.completedAt===done)return plan;
  assert(plan.revision===revision,409,'План уже изменился. Обновите карточку.');
  step.completedAt=done?new Date().toISOString():null;
  const row=(await db.query<PlanRow>(`UPDATE personal_task_plans SET steps=$3,revision=revision+1
   WHERE task_id=$1 AND assignment_epoch=$2 RETURNING *`,[id,plan.epoch,JSON.stringify(plan.steps)])).rows[0];
  await event(db,id,user.id,'personal_step_changed',done?'Шаг плана выполнен':'Шаг плана снова открыт',{stepId,title:step.title,done});
  return ownPlan(row);
 });
}

export async function bulkPlanTasks(user:User,input:z.infer<typeof bulkPlanInput>){
 const ids=[...new Set(input.ids)];
 const {rows}=await pool.query<Task>(`SELECT * FROM tasks WHERE id=ANY($1) AND assignee_id=$2 AND status='active'
  ORDER BY deadline NULLS LAST,(priority='high') DESC,id`,[ids,user.id]);
 const results:{id:string;plannedAt?:string|null;error?:string}[]=ids.filter(id=>!rows.some(task=>task.id===id)).map(id=>({id,error:'Задача недоступна для планирования.'}));
 for(const task of rows){
  try{
   const plan=await taskPersonalPlan(user,task);
   assert(plan&&!plan.plannedAt,409,'Для задачи уже есть план. Измените его в карточке.');
   const saved=await saveTaskPlan(user,task.id,{epoch:plan.epoch,revision:plan.revision,accept:plan.needsAcceptance,durationMinutes:input.durationMinutes});
   results.push({id:task.id,plannedAt:saved.plannedAt});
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
 const plans=(await db.query<Task&PlanRow>(`SELECT t.*,${linkedTaskNumber},p.requires_acceptance,p.accepted_at,p.planned_at,p.revision,p.next_step,p.duration_minutes,p.steps
  FROM personal_task_plans p JOIN tasks t ON t.id=p.task_id AND t.assignment_epoch=p.assignment_epoch AND t.assignee_id=p.user_id
  WHERE p.user_id=$1 AND (p.planned_at >= $2::date::timestamp AT TIME ZONE 'Europe/Moscow'
   AND p.planned_at < ($2::date+interval '1 month') AT TIME ZONE 'Europe/Moscow'
   OR EXISTS(SELECT 1 FROM jsonb_array_elements(p.steps) AS step
    WHERE (step->>'plannedAt')::timestamptz >= $2::date::timestamp AT TIME ZONE 'Europe/Moscow'
    AND (step->>'plannedAt')::timestamptz < ($2::date+interval '1 month') AT TIME ZONE 'Europe/Moscow')
   OR p.requires_acceptance AND p.accepted_at IS NULL AND t.status='active')
  ORDER BY p.planned_at NULLS LAST,t.updated_at DESC,t.id`,[user.id,first])).rows.filter(task=>canSee(user,task));
 const deadlines=(await db.query<Task>(`SELECT t.*,${linkedTaskNumber} FROM tasks t WHERE assignee_id=$1 AND status<>'completed'
  AND deadline >= $2::date::timestamp AT TIME ZONE 'Europe/Moscow'
  AND deadline < ($2::date+interval '1 month') AT TIME ZONE 'Europe/Moscow' ORDER BY deadline,id`,[user.id,first])).rows
  .filter(task=>canSee(user,task)).map(({id,bitrix_id,local_number,title,deadline,status})=>({id,bitrix_id,local_number,title,deadline,status}));
 const canLogWork=canLogStaffWork(user);
 const work=canLogWork?(await db.query<StaffWorkDay>(`SELECT work_date date,worked_minutes minutes,note,revision FROM staff_work_days
  WHERE user_id=$1 AND work_date >= $2 AND work_date < $2::date+interval '1 month' ORDER BY work_date`,[user.id,first])).rows:[];
 const compact=(row:Task&PlanRow):CalendarTask=>({id:row.id,bitrix_id:row.bitrix_id,local_number:row.local_number,title:row.title,deadline:row.deadline,status:row.status,plan:ownPlan(row)});
 const scheduled=plans.filter(p=>p.planned_at).flatMap(p=>{
  const task=compact(p);
  return p.steps.length?p.steps.filter(step=>businessDay(new Date(step.plannedAt)).startsWith(month)).map(step=>({
   ...task,slotKey:step.id,plan:{...task.plan,plannedAt:step.plannedAt,durationMinutes:step.durationMinutes,nextStep:step.title,steps:[step]}
  })):[task];
 }).sort((a,b)=>Date.parse(a.plan.plannedAt!)-Date.parse(b.plan.plannedAt!));
 return {today:businessDay(now),canLogWork,work,deadlines,scheduled,
  awaiting:user.root_access?[]:plans.filter(p=>p.status==='active'&&p.requires_acceptance&&!p.accepted_at).map(compact)};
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

export const validPlanAlert=`EXISTS(SELECT 1 FROM tasks t WHERE t.id=a.task_id AND t.status='active'
 AND t.assignee_id=a.recipient_id AND t.assignment_epoch=a.personal_plan_epoch)`;
export const visiblePlanNotice=`(o.personal_plan_alert_id IS NULL OR o.read_at IS NOT NULL OR EXISTS(
 SELECT 1 FROM task_alerts a WHERE a.id=o.personal_plan_alert_id
 AND a.canceled_at IS NULL AND ${validPlanAlert}))`;

export async function generateWebPlanNotices(now=new Date()){
 await pool.query(`INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key,created_at,personal_plan_alert_id)
  SELECT gen_random_uuid(),a.task_id,a.recipient_id,a.body,'personal-plan-notice:'||a.id,$1,a.id
  FROM task_alerts a WHERE a.personal_plan_epoch IS NOT NULL AND a.canceled_at IS NULL AND a.acknowledged_at IS NULL
   AND a.due_at<=$1 AND a.expires_at>$1 AND ${validPlanAlert}
  ON CONFLICT(dedupe_key) DO NOTHING`,[now.toISOString()]);
}
