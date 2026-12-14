import {z} from 'zod';
import {AppError,assert,canRequest,canSee,globalAccess} from './domain.js';
import {pool,transaction,type Db} from './db.js';
import {crmTeamIds,getCompany} from './okb.js';
import {companyTaskRows} from './task-clients.js';
import {event} from './service.js';
import type {ClientDealRef} from '../shared/client-deals.js';
import type {Task,User} from '../shared/types.js';

const fields='id,company_id AS "companyId",name,archived_at AS "archivedAt",note,revision';
type Deal=ClientDealRef&{note:string;revision:number};
export const newClientDeal=z.object({name:z.string().trim().min(1).max(120),note:z.string().trim().max(2000).default('')});
export const clientDealChange=newClientDeal.extend({revision:z.number().int().positive(),archived:z.boolean()});
export const clientDealTasks=z.object({action:z.enum(['add','remove']),ids:z.array(z.string().trim().min(1).max(100)).min(1).max(30)});

export async function mayManageClientDeals(actor:User,company:{manager_id:string|null}){
 if(globalAccess(actor)||company.manager_id===actor.id)return true;
 return actor.role==='branch_manager'&&!!company.manager_id&&(await crmTeamIds(actor)).includes(company.manager_id);
}
async function companyForWrite(actor:User,id:string){
 const company=await getCompany(actor,id);
 assert(await mayManageClientDeals(actor,company),403,'Сделками управляет ответственный за клиента или руководитель.');
 return company;
}
export async function listClientDeals(db:Db,companyId:string){
 return (await db.query<Deal>(`SELECT ${fields} FROM client_deals WHERE company_id=$1
  ORDER BY (archived_at IS NOT NULL),lower(name),id`,[companyId])).rows;
}
export async function createClientDeal(actor:User,companyId:string,input:z.infer<typeof newClientDeal>){
 await companyForWrite(actor,companyId);
 return transaction(async db=>(await db.query<Deal>(`INSERT INTO client_deals(company_id,name,note,created_by) VALUES($1,$2,$3,$4)
  RETURNING ${fields}`,[companyId,input.name,input.note,actor.id])).rows[0]);
}
export async function changeClientDeal(actor:User,companyId:string,id:string,input:z.infer<typeof clientDealChange>){
 await companyForWrite(actor,companyId);
 const {rows:[deal]}=await pool.query<Deal>(`UPDATE client_deals SET name=$4,note=$5,revision=revision+1,
  archived_at=CASE WHEN $6 THEN coalesce(archived_at,clock_timestamp()) ELSE NULL END
  WHERE id=$1 AND company_id=$2 AND revision=$3 RETURNING ${fields}`,[id,companyId,input.revision,input.name,input.note,input.archived]);
 assert(deal,409,'Сделка изменилась или недоступна. Обновите карточку клиента.');
 return deal;
}
export async function dealForNewTask(actor:User,id:string,companyId:string|null|undefined,db:Db){
 const {rows:[deal]}=await db.query<Deal>(`SELECT ${fields} FROM client_deals WHERE id=$1 FOR SHARE`,[id]);
 assert(deal,404,'Сделка недоступна.');
 await companyForWrite(actor,deal.companyId);
 assert(!deal.archivedAt,409,'Сделка в архиве. Сначала восстановите её.');
 assert(companyId==null||companyId===deal.companyId,400,'Сделка относится к другому клиенту.');
 return deal;
}
export async function retainedClientDeal(db:Db,id:string|null|undefined,companyId:string|null){
 if(!id)return null;
 return (await db.query<{id:string}>('SELECT id FROM client_deals WHERE id=$1 AND company_id=$2',[id,companyId])).rows[0]?.id??null;
}
export async function taskClientDeal(actor:User,task:Task,db:Db):Promise<ClientDealRef|null>{
 if(!task.client_deal_id)return null;
 const {rows:[deal]}=await db.query<Deal>(`SELECT ${fields} FROM client_deals WHERE id=$1`,[task.client_deal_id]);
 if(!deal||task.company_id!==deal.companyId&&!task.client_refs?.some(client=>client.id===deal.companyId))return null;
 try{await getCompany(actor,deal.companyId);}
 catch(error){
  if(error instanceof AppError&&error.status!==404&&error.status!==503)throw error;
  return null;
 }
 return {id:deal.id,companyId:deal.companyId,name:deal.name,archivedAt:deal.archivedAt};
}
export async function setClientDealTasks(actor:User,companyId:string,id:string,input:z.infer<typeof clientDealTasks>){
 await companyForWrite(actor,companyId);
 const ids=[...new Set(input.ids)].sort();
 return transaction(async db=>{
  const locked=(await db.query<Task>('SELECT * FROM tasks WHERE id=ANY($1) ORDER BY id FOR UPDATE',[ids])).rows;
  assert(locked.length===ids.length&&locked.every(task=>canSee(actor,task)&&canRequest(actor,task)),404,'Одна из задач недоступна для изменения.');
  const {rows:[deal]}=await db.query<Deal>(`SELECT ${fields} FROM client_deals WHERE id=$1 AND company_id=$2 FOR SHARE`,[id,companyId]);
  assert(deal,404,'Сделка недоступна.');
  assert(!deal.archivedAt,409,'Сделка в архиве. Сначала восстановите её.');
  const matching=new Set((await companyTaskRows(companyId,db,ids)).map(task=>task.id));
  assert(locked.every(task=>matching.has(task.id)),409,'Одна из задач относится к другому клиенту.');
  const others=new Map<string,string[]>();
  if(input.action==='add'){
   for(const task of locked){
    if(task.client_deal_id&&task.client_deal_id!==id){
     const rows=others.get(task.client_deal_id)??[];
     others.set(task.client_deal_id,[...rows,task.id]);
    }
   }
   for(const [other,taskIds] of others){
    const row=(await db.query<Pick<Deal,'companyId'>>('SELECT company_id AS "companyId" FROM client_deals WHERE id=$1',[other])).rows[0];
    const valid=row&&await companyTaskRows(row.companyId,db,taskIds);
    assert(!valid?.length,409,'Одна из задач уже находится в другой сделке. Сначала уберите её оттуда.');
   }
  }else{
   assert(locked.every(task=>!task.client_deal_id||task.client_deal_id===id),409,'Одна из задач уже находится в другой сделке.');
  }
  const next=input.action==='add'?id:null;
  const changed=locked.filter(task=>(task.client_deal_id??null)!==next);
  if(changed.length){
   await db.query('UPDATE tasks SET client_deal_id=$2 WHERE id=ANY($1)',[changed.map(task=>task.id),next]);
   for(const task of changed)await event(db,task.id,actor.id,'client_deal_changed',
    next?'Задача добавлена в сделку':'Задача убрана из сделки',{companyId,previousDealId:task.client_deal_id??null,dealId:next});
  }
  return {count:changed.length};
 });
}
