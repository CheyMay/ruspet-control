import {pool} from './db.js';
import {assert} from './domain.js';
import {BitrixError,type BitrixRequest} from './bitrix-rest.js';
import {bitrixId} from './bitrix-sync.js';
import {fieldValue} from './bitrix-fields.js';

type Receipt={external_task_id:string;folder_id:string;disk_file_id:string|null;attachment_id:string|null;uploading:boolean;attaching:boolean};
type Write=(method:Parameters<BitrixRequest>[0],params:object)=>Promise<unknown>;
type RawTask=Record<string,unknown>;
export const attachmentPhases=['disk.folder.uploadfile','tasks.task.files.attach'];
const pending=(message:string)=>new BitrixError(message,'uncertain');

async function findUpload(request:BitrixRequest,folder:string,name:string){
 let next:number|undefined;
 const entries=await request<Record<string,unknown>[]>('disk.folder.getchildren',{id:Number(folder),filter:{'=NAME':name}},
  meta=>{next=meta.next;});
 if(!Array.isArray(entries)||next!==undefined)throw pending('Не удалось сверить файл в папке Битрикс24.');
 const matches=entries.filter(item=>item.NAME===name&&item.TYPE==='file').map(item=>bitrixId(item.ID));
 if(matches.length>1||matches.includes(null))throw pending('В папке Битрикс24 несколько совпадений для вложения. Проверьте папку.');
 return matches[0]??null;
}

async function findAttachment(request:BitrixRequest,raw:RawTask,fileId:string){
 const entries=fieldValue(raw,'UF_TASK_WEBDAV_FILES');
 if(!Array.isArray(entries)||entries.some(id=>!bitrixId(id)))throw pending('Битрикс24 не вернул полный список вложений задачи.');
 for(const entry of entries){
  const record=await request<Record<string,unknown>>('disk.attachedObject.get',{id:Number(bitrixId(entry))});
  const objectId=bitrixId(record?.OBJECT_ID);
  if(!objectId||bitrixId(record?.ID)!==bitrixId(entry))throw pending('Битрикс24 не подтвердил данные вложения задачи.');
  if(objectId===fileId)return bitrixId(entry);
 }
 return null;
}

export async function publishResultAttachments(request:BitrixRequest,taskId:string,externalTaskId:string,files:unknown,
 write:Write,readTask:()=>Promise<RawTask>){
 const configured=process.env.BITRIX_TASK_FILES_FOLDER_ID?.trim();
 if(!configured||!Array.isArray(files)||!files.length)return;
 const folder=bitrixId(configured);
 assert(folder,409,'Укажите числовой ID служебной папки Битрикс24 для вложений.');
 for(const file of files as {id:string}[]){
  const {rows:[saved]}=await pool.query<{name:string;content:Buffer}>(`SELECT f.name,f.content FROM task_result_files f
   JOIN task_submissions s ON s.id=f.submission_id WHERE f.id=$1 AND f.task_id=$2 AND s.withdrawn_at IS NULL`,[file.id,taskId]);
  assert(saved,409,'Вложение отозвано или удалено. Проверьте результат задачи.');
  await pool.query(`INSERT INTO bitrix_result_attachments(result_file_id,external_task_id,folder_id)
   VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[file.id,externalTaskId,folder]);
  const {rows:[receipt]}=await pool.query<Receipt>('SELECT * FROM bitrix_result_attachments WHERE result_file_id=$1',[file.id]);
  assert(receipt.external_task_id===externalTaskId,409,'Изменилась связь с задачей Битрикс24. Проверьте вложение.');
  if(receipt.attachment_id)continue;
  const name='ruspet-'+file.id+'-'+Array.from(saved.name.replace(/[<>:"|?*#%]/g,'_')).slice(0,160).join('').replace(/[ .]+$/,'');
  let diskId=receipt.disk_file_id;
  if(!diskId){
   if(receipt.uploading){
    diskId=await findUpload(request,receipt.folder_id,name);
    if(!diskId)throw pending('Битрикс24 пока не подтвердил загрузку вложения. Запросите сверку.');
   }else{
    await pool.query('UPDATE bitrix_result_attachments SET uploading=true WHERE result_file_id=$1',[file.id]);
    try{
     const upload=await write('disk.folder.uploadfile',{id:Number(receipt.folder_id),data:{NAME:name},
      fileContent:[name,saved.content.toString('base64')],generateUniqueName:false}) as Record<string,unknown>|null;
     diskId=bitrixId(upload?.ID);
     if(!diskId||upload?.NAME!==name)throw pending('Битрикс24 не подтвердил загрузку нужного файла.');
    }catch(error){
     if(error instanceof BitrixError&&error.disposition==='rejected')
      await pool.query('UPDATE bitrix_result_attachments SET uploading=false WHERE result_file_id=$1',[file.id]);
     throw error;
    }
   }
   await pool.query('UPDATE bitrix_result_attachments SET disk_file_id=$2,uploading=false WHERE result_file_id=$1',[file.id,diskId]);
  }
  let attachmentId:string|null;
  if(receipt.attaching){
   attachmentId=await findAttachment(request,await readTask(),diskId);
   if(!attachmentId)throw pending('Битрикс24 пока не подтвердил прикрепление файла к задаче. Запросите сверку.');
  }else{
   await pool.query('UPDATE bitrix_result_attachments SET attaching=true WHERE result_file_id=$1',[file.id]);
   try{
    const response=await write('tasks.task.files.attach',{taskId:Number(externalTaskId),fileId:Number(diskId)}) as {attachmentId?:unknown}|null;
    attachmentId=bitrixId(response?.attachmentId);
    if(!attachmentId)throw pending('Битрикс24 не подтвердил номер вложения задачи.');
   }catch(error){
    if(error instanceof BitrixError&&error.disposition==='rejected')
     await pool.query('UPDATE bitrix_result_attachments SET attaching=false WHERE result_file_id=$1',[file.id]);
    throw error;
   }
  }
  await pool.query('UPDATE bitrix_result_attachments SET attachment_id=$2,attaching=false WHERE result_file_id=$1',[file.id,attachmentId]);
 }
}
