import {linkedTaskNumber} from './task-numbers.js';
import {taskNumber} from '../shared/task-number.js';
import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {businessDay} from '../shared/queues.js';
import type {Task,TaskChecklist,TaskChecklistItem,User} from '../shared/types.js';
import {transaction,type Db} from './db.js';
import {assert,canRequest,canSee} from './domain.js';
import {event} from './service.js';

const fields=z.object({title:z.string().trim().min(1).max(300),dueDay:z.iso.date().nullable()});
export const newChecklistItem=fields;
export const newChecklistItems=z.array(fields).min(1).max(20);
export const checklistRevision=z.object({revision:z.number().int().positive()});
export const checklistItemUpdate=z.union([fields.extend({revision:checklistRevision.shape.revision}),checklistRevision.extend({done:z.boolean()})]);

const canEdit=(actor:User,task:Task)=>task.status==='active'&&canSee(actor,task)&&canRequest(actor,task);
const columns='id,title,due_day AS "dueDay",done,revision';

export async function taskChecklist(db:Db,actor:User,task:Task,readOnly:boolean):Promise<TaskChecklist>{
 const {rows}=await db.query<TaskChecklistItem&{action_task_id:string|null}>(
  `SELECT ${columns},action_task_id FROM task_checklist_items WHERE task_id=$1 ORDER BY created_at,id`,[task.id]);
 const ids=rows.flatMap(row=>row.action_task_id?[row.action_task_id]:[]);
 const linked=ids.length?(await db.query<Task>(`SELECT t.*,${linkedTaskNumber} FROM tasks t WHERE t.id=ANY($1)`,[ids])).rows:[];
 const actions=new Map(linked.map(item=>[item.id,item]));
 const items=rows.map(({action_task_id,...row})=>{
  if(!action_task_id)return row;
  const action=actions.get(action_task_id);
  const active=!!action&&action.status!=='canceled';
  return {...row,done:active?action.status==='completed':row.done,linked:active,
   action:action&&canSee(actor,action)?{id:action.id,number:taskNumber(action),status:action.status}:null};
 });
 return {items,editable:!readOnly&&canEdit(actor,task)};
}

async function editableTask(db:Db,actor:User,id:string){
 const {rows:[task]}=await db.query<Task>('SELECT * FROM tasks WHERE id=$1 FOR UPDATE',[id]);
 assert(task&&canSee(actor,task),404,'Задача недоступна.');
 assert(canEdit(actor,task),403,'Чек-лист могут менять участники открытой задачи и руководитель.');
 return task;
}

function assertChecklistDay(task:Task,day:string|null){
 assert(!day||!task.deadline||day<=businessDay(task.deadline),422,'Дата пункта не может быть позже крайнего срока задачи.');
}

export async function addChecklistItems(actor:User,id:string,inputs:z.infer<typeof newChecklistItems>){
 return transaction(async db=>{
  const task=await editableTask(db,actor,id);
  for(const input of inputs)assertChecklistDay(task,input.dueDay);
  const items=[];
  for(const input of inputs){
   const {rows:[item]}=await db.query<TaskChecklistItem>(`INSERT INTO task_checklist_items(id,task_id,title,due_day,created_at)
    VALUES($1,$2,$3,$4,clock_timestamp()) RETURNING ${columns}`,[randomUUID(),id,input.title,input.dueDay]);
   await event(db,id,actor.id,'checklist_item_added','Добавлен пункт чек-листа',{item});
   items.push(item);
  }
  return items;
 });
}
export async function addChecklistItem(actor:User,id:string,input:z.infer<typeof newChecklistItem>){
 const [item]=await addChecklistItems(actor,id,[input]);
 return item;
}

export async function linkChecklistAction(db:Db,actor:User,taskId:string,itemId:string,actionId:string){
 const task=await editableTask(db,actor,taskId);
 const {rows:[child]}=await db.query<Pick<Task,'deadline'>>('SELECT deadline FROM tasks WHERE id=$1',[actionId]);
 assert(child&&(!task.deadline||child.deadline&&Date.parse(child.deadline)<=Date.parse(task.deadline)),
  422,'Крайний срок задачи из шага должен быть в пределах срока исходной задачи.');
 const linked=await db.query(`UPDATE task_checklist_items i SET action_task_id=$3,revision=i.revision+1
  WHERE i.task_id=$1 AND i.id=$2 AND NOT i.done AND
   (i.action_task_id IS NULL OR EXISTS(SELECT 1 FROM tasks t WHERE t.id=i.action_task_id AND t.status='canceled'))`,
  [taskId,itemId,actionId]);
 assert(linked.rowCount,409,'Шаг уже закрыт или к нему привязана задача.');
 await event(db,taskId,actor.id,'checklist_action_linked','Из шага создана задача '+actionId,{itemId,actionId});
}

export async function updateChecklistItem(actor:User,id:string,itemId:string,input:z.infer<typeof checklistItemUpdate>){
 return transaction(async db=>{
  const task=await editableTask(db,actor,id);
  const {rows:[before]}=await db.query<TaskChecklistItem>(
   `SELECT ${columns},EXISTS(SELECT 1 FROM tasks a WHERE a.id=i.action_task_id AND a.status<>'canceled') AS linked
    FROM task_checklist_items i WHERE task_id=$1 AND id=$2`,[id,itemId]);
  assert(before&&before.revision===input.revision,409,'Пункт изменился. Обновите карточку.');
  if('done' in input)assert(!before.linked,409,'Выполнение пункта зависит от связанной задачи.');
  if('title' in input&&input.dueDay!==before.dueDay)assertChecklistDay(task,input.dueDay);
  const next={...before,...input};
  const {rows:[after]}=await db.query<TaskChecklistItem>(`UPDATE task_checklist_items SET title=$3,due_day=$4,done=$5,
   revision=revision+1 WHERE task_id=$1 AND id=$2 RETURNING ${columns}`,[id,itemId,next.title,next.dueDay,next.done]);
  await event(db,id,actor.id,'checklist_item_updated',before.done!==after.done?
   after.done?'Отмечено выполнение пункта чек-листа':'Пункт чек-листа снова открыт':'Изменён пункт чек-листа',
   {checklistBefore:before,checklistAfter:after});
  return after;
 });
}

export async function removeChecklistItem(actor:User,id:string,itemId:string,revision:number){
 return transaction(async db=>{
  await editableTask(db,actor,id);
  const {rows:[item]}=await db.query<TaskChecklistItem>(`DELETE FROM task_checklist_items WHERE task_id=$1 AND id=$2
   AND revision=$3 RETURNING ${columns}`,[id,itemId,revision]);
  assert(item,409,'Пункт изменился. Обновите карточку.');
  await event(db,id,actor.id,'checklist_item_removed','Удалён пункт чек-листа',{item});
  return {ok:true};
 });
}
