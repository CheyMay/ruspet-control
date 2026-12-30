import {z} from 'zod';
import {pool,transaction,type Db} from './db.js';
import {assert} from './domain.js';
import {partnerStaffSql,type Partner} from './partner-tasks.js';
import {ssoSettings,partnerRequest,ssoConfigured} from './partner-sso.js';
import type {StaffLink,StaffLinks} from '../shared/partner-staff.js';

const person=z.object({
 id:z.number().int().positive(),full_name:z.string().max(300).nullish(),department_name:z.string().max(300).nullish(),
 telegram_id:z.union([z.number().int(),z.string()]).nullish(),is_fired:z.boolean(),is_blocked:z.boolean()
});
const directory=z.object({users:z.array(person).min(1).max(10000)});
type Remote=z.output<typeof person>;
type Local={id:string;name:string;hint:string;tg:string[];directoryNames?:string[]};
const words=(s:string)=>s.toLowerCase().replaceAll('ё','е').trim().split(/\s+/).filter(Boolean);
const identity=(s:string)=>words(s).slice(0,2).sort().join(' ');
const active=(r:Remote)=>!r.is_fired&&!r.is_blocked;
const tg=(r:Remote)=>/^[1-9]\d*$/.test(String(r.telegram_id))?String(r.telegram_id):'';
const distinct=<T>(values:T[])=>new Set(values).size===values.length;
const lock=async(db:Db)=>{await db.query('SELECT pg_advisory_xact_lock(431114)');};

async function candidates(db:Db){
 return (await db.query<Local>(`SELECT u.id,u.name,concat_ws(' · ',nullif(u.position,''),u.branch_id) hint,
  ARRAY(SELECT d.name FROM staff_directory d WHERE d.user_id=u.id AND d.enabled) AS "directoryNames",
  ARRAY(SELECT b.chat_id::text FROM telegram_binding b JOIN users a ON a.id=b.user_id
   WHERE a.id=u.id OR a.root_access AND a.owner_work_profile_id=u.id) tg
  ${partnerStaffSql} ORDER BY u.name,u.id`)).rows;
}
async function records(db:Db,source:string){
 return (await db.query<StaffLink>(`SELECT external_id AS ref, external_name AS name,department,
  local_id AS "localId", u.name AS "localName",method,issue,checked_at AS checked,greatest(checked_at,edited_at) AS revision
  FROM partner_staff LEFT JOIN users u ON u.id=local_id WHERE source=$1 ORDER BY external_name,external_id`,[source])).rows;
}

// Keep identity decisions stable across renames and deactivations. Never reassign an old ID by name.
export function reconcileStaff(users:Remote[],locals:Local[],previous:StaffLink[]){
 const prior=new Map(previous.map(row=>[row.ref,row]));
 const eligible=users.filter(active);
 const reserved=new Map(previous.filter(row=>row.localId).map(row=>[row.localId,row.ref]));
 const localById=new Map(locals.map(l=>[l.id,l]));
 const links=users.map(r=>{
  const ref=String(r.id),name=r.full_name?.trim()||'',department=r.department_name?.trim()||'';
  const prev=prior.get(ref);
  function result(issue:string,localId=prev?.localId??null,method=prev?.method??'none'){
   return {ref,name,department,localId,method,issue};
  }
  if(!active(r))return result('inactive');
  if(prev?.method==='hold')return result('hold');
  if(prev?.issue==='conflict')return result('conflict');
  const bound=prev?.localId?localById.get(prev.localId):null;
  if(prev?.localId&&!bound)return result('unavailable');
  if(bound&&prev?.method==='manual')return result('');
  const key=identity(name),parts=words(name);
  if(parts.length<2||parts.slice(0,2).some(p=>p.length<2))return result('missing');
  const peers=eligible.filter(x=>identity(x.full_name??'')===key);
  const names=locals.filter(l=>identity(l.name)===key&&
   (!parts[2]||!words(l.name)[2]||parts[2]===words(l.name)[2]));
  const chat=tg(r);
  const byTelegram=chat?locals.filter(l=>l.tg.includes(chat)):[];
  if(chat&&(byTelegram.length>1||eligible.some(p=>p.id!==r.id&&tg(p)===chat)))return result('conflict');
  const match=byTelegram[0]??(peers.length===1&&names.length===1?names[0]:undefined);
  if(!match)return result(names.length?'ambiguous':'missing');
  if(!names.includes(match))return result('conflict');
  // Work and personal Telegram accounts can differ. The staff record must then independently agree.
  if(chat&&match.tg.length&&!match.tg.includes(chat)){
   const sameName=(l:Local)=>l.directoryNames?.some(s=>words(s).join(' ')===parts.join(' '));
   if(!sameName(match)||locals.filter(sameName).length!==1||users.some(other=>match.tg.includes(tg(other))))return result('conflict');
  }
  if(bound&&match.id!==bound.id||reserved.has(match.id)&&reserved.get(match.id)!==ref)return result('conflict');
  return result('',match.id,byTelegram.length?'telegram':'name');
 });
 assert(distinct(links.map(l=>l.ref))&&distinct(links.flatMap(l=>l.localId?[l.localId]:[])),502,
  'В справочнике повторяются идентификаторы. Сопоставления не изменены.');
 return links;
}

export async function syncPartnerStaff(){
 const settings=await ssoSettings(),source=settings.source.id;
 assert(settings.source.taskDirectory,409,'Для источника не включена сверка сотрудников.');
 const started=Date.now();
 const parsed=directory.safeParse(await partnerRequest(settings,'/users'));
 assert(parsed.success,502,'Система согласований вернула неполный справочник.');
 return transaction(async db=>{
  await lock(db);
  const previous=await records(db,source);
  if(previous.some(p=>Date.parse(p.checked)>started))return;
  const links=reconcileStaff(parsed.data.users,await candidates(db),previous);
  await db.query(`UPDATE partner_staff SET issue='inactive',checked_at=clock_timestamp()
   WHERE source=$1 AND NOT(external_id=ANY($2::text[]))`,[source,links.map(l=>l.ref)]);
  await db.query(`INSERT INTO partner_staff(source,external_id,external_name,department,local_id,method,issue,checked_at)
   SELECT $1,ref,name,department,"localId",method,issue,statement_timestamp()
   FROM jsonb_to_recordset($2::jsonb) AS x(ref text,name text,department text,"localId" text,method text,issue text)
   ON CONFLICT(source,external_id) DO UPDATE SET external_name=EXCLUDED.external_name,department=EXCLUDED.department,
    local_id=EXCLUDED.local_id,method=EXCLUDED.method,issue=EXCLUDED.issue,checked_at=EXCLUDED.checked_at`,
   [source,JSON.stringify(links)]);
 });
}

export async function taskSource(source:Partner):Promise<Partner>{
 if(!source.taskDirectory)return {id:source.id,users:source.users};
 const {rows}=await pool.query<{ref:string;local:string}>(`SELECT external_id ref,local_id AS local FROM partner_staff
  WHERE source=$1 AND issue='' AND local_id IS NOT NULL AND checked_at>now()-interval '2 hours'`,[source.id]);
 return {id:source.id,taskDirectory:true,users:Object.fromEntries(rows.map(r=>[r.ref,r.local]))};
}
export async function staffLinks():Promise<StaffLinks>{
 const {source}=await ssoSettings();
 assert(source.taskDirectory,409,'Сверка сотрудников не подключена.');
 return {rows:await records(pool,source.id),choices:(await candidates(pool)).map(({id,name,hint})=>({value:id,label:name,hint}))};
}
export async function decideStaff(actor:string,input:unknown){
 const {source}=await ssoSettings();
 assert(source.taskDirectory,409,'Сверка сотрудников не подключена.');
 const {ref,revision,localId}=z.strictObject({ref:z.string().regex(/^[1-9]\d*$/),revision:z.iso.datetime(),
  localId:z.string().min(1).max(100).nullable()}).parse(input);
 await transaction(async db=>{
  await lock(db);
  const previous=(await records(db,source.id)),row=previous.find(r=>r.ref===ref);
  assert(row&&row.revision===revision&&row.issue!=='inactive',409,'Данные изменились. Обновите список сотрудников.');
  if(localId){
   assert(Date.parse(row.checked)>Date.now()-7200000,409,'Обновите справочник перед привязкой.');
   assert((await candidates(db)).some(l=>l.id===localId),422,'Нет доступного рабочего профиля.');
   assert(!previous.some(l=>l.localId===localId&&l.ref!==ref),409,'Профиль уже связан с другим ID.');
  }
  const method=localId?'manual':'hold';
  await db.query(`UPDATE partner_staff SET local_id=$3,method=$4,issue=$5,edited_at=clock_timestamp()
   WHERE source=$1 AND external_id=$2`,[source.id,ref,localId,method,localId?'':'hold']);
  await db.query(`INSERT INTO partner_staff_audit(source,external_id,old_local,new_local,method,actor_id)
   VALUES($1,$2,$3,$4,$5,$6)`,[source.id,ref,row.localId,localId,method,actor]);
 });
}
export function startStaffSync(){
 let stopped=false,job:Promise<void>|undefined,timer:NodeJS.Timeout|undefined;
 async function tick(){
  let delay=30*60_000;
  try{
   if((await ssoSettings()).source.taskDirectory)await syncPartnerStaff();
  }catch{delay=5*60_000;console.warn('Partner directory sync unavailable, retrying in five minutes');}
  if(!stopped)timer=setTimeout(()=>{job=tick();},delay);
 }
 if(ssoConfigured())job=tick();
 return async()=>{stopped=true;clearTimeout(timer);await job;};
}
