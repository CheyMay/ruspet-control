import {randomUUID} from 'node:crypto';
import {z} from 'zod';
import {pool} from './db.js';
import {assert,canRequest,globalAccess} from './domain.js';
import {getCompany} from './okb.js';
import {customFieldsInput,taskInput} from './task-input.js';
import {visibleTasksForCompany} from './service.js';
import {listClientDeals,mayManageClientDeals} from './client-deals.js';
import {taskNumber} from '../shared/task-number.js';
import type {ClientDeal,ClientWork} from '../shared/client-deals.js';
import type {User} from '../shared/types.js';

export const companyWorkQuery=z.object({deal:z.union([z.literal('free'),z.uuid()]).optional(),
 q:z.string().trim().max(250).optional(),page:z.coerce.number().int().nonnegative().max(10000).default(0)});
export async function companyWork(actor:User,id:string,filter:z.infer<typeof companyWorkQuery>={page:0}):Promise<ClientWork>{
 const company=await getCompany(actor,id,'view');
 const [tasks,deals,canManageDeals]=await Promise.all([
  visibleTasksForCompany(actor,id),company.work_allowed?listClientDeals(pool,id):[],mayManageClientDeals(actor,company)
 ]);
 const byDeal=new Map<string,ClientDeal>(deals.map(deal=>[deal.id,{...deal,active:0,review:0,completed:0,canceled:0}]));
 if(filter.deal&&filter.deal!=='free')assert(byDeal.has(filter.deal),404,'Сделка недоступна.');
 const q=filter.q?.toLocaleLowerCase('ru').replace(/^#/,'');
 const selected=[];
 for(const task of tasks){
  const deal=task.client_deal_id&&byDeal.get(task.client_deal_id)||null;
  if(deal)deal[task.status]++;
  const dealId=deal?.id??null;
  if(filter.deal&&(filter.deal==='free'?!!dealId:dealId!==filter.deal))continue;
  if(q&&!task.title.toLocaleLowerCase('ru').includes(q)&&!taskNumber(task).toLocaleLowerCase('ru').includes(q))continue;
  const {id,bitrix_id,local_number,title,assignee_id,status,deadline}=task;
  selected.push({id,bitrix_id,local_number,title,assignee_id,status,deadline,dealId,canLink:canManageDeals&&canRequest(actor,task)});
 }
 const history=selected.length&&filter.deal!=='free'?(await pool.query(`SELECT id,task_id,actor_id,message,created_at FROM task_events WHERE task_id=ANY($1)
  AND NOT EXISTS(SELECT 1 FROM event_retractions WHERE event_id=task_events.id)
  ORDER BY created_at DESC,id DESC LIMIT 25`,[selected.map(task=>task.id)])).rows:[];
 return {tasks:selected.slice(filter.page*50,(filter.page+1)*50),total:selected.length,history,canManageDeals,deals:[...byDeal.values()]};
}
const templateInput=z.object({name:z.string().trim().min(2).max(100),shared:z.boolean(),content:z.object({
 title:taskInput.shape.title,description:taskInput.shape.description,price:taskInput.shape.price,
 customFields:customFieldsInput,important:z.boolean().nullable().optional(),customerRisk:z.boolean().nullable().optional()
})});
export async function listTaskTemplates(actor:User){
 return (await pool.query(`SELECT id,owner_id,name,content,shared FROM task_templates
 WHERE owner_id=$1 OR (shared AND $2) ORDER BY lower(name),id LIMIT 50`,[actor.id,globalAccess(actor)])).rows;
}
export async function saveTaskTemplate(actor:User,input:unknown){
 const value=templateInput.parse(input);
 assert(!value.shared||globalAccess(actor),403,'Общие шаблоны создаёт руководство.');
 const inserted=await pool.query(`INSERT INTO task_templates(id,owner_id,name,content,shared) VALUES($1,$2,$3,$4,$5)
 ON CONFLICT(owner_id,name) DO NOTHING RETURNING id`,[randomUUID(),actor.id,value.name,JSON.stringify(value.content),value.shared]);
 assert(inserted.rowCount,409,'Шаблон с таким названием уже есть.');
 return inserted.rows[0];
}
export async function removeTaskTemplate(actor:User,id:string){
 const result=await pool.query('DELETE FROM task_templates WHERE id=$1 AND owner_id=$2',[id,actor.id]);
 assert(result.rowCount,404,'Свой шаблон не найден.');
}
