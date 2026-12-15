import {pool,transaction,type Db} from './db.js';
import {assert} from './domain.js';
import {fieldValue} from './bitrix-fields.js';
import {excludedBitrixIds,missingBitrixStaff} from './bitrix-people.js';
import {bitrixId} from './bitrix-sync.js';
import {nameKey,namesMatch} from './staff-import.js';
import {unassignedBranch} from '../shared/branches.js';
import type {BitrixRequest} from './bitrix-rest.js';

type Person={id:string;name:string};
type Profile={id:string;name:string;root_access:boolean;external_id:string|null};
const pageSize=50;
const sameName=(a:string,b:string)=>nameKey(a)===nameKey(b)||namesMatch(a,b);
const text=(value:unknown)=>typeof value==='string'?value.trim().replace(/\s+/g,' '):'';

async function readStaff(request:BitrixRequest){
 const people:Person[]=[];
 let cursor='0',skipped=0;
 for(let page=0;page<200;page++){
  const rows=await request<Record<string,unknown>[]>('user.get',{
   SORT:'ID',ORDER:'ASC',FILTER:{'>ID':cursor,ACTIVE:'Y'},
   select:['ID','NAME','LAST_NAME','SECOND_NAME','ACTIVE','UF_DEPARTMENT','USER_TYPE'],start:-1
  });
  assert(Array.isArray(rows)&&rows.length<=pageSize,502,'Битрикс24 не вернул страницу сотрудников.');
  for(const row of rows){
   assert(row&&typeof row==='object'&&!Array.isArray(row),502,'Битрикс24 вернул некорректный профиль.');
   const id=bitrixId(fieldValue(row,'ID'));
   assert(id&&BigInt(id)>BigInt(cursor),502,'Битрикс24 вернул профили вне порядка ID.');
   cursor=id;
   const active=fieldValue(row,'ACTIVE'),type=fieldValue(row,'USER_TYPE'),departments=fieldValue(row,'UF_DEPARTMENT');
   const name=['LAST_NAME','NAME','SECOND_NAME'].map(key=>text(fieldValue(row,key))).filter(Boolean).join(' ');
   if((active===true||active==='Y')&&(type==null||type===''||type==='employee')&&
    Array.isArray(departments)&&departments.some(bitrixId)&&name&&name.length<=200){
    people.push({id,name});
   }else skipped++;
  }
  if(rows.length<pageSize)return {people,skipped};
 }
 assert(false,502,'Список сотрудников Битрикс24 не дочитан до конца.');
}

async function syncProfiles(db:Db,portal:string,people:Person[],skipped:number,apply:boolean){
 const excluded=await excludedBitrixIds(undefined,db);
 const eligible=people.filter(person=>!excluded.has(person.id));
 const {rows:profiles}=await db.query<Profile>(`SELECT u.id,u.name,u.root_access,b.external_id::text
  FROM users u LEFT JOIN bitrix_user_links b ON b.user_id=u.id`);
 const linked=new Set(profiles.flatMap(profile=>profile.external_id&&!excluded.has(profile.external_id)?[profile.external_id]:[]));
 const profilesById=new Map(profiles.map(profile=>[profile.id,profile]));
 const {rows:directory}=await db.query<{bitrix_id:string;user_id:string}>(`SELECT DISTINCT bitrix_id,user_id FROM staff_directory
  WHERE enabled AND user_id IS NOT NULL AND bitrix_id IS NOT NULL`);
 const directProfiles=new Map<string,Profile[]>();
 const directoryIdsByProfile=new Map<string,string[]>();
 for(const row of directory){
  const profile=profilesById.get(row.user_id);
  if(profile)directProfiles.set(row.bitrix_id,[...(directProfiles.get(row.bitrix_id)??[]),profile]);
  directoryIdsByProfile.set(row.user_id,[...(directoryIdsByProfile.get(row.user_id)??[]),row.bitrix_id]);
 }
 const summary={existing:0,created:0,linkedExisting:0,needsReview:0,skipped,requeued:0,excluded:people.length-eligible.length};
 const review:{id:string;name:string;reason:string}[]=[];
 const added:{id:string;userId:string;name:string}[]=[];
 for(const person of eligible){
  if(linked.has(person.id)){summary.existing++;continue;}
  const matches=directProfiles.get(person.id)??[];
  const [candidate]=matches;
  const confirmed=matches.length===1&&directoryIdsByProfile.get(candidate.id)?.length===1&&
   !candidate.root_access&&!candidate.external_id&&sameName(candidate.name,person.name)?candidate:undefined;
  const newId='bitrix-'+person.id;
  let reason:string|undefined;
  if(matches.length&&!confirmed)reason='В справочнике нет единственной подтверждённой пары для этого ID.';
  else if(!confirmed&&(profilesById.has(newId)||profiles.some(profile=>!excluded.has(profile.external_id??'')&&sameName(profile.name,person.name))||
   eligible.some(other=>other.id!==person.id&&sameName(other.name,person.name))))reason='Найдены совпадающие имена. Требуется сверка ID.';
  if(reason){
   summary.needsReview++;
   review.push({id:person.id,name:person.name,reason});
   continue;
  }
  const userId=confirmed?.id??newId;
  if(apply){
   if(!confirmed)await db.query("INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,'employee',$3,'Сотрудник Битрикс24')",
    [userId,person.name,unassignedBranch]);
   await db.query('INSERT INTO bitrix_user_links(user_id,external_id) VALUES($1,$2)',[userId,person.id]);
  }
  if(confirmed){
   confirmed.external_id=person.id;
   summary.linkedExisting++;
  }else summary.created++;
  linked.add(person.id);
  added.push({id:person.id,userId,name:person.name});
 }
 if(apply&&linked.size){
  const errors=[...linked].map(missingBitrixStaff);
  const result=await db.query(`UPDATE bitrix_refresh_queue SET state='pending',retry_at=NULL,error=NULL,
   generation=generation+1,updated_at=now() WHERE portal=$1 AND resource IN ('task_inbound','task_inbound_new')
   AND state='blocked' AND error=ANY($2)`,[portal,errors]);
  summary.requeued=result.rowCount??0;
 }
 return {applied:apply,summary,added,review};
}

export async function syncBitrixStaff(request:BitrixRequest,apply=false){
 const portal=request.portal;
 assert(request.mode==='webhook'&&portal,409,'Для сверки сотрудников нужен входящий вебхук Битрикс24.');
 const {people,skipped}=await readStaff(request);
 if(!apply)return syncProfiles(pool,portal,people,skipped,false);
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(431008)');
  return syncProfiles(db,portal,people,skipped,true);
 });
}
