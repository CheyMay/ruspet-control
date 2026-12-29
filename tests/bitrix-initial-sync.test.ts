import {before,after,beforeEach,afterEach,mock,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile,writeFile,mkdtemp,rm,stat} from 'node:fs/promises';
import fsPromises from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import pg from 'pg';
import type {Server} from 'node:http';
import type {User} from '../shared/types.js';
import type {BitrixRequest,BitrixMethod} from '../server/bitrix-rest.js';
import {discussionMessages} from '../shared/task-discussion.js';
const database='ruspet_initial_'+randomBytes(5).toString('hex'),portal='fixture.bitrix24.ru';
const previous={...process.env};let connection:pg.Client,directory:string,server:Server,base:string,admin:User,employee:User;
let okb:typeof import('../server/okb.js');
let db:typeof import('../server/db.js'),archive:typeof import('../server/bitrix-archive.js'),events:typeof import('../server/bitrix-events.js'),refresh:typeof import('../server/bitrix-refresh.js');
const cookies=new Map<string,string>(),calls:{method:BitrixMethod;params:any}[]=[];
const task=(id:string)=>({id,title:'ТЕСТ* Полная задача '+id,description:'Только вымышленная фикстура',deadline:null,status:'5',responsibleId:'202',createdBy:'201',chatId:id,ufCrmTask:['CO_1'],ufTaskWebdavFiles:['90'],ufNested:{items:['Не терять пользовательские данные']},accomplices:['203'],auditors:['204']});
let companyMissing=false;
let failMethod:BitrixMethod|null=null,inject:((method:BitrixMethod)=>Promise<void>)|null=null,missingTask=false,forbiddenTask=false;
const request:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any):Promise<T>=>{
 calls.push({method,params});if(inject)await inject(method);
 if(failMethod===method){failMethod=null;throw new (await import('../server/bitrix-rest.js')).BitrixError('QUERY_LIMIT_EXCEEDED','rejected','QUERY_LIMIT_EXCEEDED');}
 if(method==='tasks.task.getFields')return {fields:{ID:{},TITLE:{},UF_NESTED:{}}} as T;
 if(method.endsWith('.fields'))return {ID:{},TITLE:{},PHONE:{isMultiple:true},UF_MULTI:{isMultiple:true}} as T;
 if(method==='user.get')return Array.from({length:52},(_,i)=>({ID:String(i+1),NAME:'Фикстура',LAST_NAME:String(i+1),UF_DEPARTMENT:['1']})).filter(r=>BigInt(r.ID)>BigInt(params.FILTER?.['>ID']||'0')).slice(0,50) as T;
 if(method==='department.get')return [{ID:'1',NAME:'Тестовый отдел',UF_HEAD:'1'}] as T;
 if(method==='sonet_group.get')return (params.FILTER?.['>ID']==='0'?[{ID:'1',NAME:'Тестовый проект'}]:[]) as T;
 if(method==='tasks.task.list')return {tasks:['8001','8002'].filter(id=>BigInt(id)>BigInt(params.filter['>ID'])).map(task)} as T;
 if(method==='tasks.task.get'){
  if(missingTask)throw new (await import('../server/bitrix-rest.js')).BitrixError('ERROR_TASK_NOT_FOUND','rejected','ERROR_TASK_NOT_FOUND');
  if(forbiddenTask)throw new (await import('../server/bitrix-rest.js')).BitrixError('ACCESS_DENIED','rejected','ACCESS_DENIED');
  return {task:task(String(params.taskId))} as T;
 }
 if(method==='crm.company.get'){if(companyMissing)throw new(await import('../server/bitrix-rest.js')).BitrixError('NOT_FOUND','rejected','NOT_FOUND');return {ID:String(params.id),TITLE:'Обновлённая тестовая компания',ASSIGNED_BY_ID:'203'} as T;}
 if(/^crm\.(company|contact|deal|lead)\.list$/.test(method))return (params.filter['>ID']==='0'?[{ID:'1',TITLE:'Тестовая компания',NAME:'Контакт',ASSIGNED_BY_ID:'202',PHONE:[{VALUE:'fixture'}],UF_MULTI:['one','two']}]:[]) as T;
 if(method==='crm.status.list'||method==='crm.requisite.list'||method==='crm.requisite.bankdetail.list'||method==='crm.address.list')return [] as T;
 if(method==='crm.type.list')return {types:params.filter['>id']==='0'?[{id:'1',entityTypeId:'180',title:'Тестовый процесс'}]:[]} as T;
 if(method==='crm.item.fields')return {fields:{id:{},ufCrmFixture:{}}} as T;
 if(method==='crm.item.list'){assert.deepEqual(params.select,['*']);assert.equal(params.useOriginalUfNames,'Y');return {items:params.filter['>id']==='0'?[{id:'7',ufCrmFixture:'Значение'}]:[]} as T;}
 if(method==='tasks.task.history.list')return {list:[{createdDate:'2026-11-01T12:00:00Z',field:'DEADLINE',value:{from:null,to:'2026-11-10'}}]} as T;
 if(method==='tasks.task.result.list')return [{id:1,text:'Принятый результат',fileInfo:[]}] as T;
 if(method==='task.checklistitem.getlist')return [{ID:'1',TITLE:'Шаг',IS_COMPLETE:'Y'}] as T;
 if(method==='task.elapseditem.getlist'){assert(Array.isArray(params));return [{ID:'1',SECONDS:120,COMMENT_TEXT:'Тестовый учёт'}] as T;}
 if(method==='im.dialog.messages.get'){
  const before=Number(params.LAST_ID||102),messages=Array.from({length:101},(_,i)=>({id:i+1,text:'Сообщение '+(i+1),author_id:202,date:'2026-11-01T10:00:00Z'})).filter(r=>r.id<before).slice(-51);
  return {messages,users:[{id:202,name:'Фикстура'}],files:[]} as T;
 }
 if(['crm.deal.productrows.get','crm.lead.productrows.get'].includes(method))return [{ID:'1',PRODUCT_NAME:'Тестовый товар',PRICE:100,QUANTITY:1}] as T;
 if(method==='sonet_group.user.get')return [{USER_ID:'202',ROLE:'K'}] as T;
 if(['crm.company.contact.items.get','crm.deal.contact.items.get','crm.lead.contact.items.get'].includes(method))return [{CONTACT_ID:'1',IS_PRIMARY:'Y'}] as T;
 if(method==='crm.timeline.comment.list')return [{ID:'1',COMMENT:'Комментарий CRM',ENTITY_ID:'1'}] as T;
 if(method==='crm.activity.list')return (params.filter['>ID']==='0'?[{ID:'1',SUBJECT:'Тестовое дело',OWNER_ID:'1'}]:[]) as T;
 if(method==='disk.attachedObject.get')return {ID:'90',OBJECT_ID:'91',SIZE:'3'} as T;
 if(method==='disk.file.get')return {ID:'91',SIZE:'3',DOWNLOAD_URL:'https://fixture.bitrix24.ru/file-download'} as T;
 throw Error('Unexpected fixture method '+method);
},{portal,mode:'webhook' as const});
async function configureCapture(){await db.pool.query("UPDATE bitrix_event_capture SET enabled=true,portal=$1,member_id='fixture-member',verified_at=now(),started_at=now(),mode='offline' WHERE id=1",[portal]);}

test('outgoing webhook refreshes exported tasks one way and preserves concurrent local edits',async()=>{
 const inbound=await import('../server/bitrix-inbound.js');
 const id='8001',member='f'.repeat(32);
 const baseline={id,title:'Старая задача',description:'Из выгрузки',deadline:null,status:'active',
  assignee_id:employee.id,creator_id:admin.id,created_at:'2026-11-01T10:00:00.000Z'};
 const send=async(auth:Record<string,string>,taskId=id,ts='1793872800')=>api(admin,'/bitrix/events',{
  event:'ONTASKUPDATE',data:{FIELDS_AFTER:{ID:taskId}},ts,auth});
 const auth={domain:portal,member_id:member,application_token:'fixture-event-token-only'};
 const methods:BitrixMethod[]=[];
 let reassigned=false;
 let responsibleId='202';
 let visible=true,listStatus='5';
 let revisedDeadline:string|null=null;
 const inboundRequest:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any):Promise<T>=>{
  methods.push(method);
  if(method==='user.get')return [{ID:'202',NAME:employee.name},{ID:'201',NAME:admin.name}] as T;
  if(method==='im.dialog.messages.get')return {messages:[{id:1234,date:baseline.created_at,text:'Обсуждение переназначенной задачи'}],users:[]} as T;
  if(method==='tasks.task.list'){
   if(params.filter.ID?.includes('9007'))return {tasks:[{...task('9007'),status:'2',createdDate:baseline.created_at}]} as T;
   if(params.filter.ID)return {tasks:visible?[{id,changedDate:baseline.created_at,deadline:revisedDeadline,responsibleId,createdBy:'201',status:listStatus}]:[]} as T;
   if(params.filter['>=CHANGED_DATE']){
    assert.equal(params.filter['>=CHANGED_DATE'],'2026-11-02T00:00:00Z');
    return {tasks:[{id:'9006',responsibleId:'202',createdDate:baseline.created_at,changedDate:'2026-11-03T10:00:00Z'}]} as T;
   }
   return {tasks:[{id:'9002',responsibleId:'202',createdDate:baseline.created_at}]} as T;
  }
  assert.equal(method,'tasks.task.get');
  return {task:{...task(params.taskId),responsibleId:params.taskId===id?responsibleId:params.taskId==='9004'&&!reassigned?'999999':'202',
   title:'Актуальная задача',description:'Из Битрикс24',createdDate:baseline.created_at,changedDate:baseline.created_at,deadline:revisedDeadline}} as T;
 },{portal,mode:'webhook' as const});
 process.env.BITRIX_INBOUND_TASKS='true';
 try{
  await db.pool.query("UPDATE bitrix_event_capture SET enabled=true,portal=$1,member_id=NULL,mode='online' WHERE id=1",[portal]);
  await db.pool.query(`INSERT INTO tasks(id,title,description,branch_id,assignee_id,creator_id,deadline,status,priority,code,created_at,source_fields)
   VALUES($1,$2,$3,$4,$5,$6,NULL,'active','normal','ТЕСТ',$7,jsonb_build_object('ID',$1::text))`,
   [id,baseline.title,'Локальная правка',employee.branch_id,employee.id,admin.id,baseline.created_at]);
  await db.pool.query('INSERT INTO mock_provider_tasks(id,snapshot,revision) SELECT id,to_jsonb(tasks),version FROM tasks WHERE id=$1',[id]);
  await db.pool.query("INSERT INTO task_events(id,task_id,kind,message,data) VALUES($1,$2,'imported','Из выгрузки',$3)",[randomUUID(),id,JSON.stringify({initialSnapshot:baseline})]);
  await db.pool.query(`INSERT INTO staff_directory(id,source_key,name,name_key,organisation,department,emails,phones,bitrix_id,user_id)
   SELECT $1,$2,name,name,'Фикстура','Фикстура','{}','{}','202',id FROM users WHERE id=$3`,[randomUUID(),'fixture-inbound',employee.id]);
  await db.pool.query("INSERT INTO bitrix_user_links(user_id,external_id) VALUES($1,201)",[admin.id]);
  assert.equal((await send({...auth,application_token:'wrong'})).status,403);
  assert.equal((await db.pool.query('SELECT member_id FROM bitrix_event_capture WHERE id=1')).rows[0].member_id,null);
  assert.equal((await send(auth)).body.accepted,true);
  assert.equal((await send(auth)).body.accepted,false);
  assert.equal((await send({...auth,member_id:'a'.repeat(32)})).status,403);
  assert.equal((await send(auth,'9001')).body.ignored,true);
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,id);
  const result=(await db.pool.query("SELECT title,description,status,version,transfer_count FROM tasks WHERE id=$1",[id])).rows[0];
  assert.deepEqual(result,{title:'Актуальная задача',description:'Локальная правка',status:'completed',version:2,transfer_count:0});
  const link=(await db.pool.query('SELECT live_enabled,conflict FROM bitrix_task_links WHERE task_id=$1',[id])).rows[0];
  assert.equal(link.live_enabled,false);
  assert.match(link.conflict,/description/);
  assert.deepEqual(methods,['tasks.task.get','user.get']);
  assert.equal((await db.pool.query('SELECT count(*)::int AS n FROM bitrix_operations')).rows[0].n,0);
  assert.equal(await inbound.tickInboundTasks(inboundRequest),null);
  process.env.BITRIX_INBOUND_AUTHORITATIVE='true';
  await db.pool.query('UPDATE tasks SET price=12345 WHERE id=$1',[id]);
  await db.pool.query('UPDATE mock_provider_tasks SET snapshot=jsonb_set(snapshot,\'{price}\',\'12345\') WHERE id=$1',[id]);
  await inbound.enqueueInboundSnapshot(portal,id);
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,id);
  const authoritative=(await db.pool.query('SELECT description,price,version FROM tasks WHERE id=$1',[id])).rows[0];
  assert.equal(authoritative.description,'Из Битрикс24');
  assert.equal(Number(authoritative.price),12345);
  assert.equal(authoritative.version,3);
  assert.equal((await db.pool.query('SELECT conflict FROM bitrix_task_links WHERE task_id=$1',[id])).rows[0].conflict,null);
  await inbound.enqueueInboundSnapshot(portal,id);
  await inbound.tickInboundTasks(inboundRequest);
  assert.equal((await db.pool.query('SELECT version FROM tasks WHERE id=$1',[id])).rows[0].version,3);
  assert.deepEqual(await inbound.reconcileInboundTasks(inboundRequest),{tracked:1,queued:0});
  revisedDeadline='2026-11-18T15:00:00.000Z';
  assert.deepEqual(await inbound.reconcileInboundTasks(inboundRequest),{tracked:1,queued:1});
  assert.equal((await inbound.tickInboundTasks(inboundRequest,id))?.id,id);
  assert.equal((await db.pool.query('SELECT deadline FROM tasks WHERE id=$1',[id])).rows[0].deadline,revisedDeadline);
  responsibleId='201';
  assert.deepEqual(await inbound.reconcileInboundTasks(inboundRequest),{tracked:1,queued:1});
  await inbound.tickInboundTasks(inboundRequest,id);
  assert.equal((await db.pool.query('SELECT assignee_id FROM tasks WHERE id=$1',[id])).rows[0].assignee_id,admin.id);
  assert.deepEqual(await inbound.reconcileInboundTasks(inboundRequest),{tracked:1,queued:0});
  responsibleId='202';
  assert.deepEqual(await inbound.reconcileInboundTasks(inboundRequest),{tracked:1,queued:1});
  await inbound.tickInboundTasks(inboundRequest,id);
  assert.equal((await db.pool.query('SELECT assignee_id FROM tasks WHERE id=$1',[id])).rows[0].assignee_id,employee.id);
  const statusPath='/tasks/'+id+'/integration/refresh';
  assert.equal((await api(employee,statusPath)).status,403);
  responsibleId='999999';
  assert.equal((await api(admin,statusPath,{})).status,202);
  const {checkedAt:pendingAt,...pendingStatus}=(await api(admin,statusPath)).body;
  assert(Number.isFinite(Date.parse(pendingAt)));
  assert.deepEqual(pendingStatus,{state:'pending',error:null});
  await inbound.tickInboundTasks(inboundRequest,id);
  const blocked=(await api(admin,statusPath)).body;
  assert.equal(blocked.state,'blocked');
  assert.match(blocked.error,/#999999/);
  const queueInfo=async()=>(await db.pool.query("SELECT generation,state,updated_at FROM bitrix_refresh_queue WHERE portal=$1 AND resource='task_inbound' AND external_id=$2",[portal,id])).rows[0];
  const beforeRecheck=await queueInfo();
  assert.deepEqual(await inbound.reconcileInboundTasks(inboundRequest),{tracked:1,queued:0});
  assert.deepEqual(await queueInfo(),beforeRecheck);
  await db.pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id,state,error)
   VALUES($1,'task_inbound_comments',$2,'failed','Тестовая ошибка комментариев')`,[portal,id]);
  const failureReport=(await api(admin,'/pilot/monitoring/exchange?queue=inboundErrors')).body.failures;
  assert.equal(failureReport.operations,2);
  assert.equal(failureReport.tasks,1);
  assert(failureReport.reasons.some((reason:{error:string})=>reason.error===blocked.error));
  await db.pool.query("DELETE FROM bitrix_refresh_queue WHERE portal=$1 AND resource='task_inbound_comments' AND external_id=$2",[portal,id]);
  responsibleId='202';
  // Even if the task matches its old snapshot again, the blocker is gone.
  assert.deepEqual(await inbound.reconcileInboundTasks(inboundRequest),{tracked:1,queued:1});
  assert.equal((await api(admin,statusPath,{})).status,202);
  await inbound.tickInboundTasks(inboundRequest,id);
  const {checkedAt:doneAt,...doneStatus}=(await api(admin,statusPath)).body;
  assert(Number.isFinite(Date.parse(doneAt)));
  assert.deepEqual(doneStatus,{state:'done',error:null});
  const {bitrixTaskNotVisible}=await import('../server/bitrix-rest.js');
  const block=async(reason:string)=>db.pool.query(`UPDATE bitrix_refresh_queue SET state='blocked',error=$3,
   generation=generation+1,updated_at=now() WHERE portal=$1 AND resource='task_inbound' AND external_id=$2`,[portal,id,reason]);
  await block(bitrixTaskNotVisible);
  visible=false;
  assert.equal((await inbound.reconcileInboundTasks(inboundRequest)).queued,0);
  visible=true;
  assert.equal((await inbound.reconcileInboundTasks(inboundRequest)).queued,1);
  await inbound.tickInboundTasks(inboundRequest,id);
  await block('Статус задачи Битрикс24 требует отдельного сопоставления.');
  listStatus='7';
  assert.equal((await inbound.reconcileInboundTasks(inboundRequest)).queued,0);
  await db.pool.query("UPDATE bitrix_refresh_queue SET updated_at=now()-interval '25 hours' WHERE portal=$1 AND external_id=$2",[portal,id]);
  assert.equal((await inbound.reconcileInboundTasks(inboundRequest)).queued,1);
  await block('Статус задачи Битрикс24 требует отдельного сопоставления.');
  listStatus='5';
  assert.equal((await inbound.reconcileInboundTasks(inboundRequest)).queued,1);
  await inbound.tickInboundTasks(inboundRequest,id);
  const stopped=new AbortController();
  stopped.abort();
  const callsBeforeStop=methods.length;
  await assert.rejects(inbound.reconcileInboundTasks(inboundRequest,undefined,stopped.signal),{name:'AbortError'});
  assert.equal(methods.length,callsBeforeStop);
  process.env.BITRIX_INBOUND_NEW_TASKS='true';
  assert.deepEqual(await inbound.discoverInboundTasks(inboundRequest,'2026-11-01T00:00:00Z'),{owners:2,queued:1});
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9002');
  assert.equal((await db.pool.query("SELECT assignee_id FROM tasks WHERE id='9002'")).rows[0].assignee_id,employee.id);
  const add={event:'ONTASKADD',data:{FIELDS_AFTER:{ID:'9003'}},ts:'1793872801',auth};
  assert.equal((await api(admin,'/bitrix/events',add)).body.accepted,true);
  assert.equal((await api(admin,'/bitrix/events',add)).body.accepted,false);
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9003');
  assert.equal((await db.pool.query("SELECT count(*)::int n FROM tasks WHERE id IN ('9002','9003')")).rows[0].n,2);
  assert.equal((await api(admin,'/bitrix/events',{...add,data:{FIELDS_AFTER:{ID:'9004'}},ts:'1793872802'})).body.accepted,true);
  const discussion={event:'ONTASKCOMMENTADD',data:{FIELDS_AFTER:{TASK_ID:'9004',MESSAGE_ID:'1234'}},ts:'1793872803',auth};
  assert.equal((await api(admin,'/bitrix/events',discussion)).body.accepted,true);
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9004');
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9004');
  assert.deepEqual((await db.pool.query("SELECT DISTINCT state FROM bitrix_refresh_queue WHERE external_id='9004'")).rows,[{state:'ignored'}]);
  assert.equal((await db.pool.query("SELECT count(*)::int n FROM tasks WHERE id='9004'")).rows[0].n,0);
  reassigned=true;
  assert.equal((await send(auth,'9004','1793872804')).body.accepted,true);
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9004');
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9004');
  assert.equal((await db.pool.query("SELECT assignee_id FROM tasks WHERE id='9004'")).rows[0].assignee_id,employee.id);
  assert.equal((await db.pool.query("SELECT count(*)::int n FROM bitrix_task_activity WHERE task_id='9004' AND kind='comment'")).rows[0].n,1);
  assert.equal((await api(admin,'/bitrix/events',{...discussion,data:{FIELDS_AFTER:{TASK_ID:'9005',MESSAGE_ID:'1235'}}})).body.accepted,true);
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9005');
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9005');
  assert.equal((await db.pool.query("SELECT count(*)::int n FROM tasks WHERE id='9005'")).rows[0].n,1);
  assert.deepEqual(await inbound.discoverInboundTasks(inboundRequest,'2026-11-02T00:00:00Z',undefined,'changed'),{owners:2,queued:1});
  assert.equal((await inbound.tickInboundTasks(inboundRequest))?.id,'9006');
  assert.deepEqual(await inbound.backfillInboundTasks(inboundRequest,['9007']),{
   restored:1,alreadyPresent:0,ignored:0,inaccessible:[],failed:[]
  });
  assert.deepEqual(await inbound.backfillInboundTasks(inboundRequest,['9007']),{
   restored:0,alreadyPresent:1,ignored:0,inaccessible:[],failed:[]
  });
  assert.equal((await db.pool.query("SELECT status FROM tasks WHERE id='9007'")).rows[0].status,'active');
  assert.equal((await db.pool.query("SELECT count(*)::int n FROM outbox WHERE task_id='9007'")).rows[0].n,0);
  await db.pool.query(`INSERT INTO bitrix_task_activity(task_id,kind,external_id,occurred_at,author,body)
   VALUES($1,'comment','708',now(),'Сотрудник Битрикса','[B]Текст обсуждения[/B]'),
         ($1,'history','709',now(),'Сотрудник Битрикса','Служебная запись')`,[id]);
  assert.equal((await api(employee,'/tasks/2403/discussion')).status,404);
  for(let attempt=0;attempt<2;attempt++){
   const discussion=await api(employee,'/tasks/'+id+'/discussion');
   assert.equal(discussion.status,200);
   assert.equal(discussion.body.state,'pending');
   assert.deepEqual(discussion.body.messages.map((message:{body:string})=>message.body),['[B]Текст обсуждения[/B]']);
  }
  const sync=(await db.pool.query("SELECT generation::text,state FROM bitrix_refresh_queue WHERE external_id=$1 AND resource='task_inbound_comments'",[id])).rows;
  assert.deepEqual(sync,[{generation:'1',state:'pending'}]);
  await db.pool.query(`UPDATE bitrix_refresh_queue SET state='done',done_generation=generation,updated_at=now()-interval '6 minutes'
   WHERE external_id=$1 AND resource='task_inbound_comments'`,[id]);
  assert.equal((await api(employee,'/tasks/'+id+'/discussion')).body.state,'pending');
  assert.deepEqual((await db.pool.query("SELECT generation::text,state FROM bitrix_refresh_queue WHERE external_id=$1 AND resource='task_inbound_comments'",[id])).rows,
   [{generation:'2',state:'pending'}]);
  assert.equal((await api(employee,'/tasks/'+id)).body.bitrixCommentCount,1);
 }finally{
  delete process.env.BITRIX_INBOUND_TASKS;
  delete process.env.BITRIX_INBOUND_AUTHORITATIVE;
  delete process.env.BITRIX_INBOUND_NEW_TASKS;
  await db.pool.query('DELETE FROM bitrix_task_activity WHERE task_id=ANY($1)',[[id,'9004','9005']]);
  await db.pool.query("DELETE FROM bitrix_task_links WHERE task_id=ANY($1)",[[id,'9002','9003','9004','9005','9006','9007']]);
  await db.pool.query('DELETE FROM bitrix_user_links WHERE user_id=ANY($1)',[[admin.id,employee.id]]);
  await db.pool.query("DELETE FROM staff_directory WHERE source_key='fixture-inbound'");
 }
});
async function runFull(capture=false){
 if(capture)await configureCapture();const made=await archive.startInitialArchive(admin,portal,false);
 for(let i=0;i<20;i++){const result=await archive.tickInitialArchive(request,made.id,100);if(result.state==='captured')break;}
 return made.id;
}
async function api(actor:User,path:string,body?:unknown){const response=await fetch(base+'/api'+path,{method:body?'POST':'GET',headers:{Cookie:cookies.get(actor.id)||'','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:response.status,body:await response.json() as any};}
before(async()=>{
 directory=await mkdtemp(join(tmpdir(),'ruspet-initial-'));process.env.BITRIX_PORTAL=portal;process.env.DEMO_AUTH='true';process.env.BITRIX_EVENT_TOKEN_FILE=join(directory,'event-token');await writeFile(process.env.BITRIX_EVENT_TOKEN_FILE,'fixture-event-token-only',{mode:0o600});
 const current=process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url;connection=new pg.Client({connectionString:current});await connection.connect();await connection.query('CREATE DATABASE '+database);await connection.query('CREATE DATABASE '+database+'_okb');const okbUrl=new URL(current);okbUrl.pathname='/'+database+'_okb';process.env.OKB_DATABASE_URL=okbUrl.toString();const url=new URL(current);url.pathname='/'+database;process.env.DATABASE_URL=url.toString();
 db=await import('../server/db.js');await (await import('../scripts/migrate.js')).migrate();const seed=await import('../scripts/seed.js');await seed.seed();admin=seed.demoUsers.find(u=>u.id==='admin')!;employee=seed.demoUsers.find(u=>u.id==='anna')!;
 okb=await import('../server/okb.js');await okb.migrateOkb();archive=await import('../server/bitrix-archive.js');events=await import('../server/bitrix-events.js');refresh=await import('../server/bitrix-refresh.js');
 server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base='http://127.0.0.1:'+(server.address() as {port:number}).port;
 for(const actor of [admin,employee]){const response=await fetch(base+'/api/demo/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:actor.id})});cookies.set(actor.id,response.headers.get('set-cookie')!.split(';')[0]);}
});
// Windows does not expose POSIX permission bits. Only emulate them inside this suite's temporary directory.
if(process.platform==='win32'){
 const nativeStat=fsPromises.stat;
 let restore:()=>void;
 beforeEach(()=>{
  const fixtureStat=mock.method(fsPromises,'stat',async(path:string)=>{
   const result=await nativeStat(path);
   if(typeof path==='string'&&path.startsWith(directory+sep))result.mode&=~0o077;
   return result;
  });
  restore=()=>fixtureStat.mock.restore();
  syncBuiltinESMExports();
 });
 afterEach(()=>{restore();syncBuiltinESMExports();});
}
beforeEach(async()=>{
 await db.pool.query('TRUNCATE bitrix_archive_runs CASCADE');await db.pool.query('TRUNCATE bitrix_event_inbox,bitrix_refresh_queue,bitrix_offline_batches,bitrix_method_budget,bitrix_archive_blobs');await db.pool.query("UPDATE bitrix_event_capture SET enabled=false,verified_at=NULL,started_at=NULL,project_companies=false WHERE id=1");await db.pool.query("UPDATE bitrix_rest_gate SET portal=$1,next_at='epoch' WHERE id=1",[portal]);calls.length=0;failMethod=null;inject=null;missingTask=false;forbiddenTask=false;companyMissing=false;
});
after(async()=>{
 if(server)await new Promise<void>(r=>server.close(()=>r()));await okb?.closeOkb();await db?.pool.end();if(connection){await connection.query('DROP DATABASE IF EXISTS '+database);await connection.query('DROP DATABASE IF EXISTS '+database+'_okb');await connection.end();}if(directory)await rm(directory,{recursive:true,force:true});for(const key of ['BITRIX_PORTAL','DEMO_AUTH','BITRIX_EVENT_TOKEN_FILE','BITRIX_WEBHOOK_FILE','BITRIX_TRANSPORT','BITRIX_OAUTH_FILE','OKB_DATABASE_URL'])if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];
});

test('linked task results are queued once, shown privately with their text, and replace pinned copies',async()=>{
 const inbound=await import('../server/bitrix-inbound.js'),bot=await import('../server/bot.js');
 const {id}=(await db.pool.query('SELECT id FROM tasks WHERE assignee_id=$1 ORDER BY id LIMIT 1',[employee.id])).rows[0];
 const externalId='8109',resultId='33';
 const previousPortal=process.env.BITRIX_PORTAL,previousInbound=process.env.BITRIX_INBOUND_TASKS;
 delete process.env.BITRIX_PORTAL;delete process.env.BITRIX_INBOUND_TASKS;
 let calls=0,removed=false;
 const rest:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any):Promise<T>=>{
  calls++;
  assert.equal(method,'tasks.task.result.list');
  assert.equal(params.taskId,externalId);
  assert.deepEqual(params.params,{WITH_USER_INFO:'Y',WITH_FILE_INFO:'Y'});
  return (removed?[]:[{id:resultId,taskId:externalId,commentId:708,createdBy:202,createdAt:'2026-11-16T13:10:00+03:00',text:'[B]Клиент проверил сводку[/B]',files:[11],
   userInfo:{'202':{formattedName:employee.name}},fileInfo:{'11':{name:'Сводка.xlsx',DOWNLOAD_URL:'https://fixture.bitrix24.ru/file?auth=fixture-secret'}}}]) as T;
 },{portal,mode:'webhook' as const});
 try{
  await db.pool.query("UPDATE bitrix_event_capture SET enabled=true,portal=$1,mode='online' WHERE id=1",[portal]);
  await db.pool.query("INSERT INTO bitrix_task_snapshots(external_id,snapshot) VALUES($1,'{}')",[externalId]);
  await db.pool.query("INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version,live_enabled) VALUES($1,$2,'{}',1,true)",[id,externalId]);
  await db.pool.query(`INSERT INTO bitrix_task_activity(task_id,kind,external_id,occurred_at,author,body) VALUES
   ($1,'comment','706','2026-11-16T10:00Z','Автор','Старое сообщение'),
   ($1,'comment','708','2026-11-16T10:10Z','Автор','Копия закреплённого комментария'),
   ($1,'comment','710','2026-11-16T10:20Z','Автор','Новое сообщение')`,[id]);
  assert.equal((await api(employee,'/tasks/2403/results')).status,404);
  const opened=await Promise.all([api(employee,'/tasks/'+id+'/results'),api(employee,'/tasks/'+id+'/discussion')]);
  assert.equal(opened[0].body.state,'pending');
  assert.equal(opened[1].body.results.state,'pending');
  assert.deepEqual((await db.pool.query("SELECT generation::text FROM bitrix_refresh_queue WHERE resource='task_inbound_results'")).rows,[{generation:'1'}]);
  assert.equal((await inbound.tickInboundTasks(rest,externalId))?.resource,'task_inbound_results');
  const loaded=await api(employee,'/tasks/'+id+'/results');
  assert.equal(loaded.body.state,'ready');
  assert.deepEqual(loaded.body.items,[{external_id:resultId,comment_id:'708',occurred_at:'2026-11-16T10:10:00.000Z',
   author:employee.name,body:'[B]Клиент проверил сводку[/B]',files:[{id:'11',name:'Сводка.xlsx'}]}]);
  const feed=(await api(employee,'/tasks/'+id+'/discussion')).body;
  assert.deepEqual(discussionMessages([],()=>employee.name,feed).map(row=>row.key),['bitrix:706','result:33','bitrix:710']);
  assert.match((await bot.botView(employee,'result-fixture',{op:'task_result',id})).text,/Клиент проверил сводку/);
  assert.equal(await inbound.tickInboundTasks(rest,externalId),null);
  assert.equal(calls,1);
  removed=true;
  await db.pool.query("UPDATE bitrix_refresh_queue SET updated_at=now()-interval '6 minutes' WHERE resource='task_inbound_results'");
  assert.equal((await api(employee,'/tasks/'+id+'/results')).body.state,'pending');
  assert.equal((await inbound.tickInboundTasks(rest,externalId))?.resource,'task_inbound_results');
  assert.deepEqual((await api(employee,'/tasks/'+id+'/results')).body.items,[]);
 }finally{
  if(previousPortal===undefined)delete process.env.BITRIX_PORTAL;else process.env.BITRIX_PORTAL=previousPortal;
  if(previousInbound===undefined)delete process.env.BITRIX_INBOUND_TASKS;else process.env.BITRIX_INBOUND_TASKS=previousInbound;
  await db.pool.query('DELETE FROM bitrix_task_activity WHERE task_id=$1',[id]);
  await db.pool.query('DELETE FROM bitrix_task_links WHERE task_id=$1',[id]);
  await db.pool.query('DELETE FROM bitrix_task_snapshots WHERE external_id=$1',[externalId]);
 }
});

test('inbound balancer permits result reads and still rejects result writes',async()=>{
 const keys=['BITRIX_INBOUND_TASKS','BITRIX_TRANSPORT','BITRIX_WEBHOOK_FILE','BITRIX_BALANCER_CONFIG_FILE'] as const;
 const saved=keys.map(key=>process.env[key]),fetch=globalThis.fetch;
 const webhook=join(directory,'result-webhook'),gateway=join(directory,'result-balancer.json');
 await writeFile(webhook,'https://'+portal+'/rest/1/fixture-key/',{mode:0o600});
 await writeFile(gateway,JSON.stringify({url:'https://fixture-balancer.example/send',publicKey:'fixture-public',privateKey:'fixture-private'}),{mode:0o600});
 const nativeStat=fsPromises.stat;
 const stub=process.platform==='win32'?mock.method(fsPromises,'stat',async(path:string)=>{
  const result=await nativeStat(path);
  if(path===gateway)result.mode=0o100600;
  return result;
 }):null;
 if(stub)syncBuiltinESMExports();
 Object.assign(process.env,{BITRIX_INBOUND_TASKS:'true',BITRIX_TRANSPORT:'balancer',BITRIX_WEBHOOK_FILE:webhook,BITRIX_BALANCER_CONFIG_FILE:gateway});
 let sent=0;
 globalThis.fetch=async(_address,options)=>{
  sent++;
  assert.match(JSON.parse(String(options?.body)).url,/\/tasks\.task\.result\.list\.json$/);
  return Response.json({body:{result:[{id:1,text:'Результат'}]}});
 };
 try{
  const client=await (await import('../server/bitrix-rest.js')).bitrixClient();
  assert.deepEqual(await client('tasks.task.result.list',{taskId:'5'}),[{id:1,text:'Результат'}]);
  await assert.rejects(()=>client('tasks.task.update',{taskId:'5',fields:{TITLE:'Запись'}}),/разрешено только чтение/);
  assert.equal(sent,1);
 }finally{
  globalThis.fetch=fetch;
  if(stub){stub.mock.restore();syncBuiltinESMExports();}
  keys.forEach((key,index)=>{if(saved[index]===undefined)delete process.env[key];else process.env[key]=saved[index];});
 }
});

test('confirmed links import unrelated fields while preserving a pending closure and then exchange completion and comments',async()=>{
 const inbound=await import('../server/bitrix-inbound.js');
 const live=await import('../server/bitrix-live.js');
 const {event,taskBitrixDiscussion}=await import('../server/service.js');
 const {MockTaskProvider}=await import('../server/providers.js');
 const id='98001',created='2026-11-01T10:00:00.000Z';
 const remote={...task(id),status:'2',createdDate:created,changedDate:created,closedDate:null as string|null};
 const writes:BitrixMethod[]=[],messages:Record<string,unknown>[]=[];
 const rest:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any):Promise<T>=>{
  if(method==='tasks.task.get')return {task:{...remote}} as T;
  if(method==='im.dialog.messages.get')return {messages,users:[]} as T;
  writes.push(method);
  if(method==='tasks.task.complete'){
   remote.status='5';remote.closedDate='2026-11-17T12:00:10.000Z';
   return {} as T;
  }
  if(method==='tasks.task.chat.message.send'){
   messages.push({id:91,text:params.fields.text,date:'2026-11-17T12:00:12Z'});
   return true as T;
  }
  throw Error('Unexpected fixture method '+method);
 },{portal,mode:'webhook' as const});
 process.env.BITRIX_TRANSPORT='balancer';
 process.env.BITRIX_WRITE_ENABLED='true';
 process.env.BITRIX_INBOUND_AUTHORITATIVE='true';
 try{
  await configureCapture();
  await db.pool.query('INSERT INTO bitrix_user_links(user_id,external_id) VALUES($1,201),($2,202) ON CONFLICT DO NOTHING',[admin.id,employee.id]);
  await db.pool.query("UPDATE users SET position='Менеджер по продажам' WHERE id=$1",[employee.id]);
  await events.queueRefresh(db.pool,portal,'task_inbound_new',id);
  assert.equal((await inbound.tickInboundTasks(rest))?.id,id);
  const before=(await db.pool.query('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
  assert.equal(before.status,'active');
  const assignment=(await db.pool.query('SELECT requires_acceptance,user_id FROM personal_task_plans WHERE task_id=$1',[id])).rows[0];
  assert.deepEqual(assignment,{requires_acceptance:true,user_id:employee.id});
  assert.equal((await db.pool.query('SELECT id FROM outbox WHERE task_id=$1 AND recipient_id=$2 AND task_assignment',[id,employee.id])).rowCount,1);
  assert.equal((await live.enableLinkedExchange(rest)).scope,'linked');
  await db.transaction(async client=>{
   const after=(await client.query("UPDATE tasks SET status='completed',completed_at=$2,version=version+1 WHERE id=$1 RETURNING *",[id,'2026-11-17T12:00:00Z'])).rows[0];
   await new MockTaskProvider().applyApprovedChange(client,after,before.version);
   await event(client,id,admin.id,'task_completed','Результат принят',{before:{...before,status:'review'},after});
   await event(client,id,admin.id,'comment','Добавлен комментарий',{body:'Проверено и принято'});
  });
  remote.title='Переименовано в Битрикс24';
  await events.queueRefresh(db.pool,portal,'task_inbound',id);
  const during=await inbound.tickInboundTasks(rest,id);
  assert.equal(during?.id,id);
  const queued=(await db.pool.query('SELECT status,title FROM tasks WHERE id=$1',[id])).rows[0];
  assert.deepEqual(queued,{status:'completed',title:remote.title});
  assert.equal((await live.tickLiveSync(rest)).sent,1);
  assert.equal((await live.tickLiveSync(rest)).sent,1);
  assert.deepEqual(writes,['tasks.task.complete','tasks.task.chat.message.send']);
  assert.equal((await live.tickLiveSync(rest)).sent,0);
  assert.equal((await inbound.tickInboundTasks(rest,id))?.resource,'task_inbound');
  assert.equal((await inbound.tickInboundTasks(rest,id))?.resource,'task_inbound_comments');
  const current=(await db.pool.query('SELECT status,title,completed_at FROM tasks WHERE id=$1',[id])).rows[0];
  assert.equal(current.status,'completed');
  assert.equal(current.title,remote.title);
  assert.equal(current.completed_at,remote.closedDate);
  assert.equal((await taskBitrixDiscussion(admin,id,false)).messages.length,0);
 }finally{
  await db.pool.query('UPDATE users SET position=$1 WHERE id=$2',[employee.position,employee.id]);
  await db.pool.query('UPDATE bitrix_live_config SET enabled=false,sync_linked_tasks=false WHERE id=1');
  await db.pool.query('DELETE FROM bitrix_user_links WHERE user_id=ANY($1)',[[admin.id,employee.id]]);
  await db.pool.query('UPDATE bitrix_task_links SET conflict=NULL WHERE task_id=$1',[id]);
  for(const key of ['BITRIX_TRANSPORT','BITRIX_WRITE_ENABLED','BITRIX_INBOUND_AUTHORITATIVE']){
   if(previous[key]===undefined)delete process.env[key];else process.env[key]=previous[key];
  }
 }
});

test('resumable full archive preserves custom/multiple fields, closed tasks, all chat pages and every related section without modifying working tasks',async()=>{
 const before=(await db.pool.query('SELECT count(*)::int count FROM tasks')).rows[0].count,id=await runFull();
 const status=await archive.archiveStatus(admin,id);assert.equal(status.run.state,'captured');assert.deepEqual(status.issues,[]);assert.equal(status.complete,false);assert.equal(status.run.scope.includesClosed,true);
 const objects=(await db.pool.query('SELECT resource,count(*)::int count FROM bitrix_archive_objects WHERE run_id=$1 GROUP BY resource',[id])).rows;
 const count=(kind:string)=>objects.find(r=>r.resource===kind)?.count||0;assert.equal(count('users'),52);assert.equal(count('tasks'),2);assert.equal(count('task_comments'),202);assert.equal(count('company'),1);assert.equal(count('company_contacts'),1);assert.equal(count('task_results'),2);assert.equal(count('task_history'),2);assert.equal(count('smart:180'),1);assert.equal(count('file'),1);
 assert.equal((await db.pool.query('SELECT count(*)::int count FROM tasks')).rows[0].count,before);
 const raw=(await db.pool.query("SELECT raw FROM bitrix_archive_objects WHERE resource='tasks' AND external_id='8001'")).rows[0].raw;assert.equal(raw.status,'5');assert.deepEqual(raw.ufNested,{items:['Не терять пользовательские данные']});assert.deepEqual(raw.accomplices,['203']);
 const companyCall=calls.find(c=>c.method==='crm.company.list')!;assert(companyCall.params.select.includes('UF_MULTI'));assert(companyCall.params.select.includes('PHONE'));assert.equal(companyCall.params.start,-1);
 assert(calls.filter(c=>c.method==='user.get').length===2);assert(calls.some(c=>c.method==='im.dialog.messages.get'&&c.params.LAST_ID));assert(!calls.some(c=>/update|complete|approve|send/.test(c.method)));
});

test('quota errors leave the cursor unchanged, pause/resume retains saved data, blocked sections prevent readiness',async()=>{
 await configureCapture();const made=await archive.startInitialArchive(admin,portal,false);failMethod='tasks.task.list';
 for(let i=0;i<4;i++){await archive.tickInitialArchive(request,made.id,100);if((await db.pool.query("SELECT 1 FROM bitrix_archive_jobs WHERE run_id=$1 AND state='failed'",[made.id])).rowCount)break;}
 const job=(await db.pool.query("SELECT * FROM bitrix_archive_jobs WHERE run_id=$1 AND resource='tasks'",[made.id])).rows[0];assert.equal(job.state,'failed');assert.deepEqual(job.cursor,{});
 await archive.pauseArchive(admin,made.id);const previousCalls=calls.length;await archive.tickInitialArchive(request,made.id,10);assert.equal(calls.length,previousCalls);
 await archive.resumeArchive(admin,made.id);for(let i=0;i<10;i++)if((await archive.tickInitialArchive(request,made.id,100)).state==='captured')break;
 assert.deepEqual((await archive.archiveStatus(admin,made.id)).issues,[]);await refresh.tickEventRefresh(request,10);assert.equal((await archive.archiveStatus(admin,made.id)).complete,true);
});

test('malformed and duplicate pages never advance cursors or claim completeness',async()=>{
 const made=await archive.startInitialArchive(admin,portal,false);
 const bad:BitrixRequest=async<T>(method:BitrixMethod)=>method==='user.get'?[{ID:'2'},{ID:'1'}] as T:await request<T>(method,{});
 const job=(await db.pool.query("SELECT * FROM bitrix_archive_jobs WHERE run_id=$1 AND resource='users'",[made.id])).rows[0],run=(await db.pool.query('SELECT * FROM bitrix_archive_runs WHERE id=$1',[made.id])).rows[0];
 await assert.rejects(()=>archive.runArchiveJob(bad,run,job),/Порядок страницы/);assert.deepEqual((await db.pool.query('SELECT cursor FROM bitrix_archive_jobs WHERE id=$1',[job.id])).rows[0].cursor,{});
});

test('binary bootstrap downloads attached files with refreshed URLs and marks readiness only after file and event queues finish',async()=>{
 await configureCapture();const made=await archive.startInitialArchive(admin,portal,true),original=globalThis.fetch,savedDirectory=process.env.BITRIX_ARCHIVE_DIR;let downloads=0;
 process.env.BITRIX_ARCHIVE_DIR=join(directory,'pipeline-files');globalThis.fetch=async input=>{assert.equal(new URL(String(input)).hostname,portal);downloads++;return new Response('abc');};
 try{
  for(let i=0;i<10;i++)if((await archive.tickInitialArchive(request,made.id,100)).state==='captured')break;
  const blobs=(await db.pool.query('SELECT * FROM bitrix_archive_blobs')).rows;assert.equal(blobs.length,1);assert.equal(downloads,1);assert.equal(await readFile(blobs[0].path,'utf8'),'abc');assert(calls.filter(c=>c.method==='disk.file.get').length>=2);
  await refresh.tickEventRefresh(request);const status=await archive.archiveStatus(admin,made.id);assert.deepEqual(status.issues,[]);assert.equal(status.complete,true);
 }finally{globalThis.fetch=original;if(savedDirectory===undefined)delete process.env.BITRIX_ARCHIVE_DIR;else process.env.BITRIX_ARCHIVE_DIR=savedDirectory;}
});

test('missing chat permissions remain visible as a gap and cannot turn a partial import into a ready system',async()=>{
 await configureCapture();const made=await archive.startInitialArchive(admin,portal,false);
 const limited:BitrixRequest=async<T>(method:BitrixMethod,params:object)=>{if(method==='im.dialog.messages.get')throw new(await import('../server/bitrix-rest.js')).BitrixError('ACCESS_DENIED','rejected','ACCESS_DENIED');return request<T>(method,params);};
 for(let i=0;i<10;i++)if((await archive.tickInitialArchive(limited,made.id,100)).state==='captured')break;
 await refresh.tickEventRefresh(request);const status=await archive.archiveStatus(admin,made.id);assert.equal(status.complete,false);assert.equal(status.issues.filter(item=>item.resource==='task_comments').length,2);assert(status.issues.every(item=>item.state==='blocked'));
});

test('authenticated event endpoint persists sanitized form events, accepts new-card ID=0 and rejects forged portals and employee diagnostics',async()=>{
 await configureCapture();const body={event:'ONTASKCOMMENTADD',data:{FIELDS_AFTER:{ID:'0',TASK_ID:'8001',MESSAGE_ID:'99'}},ts:'1793872800',auth:{domain:portal,member_id:'fixture-member',application_token:'fixture-event-token-only',access_token:'never-store-this'}};
 const encoded=new URLSearchParams({'event':body.event,'data[FIELDS_AFTER][ID]':'0','data[FIELDS_AFTER][TASK_ID]':'8001','data[FIELDS_AFTER][MESSAGE_ID]':'99','ts':body.ts,'auth[domain]':portal,'auth[member_id]':'fixture-member','auth[application_token]':'fixture-event-token-only','auth[access_token]':'never-store-this'});
 const response=await fetch(base+'/api/bitrix/events',{method:'POST',body:encoded});assert.equal(response.status,200);assert.equal((await response.json() as any).accepted,true);
 assert.equal((await api(admin,'/bitrix/events',body)).body.accepted,false);assert.equal((await api(admin,'/bitrix/events',{...body,auth:{...body.auth,domain:'other.bitrix24.ru'}})).status,403);
 assert.equal((await api(employee,'/system/bitrix-archive')).status,403);assert.equal((await api(employee,'/system/selected-managers')).status,403);assert.equal((await api(admin,'/system/bitrix-archive')).status,200);
 const inbox=(await db.pool.query('SELECT * FROM bitrix_event_inbox')).rows;assert.equal(inbox.length,1);assert(!JSON.stringify(inbox).includes('never-store-this'));assert(!JSON.stringify(inbox).includes('fixture-event-token-only'));assert.equal((await db.pool.query("SELECT generation FROM bitrix_refresh_queue WHERE resource='task_comments'")).rows[0].generation,'1');
});

test('offline events are saved before acknowledgement; lost acknowledgements can be retried without losing or duplicating the local change',async()=>{
 await runFull(true);let get=0,clears=0,lose=true;
 const fixture:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any):Promise<T>=>{
  if(method==='event.offline.list')return [{ID:'1',PROCESS_ID:'recovered-process'}] as T;
  if(method==='event.offline.get'){get++;assert.equal(params.clear,0);assert.equal(params.process_id,'recovered-process');return {process_id:'recovered-process',events:[{ID:'1',EVENT_NAME:'ONTASKUPDATE',EVENT_DATA:{FIELDS_AFTER:{ID:'8001'}},TIMESTAMP_X:'2026-11-05T10:00:00Z',MESSAGE_ID:'a'.repeat(32)}]} as T;}
  if(method==='event.offline.clear'){clears++;assert.equal((await db.pool.query('SELECT count(*)::int count FROM bitrix_event_inbox')).rows[0].count,1);assert.deepEqual(params.message_id,['a'.repeat(32)]);if(lose){lose=false;throw Error('Lost fixture acknowledgement');}return true as T;}
  throw Error('Unexpected offline fixture method');
 },{mode:'application' as const,portal});
 await assert.rejects(()=>events.pullOfflineEvents(fixture),/Lost fixture/);assert.equal((await refresh.tickEventRefresh(request)).awaitingAck,true);
 await events.pullOfflineEvents(fixture);assert.equal(get,1);assert.equal(clears,2);assert.equal((await db.pool.query('SELECT state FROM bitrix_offline_batches')).rows[0].state,'acked');assert.equal((await db.pool.query("SELECT generation FROM bitrix_refresh_queue WHERE resource='task'")).rows[0].generation,'1');
});

test('event refresh fetches only the requested ID, survives a new event during fetch and distinguishes deletion from permission loss',async()=>{
 await runFull(true);await db.transaction(client=>events.queueRefresh(client,portal,'task','8001'));
 let injected=false;inject=async method=>{if(method==='tasks.task.get'&&!injected){injected=true;await db.transaction(client=>events.queueRefresh(client,portal,'task','8001'));}};
 calls.length=0;await refresh.tickEventRefresh(request,1);let queue=(await db.pool.query("SELECT * FROM bitrix_refresh_queue WHERE resource='task'")).rows[0];assert.equal(queue.done_generation,'1');assert.equal(queue.generation,'2');assert.equal(queue.state,'pending');assert(calls.every(c=>c.method==='tasks.task.get'&&c.params.taskId==='8001'));
 inject=null;await refresh.tickEventRefresh(request,1);queue=(await db.pool.query("SELECT * FROM bitrix_refresh_queue WHERE resource='task'")).rows[0];assert.equal(queue.state,'done');
 await db.transaction(client=>events.queueRefresh(client,portal,'task','8001'));forbiddenTask=true;await refresh.tickEventRefresh(request);assert.equal((await db.pool.query("SELECT deleted_at FROM bitrix_archive_objects WHERE resource='tasks' AND external_id='8001'")).rows[0].deleted_at,null);
 forbiddenTask=false;missingTask=true;await db.transaction(client=>events.queueRefresh(client,portal,'task','8001',true));await refresh.tickEventRefresh(request);assert((await db.pool.query("SELECT deleted_at FROM bitrix_archive_objects WHERE resource='tasks' AND external_id='8001'")).rows[0].deleted_at);
});

test('event subscription requires an application, reserves safe offline mode and verifies registration without duplicate binding',async()=>{
 await assert.rejects(()=>events.bindArchiveEvents(request,'offline'),/авторизация/);
 const bound:any[]=[];let binds=0;
 const app:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any):Promise<T>=>{
  if(method==='feature.get')return 'Y' as T;if(method==='event.get')return [...bound] as T;
  if(method==='event.bind'){assert.equal(params.event_type,'offline');bound.push({event:params.event,offline:1});binds++;return true as T;}throw Error('Unexpected subscription fixture');
 },{mode:'application' as const,portal,memberId:'fixture-member'});
 await events.bindArchiveEvents(app,'offline');const first=binds;await events.bindArchiveEvents(app,'offline');assert.equal(binds,first);assert.equal(first,events.requiredEvents.length);
 assert((await db.pool.query('SELECT verified_at FROM bitrix_event_capture')).rows[0].verified_at);
});

test('opted-in company projection applies only the changed company and preserves its record when Bitrix confirms deletion',async()=>{
 await runFull(true);
 await db.pool.query("INSERT INTO bitrix_user_links(user_id,external_id) VALUES('anna',202),('ivan',203)");
 const sync=await import('../server/company-responsibility.js');
 await sync.syncCompanySnapshots(admin,{portal,dryRun:false,companies:[{externalId:'1',name:'Тестовая компания',externalManagerId:'202',raw:{ID:'1',TITLE:'Тестовая компания',ASSIGNED_BY_ID:'202'}}]});
 const before=(await okb.okbPool().query('SELECT * FROM companies WHERE bitrix_id=1')).rows[0];assert.equal(before.manager_id,'anna');
 await db.pool.query('UPDATE bitrix_event_capture SET project_companies=true WHERE id=1');await db.transaction(client=>events.queueRefresh(client,portal,'company_one','1'));
 await refresh.tickEventRefresh(request,1,admin);let company=(await okb.okbPool().query('SELECT * FROM companies WHERE bitrix_id=1')).rows[0];assert.equal(company.manager_id,'ivan');assert.equal(company.id,before.id);
 companyMissing=true;await db.transaction(client=>events.queueRefresh(client,portal,'company_one','1',true));await refresh.tickEventRefresh(request,1,admin);company=(await okb.okbPool().query('SELECT * FROM companies WHERE bitrix_id=1')).rows[0];assert(company.bitrix_deleted_at);assert.equal(company.id,before.id);
 companyMissing=false;await db.transaction(client=>events.queueRefresh(client,portal,'company_one','1'));await refresh.tickEventRefresh(request,1,admin);company=(await okb.okbPool().query('SELECT * FROM companies WHERE bitrix_id=1')).rows[0];assert.equal(company.bitrix_deleted_at,null);assert.equal(company.id,before.id);
});

test('file archive verifies sizes and hashes, stores private files and refuses foreign redirects and mismatched bodies',async()=>{
 const {archiveFile}=await import('../server/bitrix-file-archive.js'),target=join(directory,'blobs');
 const result=await archiveFile(portal,{SIZE:'3',DOWNLOAD_URL:'https://'+portal+'/download'},{directory:target,fetcher:async()=>new Response('abc')});assert.equal(result.sha256,'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');assert.equal((await stat(result.path)).mode&0o077,0);
 await assert.rejects(()=>archiveFile(portal,{SIZE:'4',DOWNLOAD_URL:'https://'+portal+'/download'},{directory:target,fetcher:async()=>new Response('abc')}),/размер|Размер/);
 await assert.rejects(()=>archiveFile(portal,{SIZE:'3',DOWNLOAD_URL:'https://'+portal+'/download'},{directory:target,fetcher:async()=>new Response(null,{status:302,headers:{Location:'https://untrusted.example/file'}})}),/хост/);
});

test('OAuth rotation saves both tokens atomically and an unknown refresh outcome cannot be blindly repeated',async()=>{
 const {applicationToken}=await import('../server/bitrix-oauth.js'),file=join(directory,'oauth.json'),credentials={portal,member_id:'fixture-member',client_id:'fixture-client',client_secret:'fixture-secret',access_token:'fixture-access',refresh_token:'fixture-refresh',expires:1};
 await writeFile(file,JSON.stringify(credentials),{mode:0o600});let count=0;
 const next=await applicationToken(file,portal,async()=>{count++;return Response.json({member_id:'fixture-member',client_endpoint:'https://'+portal+'/rest/',access_token:'rotated-access',refresh_token:'rotated-refresh',expires:Math.floor(Date.now()/1000)+3600});});assert.equal(next.refresh_token,'rotated-refresh');assert.equal((await stat(file)).mode&0o077,0);await applicationToken(file,portal,async()=>{count++;throw Error();});assert.equal(count,1);
 await writeFile(file,JSON.stringify(credentials));await assert.rejects(()=>applicationToken(file,portal,async()=>{throw Error('fixture transport');}),/не подтверждено/);await assert.rejects(()=>applicationToken(file,portal,async()=>{count++;throw Error();}),/Предыдущее/);assert.equal(count,1);
});

test('shared REST client exposes pagination and method operating budgets without freezing unrelated methods',async()=>{
 const original=globalThis.fetch,file=join(directory,'webhook');await writeFile(file,'https://'+portal+'/rest/1/fixture-key/',{mode:0o600});process.env.BITRIX_WEBHOOK_FILE=file;process.env.BITRIX_TRANSPORT='direct';delete process.env.BITRIX_OAUTH_FILE;
 let count=0;globalThis.fetch=async()=>{count++;return Response.json({result:[],next:50,time:{operating:350,operating_reset_at:Math.floor(Date.now()/1000)+120}});};
 try{
  const client=await (await import('../server/bitrix-rest.js')).bitrixClient();let next=0;await client('user.get',{},metadata=>{next=metadata.next!;});assert.equal(next,50);
  await assert.rejects(()=>client('user.get',{}),/ресурсоёмкости/);assert.equal(count,1);
  await db.pool.query("UPDATE bitrix_rest_gate SET next_at='epoch'");await client('crm.company.list',{});assert.equal(count,2);
 }finally{globalThis.fetch=original;}
});

test('selected pilot managers require exact unambiguous local profiles and confirmed external IDs without changing leaders or enabling writes',async()=>{
 const selected=await import('../server/pilot-selection.js');
 const expected=await selected.selectedPilotManagers(admin);assert.deepEqual(expected.map(p=>p.expected_name),['Виталий Шевченко','Александр Чекальский']);assert(expected.every(p=>!p.ready));
 await assert.rejects(()=>selected.applySelectedManagers(admin),/однозначных/);
 await db.pool.query("INSERT INTO users(id,name,role,branch_id,position) VALUES('pilot-fixture-a','Виталий Шевченко','employee','Фикстура',''),('pilot-fixture-b','Александр Чекальский','employee','Фикстура','')");
 await db.pool.query("INSERT INTO bitrix_user_links(user_id,external_id) VALUES('pilot-fixture-a',9202),('pilot-fixture-b',9203)");
 await db.pool.query("INSERT INTO bitrix_pilot_members(user_id,pilot_role) VALUES('director','leader')");
 const result=await selected.applySelectedManagers(admin);assert.equal(result.enabled,false);assert.deepEqual(result.managers,['pilot-fixture-a','pilot-fixture-b']);assert.equal((await db.pool.query("SELECT count(*)::int count FROM bitrix_pilot_members WHERE pilot_role='leader'")).rows[0].count,1);assert.equal((await db.pool.query('SELECT enabled FROM bitrix_live_config WHERE id=1')).rows[0].enabled,false);
 await db.pool.query("INSERT INTO users(id,name,role,branch_id,position) VALUES('duplicate-pilot-fixture','Виталий Шевченко','employee','Фикстура','')");await assert.rejects(()=>selected.applySelectedManagers(admin),/однозначных/);
});

test('Bitrix task control follows incoming events and direct completion cannot approve a newly controlled task',async()=>{
 const inbound=await import('../server/bitrix-inbound.js'),live=await import('../server/bitrix-live.js');
 const {canComplete}=await import('../shared/actions.js');
 const {botView}=await import('../server/bot.js');
 const id='98202';
 const remote:Record<string,unknown>={...task(id),status:'2',createdDate:'2026-11-01T10:00:00.000Z',
  deadline:'2026-11-02T10:00:00.000Z',taskControl:'Y'};
 const writes:BitrixMethod[]=[];
 const rest:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any):Promise<T>=>{
  if(method==='tasks.task.result.list')return [] as T;
  if(method==='tasks.task.result.add'){
   assert.equal(String(params.fields.taskId),id);
   writes.push(method);
   return {item:{id:99,taskId:id}} as T;
  }
  assert.equal(String(params.taskId),id);
  if(method==='tasks.task.get'){
   assert(params.select.includes('TASK_CONTROL'));
   return {task:{...remote}} as T;
  }
  writes.push(method);
  if(method==='tasks.task.complete'){remote.status=remote.TASK_CONTROL==='Y'?'4':'5';return {task:{...remote}} as T;}
  throw Error('Unexpected fixture method '+method);
 },{portal,mode:'webhook' as const});
 const current=async()=>(await api(employee,'/tasks/'+id)).body.task;
 const refreshFlag=async(resource='task_inbound')=>{
  await events.queueRefresh(db.pool,portal,resource,id);
  assert.equal((await inbound.tickInboundTasks(rest,id))?.id,id);
  return current();
 };
 const state=(await db.pool.query('SELECT enabled,sync_linked_tasks FROM bitrix_live_config WHERE id=1')).rows[0];
 const writeEnabled=process.env.BITRIX_WRITE_ENABLED;
 try{
  await configureCapture();
  await db.pool.query('INSERT INTO bitrix_user_links(user_id,external_id) VALUES($1,201),($2,202) ON CONFLICT DO NOTHING',[admin.id,employee.id]);
  process.env.BITRIX_WRITE_ENABLED='true';
  await db.pool.query('UPDATE bitrix_live_config SET enabled=true,sync_linked_tasks=true WHERE id=1');

  const controlled=await refreshFlag('task_inbound_new');
  assert.equal(controlled.bitrix_task_control,true);
  assert.equal(canComplete(admin,controlled),false);
  assert((await botView(employee,'task-control-fixture',{op:'task',id})).buttons.flat().some(button=>button.text==='Сдать результат'));
  remote.title=String(remote.title)+' · уточнение';
  remote.changedBy='202';
  await refreshFlag();
  const fieldNotices=(await db.pool.query("SELECT recipient_id,body FROM outbox WHERE task_id=$1 AND dedupe_key LIKE 'task-fields:%'",[id])).rows;
  assert(fieldNotices.some(row=>row.recipient_id===admin.id&&row.body.includes(employee.name)));
  assert(!fieldNotices.some(row=>row.recipient_id===employee.id));

  delete remote.taskControl;
  assert.equal((await refreshFlag()).bitrix_task_control,true);
  remote.TASK_CONTROL='N';
  const direct=await refreshFlag();
  assert.equal(direct.bitrix_task_control,false);
  assert.equal(direct.result_required,controlled.result_required);
  assert.equal(canComplete(employee,direct),true);
  assert.equal(canComplete(employee,{...direct,delegated_from_id:'source-task'}),false);
  assert((await botView(employee,'task-control-fixture',{op:'task',id})).buttons.flat().some(button=>button.text==='Завершить задачу'));
  const result={expectedVersion:direct.version,comment:'Результат проверки задачи'};
  assert.equal((await api(employee,'/tasks/'+id+'/review',{action:'submit',...result})).status,409);
  assert.equal((await api(employee,'/tasks/'+id+'/review',{action:'complete',...result})).status,200);

  remote.TASK_CONTROL='Y';
  await live.tickLiveSync(rest,{taskIds:[id],poll:false});
  assert.deepEqual(writes,[]);
  const op=(await db.pool.query("SELECT event_id,state,error FROM bitrix_operations WHERE task_id=$1 AND payload->>'kind'='task_completed'",[id])).rows[0];
  assert.equal(op.state,'blocked');
  assert.match(op.error,/требует приёмку/);

  remote.TASK_CONTROL='N';
  await live.recoverOperation(rest,op.event_id,'retry');
  await live.tickLiveSync(rest,{taskIds:[id],poll:false});
  assert.deepEqual(writes,['tasks.task.result.add','tasks.task.complete']);
  assert.equal(remote.status,'5');
 }finally{
  await db.pool.query('UPDATE bitrix_live_config SET enabled=$1,sync_linked_tasks=$2 WHERE id=1',[state.enabled,state.sync_linked_tasks]);
  if(writeEnabled===undefined)delete process.env.BITRIX_WRITE_ENABLED;else process.env.BITRIX_WRITE_ENABLED=writeEnabled;
  await db.pool.query('DELETE FROM bitrix_refresh_queue WHERE portal=$1 AND external_id=$2',[portal,id]);
 }
});

test('Bitrix staff sync refreshes work profiles without changing local access or opening logins',async()=>{
 const {syncBitrixStaff}=await import('../server/bitrix-staff.js');
 const {missingBitrixStaff}=await import('../server/bitrix-people.js');
 await db.pool.query(`INSERT INTO users(id,name,role,branch_id,position) VALUES
  ('staff-linked-fixture','Сотрудник Связанный','branch_manager','Тестовый филиал','Тестовая должность'),
  ('staff-directory-fixture','Сотрудник Справочный','employee','Тестовый филиал','Тестовая должность'),
  ('staff-contested-fixture','Сотрудник Спорный','employee','Тестовый филиал','Тестовая должность'),
  ('staff-homonym-fixture','Сотрудник Одноимённый','employee','Тестовый филиал','Тестовая должность')`);
 await db.pool.query("INSERT INTO bitrix_user_links(user_id,external_id) VALUES('staff-linked-fixture',7001)");
 await db.pool.query(`INSERT INTO staff_directory(id,source_key,name,name_key,organisation,department,emails,phones,bitrix_id,user_id)
  VALUES($1,'staff-sync-test','Сотрудник Справочный','сотрудник справочный','Тест','Тест','{}','{}','7002','staff-directory-fixture'),
        ($2,'staff-sync-test-a','Сотрудник Спорный','сотрудник спорный','Тест','Тест','{}','{}','7007','staff-contested-fixture'),
        ($3,'staff-sync-test-b','Сотрудник Спорный','сотрудник спорный','Тест','Тест','{}','{}','7008','staff-contested-fixture')`,
  [randomUUID(),randomUUID(),randomUUID()]);
 await db.pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id,state,error)
  VALUES($1,'task_inbound','7020','blocked',$2),($1,'task_inbound_new','7021','blocked',$3),
   ($1,'task_inbound','7022','blocked',$4),($1,'task_inbound','7023','blocked','Ошибка доступа')`,
  [portal,missingBitrixStaff('7003'),missingBitrixStaff('7002'),missingBitrixStaff('7004')]);
 const person=(id:number,name:string)=>({ID:String(id),NAME:name,LAST_NAME:'Сотрудник',ACTIVE:'Y',UF_DEPARTMENT:['1'],USER_TYPE:'employee'});
 // Force a second page while keeping the fixture roster small.
 const external=Array.from({length:50},(_,i)=>({...person(6951+i,'Гость '+i),USER_TYPE:'extranet'}));
 const rows=[...external,{...person(7001,'Изменённый'),WORK_POSITION:'Руководитель',WORK_PHONE:'123',UF_PHONE_INNER:42},
  {...person(7002,'Справочный'),UF_DEPARTMENT:['1','2']},person(7003,'Новый'),person(7004,'Одноименный'),
  {...person(7005,'Уволенный'),ACTIVE:false},{...person(7006,'Без подразделения'),UF_DEPARTMENT:[]},person(7007,'Спорный')];
 let repeatPage=false;
 const request:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any,observe?:Parameters<BitrixRequest>[2])=>{
  if(method==='department.get'){
   if(params.start===50){observe?.({total:2});return [{ID:'2',NAME:'Другая команда',PARENT:'1',SORT:70}] as T;}
   assert.equal(params.start,0);
   observe?.({next:50,total:2});
   return [{ID:'1',NAME:'Продажи',UF_HEAD:'7001'}] as T;
  }
  assert.equal(method,'user.get');
  const cursor=params.FILTER['>ID'];
  assert.equal(params.FILTER.ACTIVE,'Y');
  if(repeatPage&&cursor!=='0')return [rows[0]] as T;
  return rows.filter(row=>Number(row.ID)>Number(cursor)).slice(0,50) as T;
 },{portal,mode:'webhook' as const});
 const oldProfiles=()=>db.pool.query("SELECT * FROM users WHERE id LIKE 'staff-%-fixture' ORDER BY id").then(r=>r.rows);
 const before=await oldProfiles();
 const preview=await syncBitrixStaff(request);
 assert.equal(preview.applied,false);
 assert.deepEqual(preview.added.map(item=>item.id),['7002','7003','7006']);
 assert.deepEqual(preview.review.map(item=>item.id),['7004','7007']);
 assert.equal((await db.pool.query("SELECT id FROM users WHERE id='bitrix-7003'")).rowCount,0);
 assert.deepEqual(await oldProfiles(),before);
 repeatPage=true;
 await assert.rejects(syncBitrixStaff(request,true),/вне порядка/);
 assert.equal((await db.pool.query("SELECT id FROM users WHERE id='bitrix-7003'")).rowCount,0);
 repeatPage=false;
 const result=await syncBitrixStaff(request,true);
 assert.deepEqual(result.summary,{existing:1,created:2,linkedExisting:1,updated:1,needsReview:2,skipped:51,requeued:2,excluded:0,departmentsRead:true});
 const linked=(await oldProfiles()).find(row=>row.id==='staff-linked-fixture')!;
 assert.deepEqual([linked.name,linked.position,linked.role,linked.branch_id],['Сотрудник Изменённый','Руководитель','branch_manager','Тестовый филиал']);
 const saved=(await db.pool.query("SELECT profile FROM bitrix_work_profiles WHERE external_id=7001")).rows[0].profile;
 assert.deepEqual(saved.departments,[{id:'1',name:'Продажи',headId:'7001'}]);
 const {rows:[structure]}=await db.pool.query('SELECT departments_snapshot,departments_synced_at,departments_error FROM bitrix_staff_sync_settings WHERE id=1');
 assert(structure.departments_synced_at);
 assert.equal(structure.departments_error,null);
 assert.deepEqual(structure.departments_snapshot,[{id:'1',name:'Продажи',headId:'7001'},{id:'2',name:'Другая команда',parentId:'1',sort:70}]);
 const {departmentPaths,departmentMembers}=await import('../shared/bitrix-staff.js');
 const paths=departmentPaths(structure.departments_snapshot);
 assert.deepEqual(paths.get('2')?.map(node=>node.name),['Продажи','Другая команда']);
 const known=departmentMembers([{id:'staff-directory-fixture',bitrix_departments:[{id:'1'},{id:'2'}]}],paths);
 assert.deepEqual([...known.get('1')??[]],['staff-directory-fixture']);
 const {orgDirectory}=await import('../server/org.js');
 const directory=await orgDirectory(admin);
 assert.deepEqual(directory.structure.tree,structure.departments_snapshot);
 assert.equal(directory.people.find(person=>person.id==='staff-linked-fixture')?.bitrix_user_id,'7001');
 assert.equal(saved.extension,'42');
 const profile=(await db.pool.query(`SELECT u.role,u.root_access,u.branch_id,u.name,l.external_id::text,
  EXISTS(SELECT 1 FROM login_accounts a WHERE a.user_id=u.id) AS login,
  EXISTS(SELECT 1 FROM telegram_binding b WHERE b.user_id=u.id) AS telegram
  FROM users u JOIN bitrix_user_links l ON l.user_id=u.id WHERE u.id='bitrix-7003'`)).rows[0];
 assert.deepEqual(profile,{role:'employee',root_access:false,branch_id:'Не указан',name:'Сотрудник Новый',external_id:'7003',login:false,telegram:false});
 assert.deepEqual((await db.pool.query("SELECT state FROM bitrix_refresh_queue WHERE portal=$1 AND external_id BETWEEN '7020' AND '7023' ORDER BY external_id",[portal])).rows,
  [{state:'pending'},{state:'pending'},{state:'blocked'},{state:'blocked'}]);
 const repeated=await syncBitrixStaff(request,true);
 assert.deepEqual(repeated.summary,{existing:4,created:0,linkedExisting:0,updated:0,needsReview:2,skipped:51,requeued:0,excluded:0,departmentsRead:true});
});

test('excluded Bitrix staff stay out of staff sync, task import and active directory, with old tasks retained',async()=>{
 const {configureBitrixStaffExclusions,missingBitrixStaff}=await import('../server/bitrix-people.js');
 const {syncBitrixStaff}=await import('../server/bitrix-staff.js');
 const {backfillInboundTasks}=await import('../server/bitrix-inbound.js');
 const {createTask,newTaskAssignees}=await import('../server/workflow.js');
 const former='bitrix-7101';
 await db.pool.query("INSERT INTO users(id,name,role,branch_id,position) VALUES($1,'Сотрудник другого отдела','employee','Москва','Фикстура')",[former]);
 await db.pool.query('INSERT INTO bitrix_user_links(user_id,external_id) VALUES($1,7101)',[former]);
 const input={title:'Архивная задача для проверки состава',description:'Фикстура',
  assigneeId:former,price:1000,deadline:new Date(Date.now()+86400000).toISOString(),
  important:false,customerRisk:false,plannedStart:null,plannedEnd:null,parentId:null};
 const oldTask=await createTask(admin,input);
 const snapshotTask=await createTask(admin,{...input,assigneeId:employee.id});
 const unrelated=await createTask(admin,{...input,assigneeId:employee.id});
 const formerWithoutMapping='bitrix-7102';
 await db.pool.query("INSERT INTO users(id,name,role,branch_id,position) VALUES($1,'Bitrix 7102','employee','Москва','Фикстура')",[formerWithoutMapping]);
 const orphaned=await createTask(admin,{...input,assigneeId:formerWithoutMapping});
 await db.pool.query("INSERT INTO bitrix_task_snapshots(external_id,snapshot,raw) VALUES(97115,'{}',$1)",[JSON.stringify({createdBy:'7102'})]);
 await db.pool.query("INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version) VALUES($1,97115,'{}',1)",[snapshotTask.id]);
 const session=await fetch(base+'/api/demo/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:former})});
 assert.equal(session.status,200);
 const previousCookie=session.headers.get('set-cookie')!.split(';')[0];
 await db.pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id,state,error)
  VALUES($1,'task_inbound','97112','blocked',$2),($1,'task_inbound','97113','blocked',$3)`,
  [portal,missingBitrixStaff('7102'),missingBitrixStaff('7103')]);
 const preview=await configureBitrixStaffExclusions(['7101','7102']);
 assert.deepEqual({excluded:preview.excluded,linked:preview.alreadyImported},{excluded:0,linked:1});
 const applied=await configureBitrixStaffExclusions(['7101','7102','7102'],true);
 assert.deepEqual({excluded:applied.excluded,inserted:applied.inserted},{excluded:2,inserted:2});
 assert.equal((await configureBitrixStaffExclusions(['7101','7102'],true)).inserted,0);

 const request:BitrixRequest=Object.assign(async<T>(method:BitrixMethod)=>{
  if(method==='user.get')return ['7101','7102','7103'].map(id=>({ID:id,NAME:'Фикстура',LAST_NAME:id,ACTIVE:'Y',UF_DEPARTMENT:['1']})) as T;
  if(method==='department.get')return [] as T;
  assert.equal(method,'tasks.task.list');
  return {tasks:[{...task('97114'),responsibleId:'7102',createdDate:'2026-11-15T10:00:00Z'}]} as T;
 },{portal,mode:'webhook' as const});
 const sync=await syncBitrixStaff(request,true);
 assert.deepEqual(sync.added.map(person=>person.id),['7103']);
 assert.equal(sync.summary.excluded,2);
 assert.equal(sync.summary.requeued,1);
 const backfill=await backfillInboundTasks(request,['97114']);
 assert.equal(backfill.ignored,1);
 assert.equal(backfill.restored,0);
 assert.equal(backfill.failed.length,0);
 assert.deepEqual((await db.pool.query("SELECT external_id,state FROM bitrix_refresh_queue WHERE portal=$1 AND external_id IN ('97112','97113') ORDER BY external_id",[portal])).rows,
  [{external_id:'97112',state:'ignored'},{external_id:'97113',state:'pending'}]);

 assert(!(await newTaskAssignees(admin)).some(person=>person.id===former));
 assert(!(await api(admin,'/bootstrap')).body.users.some((person:User)=>person.id===former));
 assert(!(await api(admin,'/system/access')).body.some((person:User)=>person.id===former));
 assert.equal((await fetch(base+'/api/auth/me',{headers:{Cookie:previousCookie}})).status,401);
 const detail=await api(admin,'/tasks/'+oldTask.id);
 assert.equal(detail.status,404);
 const {bootstrap}=await import('../server/service.js');
 const workspace=await bootstrap({...admin,root_access:true});
 const hidden=[oldTask.id,snapshotTask.id,orphaned.id];
 assert(workspace.tasks.some(task=>task.id===unrelated.id));
 assert(!workspace.tasks.some(task=>hidden.includes(task.id)));
 for(const task of hidden)assert.equal((await api(admin,'/tasks/'+task)).status,404);
 assert.equal((await db.pool.query('SELECT count(*)::int AS count FROM tasks WHERE id=ANY($1)',[hidden])).rows[0].count,hidden.length);
 assert.equal((await db.pool.query('SELECT assignee_id FROM tasks WHERE id=$1',[oldTask.id])).rows[0].assignee_id,former);
 assert.equal((await db.pool.query('SELECT external_id::text FROM bitrix_user_links WHERE user_id=$1',[former])).rows[0].external_id,'7101');
});

test('owner can queue Bitrix employee refresh and resolve a duplicate name while periodic refresh is paused',async()=>{
 const {bitrixStaffSettings,saveBitrixStaffSettings,requestBitrixStaffSync,tickBitrixStaffSync,linkBitrixStaffProfile}=await import('../server/bitrix-staff-settings.js');
 const {BitrixError}=await import('../server/bitrix-rest.js');
 const owner={...admin,root_access:true};
 const original=await bitrixStaffSettings(owner);
 assert(original.excludedIds.includes('7101'));
 assert(original.excludedIds.includes('7102'));
 await assert.rejects(saveBitrixStaffSettings({...admin,root_access:false},{enabled:false,intervalMinutes:30,excludedIds:original.excludedIds}),/владелец/);
 const request:BitrixRequest=Object.assign(async<T>(method:BitrixMethod)=>{
  if(method==='department.get')throw new BitrixError('insufficient_scope','rejected','insufficient_scope');
  assert.equal(method,'user.get');
  return [
   {ID:'7001',NAME:'Изменённый',LAST_NAME:'Сотрудник',ACTIVE:'Y',UF_DEPARTMENT:['1']},
   {ID:'7004',NAME:'Одноимённый',LAST_NAME:'Сотрудник',ACTIVE:'Y',UF_DEPARTMENT:['1']}
  ] as T;
 },{portal,mode:'webhook' as const});
 await saveBitrixStaffSettings(owner,{enabled:false,intervalMinutes:30,excludedIds:original.excludedIds});
 try{
  assert.equal(await tickBitrixStaffSync(request),null);
  assert((await requestBitrixStaffSync(owner)).requestedAt);
  const job=await tickBitrixStaffSync(request);
  assert.equal(job?.error,null);
  assert.equal(job?.summary?.departmentsRead,false);
  const {missingBitrixStaff}=await import('../server/bitrix-people.js');
  await db.pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id,state,error)
   VALUES($1,'task_inbound','7022','blocked',$2),($1,'task_inbound_new','7022','blocked',$2),
   ($1,'task_inbound','7023','blocked','Ошибка доступа')`,[portal,missingBitrixStaff('7004')]);
  const refreshed=await bitrixStaffSettings(owner);
  assert.equal(refreshed.requestedAt,null);
  assert(refreshed.lastSuccessAt);
  assert.equal(refreshed.departments.count,2);
  assert(refreshed.departments.syncedAt);
  assert.match(refreshed.departments.error??'',/Структура компании/);
  assert.equal((await db.pool.query("SELECT in_staff_roster FROM bitrix_work_profiles WHERE external_id=7002")).rows[0].in_staff_roster,false);
  assert.equal((await db.pool.query("SELECT 1 FROM ruspet_active_staff WHERE id='staff-directory-fixture'")).rowCount,1);
  assert.deepEqual(refreshed.review.map(person=>person.id),['7004']);
  assert.equal(refreshed.review[0].blockedTasks,1);
  await assert.rejects(linkBitrixStaffProfile(owner,'7004','staff-linked-fixture'),/без привязки/);
  assert.equal((await linkBitrixStaffProfile(owner,'7004','staff-homonym-fixture')).review.length,0);
  assert.equal((await tickBitrixStaffSync(request))?.summary?.existing,2);
  const {rows:[match]}=await db.pool.query("SELECT user_id FROM bitrix_work_profiles WHERE external_id=7004");
  assert.equal(match.user_id,'staff-homonym-fixture');
  const saved=(await db.pool.query("SELECT profile FROM bitrix_work_profiles WHERE external_id=7001")).rows[0].profile;
  assert.equal(saved.departments[0].name,'Продажи');
 }finally{
  await saveBitrixStaffSettings(owner,{enabled:original.enabled,intervalMinutes:original.intervalMinutes,excludedIds:original.excludedIds});
 }
});
