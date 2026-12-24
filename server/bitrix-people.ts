import {pool,transaction,type Db} from './db.js';
import {assert} from './domain.js';
import {fieldValue} from './bitrix-fields.js';

type Parties={creator_id:string;assignee_id:string};

export async function bitrixChangeAuthor(db:Db,raw:Record<string,unknown>,statusChange=false,closed=false){
 const rawId=closed?fieldValue(raw,'CLOSED_BY')??fieldValue(raw,'STATUS_CHANGED_BY'):
  fieldValue(raw,statusChange?'STATUS_CHANGED_BY':'CHANGED_BY');
 const externalId=String(rawId??'');
 if(!/^[1-9]\d{0,17}$/.test(externalId))return null;
 return (await db.query<{user_id:string}>('SELECT user_id FROM bitrix_user_links WHERE external_id=$1',[externalId])).rows[0]?.user_id??null;
}

export const missingBitrixStaff=(id:string)=>`Сопоставьте сотрудника Битрикс24 #${id} со справочником РУСПЭТ.`;
export const excludedBitrixStaff='Участник задачи относится к подразделению, исключённому из обмена.';

export async function excludedBitrixIds(ids?:string[],db:Db=pool){
 const {rows}=await db.query<{id:string}>(`SELECT external_id::text id FROM bitrix_staff_exclusions
  WHERE $1::bigint[] IS NULL OR external_id=ANY($1)`,[ids??null]);
 return new Set(rows.map(row=>row.id));
}

export async function configureBitrixStaffExclusions(ids:string[],apply=false){
 assert(ids.length>0&&ids.every(id=>/^[1-9]\d{0,17}$/.test(id)),400,'Укажите числовые ID сотрудников Битрикс24.');
 const unique=[...new Set(ids)];
 return transaction(async db=>{
  if(apply)await db.query('SELECT pg_advisory_xact_lock(431008)');
  const {rows:profiles}=await db.query<{id:string;userId:string;protected:boolean}>(`SELECT
   l.external_id::text AS id,l.user_id AS "userId",
   (u.root_access OR EXISTS(SELECT 1 FROM users owner WHERE owner.root_access AND owner.owner_work_profile_id=u.id)) AS protected
   FROM bitrix_user_links l JOIN users u ON u.id=l.user_id
   WHERE l.external_id=ANY($1::bigint[]) ORDER BY l.external_id`,[unique]);
  const protectedIds=profiles.filter(profile=>profile.protected).map(profile=>profile.id);
  assert(!apply||!protectedIds.length,409,'Среди указанных ID есть рабочий профиль владельца: '+protectedIds.join(', ')+'.');
  let inserted=0;
  if(apply){
   inserted=(await db.query(`INSERT INTO bitrix_staff_exclusions(external_id)
    SELECT id FROM unnest($1::bigint[]) id ON CONFLICT DO NOTHING`,[unique])).rowCount??0;
   await db.query(`UPDATE bitrix_refresh_queue SET state='ignored',done_generation=generation,
    error=$2,retry_at=NULL,updated_at=now() WHERE resource IN ('task_inbound','task_inbound_new')
    AND state='blocked' AND error=ANY($1)`,[unique.map(missingBitrixStaff),excludedBitrixStaff]);
  }
  const existing=await excludedBitrixIds(unique,db);
  return {applied:apply,requested:unique.length,excluded:existing.size,inserted,alreadyImported:profiles.length,protectedIds,
   ids:unique.map(id=>({id,excluded:existing.has(id),userId:profiles.find(profile=>profile.id===id)?.userId??null}))};
 });
}

export async function bitrixUserIds(userIds:string[],db:Db=pool){
 const {rows}=await db.query<{id:string;external_id:string|null}>(`SELECT u.id,coalesce(direct.external_id,profile.external_id)::text AS external_id
  FROM users u LEFT JOIN bitrix_user_links direct ON direct.user_id=u.id
  LEFT JOIN bitrix_user_links profile ON profile.user_id=u.owner_work_profile_id
  WHERE u.id=ANY($1)`,[userIds]);
 return new Map(rows.flatMap(row=>row.external_id?[[row.id,row.external_id]]:[]));
}

// For existing tasks keep the local owner role when Bitrix returns its linked work profile.
export async function retainOwnerTaskParties<T extends Parties>(remote:T,local?:Parties,db:Db=pool):Promise<T>{
 if(!local||remote.creator_id===local.creator_id&&remote.assignee_id===local.assignee_id)return remote;
 const {rows:[owner]}=await db.query<{id:string;owner_work_profile_id:string}>(`SELECT u.id,u.owner_work_profile_id
  FROM users u WHERE u.root_access AND u.id=ANY($1) AND u.owner_work_profile_id IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM bitrix_user_links b WHERE b.user_id=u.id)`,[[local.creator_id,local.assignee_id]]);
 if(!owner)return remote;
 return {...remote,
  creator_id:local.creator_id===owner.id&&remote.creator_id===owner.owner_work_profile_id?owner.id:remote.creator_id,
  assignee_id:local.assignee_id===owner.id&&remote.assignee_id===owner.owner_work_profile_id?owner.id:remote.assignee_id};
}
