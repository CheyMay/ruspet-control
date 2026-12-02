import {pool,type Db} from './db.js';
import {normalizeTaskNumber,taskNumber,type TaskNumber} from '../shared/task-number.js';

export const linkedTaskNumber='(SELECT l.external_id::text FROM bitrix_task_links l WHERE l.task_id=t.id) AS bitrix_id';

export async function resolveTaskNumber(number:string,db:Db=pool):Promise<string>{
 number=normalizeTaskNumber(number);
 if(/^R[1-9]\d{0,17}$/.test(number)){
  const {rows}=await db.query<{id:string}>('SELECT id FROM tasks WHERE local_number=$1',[number.slice(1)]);
  return rows[0]?.id??number;
 }
 if(!/^[1-9]\d{0,17}$/.test(number))return number;
 const {rows}=await db.query<{task_id:string}>('SELECT task_id FROM bitrix_task_links WHERE external_id=$1::bigint',[number]);
 return rows[0]?.task_id??number;
}

export async function displayTaskNumber(id:string,db:Db=pool){
 const {rows}=await db.query<TaskNumber>(`SELECT t.id,t.local_number,${linkedTaskNumber} FROM tasks t WHERE t.id=$1`,[id]);
 return rows[0]?taskNumber(rows[0]):id;
}
