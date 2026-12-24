import {pool,type Db} from './db.js';
import {assert} from './domain.js';
import {businessDay} from '../shared/queues.js';
import type {User} from '../shared/types.js';
import type {CalendarReminder} from '../shared/personal-calendar.js';

export async function calendarReminders(user:User,first:string,db:Db=pool){
 return (await db.query<CalendarReminder>(`SELECT id,body AS title,created_at AS "dueAt" FROM outbox
  WHERE recipient_id=$1 AND dedupe_key LIKE 'calendar-reminder:%' AND withdrawn_at IS NULL
  AND created_at >= $2::date::timestamp AT TIME ZONE 'Europe/Moscow'
  AND created_at < ($2::date+interval '1 month') AT TIME ZONE 'Europe/Moscow' ORDER BY created_at,id`,[user.id,first])).rows;
}

export async function createCalendarReminder(user:User,id:string,title:string,dueAt:string){
 const due=new Date(dueAt);
 const prior=(await pool.query<{same:boolean}>(`SELECT body=$3 AND created_at=$4::timestamptz AND withdrawn_at IS NULL AS same
  FROM outbox WHERE id=$1 AND recipient_id=$2 AND dedupe_key LIKE 'calendar-reminder:%'`,[id,user.id,title,due.toISOString()])).rows[0];
 if(prior){assert(prior.same,409,'Напоминание уже было сохранено с другими данными.');return {id};}
 assert(+due>Date.now(),400,'Выберите будущее время напоминания.');
 await pool.query(`INSERT INTO outbox(id,recipient_id,body,dedupe_key,management_notice,created_at)
  VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING`,
 [id,user.id,title,'calendar-reminder:'+id,{kind:'calendar-reminder',day:businessDay(due)},due.toISOString()]);
 return {id};
}

export async function removeCalendarReminder(user:User,id:string){
 const result=await pool.query(`UPDATE outbox SET withdrawn_at=coalesce(withdrawn_at,now())
  WHERE id=$1 AND recipient_id=$2 AND dedupe_key LIKE 'calendar-reminder:%'`,[id,user.id]);
 assert(result.rowCount,404,'Напоминание не найдено.');
 return {id};
}
