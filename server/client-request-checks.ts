import {pool,transaction} from './db.js';
import {assert,canSee} from './domain.js';
import {managementNotice} from './management-notices.js';
import {businessDay} from '../shared/queues.js';
import {localDayStart} from '../shared/report-parameters.js';
import {isSalesManager} from '../shared/personal-calendar.js';
import {compactTaskTitle} from '../shared/task-title.js';
import {taskNumber} from '../shared/task-number.js';
import {button,screen,type Payload} from './bot-ui.js';
import {linkedTaskNumber} from './task-numbers.js';
import type {Task,User} from '../shared/types.js';

const question='Были сегодня новые просьбы клиентов, которые нужно взять в работу?';
const key=(userId:string,day:string)=>`client-requests:${day}:${userId}`;
type Check={has_requests:boolean|null;task_ids:string[]};

export async function scheduleClientRequestChecks(now:Date){
 const day=businessDay(now);
 const people=(await pool.query<User>(`SELECT u.* FROM users u WHERE NOT u.root_access
  AND (staff_work_ids() IS NULL OR u.id=ANY(staff_work_ids()))
  AND (EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id AND a.enabled) OR
   NOT EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id) AND EXISTS(SELECT 1 FROM telegram_binding b WHERE b.user_id=u.id))
  ORDER BY u.id`)).rows.filter(isSalesManager);
 await transaction(async db=>{
  for(const person of people){
   const created=await db.query(`INSERT INTO client_request_checks(user_id,day,requested_at) VALUES($1,$2,$3)
    ON CONFLICT DO NOTHING`,[person.id,day,now.toISOString()]);
   if(created.rowCount)await managementNotice(db,person.id,question,key(person.id,day),{kind:'client-requests',day},now);
  }
 });
}

export async function clientRequestScreen(user:User,channel:string,p:Payload,now=new Date()){
 const day=businessDay(now);
 assert(!p.target||p.target===day,409,'Этот вопрос за прошлый день. Откройте актуальный вопрос в меню.');
 const check=await transaction(async db=>{
  const existing=(await db.query<Check>('SELECT * FROM client_request_checks WHERE user_id=$1 AND day=$2 FOR UPDATE',[user.id,day])).rows[0];
  assert(existing,404,'Сегодня вопрос ещё не отправлен.');
  const answer=p.values?.answer;
  if(answer==='no'||answer==='yes'){
   if(existing.has_requests!==(answer==='yes')){
    await db.query(`UPDATE client_request_checks SET has_requests=$3,answered_at=now(),task_ids='{}' WHERE user_id=$1 AND day=$2`,[user.id,day,answer==='yes']);
    existing.has_requests=answer==='yes';existing.task_ids=[];
   }
  }
  if(p.op==='client_request_task'){
   assert(existing.has_requests,409,'Сначала выберите «Есть просьбы».');
   const task=(await db.query<Task>('SELECT * FROM tasks WHERE id=$1',[p.id])).rows[0];
   assert(task&&task.creator_id===user.id&&task.assignee_id===user.id&&!task.delegated_from_id&&canSee(user,task),403,'Выберите поставленную себе задачу.');
   const ids=new Set(existing.task_ids);
   if(p.values?.linked==='true'){
    assert(ids.size<50||ids.has(task.id),400,'Можно связать до 50 задач за день.');ids.add(task.id);
   }else ids.delete(task.id);
   existing.task_ids=[...ids];
   await db.query('UPDATE client_request_checks SET task_ids=$3 WHERE user_id=$1 AND day=$2',[user.id,day,existing.task_ids]);
  }
  if(existing.has_requests===false||existing.task_ids.length)await db.query('UPDATE outbox SET read_at=COALESCE(read_at,now()) WHERE recipient_id=$1 AND dedupe_key=$2',[user.id,key(user.id,day)]);
  return existing;
 });
 const buttons=[[button('Новых просьб нет','client_requests',{target:day,values:{answer:'no'}}),button('Есть просьбы','client_requests',{target:day,values:{answer:'yes'}})]];
 let text=question;
 if(check.has_requests===false)text='Ответ сохранён. Новых просьб клиентов нет.';
 if(check.has_requests){
  const tasks=(await pool.query<Task>(`SELECT t.*,${linkedTaskNumber} FROM tasks t WHERE t.assignee_id=$1 AND t.creator_id=$1
   AND t.delegated_from_id IS NULL ORDER BY (t.created_at >= $2) DESC,t.created_at DESC,t.id LIMIT 150`,[user.id,localDayStart(day).toISOString()])).rows.filter(task=>canSee(user,task));
  const page=Math.min(p.page??0,Math.max(0,Math.ceil(tasks.length/6)-1));
  text='Ответ сохранён. Отметьте задачи по новым просьбам клиента. Связано: '+check.task_ids.length+'.';
  for(const task of tasks.slice(page*6,page*6+6)){
   const linked=check.task_ids.includes(task.id);
   buttons.push([button((linked?'☑ ':'☐ ')+'#'+taskNumber(task)+' '+compactTaskTitle(task.title,36),'client_request_task',{id:task.id,target:day,page,values:{linked:String(!linked)}})]);
  }
  buttons.push([...(page>0?[button('Назад','client_requests',{target:day,page:page-1})]:[]),
   ...(page*6+6<tasks.length?[button('Дальше','client_requests',{target:day,page:page+1})]:[])]);
  buttons.push([button('Поставить себе задачу','form',{kind:'create_task',values:{assignee:user.id},target:day,filter:'client-requests'})]);
 }
 buttons.push([button('Меню','home')]);
 return screen(user,channel,text,buttons);
}
