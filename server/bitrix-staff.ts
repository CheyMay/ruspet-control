import {isDeepStrictEqual} from 'node:util';
import type {BitrixStaffReviewItem,BitrixStaffSyncSummary,BitrixWorkDepartment,BitrixWorkProfile} from '../shared/bitrix-staff.js';
import {pool,transaction,type Db} from './db.js';
import {AppError,assert} from './domain.js';
import {fieldValue} from './bitrix-fields.js';
import {excludedBitrixIds,missingBitrixStaff} from './bitrix-people.js';
import {bitrixId} from './bitrix-sync.js';
import {nameKey,namesMatch} from './staff-import.js';
import {unassignedBranch} from '../shared/branches.js';
import {BitrixError,type BitrixRequest} from './bitrix-rest.js';

type Person=BitrixWorkProfile;
const workFields={WORK_POSITION:'position',WORK_COMPANY:'company',WORK_DEPARTMENT:'departmentTitle',WORK_CITY:'city',
 EMAIL:'email',WORK_PHONE:'phone',UF_PHONE_INNER:'extension',WORK_PROFILE:'workProfile'} as const;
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
   select:['ID','NAME','LAST_NAME','SECOND_NAME','ACTIVE','UF_DEPARTMENT','USER_TYPE',...Object.keys(workFields)],start:-1
  });
  assert(Array.isArray(rows)&&rows.length<=pageSize,502,'Битрикс24 не вернул страницу сотрудников.');
  for(const row of rows){
   assert(row&&typeof row==='object'&&!Array.isArray(row),502,'Битрикс24 вернул некорректный профиль.');
   const id=bitrixId(fieldValue(row,'ID'));
   assert(id&&BigInt(id)>BigInt(cursor),502,'Битрикс24 вернул профили вне порядка ID.');
   cursor=id;
   const active=fieldValue(row,'ACTIVE'),type=fieldValue(row,'USER_TYPE'),departments=fieldValue(row,'UF_DEPARTMENT');
   const name=['LAST_NAME','NAME','SECOND_NAME'].map(key=>text(fieldValue(row,key))).filter(Boolean).join(' ');
   const departmentIds=Array.isArray(departments)?[...new Set(departments.map(bitrixId).filter((value):value is string=>!!value))]:[];
   const employee=type==='employee'||(type==null||type==='')&&departmentIds.length>0;
   if((active===true||active==='Y')&&employee&&name&&name.length<=200){
    const profile:Person={id,name,departments:departmentIds.map(id=>({id}))};
    for(const [field,key] of Object.entries(workFields)){
     const value=fieldValue(row,field);
     if(typeof value==='string'||key==='extension'&&typeof value==='number')profile[key]=text(String(value)).slice(0,key==='workProfile'?500:200);
    }
    people.push(profile);
   }else skipped++;
  }
  if(rows.length<pageSize)return {people,skipped};
 }
 assert(false,502,'Список сотрудников Битрикс24 не дочитан до конца.');
}

async function readDepartments(request:BitrixRequest,people:Person[]):Promise<{tree:BitrixWorkDepartment[]|null;error:string|null}>{
 const departments=new Map<string,BitrixWorkDepartment>();
 const cursors=new Set<number>([0]);
 let start=0;
 try{
  for(let page=0;page<100;page++){
   let next:number|null|undefined;
   let total:number|undefined;
   const rows=await request<Record<string,unknown>[]>('department.get',{sort:'ID',order:'ASC',start},meta=>{
    next=meta.next==null?null:Number(meta.next);
    if(meta.total!=null)total=Number(meta.total);
   });
   assert(Array.isArray(rows)&&rows.length<=pageSize,502,'Битрикс24 не вернул страницу подразделений.');
   for(const row of rows){
    const id=bitrixId(fieldValue(row,'ID')),name=text(fieldValue(row,'NAME')).slice(0,200);
    assert(id&&name&&!departments.has(id),502,'Битрикс24 вернул повтор или неполное подразделение.');
    const parentId=bitrixId(fieldValue(row,'PARENT')),headId=bitrixId(fieldValue(row,'UF_HEAD'));
    const rawSort=fieldValue(row,'SORT');
    const sort=rawSort==null||rawSort===''?NaN:Number(rawSort);
    departments.set(id,{id,name,...(parentId?{parentId}:{}),...(headId?{headId}:{}),...(Number.isFinite(sort)?{sort}:{})});
   }
   if(next==null&&(rows.length<pageSize||total===departments.size)){
    assert(total===undefined||departments.size===total,502,'Битрикс24 вернул неполное дерево подразделений.');
    assert(departments.size||!people.some(person=>person.departments.length),502,'Битрикс24 вернул пустое дерево подразделений.');
    for(const department of departments.values()){
     const seen=new Set([department.id]);
     let parent=department.parentId;
     while(parent){
      assert(!seen.has(parent)&&departments.has(parent),502,'Битрикс24 вернул неполную или циклическую структуру подразделений.');
      seen.add(parent);parent=departments.get(parent)!.parentId;
     }
    }
    for(const person of people)person.departments=person.departments.map(item=>departments.get(item.id)??item);
    const unresolved=people.filter(person=>person.departments.some(department=>!department.name)).length;
    return {tree:[...departments.values()],error:unresolved?'В дереве не найдены некоторые подразделения у сотрудников · '+unresolved:null};
   }
   start=next??start+pageSize;
   assert(Number.isSafeInteger(start)&&start>0&&!cursors.has(start)&&rows.length,502,'Битрикс24 повторил страницу подразделений.');
   cursors.add(start);
  }
  assert(false,502,'Список подразделений Битрикс24 не дочитан до конца.');
 }catch(error){
  if(!(error instanceof AppError||error instanceof BitrixError))throw error;
  return {tree:null,error:error instanceof BitrixError&&error.code==='insufficient_scope'?
   'У входящего вебхука нет права «Структура компании» (department).':error.message};
 }
}

async function saveProfile(db:Db,portal:string,userId:string,person:Person){
 const {rows:[previous]}=await db.query<{profile:Person;portal:string}>('SELECT profile,portal FROM bitrix_work_profiles WHERE external_id=$1',[person.id]);
 assert(!previous||previous.portal===portal,409,'Профиль сотрудника уже связан с другим порталом.');
 const priorDepartments=new Map(previous?.profile.departments.map(department=>[department.id,department])??[]);
 const profile={...previous?.profile,...person,departments:person.departments.map(department=>
  department.name?department:priorDepartments.get(department.id)??department)};
 await db.query(`INSERT INTO bitrix_work_profiles(external_id,portal,user_id,profile) VALUES($1,$2,$3,$4)
  ON CONFLICT(external_id) DO UPDATE SET profile=excluded.profile,user_id=excluded.user_id,synced_at=now()`,
  [person.id,portal,userId,profile]);
 const result=await db.query(`UPDATE users SET name=$2,position=coalesce($3,position),version=version+1
  WHERE id=$1 AND NOT root_access AND (name IS DISTINCT FROM $2 OR position IS DISTINCT FROM coalesce($3,position))`,
  [userId,person.name,person.position===undefined?null:person.position]);
 return !!result.rowCount||!isDeepStrictEqual(previous?.profile,profile);
}

async function syncProfiles(db:Db,portal:string,people:Person[],skipped:number,apply:boolean,departmentsRead:boolean){
 const excluded=await excludedBitrixIds(undefined,db);
 const eligible=people.filter(person=>!excluded.has(person.id));
 const {rows:profiles}=await db.query<Profile>(`SELECT u.id,u.name,u.root_access,b.external_id::text
  FROM users u LEFT JOIN bitrix_user_links b ON b.user_id=u.id`);
 const linkedProfiles=new Map(profiles.flatMap(profile=>profile.external_id&&!excluded.has(profile.external_id)?[[profile.external_id,profile] as const]:[]));
 const linked=new Set(linkedProfiles.keys());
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
 const summary:BitrixStaffSyncSummary={existing:0,created:0,linkedExisting:0,updated:0,needsReview:0,skipped,requeued:0,excluded:people.length-eligible.length,departmentsRead};
 const review:BitrixStaffReviewItem[]=[];
 const added:{id:string;userId:string;name:string}[]=[];
 for(const person of eligible){
  const local=linkedProfiles.get(person.id);
  if(local){
   summary.existing++;
   if(apply&&await saveProfile(db,portal,local.id,person))summary.updated++;
   continue;
  }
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
   if(!confirmed)await db.query("INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,'employee',$3,$4)",
    [userId,person.name,unassignedBranch,person.position||'Сотрудник Битрикс24']);
   await db.query('INSERT INTO bitrix_user_links(user_id,external_id) VALUES($1,$2)',[userId,person.id]);
   await saveProfile(db,portal,userId,person);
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
 const excluded=await excludedBitrixIds();
 const departments=await readDepartments(request,people.filter(person=>!excluded.has(person.id)));
 const departmentsRead=!!departments.tree&&!departments.error;
 if(!apply)return syncProfiles(pool,portal,people,skipped,false,departmentsRead);
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(431008)');
  const result=await syncProfiles(db,portal,people,skipped,true,departmentsRead);
  if(people.length)await db.query(`UPDATE bitrix_work_profiles
   SET in_staff_roster=external_id=ANY($2::bigint[]) WHERE portal=$1
   AND in_staff_roster IS DISTINCT FROM (external_id=ANY($2::bigint[]))`,[portal,people.map(person=>person.id)]);
  await db.query(`UPDATE bitrix_staff_sync_settings SET departments_error=$1,
   departments_snapshot=coalesce($2::jsonb,departments_snapshot),
   departments_synced_at=CASE WHEN $2::jsonb IS NULL THEN departments_synced_at ELSE now() END WHERE id=1`,
   [departments.error,departments.tree?JSON.stringify(departments.tree):null]);
  return result;
 });
}
