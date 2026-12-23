import {pool,type Db} from './db.js';
import {linkedTaskNumber} from './task-numbers.js';
import type {Task} from '../shared/types.js';
import {okbConfigured,okbPool} from './okb.js';
import {bitrixTaskCrmRefsSql} from './bitrix-crm-refs.js';

export function importedTaskClient(value:unknown){
 if(typeof value!=='string')return '';
 const name=value.trim();
 return name.length>=2&&!/^(?:[-–—]+|не указана?|без компании|нет)$/iu.test(name)?name:'';
}

type Binding={task_id:string;portal:string;bitrix_id:string;archive_name:string|null};
type Client={id:string;name:string;bitrix_portal:string|null;bitrix_id:string|null;bitrix_deleted_at:string|null};
const crmKey=(portal:string,id:string)=>portal+'/'+id;
const fallbackPortal=()=>process.env.BITRIX_PORTAL??null;

// Snapshot links apply to both imported and local tasks synced to Bitrix.
// Archived task data also covers older imports without a fresh snapshot.
function crmBindingsSql(taskFilter:string){
 return `WITH task_origin AS (
  SELECT t.id,COALESCE(l.external_id::text,t.source_fields->>'ID') AS external_id,
   COALESCE(NULLIF(g.portal,''),NULLIF(c.portal,''),$2) AS portal,t.source_fields
  FROM tasks t LEFT JOIN bitrix_task_links l ON l.task_id=t.id
  LEFT JOIN bitrix_rest_gate g ON g.id=1 LEFT JOIN bitrix_event_capture c ON c.id=1
  WHERE (${taskFilter}) AND (l.external_id IS NOT NULL OR t.source_fields->>'ID'=t.id)
 ), task_refs AS (
  SELECT o.id AS task_id,o.portal,COALESCE(${bitrixTaskCrmRefsSql('s.raw')},a.refs,${bitrixTaskCrmRefsSql('o.source_fields')}) AS refs
  FROM task_origin o
  LEFT JOIN bitrix_task_snapshots s ON s.external_id=CASE WHEN o.external_id ~ '^[1-9][0-9]{0,17}$' THEN o.external_id::bigint END
  LEFT JOIN LATERAL (
   SELECT ${bitrixTaskCrmRefsSql('archive.raw')} AS refs FROM bitrix_archive_objects archive
   WHERE archive.portal=o.portal AND archive.external_id=o.external_id AND archive.resource IN ('tasks','task_list')
    AND ${bitrixTaskCrmRefsSql('s.raw')} IS NULL AND archive.parent_id='0' AND archive.deleted_at IS NULL AND ${bitrixTaskCrmRefsSql('archive.raw')} IS NOT NULL
   ORDER BY archive.fetched_at DESC LIMIT 1
  ) a ON true
  WHERE o.portal IS NOT NULL
 ), tokens AS (
  SELECT task_id,portal,split_part(ref,'_',1) AS kind,split_part(ref,'_',2) AS external_id,
   bool_or(starts_with(ref,'CO_')) OVER(PARTITION BY task_id) AS has_company
  FROM task_refs CROSS JOIN LATERAL jsonb_array_elements_text(
   CASE WHEN jsonb_typeof(refs)='array' THEN refs ELSE jsonb_build_array(refs) END
  ) AS items(ref)
  WHERE ref ~ '^(CO|D|C|L)_[1-9][0-9]{0,17}$'
 ), company_ids AS (
  SELECT DISTINCT r.task_id,r.portal,
   CASE WHEN r.kind='CO' THEN r.external_id ELSE
    COALESCE(entity.raw->>'COMPANY_ID',entity.raw->>'companyId',entity.raw->>'company_id') END AS bitrix_id
  FROM tokens r LEFT JOIN bitrix_archive_objects entity ON entity.portal=r.portal AND entity.external_id=r.external_id
   AND entity.resource=CASE r.kind WHEN 'D' THEN 'deal' WHEN 'C' THEN 'contact' WHEN 'L' THEN 'lead' END
   AND entity.parent_id='0' AND entity.deleted_at IS NULL
  WHERE r.kind='CO' OR NOT r.has_company
 ), crm_companies AS (
  SELECT ids.task_id,ids.portal,ids.bitrix_id,
   COALESCE(c.raw->>'TITLE',c.raw->>'title') AS archive_name
  FROM company_ids ids LEFT JOIN bitrix_archive_objects c ON c.portal=ids.portal AND c.resource='company'
   AND c.external_id=ids.bitrix_id AND c.parent_id='0' AND c.deleted_at IS NULL
  WHERE ids.bitrix_id ~ '^[1-9][0-9]{0,17}$'
 )`;
}

export async function taskCrmCompanies(ids:string[],db:Db){
 if(!ids.length)return [];
 return (await db.query<Binding>(
  crmBindingsSql('t.id=ANY($1::text[])')+' SELECT * FROM crm_companies ORDER BY task_id,bitrix_id',
  [ids,fallbackPortal()],
 )).rows;
}

export async function withTaskClients(tasks:Task[],db:Db):Promise<Task[]>{
 if(!tasks.length)return tasks;
 const hasOkb=okbConfigured();
 const explicitIds=[...new Set(tasks.flatMap(task=>task.company_id?[task.company_id]:[]))];
 const bindings=await taskCrmCompanies(tasks.filter(task=>!task.company_id).map(task=>task.id),db);
 const byTask=new Map<string,Binding[]>();
 for(const binding of bindings){
  const existing=byTask.get(binding.task_id);
  if(existing)existing.push(binding);
  else byTask.set(binding.task_id,[binding]);
 }
 const links=[...new Map(bindings.map(row=>[crmKey(row.portal,row.bitrix_id),{portal:row.portal,id:row.bitrix_id}])).values()];
 let clients:Client[]=[];
 if(hasOkb&&(explicitIds.length||links.length)){
  try{
   clients=(await okbPool().query<Client>(`
    SELECT c.id,c.name,c.bitrix_portal,c.bitrix_id::text,c.bitrix_deleted_at
    FROM companies c
    WHERE c.id=ANY($1::uuid[]) OR (
     c.bitrix_deleted_at IS NULL AND (c.bitrix_portal,c.bitrix_id) IN
      (SELECT requested.portal,requested.id FROM jsonb_to_recordset($2::jsonb) requested(portal text,id bigint))
    )
   `,[explicitIds,JSON.stringify(links)])).rows;
  }catch{
   // Archive names remain available when the separate OKB database is unavailable.
  }
 }
 const byId=new Map(clients.map(client=>[client.id,client]));
 const byBitrix=new Map(clients.flatMap(client=>
  client.bitrix_portal&&client.bitrix_id&&!client.bitrix_deleted_at?[[crmKey(client.bitrix_portal,client.bitrix_id),client] as const]:[]));
 return tasks.map(task=>{
  const selected=task.company_id?byId.get(task.company_id):undefined;
  const bindings=byTask.get(task.id)??[];
  const linked=bindings.map(binding=>({binding,client:byBitrix.get(crmKey(binding.portal,binding.bitrix_id))}));
  const clientRefs=(task.company_id?(selected&&!selected.bitrix_deleted_at?[selected]:[]):
   linked.flatMap(({client})=>client?[client]:[])).map(({id,name})=>({id,name}));
  const names=[...new Set(task.company_id?clientRefs.map(client=>client.name):
   linked.map(({client,binding})=>client?.name??importedTaskClient(binding.archive_name)).filter(Boolean))];
  const imported=importedTaskClient(task.source_fields?.['Компания']);
  if(!names.length&&imported)names.push(imported);
  return names.length?{...task,client_names:names,client_refs:clientRefs}:task;
 });
}

// The caller checks access to the company before listing tasks.
export async function companyTaskRows(companyId:string,db:Db=pool,taskIds?:string[]){
 const company=(await okbPool().query<Pick<Client,'bitrix_portal'|'bitrix_id'>>(
  'SELECT bitrix_portal,bitrix_id::text FROM companies WHERE id=$1 AND bitrix_deleted_at IS NULL',[companyId])).rows[0];
 if(!company)return [];
 const {rows}=await db.query<Task>(crmBindingsSql(
  '$3::text IS NOT NULL AND t.company_id IS NULL AND ($5::text[] IS NULL OR t.id=ANY($5))'
 )+`
 SELECT t.*,${linkedTaskNumber} FROM ruspet_work_tasks t
 WHERE ($5::text[] IS NULL OR t.id=ANY($5))
  AND (t.company_id=$1 OR (t.company_id IS NULL AND t.id IN (
   SELECT task_id FROM crm_companies WHERE bitrix_id=$3 AND portal=$4
  )))
 ORDER BY CASE t.status WHEN 'active' THEN 0 WHEN 'review' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END,
  t.deadline NULLS LAST,t.updated_at DESC,t.id`,
 [companyId,fallbackPortal(),company.bitrix_id,company.bitrix_portal,taskIds??null]);
 return rows;
}
