import {z} from 'zod';
import {pool,transaction} from './db.js';
import {assert,AppError} from './domain.js';
import {configureBitrixStaffExclusions,excludedBitrixIds,excludedBitrixStaff,missingBitrixStaff} from './bitrix-people.js';
import {BitrixError,type BitrixRequest} from './bitrix-rest.js';
import {syncBitrixStaff} from './bitrix-staff.js';
import {event} from './service.js';
import type {BitrixStaffReviewItem,BitrixStaffSyncSettings,BitrixStaffSyncSummary} from '../shared/bitrix-staff.js';
import type {User} from '../shared/types.js';

export async function bitrixStaffSettings(actor:User){
 assert(actor.role==='admin',403,'Синхронизация сотрудников доступна администратору.');
 const {rows:[settings]}=await pool.query<BitrixStaffSyncSettings>(`SELECT enabled,interval_minutes AS "intervalMinutes",
  requested_at AS "requestedAt",last_finished_at AS "lastFinishedAt",last_success_at AS "lastSuccessAt",last_error AS "lastError",summary,review,
  ARRAY(SELECT external_id::text FROM bitrix_staff_exclusions ORDER BY external_id) AS "excludedIds",
  (SELECT count(*)::int FROM bitrix_work_profiles p JOIN ruspet_active_staff s ON s.id=p.user_id WHERE p.in_staff_roster) AS "profileCount",
  jsonb_build_object('count',coalesce(jsonb_array_length(departments_snapshot),0),
   'syncedAt',departments_synced_at,'error',departments_error) AS departments,
  ARRAY(SELECT jsonb_build_object('id',p.external_id::text,'bitrixName',p.profile->>'name','localName',u.name,
    'directoryNames',ARRAY(SELECT DISTINCT d.name FROM staff_directory d WHERE d.user_id=u.id AND d.enabled
      AND (d.bitrix_id IS DISTINCT FROM p.external_id::text OR lower(trim(d.name))<>lower(trim(p.profile->>'name'))) ORDER BY d.name))
   FROM bitrix_work_profiles p JOIN bitrix_user_links l ON l.external_id=p.external_id AND l.user_id=p.user_id
   JOIN users u ON u.id=p.user_id JOIN ruspet_active_staff s ON s.id=u.id
   WHERE p.profile->>'name' IS NOT NULL AND (lower(trim(u.name))<>lower(trim(p.profile->>'name')) OR EXISTS(
    SELECT 1 FROM staff_directory d WHERE d.user_id=u.id AND d.enabled AND
    (d.bitrix_id IS NOT NULL AND d.bitrix_id<>p.external_id::text OR lower(trim(d.name))<>lower(trim(p.profile->>'name')))))
   ORDER BY u.name LIMIT 100) AS "identityDifferences"
  FROM bitrix_staff_sync_settings WHERE id=1`);
 if(settings.review.length){
  const {rows}=await pool.query<{error:string;count:number}>(`SELECT error,count(DISTINCT external_id)::int AS count
   FROM bitrix_refresh_queue WHERE state='blocked' AND resource IN ('task_inbound','task_inbound_new')
   AND error=ANY($1::text[]) GROUP BY error`,[settings.review.map(person=>missingBitrixStaff(person.id))]);
  const counts=new Map(rows.map(row=>[row.error,row.count]));
  settings.review=settings.review.map(person=>({...person,blockedTasks:counts.get(missingBitrixStaff(person.id))??0}))
   .sort((a,b)=>b.blockedTasks-a.blockedTasks);
 }
 return settings;
}

export const bitrixStaffSettingsInput=z.object({
 enabled:z.boolean(),intervalMinutes:z.number().int().min(10).max(1440),
 excludedIds:z.array(z.string().regex(/^[1-9]\d{0,17}$/)).max(1000)
});

export async function saveBitrixStaffSettings(actor:User,input:z.infer<typeof bitrixStaffSettingsInput>){
 assert(actor.root_access,403,'Состав обмена меняет владелец.');
 await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(431008)');
  const ids=[...new Set(input.excludedIds)];
  if(ids.length)await configureBitrixStaffExclusions(ids,true);
  const removed=await db.query('DELETE FROM bitrix_staff_exclusions WHERE NOT(external_id=ANY($1::bigint[]))',[ids]);
  if(removed.rowCount)await db.query(`UPDATE bitrix_refresh_queue SET state='pending',retry_at=NULL,error=NULL,
   generation=generation+1,updated_at=now() WHERE resource IN ('task_inbound','task_inbound_new') AND state='ignored' AND error=$1`,[excludedBitrixStaff]);
  await db.query(`UPDATE bitrix_staff_sync_settings SET enabled=$1,interval_minutes=$2,
   requested_at=CASE WHEN $1 THEN now() END,next_at=now() WHERE id=1`,[input.enabled,input.intervalMinutes]);
 });
 return bitrixStaffSettings(actor);
}

export async function requestBitrixStaffSync(actor:User){
 assert(actor.root_access,403,'Принудительную синхронизацию запускает владелец.');
 await pool.query('UPDATE bitrix_staff_sync_settings SET requested_at=now(),next_at=now() WHERE id=1');
 return bitrixStaffSettings(actor);
}

export async function linkBitrixStaffProfile(actor:User,externalId:string,userId:string){
 assert(actor.root_access,403,'Сотрудников Битрикс24 сопоставляет владелец.');
 await transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(431008)');
  const {rows:[current]}=await db.query<{review:BitrixStaffReviewItem[]}>(`SELECT review FROM bitrix_staff_sync_settings WHERE id=1 FOR UPDATE`);
  assert(current.review.some(person=>person.id===externalId)&&!(await excludedBitrixIds([externalId],db)).size,409,
   'Этот профиль отсутствует в очереди сверки сотрудников.');
  const added=await db.query(`INSERT INTO bitrix_user_links(user_id,external_id)
   SELECT u.id,$2 FROM users u JOIN ruspet_active_staff s ON s.id=u.id WHERE u.id=$1 AND NOT u.root_access
   ON CONFLICT DO NOTHING`,[userId,externalId]);
  assert(added.rowCount,409,'Выберите доступный профиль без привязки к Битрикс24.');
  await db.query(`UPDATE bitrix_staff_sync_settings SET review=$1,
   summary=jsonb_set(summary,'{needsReview}',to_jsonb(jsonb_array_length($1::jsonb))),requested_at=now(),next_at=now()
   WHERE id=1`,[JSON.stringify(current.review.filter(item=>item.id!==externalId))]);
  await db.query(`UPDATE bitrix_refresh_queue SET state='pending',retry_at=NULL,error=NULL,generation=generation+1,updated_at=now()
   WHERE resource IN ('task_inbound','task_inbound_new') AND state='blocked' AND error=$1`,[missingBitrixStaff(externalId)]);
  await event(db,null,actor.id,'bitrix_employee_linked','Сопоставлен сотрудник Битрикс24',{userId,externalId});
 });
 return bitrixStaffSettings(actor);
}

export async function tickBitrixStaffSync(request:BitrixRequest){
 const lock=await pool.connect();
 let acquired=false,discard=false;
 try{
  acquired=(await lock.query<{locked:boolean}>('SELECT pg_try_advisory_lock(431087) locked')).rows[0].locked;
  if(!acquired)return null;
  const {rows:[job]}=await lock.query<{requested_at:string|null}>(`SELECT requested_at::text FROM bitrix_staff_sync_settings
   WHERE id=1 AND (enabled OR requested_at IS NOT NULL) AND next_at<=now()`);
  if(!job)return null;
  let summary:BitrixStaffSyncSummary|null=null,review:BitrixStaffReviewItem[]|null=null,error:string|null=null;
  try{({summary,review}=await syncBitrixStaff(request,true));}
  catch(cause){error=cause instanceof AppError||cause instanceof BitrixError?cause.message:'Не удалось сверить сотрудников Битрикс24.';}
  await lock.query(`UPDATE bitrix_staff_sync_settings SET last_finished_at=now(),
   last_success_at=CASE WHEN $2::text IS NULL THEN now() ELSE last_success_at END,last_error=$2,
   summary=coalesce($3::jsonb,summary),
   review=CASE WHEN requested_at IS NOT DISTINCT FROM $1 THEN coalesce($4::jsonb,review) ELSE review END,
   requested_at=CASE WHEN requested_at IS NOT DISTINCT FROM $1::timestamptz THEN NULL ELSE requested_at END,
   next_at=CASE WHEN requested_at IS DISTINCT FROM $1 THEN now()
    ELSE now()+make_interval(mins=>CASE WHEN $2 IS NULL THEN interval_minutes ELSE 5 END) END WHERE id=1`,
   [job.requested_at,error,summary,review?JSON.stringify(review):null]);
  return {summary,error};
 }finally{
  if(acquired)try{await lock.query('SELECT pg_advisory_unlock(431087)');}catch{discard=true;}
  lock.release(discard);
 }
}
