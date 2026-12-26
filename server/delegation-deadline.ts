import {delegatedDeadlineLimit,needsDelegationDeadlineReason} from '../shared/deadline-policy.js';
import type {Task,User} from '../shared/types.js';
import {keepTaskApprovals} from './approval-updates.js';
import type {Db} from './db.js';
import {assert} from './domain.js';
import {assertDelegationDeadline} from './delegation-lock.js';
import {MockTaskProvider} from './providers.js';
import {event,notify,refreshTaskFindings} from './service.js';
import {validateDeadlinePolicy} from './task-input.js';

const provider=new MockTaskProvider();
const moscowDate=new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'});

export function checkDelegationExtension(base:string,deadline:string,reason?:string){
 assert(Date.parse(deadline)<=Date.parse(delegatedDeadlineLimit(base)),400,
  'Крайний срок поручения можно сдвинуть не больше чем на месяц.');
 assert(!needsDelegationDeadlineReason(base,deadline)||!!reason?.trim(),400,
  'Укажите причину переноса больше чем на пять дней.');
 validateDeadlinePolicy(deadline,reason);
}

// The caller holds the delegation chain lock and has checked who may choose a deadline.
export async function changeDelegationDeadline(db:Db,actor:User,task:Task,deadline:string,reason:string,source:boolean){
 assert(task.status==='active',409,'Крайний срок можно изменить только в задаче, которая в работе.');
 assert(!(await db.query("SELECT 1 FROM approvals WHERE task_id=$1 AND type='deadline' AND state='pending' AND canceled_at IS NULL",[task.id])).rowCount,
  409,'По задаче уже согласуют перенос крайнего срока. Дождитесь решения.');
 await assertDelegationDeadline(db,task,deadline);
 const {rows:[after]}=await db.query<Task>(`UPDATE tasks SET deadline=$2,transfer_count=transfer_count+1,
  version=version+1,updated_at=now() WHERE id=$1 RETURNING *`,[task.id,deadline]);
 await provider.applyApprovedChange(db,after,task.version);
 await keepTaskApprovals(db,task,after,['deadline'],'ruspet',actor.id);
 const message=source?'Крайний срок основной задачи перенесён из-за поручения':'Исполнитель выбрал крайний срок поручения';
 const eventId=await event(db,task.id,actor.id,'deadline_changed',message,{before:task,after,reason});
 if(source){
  await notify(db,task.id,task.creator_id,message+' · #'+task.id+'. Новый срок '+moscowDate.format(new Date(deadline))+' МСК. '+reason,
   'task-fields:'+eventId+':'+task.creator_id);
 }
 await refreshTaskFindings(db,after,actor);
 return after;
}
