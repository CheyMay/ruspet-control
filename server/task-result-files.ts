import {hasTaskApprovalAccess} from './approval-access.js';
import {z} from 'zod';
import {pool,transaction,type Db} from './db.js';
import {assert,canRequest,canSee} from './domain.js';
import {accountUserId} from '../shared/work-user.js';
import type {Task,User} from '../shared/types.js';

export const resultFileIds=z.array(z.uuid()).max(5);
export const resultFileName=z.string().trim().min(1).max(200).transform(name=>name.replace(/[\u0000-\u001f\u007f/\\]/g,'_'));

export async function uploadResultFile(actor:User,taskId:string,id:string,name:string,content:Buffer){
 return transaction(async db=>{
  const {rows:[task]}=await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[taskId]);
  assert(task&&canSee(actor,task),404,'Задача недоступна.');
  assert(task.status==='active'&&canRequest(actor,task),403,'Вложения добавляет участник, который может сдать задачу.');
  assert(content.length>0&&content.length<=5*1024*1024,400,'Размер файла должен быть от 1 байта до 5 МБ.');
  const owner=accountUserId(actor);
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['result-files:'+owner]);
  await db.query("DELETE FROM task_result_files WHERE owner_id=$1 AND submission_id IS NULL AND created_at<now()-interval '1 day'",[owner]);
  const prior=(await db.query('SELECT 1 FROM task_result_files WHERE id=$1 AND task_id=$2 AND owner_id=$3 AND name=$4 AND content=$5',
   [id,taskId,owner,name,content])).rowCount;
  if(prior)return {id,name};
  assert((await db.query<{n:number}>('SELECT count(*)::int n FROM task_result_files WHERE owner_id=$1 AND submission_id IS NULL',[owner])).rows[0].n<25,
   409,'Слишком много черновиков вложений. Удалите лишние или отправьте ранее добавленные файлы.');
  const inserted=await db.query('INSERT INTO task_result_files(id,task_id,owner_id,name,content) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',
   [id,taskId,owner,name,content]);
  assert(inserted.rowCount,409,'Этот номер вложения уже использован.');
  return {id,name};
 });
}

export async function removeResultFileDraft(actor:User,taskId:string,id:string){
 await pool.query('DELETE FROM task_result_files WHERE id=$1 AND task_id=$2 AND owner_id=$3 AND submission_id IS NULL',
  [id,taskId,accountUserId(actor)]);
 return {ok:true};
}

export async function attachResultFiles(db:Db,actor:User,taskId:string,submissionId:string,ids:string[]){
 if(!ids.length)return [];
 const {rows}=await db.query<{id:string;name:string}>(`UPDATE task_result_files SET submission_id=$1
  WHERE task_id=$2 AND owner_id=$3 AND id=ANY($4::uuid[]) AND submission_id IS NULL RETURNING id,name`,
 [submissionId,taskId,accountUserId(actor),ids]);
 assert(rows.length===ids.length,409,'Одно из вложений недоступно. Проверьте список файлов.');
 return rows;
}

export async function readResultFile(actor:User,taskId:string,id:string){
 const {rows:[task]}=await pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[taskId]);
 assert(task&&(canSee(actor,task)||await hasTaskApprovalAccess(pool,task,actor)||(await pool.query('SELECT 1 FROM task_approval_observers WHERE task_id=$1 AND user_id=$2',
  [taskId,actor.id])).rowCount),404,'Вложение недоступно.');
 const {rows:[file]}=await pool.query<{name:string;content:Buffer}>(`SELECT f.name,f.content FROM task_result_files f
  JOIN task_submissions s ON s.id=f.submission_id WHERE f.id=$1 AND f.task_id=$2 AND s.withdrawn_at IS NULL`,[id,taskId]);
 assert(file,404,'Вложение недоступно.');
 return file;
}
