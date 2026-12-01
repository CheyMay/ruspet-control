import {pool,transaction} from './db.js';
import {assert} from './domain.js';
import {event} from './service.js';
import {pilotReadiness} from './pilot-readiness.js';
import type {User} from '../shared/types.js';
import type {OwnerControls} from '../shared/owner-controls.js';
import {z} from 'zod';

const controlsInput=z.object({
 version:z.number().int().positive(),web_voice:z.boolean(),telegram_voice:z.boolean(),meetings:z.boolean()
}).strict();
const staffPermissionsInput=z.object({
 version:z.number().int().positive(),analytics:z.enum(['role','sales','company']),undo:z.boolean()
}).strict();

export async function updateOwnerControls(actor:User,body:unknown){
 assert(actor.root_access,403,'Эти настройки меняет владелец.');
 const input=controlsInput.parse(body);
 return transaction(async db=>{
  const {rows:[current]}=await db.query<OwnerControls>('SELECT version,web_voice,telegram_voice,meetings FROM owner_controls WHERE id=1 FOR UPDATE');
  assert(current.version===input.version,409,'Настройки уже изменились. Обновите их и повторите.');
  if(current.web_voice===input.web_voice&&current.telegram_voice===input.telegram_voice&&current.meetings===input.meetings)return current;
  const {rows:[updated]}=await db.query<OwnerControls>(`UPDATE owner_controls SET version=version+1,web_voice=$1,telegram_voice=$2,meetings=$3
   WHERE id=1 RETURNING version,web_voice,telegram_voice,meetings`,[input.web_voice,input.telegram_voice,input.meetings]);
  await event(db,null,actor.id,'owner_controls_changed','Изменены настройки голосовых и совещаний',{before:current,after:updated});
  return updated;
 });
}

export async function updateStaffPermissions(actor:User,id:string,body:unknown){
 assert(actor.root_access,403,'Эти права назначает владелец.');
 const value=staffPermissionsInput.parse(body);
 return transaction(async db=>{
  const {rows:[person]}=await db.query<User>('SELECT * FROM users WHERE id=$1 FOR UPDATE',[id]);
  assert(person&&!person.root_access,404,'Профиль сотрудника недоступен.');
  assert(person.version===value.version,409,'Права сотрудника изменились. Обновите список.');
  assert(!value.undo||person.role==='admin',400,'Отменять чужие действия может только администратор.');
  const before={company:!!person.company_analytics_access,sales:!!person.sales_analytics_access,undo:!!person.staff_undo_access};
  const after={company:value.analytics==='company',sales:value.analytics==='sales',undo:value.undo};
  if(before.company===after.company&&before.sales===after.sales&&before.undo===after.undo)return person;
  const {rows:[updated]}=await db.query<User>(`UPDATE users SET company_analytics_access=$2,sales_analytics_access=$3,
   staff_undo_access=$4,version=version+1 WHERE id=$1 RETURNING *`,[id,after.company,after.sales,after.undo]);
  await event(db,null,actor.id,'staff_permissions_changed','Изменены дополнительные права сотрудника',{userId:id,before,after});
  return updated;
 });
}

export async function setOwnerBitrixExchange(actor:User,enabled:boolean){
 assert(actor.root_access,403,'Обменом с Битрикс24 управляет владелец.');
 if(enabled){
  const linked=(await pool.query('SELECT sync_linked_tasks FROM bitrix_live_config WHERE id=1')).rows[0].sync_linked_tasks;
  if(!linked){
   assert(process.env.BITRIX_WRITE_ENABLED==='true',409,'Сначала настройте рабочий обработчик Битрикс24 на сервере.');
   assert((await pilotReadiness()).ready,409,'Сначала устраните блокирующие пункты в проверке готовности.');
  }
 }
 return transaction(async db=>{
  const result=await db.query('UPDATE bitrix_live_config SET enabled=$1,updated_at=now() WHERE id=1 AND enabled<>$1 RETURNING id',[enabled]);
  if(result.rowCount)await event(db,null,actor.id,'bitrix_exchange_changed',enabled?'Владелец включил обмен с Битрикс24':'Владелец приостановил обмен с Битрикс24',{enabled});
  return {enabled};
 });
}
