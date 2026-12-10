import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {businessDay} from '../shared/queues.js';
import type {Task,TaskChecklist,TaskChecklistItem,User} from '../shared/types.js';
import {transaction,type Db} from './db.js';
import {assert,canRequest,canSee} from './domain.js';
import {event} from './service.js';

const fields=z.object({title:z.string().trim().min(1).max(300),dueDay:z.iso.date().nullable()});
export const newChecklistItem=fields;
export const checklistRevision=z.object({revision:z.number().int().positive()});
export const checklistItemUpdate=z.union([fields.extend({revision:checklistRevision.shape.revision}),checklistRevision.extend({done:z.boolean()})]);

const canEdit=(actor:User,task:Task)=>task.status==='active'&&canSee(actor,task)&&canRequest(actor,task);
const columns='id,title,due_day AS "dueDay",done,revision';

export async function taskChecklist(db:Db,actor:User,task:Task,readOnly:boolean):Promise<TaskChecklist>{
 const {rows}=await db.query<TaskChecklistItem>(
  `SELECT ${columns} FROM task_checklist_items WHERE task_id=$1 ORDER BY created_at,id`,[task.id]);
 return {items:rows,editable:!readOnly&&canEdit(actor,task)};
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

export async function addChecklistItem(actor:User,id:string,input:z.infer<typeof newChecklistItem>){
 return transaction(async db=>{
  const task=await editableTask(db,actor,id);
  assertChecklistDay(task,input.dueDay);
  const {rows:[item]}=await db.query<TaskChecklistItem>(`INSERT INTO task_checklist_items(id,task_id,title,due_day)
   VALUES($1,$2,$3,$4) RETURNING ${columns}`,[randomUUID(),id,input.title,input.dueDay]);
  await event(db,id,actor.id,'checklist_item_added','Добавлен пункт чек-листа',{item});
  return item;
 });
}

export async function updateChecklistItem(actor:User,id:string,itemId:string,input:z.infer<typeof checklistItemUpdate>){
 return transaction(async db=>{
  const task=await editableTask(db,actor,id);
  const {rows:[before]}=await db.query<TaskChecklistItem>(
   `SELECT ${columns} FROM task_checklist_items WHERE task_id=$1 AND id=$2`,[id,itemId]);
  assert(before&&before.revision===input.revision,409,'Пункт изменился. Обновите карточку.');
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
