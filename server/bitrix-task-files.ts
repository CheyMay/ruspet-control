import {resolve} from 'node:path';
import {rm,stat} from 'node:fs/promises';
import {pool} from './db.js';
import {AppError,assert,canSee} from './domain.js';
import {hasTaskApprovalAccess} from './approval-access.js';
import {archiveFile} from './bitrix-file-archive.js';
import {bitrixId} from './bitrix-sync.js';
import {fieldValue} from './bitrix-fields.js';
import {reservePortalRequest,type BitrixRequest} from './bitrix-rest.js';
import type {Task,User} from '../shared/types.js';
import type {BitrixFile,BitrixFileSource} from '../shared/bitrix-task-details.js';

export const taskFileResource='task_inbound_file';
type StoredFile=BitrixFile&{downloadUrl?:string;size?:number};
type Key={externalId:string;source:BitrixFileSource;owner:string;fileId:string};
const cacheDirectory=()=>resolve(process.env.BITRIX_TASK_DOWNLOAD_DIR||'.local/bitrix-task-downloads');
const idOf=({externalId,source,owner,fileId}:Key)=>[externalId,source,owner,fileId].join(':');
const cachePath=(id:string)=>resolve(cacheDirectory(),process.platform==='win32'?id.replaceAll(':','_'):id);

export function identifyFileJob(value:string):Key|null{
 const [externalId,source,owner,fileId,extra]=value.split(':');
 if(extra!==undefined||!bitrixId(externalId)||!bitrixId(owner)||!bitrixId(fileId)||
    source!=='task'&&source!=='chat'&&source!=='result')return null;
 return {externalId,source,owner,fileId};
}

export function normalizeFile(id:string,metadata?:Record<string,unknown>):StoredFile{
 const name=metadata&&fieldValue(metadata,'NAME');
 const url=metadata&&(fieldValue(metadata,'DOWNLOAD_URL')??fieldValue(metadata,'URL_DOWNLOAD'));
 const size=metadata&&fieldValue(metadata,'SIZE');
 return {id,name:typeof name==='string'&&name.trim()?name:null,
  ...(typeof url==='string'&&url.trim()&&size!==undefined&&size!==null&&size!==''&&Number.isSafeInteger(Number(size))&&Number(size)>=0?
   {downloadUrl:url,size:Number(size)}:{})};
}

export function publicBitrixFile({id,name,downloadUrl}:StoredFile,attached=false):BitrixFile{
 return {id,name,...(attached||downloadUrl?{downloadable:true}:{})};
}

async function fileForTask(taskId:string,{externalId,source,owner,fileId}:Key):Promise<StoredFile>{
 const sourceQuery={
  task:`SELECT CASE WHEN l.external_id::text=$2 AND $3=$2 THEN
   coalesce(s.raw->'UF_TASK_WEBDAV_FILES',s.raw->'ufTaskWebdavFiles',s.raw->'uf_task_webdav_files') ELSE NULL END files
   FROM bitrix_task_links l JOIN bitrix_task_snapshots s USING(external_id) WHERE l.task_id=$1`,
  chat:`SELECT a.files FROM bitrix_task_activity a JOIN bitrix_task_links l ON l.task_id=a.task_id
   WHERE a.task_id=$1 AND l.external_id::text=$2 AND a.external_id=$3 AND a.kind='comment'`,
  result:`SELECT r.files FROM bitrix_task_results r JOIN bitrix_task_links l ON l.task_id=r.task_id
   WHERE r.task_id=$1 AND l.external_id::text=$2 AND r.external_id::text=$3`,
 }[source];
 const {rows:[row]}=await pool.query(sourceQuery,[taskId,externalId,owner]);
 const stored=Array.isArray(row?.files)?row.files.find((entry:unknown)=>source==='task'?bitrixId(entry)===fileId:
  typeof entry==='object'&&entry!==null&&bitrixId((entry as StoredFile).id)===fileId):null;
 assert(stored,404,'Файл не найден в этой задаче.');
 return source==='task'?{id:fileId,name:null}:stored;
}

export async function taskBitrixFile(actor:User,taskId:string,key:Omit<Key,'externalId'>,allowQueue:boolean,download:boolean){
 const {rows:[task]}=await pool.query<Task&{external_id:string|null;portal:string|null;enabled:boolean}>(`SELECT t.*,l.external_id::text,
  coalesce($2,c.portal,g.portal) AS portal,(c.enabled OR l.live_enabled) AS enabled FROM tasks t
  JOIN bitrix_task_links l ON l.task_id=t.id CROSS JOIN bitrix_event_capture c CROSS JOIN bitrix_rest_gate g WHERE t.id=$1`,
 [taskId,process.env.BITRIX_PORTAL??null]);
 assert(task&&allowQueue&&(canSee(actor,task)||await hasTaskApprovalAccess(pool,task,actor)),404,'Файл недоступен.');
 const full={...key,externalId:task.external_id!};
 const jobId=idOf(full);
 assert(identifyFileJob(jobId),400,'Некорректный номер файла.');
 const file=await fileForTask(taskId,full);
 const {rows:[saved]}=await pool.query<{sha256:string;name:string}>(
  'SELECT sha256,name FROM bitrix_task_downloads WHERE id=$1 AND task_id=$2 AND expires_at>now()',[jobId,taskId]);
 if(saved){
  const path=resolve(cachePath(jobId),saved.sha256);
  if((await stat(path).catch(()=>null))?.isFile())return {state:'ready' as const,path,name:saved.name};
 }
 assert(!download,404,'Срок ссылки истёк. Запросите файл ещё раз.');
 assert(task.portal&&task.enabled&&(key.source==='task'||file.downloadUrl),409,'Битрикс24 не предоставил файл для скачивания.');
 const {rows:[entry]}=await pool.query<{state:string;error:string|null}>(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id)
  VALUES($1,$2,$3) ON CONFLICT(portal,resource,external_id) DO UPDATE SET
  generation=CASE WHEN bitrix_refresh_queue.state='done' THEN bitrix_refresh_queue.generation+1 ELSE bitrix_refresh_queue.generation END,
  state=CASE WHEN bitrix_refresh_queue.state='done' THEN 'pending' ELSE bitrix_refresh_queue.state END
  RETURNING state,error`,[task.portal,taskFileResource,jobId]);
 if(entry.state==='blocked'||entry.state==='ignored')throw new AppError(409,entry.error??'Битрикс24 не предоставил файл.');
 return {state:'pending' as const};
}

export async function refreshTaskBitrixFile(request:BitrixRequest,id:string){
 const key=identifyFileJob(id),portal=request.portal;
 assert(key&&portal,409,'Не указан файл задачи или портал.');
 const {rows:[link]}=await pool.query<{task_id:string}>('SELECT task_id FROM bitrix_task_links WHERE external_id=$1',[key.externalId]);
 if(!link)return {ignored:'Связь с задачей снята.'};
 const file=await fileForTask(link.task_id,key);
 const expired=await pool.query<{id:string}>('DELETE FROM bitrix_task_downloads WHERE expires_at<=now() RETURNING id');
 for(const row of expired.rows){
  if(identifyFileJob(row.id))await rm(cachePath(row.id),{force:true,recursive:true});
 }
 const root=cachePath(id);
 const {rows:[existing]}=await pool.query<{sha256:string}>('SELECT sha256 FROM bitrix_task_downloads WHERE id=$1 AND expires_at>now()',[id]);
 if(existing&&(await stat(resolve(root,existing.sha256)).catch(()=>null))?.isFile())return {downloaded:true};
 await rm(root,{force:true,recursive:true});
 try{
  const raw=key.source==='task'?await request<Record<string,unknown>>('disk.attachedObject.get',{id:key.fileId}):
   {NAME:file.name,SIZE:file.size,DOWNLOAD_URL:file.downloadUrl};
  if(key.source==='task')assert(bitrixId(raw.ID)===key.fileId&&String(raw.MODULE_ID)==='tasks'&&
   raw.ENTITY_TYPE==='tasks_task'&&bitrixId(raw.ENTITY_ID)===key.externalId,404,'Битрикс24 не подтвердил привязку файла к задаче.');
  assert(typeof raw.DOWNLOAD_URL==='string'&&raw.DOWNLOAD_URL,409,'Битрикс24 не выдал ссылку на скачивание файла.');
  const blob=await archiveFile(portal,raw,{directory:root,limit:32*1024*1024,beforeFetch:()=>reservePortalRequest(portal),
   onThrottle:async()=>{await pool.query("UPDATE bitrix_rest_gate SET next_at=now()+interval '1 minute' WHERE id=1");}});
  await fileForTask(link.task_id,key);
  const name=typeof raw.NAME==='string'?raw.NAME.replace(/[\u0000-\u001f\u007f/\\]/g,'_').trim().slice(0,200):'';
  await pool.query(`INSERT INTO bitrix_task_downloads(id,task_id,sha256,name,expires_at) VALUES($1,$2,$3,$4,now()+interval '15 minutes')
   ON CONFLICT(id) DO UPDATE SET task_id=excluded.task_id,sha256=excluded.sha256,name=excluded.name,expires_at=excluded.expires_at`,
  [id,link.task_id,blob.sha256,name||'Файл '+key.fileId]);
  return {downloaded:true};
 }catch(error){
  await rm(root,{force:true,recursive:true});
  throw error;
 }
}
