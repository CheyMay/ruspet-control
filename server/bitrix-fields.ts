import {parsePrice,taskPrice} from '../shared/pricing.js';
import {taskAcceptanceSetting} from '../shared/actions.js';
import {queueRefresh} from './bitrix-events.js';
import {deadlineHistoryResource} from './deadline-history.js';
import {pool,type Db} from './db.js';
import {assert,canSee} from './domain.js';
import type {User,Task} from '../shared/types.js';
import type {BitrixRequest} from './bitrix-rest.js';
import {bitrixId} from './bitrix-sync.js';
import {bitrixUserIds,excludedBitrixIds,excludedBitrixStaff} from './bitrix-people.js';
export function fieldValue(raw:Record<string,unknown>,code:string):unknown {
 if(Object.hasOwn(raw,code))return raw[code];
 const canonical=code.replaceAll('_','').toLowerCase();
 const keys=Object.keys(raw).filter(k=>k.replaceAll('_','').toLowerCase()===canonical);
 assert(keys.length<=1,409,'Неоднозначное имя поля Битрикс24: '+code);
 return keys.length?raw[keys[0]]:undefined;
}
export function readTaskControl(raw:Record<string,unknown>):boolean|null {
 return bitrixBoolean(fieldValue(raw,'TASK_CONTROL'));
}
export function bitrixBoolean(value:unknown):boolean|null{
 if(value==='Y'||value===true)return true;
 if(value==='N'||value===false)return false;
 return null;
}
export function readResultRequired(raw:Record<string,unknown>):boolean|null{
 const direct=bitrixBoolean(fieldValue(raw,'TASK_REQUIRE_RESULT')??fieldValue(raw,'REQUIRE_RESULT'));
 if(direct!==null)return direct;
 const parameters=fieldValue(raw,'SE_PARAMETER');
 if(!Array.isArray(parameters))return null;
 const item=parameters.find(entry=>entry&&typeof entry==='object'&&String(fieldValue(entry,'CODE'))==='3');
 return item?bitrixBoolean(fieldValue(item,'VALUE')):null;
}
export async function fetchResultRequired(request:BitrixRequest,id:string){
 const result=await request<{tasks?:Record<string,unknown>[]}>('tasks.task.list',{
  filter:{ID:id},select:['ID'],params:{WITH_RESULT_INFO:true}
 });
 assert(result.tasks?.length===1&&bitrixId(fieldValue(result.tasks[0],'ID'))===id,409,'Битрикс24 не подтвердил задачу при чтении требования результата.');
 return readResultRequired(result.tasks[0]);
}
export async function discoverTaskFields(request:BitrixRequest){
 const result=await request<{fields:Record<string,Record<string,unknown>>}>('tasks.task.getFields',{});
 if(!result.fields||typeof result.fields!=='object'||Array.isArray(result.fields))throw Error('Нет описания полей задачи.');
 const rows=Object.entries(result.fields).filter(([code,value])=>/^[A-Z][A-Z0-9_]*$/.test(code)&&value&&typeof value==='object');
 if(!rows.some(([code])=>code==='TITLE'))throw Error('Справочник полей не содержит TITLE.');
 for(const [code,description] of rows)await pool.query('INSERT INTO bitrix_field_catalog(code,description) VALUES($1,$2) ON CONFLICT(code) DO UPDATE SET description=excluded.description,fetched_at=now()',[code,JSON.stringify(description)]);
 return rows.map(([code,description])=>({code,...description}));
}
export async function fullSelection(db:Db=pool){return ['*',...(await db.query("SELECT code FROM bitrix_field_catalog WHERE code LIKE 'UF\\_%' ESCAPE '\\' ORDER BY code")).rows.map(r=>r.code),'UF_CRM_TASK','UF_TASK_WEBDAV_FILES','UF_MAIL_MESSAGE','CHAT_ID','RELATED_TASKS','TASK_CONTROL','AUDITORS','ACCOMPLICES'];}
export async function mapBitrixUser(request:BitrixRequest,userId:string,externalId:string,confirmed:boolean){
 const local=(await pool.query('SELECT id,name,role FROM users WHERE id=$1',[userId])).rows[0];assert(local,404,'Локальный пользователь не найден.');
 assert(bitrixId(externalId),400,'Нужен числовой ID пользователя Битрикс24.');
 assert(!(await excludedBitrixIds([externalId])).size,409,excludedBitrixStaff);
 const remote=await request<Record<string,unknown>[]>('user.get',{FILTER:{ID:externalId},select:['ID','NAME','LAST_NAME','ACTIVE','UF_DEPARTMENT']});
 assert(Array.isArray(remote)&&remote.length===1&&String(remote[0].ID)===externalId,400,'Битрикс24 не подтвердил пользователя.');
 assert(remote[0].ACTIVE===true||remote[0].ACTIVE==='Y',400,'Пользователь Битрикс24 не активен.');
 if(confirmed){
  const existing=(await pool.query('SELECT external_id FROM bitrix_user_links WHERE user_id=$1',[userId])).rows[0];
  assert(!existing||String(existing.external_id)===externalId,409,'У пользователя уже другая привязка. Требуется отдельная сверка.');
  await pool.query('INSERT INTO bitrix_user_links(user_id,external_id) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET verified_at=now()',[userId,externalId]);
 }
 return {confirmed,local,remote:{id:externalId,name:[remote[0].NAME,remote[0].LAST_NAME].filter(Boolean).join(' ')}};
}
export async function taskIntegration(actor:User,id:string,includeFields=true){
 const task=(await pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];assert(task&&canSee(actor,task),404,'Задача недоступна.');
 const link=(await pool.query('SELECT external_id,live_enabled,conflict,checked_at FROM bitrix_task_links WHERE task_id=$1',[id])).rows[0];
 const op=(await pool.query("SELECT event_id,state,error FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled') ORDER BY sequence LIMIT 1",[id])).rows[0];
 if(!link&&!op)return {linked:false,enabled:false,state:'local',fields:[],error:null};
 const cfg=(await pool.query('SELECT enabled,sync_linked_tasks,price_field FROM bitrix_live_config WHERE id=1')).rows[0];
 if(!link)return {linked:false,enabled:cfg.sync_linked_tasks,state:op.state,operationId:op.event_id,paused:!cfg.enabled,fields:[],error:op.error};
 const source=(await pool.query('SELECT raw,snapshot,fetched_at FROM bitrix_task_snapshots WHERE external_id=$1',[link.external_id])).rows[0];
 const enabled=link.live_enabled||cfg.sync_linked_tasks;
 const showFields=includeFields&&(actor.role==='admin'||link.live_enabled&&!link.conflict);
 const catalog=showFields?(await pool.query('SELECT code,description FROM bitrix_field_catalog')).rows:[];
 const raw=source?.raw||{};
 const fields=showFields?Object.entries(raw).map(([code,value])=>{const title=catalog.find(f=>f.code.replaceAll('_','').toLowerCase()===code.replaceAll('_','').toLowerCase())?.description.title;return {code,title:typeof title==='string'?title:code,value}}):[];
 const confirmedAt=(await pool.query("SELECT max(finished_at) AS at FROM bitrix_operations WHERE task_id=$1 AND state='sent'",[id])).rows[0].at;
 const snapshot=source?.snapshot;
 const pairs=snapshot&&includeFields?await pool.query<{id:string;name:string;external_id:string|null}>(
  `SELECT u.id,u.name,l.external_id::text FROM users u LEFT JOIN bitrix_user_links l ON l.user_id=u.id
   WHERE u.id=ANY($1) OR l.external_id::text=ANY($2)`,[[task.creator_id,task.assignee_id],[snapshot?.createdBy,snapshot?.responsibleId].filter(Boolean)]):null;
 const person=(value:string|undefined,external=false)=>value?(pairs?.rows.find(row=>row[external?'external_id':'id']===value)?.name??value):null;
 const linkedIds=pairs?await bitrixUserIds([task.creator_id,task.assignee_id]):null;
 const linkedId=(userId:string)=>linkedIds?.get(userId);
 const statuses:Record<string,string>={active:'В работе',review:'На приёмке',completed:'Завершена',canceled:'Отменена в РУСПЭТ'};
 const bitrixStatus:Record<string,string>={'1':'В работе','2':'В работе','3':'В работе','4':'На приёмке','5':'Завершена','6':'Отложена','7':'В работе'};
 const types=(local:unknown,remote:unknown,field:string,action:string,matched=JSON.stringify(local)===JSON.stringify(remote))=>({field,local,remote,
  matched,checkedAt:source?.fetched_at??null,action});
 const priceValue=cfg.price_field?fieldValue(raw,cfg.price_field):undefined;
 const changes=includeFields&&(actor.role==='admin'||!link.conflict)&&snapshot?[
  types(task.title,snapshot.title,'Название','Обмен в обе стороны'),
  types(task.description,snapshot.description,'Описание','Обмен в обе стороны'),
  types(task.deadline?new Date(task.deadline).toISOString():null,snapshot.deadline,'Крайний срок','В обе стороны по правилам задачи'),
  types(statuses[task.status],bitrixStatus[snapshot.status]??snapshot.status,'Статус','Сверка с правилами приёмки'),
  types(person(task.creator_id),person(snapshot.createdBy,true),'Постановщик','Смена в РУСПЭТ требует сверки',!!snapshot.createdBy&&linkedId(task.creator_id)===snapshot.createdBy),
  types(person(task.assignee_id),person(snapshot.responsibleId,true),'Исполнитель','В обе стороны по привязанным профилям',!!snapshot.responsibleId&&linkedId(task.assignee_id)===snapshot.responsibleId),
  types(taskPrice(task),parsePrice(typeof priceValue==='string'?priceValue.replace(/\|RUB$/i,''):priceValue),'Цена',
   cfg.price_field?'Обмен в обе стороны':'Назначьте поле цены в настройках'),
  types(taskAcceptanceSetting(task),readTaskControl(raw),'Обязательная приёмка','Проверить TASK_CONTROL'),
 ]:[];
 return {linked:true,enabled,changes,confirmedAt,canRefresh:actor.role==='admin',operationId:op?.event_id||null,paused:enabled&&!cfg.enabled,state:op?.state||(enabled?(link.conflict?'blocked':cfg.enabled?'synced':'paused'):'read_only'),error:op?.error||link.conflict||null,checkedAt:link.checked_at,fetchedAt:source?.fetched_at,externalId:String(link.external_id),fields};
}

async function taskReconciliationLink(actor:User,id:string){
 assert(actor.role==='admin',403,'Запуск сверки доступен администратору.');
 const link=(await pool.query<{live_enabled:boolean;external_id:string;pending_deadline:boolean;portal:string;
  state:string|null;error:string|null;conflict:string|null;checked_at:string|null}>(`SELECT l.live_enabled,l.external_id::text,l.conflict,l.checked_at,q.state,q.error,
  EXISTS(SELECT 1 FROM approvals a WHERE a.task_id=t.id AND a.type='deadline' AND a.state='pending' AND a.canceled_at IS NULL) AS pending_deadline,
  coalesce(c.portal,g.portal) AS portal FROM tasks t JOIN bitrix_task_links l ON l.task_id=t.id
  CROSS JOIN bitrix_event_capture c CROSS JOIN bitrix_rest_gate g
  LEFT JOIN bitrix_refresh_queue q ON q.portal=coalesce(c.portal,g.portal) AND q.external_id=l.external_id::text
   AND q.resource=CASE WHEN l.live_enabled THEN 'task' ELSE 'task_inbound' END
  WHERE t.id=$1 AND c.id=1 AND g.id=1`,[id])).rows[0];
 assert(link?.portal,409,'Для задачи нужно подтвердить связь с порталом Битрикс24.');
 return link;
}

export async function taskReconciliationStatus(actor:User,id:string){
 const {state,error,conflict,checked_at}=await taskReconciliationLink(actor,id);
 return {state,error:error??(state==='done'?conflict:null),checkedAt:checked_at};
}

export async function requestTaskReconciliation(actor:User,id:string){
 const link=await taskReconciliationLink(actor,id);
 await queueRefresh(pool,link.portal,link.live_enabled?'task':'task_inbound',link.external_id);
 if(!link.live_enabled&&link.pending_deadline)await queueRefresh(pool,link.portal,deadlineHistoryResource,link.external_id);
 return {queued:true};
}
