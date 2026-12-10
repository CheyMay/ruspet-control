import type {Db} from './db.js';
import type {Task,User} from '../shared/types.js';
import {accountUserId} from '../shared/work-user.js';

export const taskApprovalAccessSql=(task:string,actor:string)=>`EXISTS(SELECT 1 FROM approvals a WHERE
 a.task_id=${task}.id AND a.state='pending' AND a.canceled_at IS NULL AND a.task_version=${task}.version
 AND a.route @> jsonb_build_array(jsonb_build_object('userId',${actor}::text)))`;

export async function hasTaskApprovalAccess(db:Db,task:Task,user:User){
 return (await db.query(`SELECT 1 FROM tasks t WHERE t.id=$1 AND ${taskApprovalAccessSql('t','$2')}`,
  [task.id,accountUserId(user)])).rowCount!==0;
}
