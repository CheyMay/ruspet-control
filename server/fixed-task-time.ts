import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {pool,transaction,type Db} from './db.js';
import {assert,canSee} from './domain.js';
import {businessDay} from '../shared/queues.js';
import {isWorkingUser} from '../shared/work-user.js';
import {compactTaskTitle} from '../shared/task-title.js';
import {displayTaskNumber} from './task-numbers.js';
import {event} from './service.js';
import type {Task,User} from '../shared/types.js';

const date=z.iso.datetime({offset:true});
export const fixedTimeInput=z.object({start:date.nullable(),end:date.nullable(),version:z.number().int().positive(),revision:z.number().int().nonnegative()});
const formatter=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});

async function scheduleFixedAlerts(db:Db,task:Task,now:Date){
 if(!task.fixed_start||!task.fixed_end||task.status!=='active')return;
 const start=new Date(task.fixed_start);
 if(+start<=+now)return;
 const minutes=(await db.query<{fixed_lead_minutes:number}>('SELECT fixed_lead_minutes FROM notification_preferences WHERE user_id=$1',[task.assignee_id])).rows[0]?.fixed_lead_minutes??30;
 const due=new Date(Math.max(+now,+start-minutes*60000));
 const key=`fixed-task:${task.id}:${task.fixed_revision}:${task.assignee_id}:${minutes}`;
 const taskNumber=await displayTaskNumber(task.id,db);
 const body=`Фиксированная задача #${taskNumber} · ${compactTaskTitle(task.title,120)}\n${formatter.format(start)} – ${formatter.format(new Date(task.fixed_end))} МСК`;
 await db.query(`UPDATE task_alerts SET canceled_at=now() WHERE task_id=$1 AND expires_at>$2 AND canceled_at IS NULL
  AND starts_with(dedupe_key,'fixed-task:') AND dedupe_key<>$3`,[task.id,now,key]);
 if((await db.query(`SELECT 1 FROM task_alerts a JOIN task_alert_deliveries d ON d.alert_id=a.id
  WHERE a.task_id=$1 AND starts_with(a.dedupe_key,$2) AND a.recipient_id=$3 AND d.state IN ('sent','uncertain','sending') LIMIT 1`,
 [task.id,`fixed-task:${task.id}:${task.fixed_revision}:`,task.assignee_id])).rowCount)return;
 await db.query(`INSERT INTO task_alerts(id,dedupe_key,recipient_id,task_id,kind,body,due_at,expires_at)
  VALUES($1,$2,$3,$4,'task',$5,$6,$7) ON CONFLICT(dedupe_key) DO UPDATE SET canceled_at=NULL,due_at=excluded.due_at,expires_at=excluded.expires_at
  WHERE task_alerts.canceled_at IS NOT NULL`,[randomUUID(),key,task.assignee_id,task.id,body,due.toISOString(),start.toISOString()]);

}

export async function saveFixedTime(actor:User,id:string,input:z.infer<typeof fixedTimeInput>,connection?:Db){
 async function save(db:Db){
  const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id])).rows[0];
  assert(task&&canSee(actor,task),404,'Задача недоступна.');
  assert(actor.role==='admin'||isWorkingUser(actor,task.creator_id),403,'Время закрепляет постановщик или администратор.');
  assert(task.status==='active'&&task.version===input.version&&(task.fixed_revision??0)===input.revision,409,'Откройте актуальную задачу в работе.');
  assert((input.start===null)===(input.end===null),400,'Укажите начало и конец интервала.');
  const now=new Date();
  if(input.start&&input.end){
   assert(Date.parse(input.start)>=+now&&Date.parse(input.end)>Date.parse(input.start),400,'Выберите будущий интервал с окончанием после начала.');
   assert(businessDay(input.start)===businessDay(new Date(Date.parse(input.end)-1)),400,'Интервал должен быть в пределах одного дня по Москве.');
   assert(!task.deadline||Date.parse(input.end)<=Date.parse(task.deadline),400,'Интервал должен закончиться к крайнему сроку задачи.');
   assert(!(await db.query("SELECT 1 FROM approvals WHERE task_id=$1 AND type='deadline' AND state='pending' AND canceled_at IS NULL",[id])).rowCount,409,'Сначала завершите согласование переноса срока.');
  }
  const result=(await db.query<Task>('UPDATE tasks SET fixed_start=$2,fixed_end=$3 WHERE id=$1 RETURNING *',[id,input.start,input.end])).rows[0];
  await scheduleFixedAlerts(db,result,now);
  await event(db,id,actor.id,'fixed_time_changed',input.start?'Закреплено время задачи':'Снято фиксированное время',
   {before:{start:task.fixed_start,end:task.fixed_end},after:{start:input.start,end:input.end}});
  return {ok:true};
 }
 return connection?save(connection):transaction(save);
}

export async function refreshFixedTaskAlerts(now:Date){
 const next=new Date(+now+2*86400000).toISOString();
 const {rows}=await pool.query<Task>(`SELECT t.* FROM tasks t WHERE t.status='active' AND t.fixed_start>$1 AND t.fixed_start<$2
  AND NOT EXISTS(SELECT 1 FROM task_alerts a WHERE a.task_id=t.id AND a.canceled_at IS NULL
   AND a.dedupe_key='fixed-task:'||t.id||':'||t.fixed_revision||':'||t.assignee_id||':'||
    coalesce((SELECT p.fixed_lead_minutes FROM notification_preferences p WHERE p.user_id=t.assignee_id),30))`,[now.toISOString(),next]);
 for(const task of rows)await transaction(async db=>{
  const current=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR SHARE',[task.id])).rows[0];
  if(current)await scheduleFixedAlerts(db,current,now);
 });
}
