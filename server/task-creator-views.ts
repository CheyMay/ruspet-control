import {randomUUID} from 'node:crypto';
import {pool,transaction,type Db} from './db.js';
import {assert,canSee} from './domain.js';
import {exclusionReason} from '../shared/task-selection.js';
import type {Task,User} from '../shared/types.js';
import type {CreatorTaskList,CreatorView,CreatorViewGrant} from '../shared/task-creator-views.js';
import {linkedTaskNumber} from './task-numbers.js';

export async function creatorViews(user:User,db:Db=pool){
 return (await db.query<CreatorView>(`SELECT u.id,u.name FROM task_creator_views v JOIN users u ON u.id=v.creator_id
  WHERE v.viewer_id=$1 ORDER BY u.name,u.id`,[user.id])).rows;
}

export async function canReadCreatorTask(user:User,task:Task,db:Db){
 return !exclusionReason(task)&&!!(await db.query('SELECT 1 FROM task_creator_views WHERE viewer_id=$1 AND creator_id=$2',[user.id,task.creator_id])).rowCount;
}

export async function creatorViewTasks(user:User,creators:CreatorView[],db:Db){
 const {rows}=await db.query<Task>(`SELECT t.*, ${linkedTaskNumber} FROM ruspet_work_tasks t
  WHERE t.creator_id=ANY($1) AND EXISTS(
   SELECT 1 FROM task_creator_views v WHERE v.viewer_id=$2 AND v.creator_id=t.creator_id
  ) ORDER BY (t.status='completed'),t.deadline NULLS LAST,t.id`,[creators.map(item=>item.id),user.id]);
 return rows.filter(task=>!exclusionReason(task)).map(task=>canSee(user,task)?task:{...task,workspace_read_only:true});
}

export async function listCreatorTasks(user:User,id:string,db:Db=pool):Promise<CreatorTaskList>{
 const creator=(await creatorViews(user,db)).find(item=>item.id===id);
 assert(creator,404,'Список задач постановщика недоступен.');
 const tasks=await creatorViewTasks(user,[creator],db);
 const people=(await db.query<Pick<User,'id'|'name'>>('SELECT id,name FROM users WHERE id=ANY($1)',
  [[...new Set(tasks.flatMap(task=>[task.creator_id,task.assignee_id]))]])).rows;
 return {creator,tasks,people};
}

export async function creatorViewGrants(actor:User,db:Db=pool){
 assert(actor.role==='admin',403,'Доступ по постановщику настраивает администратор.');
 return (await db.query<CreatorViewGrant>(`SELECT v.viewer_id AS "viewerId",v.creator_id AS "creatorId",
  viewer.name AS "viewerName",creator.name AS "creatorName"
  FROM task_creator_views v JOIN users viewer ON viewer.id=v.viewer_id JOIN users creator ON creator.id=v.creator_id
  ORDER BY viewer.name,creator.name,v.viewer_id,v.creator_id`)).rows;
}

export async function setCreatorView(actor:User,viewerId:string,creatorId:string,enabled:boolean){
 assert(actor.role==='admin',403,'Доступ по постановщику настраивает администратор.');
 assert(viewerId!==creatorId,400,'Укажите двух разных сотрудников.');
 return transaction(async db=>{
  if(enabled){
   const people=await db.query('SELECT id FROM users WHERE id=ANY($1) AND NOT root_access',[[viewerId,creatorId]]);
   assert(people.rowCount===2,400,'Выберите два действующих профиля сотрудников.');
  }
  const result=enabled?await db.query(`INSERT INTO task_creator_views(viewer_id,creator_id,granted_by)
   VALUES($1,$2,$3) ON CONFLICT DO NOTHING`,[viewerId,creatorId,actor.id]):
   await db.query('DELETE FROM task_creator_views WHERE viewer_id=$1 AND creator_id=$2',[viewerId,creatorId]);
  if(result.rowCount)await db.query('INSERT INTO task_events(id,actor_id,kind,message,data) VALUES($1,$2,$3,$4,$5)',
   [randomUUID(),actor.id,'task_creator_view_changed',enabled?'Предоставлен доступ к задачам постановщика':'Доступ к задачам постановщика отозван',
    JSON.stringify({viewerId,creatorId,enabled})]);
  return creatorViewGrants(actor,db);
 });
}
