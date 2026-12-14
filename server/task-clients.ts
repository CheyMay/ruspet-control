import {pool} from './db.js';
import {linkedTaskNumber} from './task-numbers.js';
import type {Task} from '../shared/types.js';
import type {Db} from './db.js';
import {okbConfigured,okbPool} from './okb.js';

export function importedTaskClient(value:unknown){
 if(typeof value!=='string')return '';
 const name=value.trim();
 return name.length>=2&&!/^(?:[-–—]+|не указана?|без компании|нет)$/iu.test(name)?name:'';
}

export function bitrixCompanyIds(value:unknown){
 const references=Array.isArray(value)?value:[value];
 return [...new Set(references.flatMap(ref=>{
  const match=typeof ref==='string'?/^CO_([1-9]\d{0,17})$/.exec(ref):null;
  return match?[match[1]]:[];
 }))];
}

type Binding={task_id:string;portal:string|null;refs:unknown};
type Client={id:string;name:string;bitrix_portal:string|null;bitrix_id:string|null;bitrix_deleted_at:string|null};
const crmTaskRefs="COALESCE(s.raw->'UF_CRM_TASK',s.raw->'ufCrmTask',s.raw->'uf_crm_task')";
const portalSql="COALESCE(NULLIF(g.portal,''),NULLIF(c.portal,''),$2)";
const crmKey=(portal:string,id:string)=>portal+'/'+id;

export async function withTaskClients(tasks:Task[],db:Db):Promise<Task[]>{
 if(!tasks.length)return tasks;
 const explicitIds=[...new Set(tasks.flatMap(task=>task.company_id?[task.company_id]:[]))];
 const bindings=new Map<string,{portal:string;ids:string[]}>();
 const refs=new Map<string,Set<string>>();
 const hasOkb=okbConfigured();
 if(hasOkb){
  const {rows}=await db.query<Binding>(`
   SELECT l.task_id,${portalSql} AS portal,${crmTaskRefs} AS refs
   FROM bitrix_task_links l JOIN bitrix_task_snapshots s USING(external_id)
   LEFT JOIN bitrix_rest_gate g ON g.id=1 LEFT JOIN bitrix_event_capture c ON c.id=1
   WHERE l.task_id=ANY($1::text[])
  `,[tasks.map(task=>task.id),process.env.BITRIX_PORTAL??null]);
  for(const row of rows){
   const portal=row.portal;
   if(!portal)continue;
   const ids=bitrixCompanyIds(row.refs);
   if(!ids.length)continue;
   bindings.set(row.task_id,{portal,ids});
   const wanted=refs.get(portal)??new Set<string>();
   ids.forEach(id=>wanted.add(id));
   refs.set(portal,wanted);
  }
 }
 const clients:Client[]=[];
 if(hasOkb&&(explicitIds.length||refs.size)){
  const links=[...refs].flatMap(([portal,ids])=>[...ids].map(id=>({portal,id})));
  try{
   clients.push(...(await okbPool().query<Client>(`
    SELECT c.id,c.name,c.bitrix_portal,c.bitrix_id::text,c.bitrix_deleted_at
    FROM companies c
    WHERE c.id=ANY($1::uuid[]) OR (
     c.bitrix_deleted_at IS NULL AND (c.bitrix_portal,c.bitrix_id) IN
      (SELECT requested.portal,requested.id FROM jsonb_to_recordset($2::jsonb) requested(portal text,id bigint))
    )
   `,[explicitIds,JSON.stringify(links)])).rows);
  }catch{
   // Company data is optional when the separate OKB database is unavailable.
  }
 }
 const byId=new Map(clients.map(client=>[client.id,client]));
 const byBitrix=new Map(clients.flatMap(client=>
  client.bitrix_portal&&client.bitrix_id&&!client.bitrix_deleted_at?[[crmKey(client.bitrix_portal,client.bitrix_id),client] as const]:[]));
 return tasks.map(task=>{
  const selected=task.company_id?byId.get(task.company_id):undefined;
  const binding=bindings.get(task.id);
  const linked=(binding?binding.ids.map(id=>byBitrix.get(crmKey(binding.portal,id))):[]).filter((client):client is Client=>!!client);
  const clientRefs=(task.company_id?(selected&&!selected.bitrix_deleted_at?[selected]:[]):linked).map(({id,name})=>({id,name}));
  const imported=importedTaskClient(task.source_fields?.['Компания']);
  const names=clientRefs.length?[...new Set(clientRefs.map(client=>client.name))]:imported?[imported]:[];
  return names.length?{...task,client_names:names,client_refs:clientRefs}:task;
 });
}


// The caller checks access to the company before listing tasks. An explicit local
// link takes precedence over links received from the portal.
export async function companyTaskRows(companyId:string,db:Db=pool,taskIds?:string[]){
 const company=(await okbPool().query<Pick<Client,'bitrix_portal'|'bitrix_id'>>(
  'SELECT bitrix_portal,bitrix_id::text FROM companies WHERE id=$1 AND bitrix_deleted_at IS NULL',[companyId])).rows[0];
 if(!company)return [];
 const external=company.bitrix_id&&company.bitrix_portal?'CO_'+company.bitrix_id:null;
 const {rows}=await db.query<Task>(`WITH linked AS (
  SELECT l.task_id FROM bitrix_task_links l JOIN bitrix_task_snapshots s USING(external_id)
  LEFT JOIN bitrix_rest_gate g ON g.id=1 LEFT JOIN bitrix_event_capture c ON c.id=1
  WHERE $3::text IS NOT NULL AND ${portalSql}=$4 AND
   (${crmTaskRefs}=to_jsonb($3::text) OR ${crmTaskRefs}@>jsonb_build_array($3::text))
   AND ($5::text[] IS NULL OR l.task_id=ANY($5))
 )
 SELECT t.*,${linkedTaskNumber} FROM tasks t
 WHERE ($5::text[] IS NULL OR t.id=ANY($5))
  AND (t.company_id=$1 OR (t.company_id IS NULL AND t.id IN (SELECT task_id FROM linked)))
 ORDER BY CASE t.status WHEN 'active' THEN 0 WHEN 'review' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
  t.deadline NULLS LAST,t.updated_at DESC,t.id`,
 [companyId,process.env.BITRIX_PORTAL??null,external,company.bitrix_portal,taskIds??null]);
 return rows;
}
