import {before,after,mock,test} from 'node:test';
import fsPromises from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import pg from 'pg';
import type {Server} from 'node:http';
import type {User,Task} from '../shared/types.js';
import type {BitrixRequest,BitrixMethod} from '../server/bitrix-rest.js';
import {businessDay} from '../shared/queues.js';
let server:Server,base:string;const savedDemo=process.env.DEMO_AUTH;
let db:typeof import('../server/db.js'),service:typeof import('../server/service.js'),workflow:typeof import('../server/workflow.js'),live:typeof import('../server/bitrix-live.js'),fields:typeof import('../server/bitrix-fields.js'),adminConnection:pg.Client,director:User,anna:User,ivan:User;
const database='ruspet_live_test_'+randomBytes(6).toString('hex'),savedWrite=process.env.BITRIX_WRITE_ENABLED;
const deadlineInDays=(days:number)=>new Date(Date.now()+days*86_400_000).toISOString();
const remote=new Map<string,Record<string,any>>(),calls:{method:BitrixMethod;body:any}[]=[];let lostComment=false;
const messages=new Map<string,{id:number;date:string;author_id:number;text:string}[]>();let lostBeforeDelivery=false,lostCreation=false;
const nativeResults=new Map<string,{id:number;taskId:string;text:string}[]>();
let loseResultAck=false;
const transport:BitrixRequest=async<T>(method:BitrixMethod,body:any,_observe?:Parameters<BitrixRequest>[2],options?:Parameters<BitrixRequest>[3]):Promise<T>=>{
 calls.push({method,body});
 if(method==='tasks.task.getFields')return {fields:{TITLE:{title:'Название',type:'string'},UF_PRICE:{title:'Цена задачи',type:'double'},UF_NOTES:{title:'Дополнительные сведения',type:'string'}}} as T;
 if(method==='user.get')return [{ID:body.FILTER?.ID,ACTIVE:true,NAME:'Фикстура',LAST_NAME:body.FILTER?.ID}] as T;
 if(method==='im.dialog.messages.get'){const id=String(body.DIALOG_ID).slice(4);return {messages:messages.get(id)||[],users:[{id:201,name:'Фикстура'}]} as T;}
 if(method==='tasks.task.history.list')return {list:remote.get(String(body.taskId))?.deadlineHistory??[]} as T;
 if(method==='tasks.task.add'){
  const id=String(10000+remote.size),f=body.fields;
  remote.set(id,{id,chatId:id,title:f.TITLE,description:f.DESCRIPTION,deadline:f.DEADLINE??null,createdDate:new Date().toISOString(),
   status:'2',responsibleId:f.RESPONSIBLE_ID,createdBy:f.CREATED_BY,taskControl:f.TASK_CONTROL,ufPrice:f.UF_PRICE});
  if(lostCreation)throw new(await import('../server/bitrix-rest.js')).BitrixError('Нет подтверждения создания','uncertain');
  return {task:{id}} as T;
 }
 if(method==='tasks.task.list')return {tasks:[...remote.values()].filter(row=>body.filter.ID?
  row.id===String(body.filter.ID):row.title===body.filter.TITLE)} as T;
 if(method==='tasks.task.result.add'){
  const taskId=String(body.fields.taskId),items=nativeResults.get(taskId)??[];
  assert(remote.has(taskId));
  const item={id:items.length+1,taskId,text:String(body.fields.text)};
  items.push(item);nativeResults.set(taskId,items);
  if(loseResultAck)throw new (await import('../server/bitrix-rest.js')).BitrixError('Подтверждение записи потеряно','uncertain');
  return {item} as T;
 }
 if(method==='tasks.task.result.list')return (nativeResults.get(String(body.taskId))??[]) as T;
 if(method==='disk.attachedObject.get'&&body.id==='77')return {ID:'77',MODULE_ID:'tasks',ENTITY_TYPE:'tasks_task',
  ENTITY_ID:'9715',SIZE:4,NAME:'Фикстура.txt',DOWNLOAD_URL:'https://fixture.bitrix24.ru/fixture-download'} as T;
 const task=remote.get(String(body.taskId||body.TASKID||body.fields?.taskId||body.id));assert(task,'fixture task exists');
 if(method==='tasks.task.get'){
  if(options?.rest3)return {task:{id:task.id,group:{id:12,name:'Проект фикстуры'},autocompleteSubTasks:true}} as T;
  const {taskRequireResult:ignored,...base}=task;
  return {task:base} as T;
 }
 if(method==='task.checklistitem.getlist')return [{ID:'81',TASK_ID:task.id,PARENT_ID:'0',TITLE:'Работы',IS_COMPLETE:'N'},
  {ID:'82',TASK_ID:task.id,PARENT_ID:'81',TITLE:'Проверить',IS_COMPLETE:'Y',SORT_INDEX:'1'}] as T;
 if(method==='tasks.task.update'){
  const names={TITLE:'title',DESCRIPTION:'description',DEADLINE:'deadline',RESPONSIBLE_ID:'responsibleId',UF_PRICE:'ufPrice',TASK_CONTROL:'taskControl'};
  for(const [key,value] of Object.entries(body.fields))task[names[key as keyof typeof names]||key]=value;
  if(body.fields.SE_PARAMETER)task.taskRequireResult=body.fields.SE_PARAMETER.find((item:{CODE:number})=>item.CODE===3)?.VALUE;
  return {task:{...task}} as T;
 }
 if(method==='tasks.task.complete'){task.status=task.taskControl==='Y'?'4':'5';return {task:{...task}} as T;}
 if(method==='tasks.task.approve'){assert.equal(task.status,'4');task.status='5';return {task:{...task}} as T;}
 if(method==='tasks.task.disapprove'||method==='tasks.task.renew'){task.status='2';return {task:{...task}} as T;}
 if(method==='tasks.task.chat.message.send'){
  assert(options?.operationId&&body.fields.text.includes('[ruspet:'+options.operationId+']'));
  if(!lostBeforeDelivery){const id=String(body.fields.taskId),list=messages.get(id)||[];list.push({id:list.length+1,date:new Date().toISOString(),author_id:201,text:body.fields.text});messages.set(id,list);}
  if(lostComment||lostBeforeDelivery)throw new (await import('../server/bitrix-rest.js')).BitrixError('Неизвестный результат фикстуры','uncertain');
  assert(body.fields.text.includes('[ruspet:'));return {result:true} as T;
 }
 throw Error('Unexpected fixture method '+method);
};
async function makeLinked(externalId:string){
 const input={title:'РОМ* Пилотная задача фикстуры',description:'Проверка обмена',assigneeId:anna.id,price:10000,deadline:'2026-12-10T15:00:00.000Z',plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null};
 const made=await workflow.createTask(director,input),task=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[made.id])).rows[0];
 remote.set(externalId,{id:externalId,chatId:externalId,title:task.title,description:task.description,deadline:task.deadline,status:'2',responsibleId:'202',createdBy:'201',groupId:'123',taskControl:'Y',ufPrice:10000,ufNotes:{text:'Не терять вложенные значения',items:[1,2]},auditors:['201'],ufTaskWebdavFiles:['77']});
 await (await import('../server/bitrix-sync.js')).linkTask(transport,task.id,externalId);
 assert.equal((await live.activateLiveTask(transport,task.id)).activated,true);return task;
}
before(async()=>{
 const current=process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url;adminConnection=new pg.Client({connectionString:current});await adminConnection.connect();await adminConnection.query(`CREATE DATABASE ${database}`);
 const url=new URL(current);url.pathname='/'+database;process.env.DATABASE_URL=url.toString();process.env.BITRIX_WRITE_ENABLED='true';
 process.env.DEMO_AUTH='true';db=await import('../server/db.js');await(await import('../scripts/migrate.js')).migrate();const seed=await import('../scripts/seed.js');await seed.seed();director=seed.demoUsers.find(u=>u.role==='director')!;anna=seed.demoUsers.find(u=>u.id==='anna')!;ivan=seed.demoUsers.find(u=>u.id==='ivan')!;
 service=await import('../server/service.js');workflow=await import('../server/workflow.js');live=await import('../server/bitrix-live.js');fields=await import('../server/bitrix-fields.js');
 await fields.discoverTaskFields(transport);await live.configureLive('123','UF_PRICE');
 for(const [person,id] of [[director,'201'],[anna,'202'],[ivan,'203']] as const){await fields.mapBitrixUser(transport,person.id,id,true);await db.pool.query('INSERT INTO bitrix_pilot_members(user_id,pilot_role) VALUES($1,$2)',[person.id,person.role==='employee'?'manager':'leader']);}
 await db.pool.query('UPDATE bitrix_live_config SET enabled=true WHERE id=1');
 await db.pool.query("INSERT INTO login_accounts(username,user_id,password_hash) VALUES('admin','admin','unused test hash')");
 server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base=`http://127.0.0.1:${(server.address() as {port:number}).port}`;
});
after(async()=>{if(server)await new Promise<void>(r=>server.close(()=>r()));if(savedDemo===undefined)delete process.env.DEMO_AUTH;else process.env.DEMO_AUTH=savedDemo;if(savedWrite===undefined)delete process.env.BITRIX_WRITE_ENABLED;else process.env.BITRIX_WRITE_ENABLED=savedWrite;await db?.pool.end();if(adminConnection){await adminConnection.query(`DROP DATABASE IF EXISTS ${database}`);await adminConnection.end();}});

test('verified event mode skips background task scans and reads an idle task only when its ID is queued',async()=>{
 const task=await makeLinked('9799');
 await db.pool.query("UPDATE bitrix_event_capture SET enabled=true,verified_at=now() WHERE id=1");
 const before=calls.length;remote.get('9799')!.title='РОМ* Изменено по событию';
 await live.tickLiveSync(transport);assert.equal(calls.slice(before).filter(c=>c.method==='tasks.task.get'&&String(c.body.taskId)==='9799').length,0);
 await live.tickLiveSync(transport,{taskIds:[task.id],poll:false});assert.equal((await db.pool.query('SELECT title FROM tasks WHERE id=$1',[task.id])).rows[0].title,'РОМ* Изменено по событию');
 await db.pool.query('UPDATE bitrix_event_capture SET enabled=false,verified_at=NULL WHERE id=1');await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1',[task.id]);
});

test('an empty remote task blocks queued writes and exposes their dependency to admins',async()=>{
 const externalId='989801';
 const task=await makeLinked(externalId);
 const head=randomUUID(),next=randomUUID();
 const operation=(version:number)=>JSON.stringify({kind:'deadline_changed',data:{after:{...task,version}}});
 await db.pool.query(`INSERT INTO task_events(id,task_id,actor_id,kind,message,data)
  VALUES ($1,$3,$4,'deadline_changed','Срок перенесён','{}'),($2,$3,$4,'deadline_changed','Срок перенесён','{}')`,
  [head,next,task.id,director.id]);
 await db.pool.query(`INSERT INTO bitrix_operations(event_id,task_id,payload) VALUES ($1,$3,$4),($2,$3,$5)`,
  [head,next,task.id,operation(task.version),operation(task.version+1)]);
 const readOnly:BitrixRequest=async<T>(method:BitrixMethod)=>{
  assert.equal(method,'tasks.task.get');
  return [] as T;
 };
 try{
  await live.tickLiveSync(readOnly,{taskIds:[task.id],poll:false});
  const {exchangeOperations}=await import('../server/bitrix-monitoring.js');
  const admin={...director,role:'admin' as const};
  const waiting=(await exchangeOperations(admin,'outboundWaiting',0)).rows.find(row=>row.key===next);
  assert.equal(waiting?.blocked_by?.state,'blocked');
  assert.equal(waiting?.blocked_by?.kind,'deadline_changed');
  assert.match(waiting?.blocked_by?.error??'',/не показывает эту задачу/);
  const blocked=(await exchangeOperations(admin,'outboundErrors',0)).rows.find(row=>row.key===head);
  assert.equal(blocked?.attempts,1);
  assert.equal(blocked?.external_id,externalId);
  await assert.rejects(exchangeOperations(anna,'outboundErrors',0),/администратору/);
 }finally{
  await db.pool.query("UPDATE bitrix_operations SET state='canceled' WHERE event_id=ANY($1::uuid[])",[[head,next]]);
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1',[task.id]);
 }
});

test('a root task blocked before creation uses the linked employee and keeps the local owner on refresh',async()=>{
 const root=(await db.pool.query<User>(`INSERT INTO users(id,name,role,branch_id,position,root_access)
  VALUES('fixture-root','Владелец','admin','Офис','Владелец',true) RETURNING *`)).rows[0];
 const request=Object.assign(transport,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 const {queueRefresh}=await import('../server/bitrix-events.js');
 const {tickInboundTasks}=await import('../server/bitrix-inbound.js');
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 let id:string|undefined;
 try{
  ({id}=await workflow.createTask(root,{title:'Задача рабочего профиля владельца',description:'Сверка создания',assigneeId:anna.id,
   price:100,deadline:null,plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null}));
  const before=calls.length;
  await live.tickLiveSync(request,{taskIds:[id],poll:false});
  const op=(await db.pool.query("SELECT event_id,state,phase FROM bitrix_operations WHERE task_id=$1 AND payload->>'kind'='created'",[id])).rows[0];
  assert.equal(op.state,'blocked');assert.equal(op.phase,'reading');
  assert.equal(calls.slice(before).filter(call=>call.method==='tasks.task.add').length,0);
  await db.pool.query('UPDATE users SET owner_work_profile_id=$2 WHERE id=$1',[root.id,director.id]);
  await live.recoverOperation(request,op.event_id,'retry');
  await live.tickLiveSync(request,{taskIds:[id],poll:false});
  const additions=calls.slice(before).filter(call=>call.method==='tasks.task.add');
  assert.equal(additions.length,1);
  assert.equal(additions[0].body.fields.CREATED_BY,'201');
  assert.equal(additions[0].body.fields.RESPONSIBLE_ID,'202');
  const link=(await db.pool.query<{external_id:string}>('SELECT external_id::text FROM bitrix_task_links WHERE task_id=$1',[id])).rows[0];
  assert(link);
  remote.get(link.external_id)!.title='Название изменилось в Битрикс24';
  await queueRefresh(db.pool,request.portal,'task_inbound',link.external_id);
  await tickInboundTasks(request,link.external_id);
  const refreshed=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
  assert.equal(refreshed.title,'Название изменилось в Битрикс24');
  assert.equal(refreshed.creator_id,root.id);
  const integration=await fields.taskIntegration(root,id);
  assert.equal(integration.changes?.find(row=>row.field==='Постановщик')?.matched,true);
  assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM bitrix_user_links WHERE external_id=201")).rows[0].n,1);
 }finally{
  await db.pool.query("UPDATE bitrix_operations SET state='canceled' WHERE task_id=$1 AND state<>'sent'",[id]);
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
 }
});

test('live audit compares linked tasks without refreshing the cache or queuing task changes',async()=>{
 const {auditBitrixTasks}=await import('../server/bitrix-audit.js');
 const task=await makeLinked('9797'),missing=await makeLinked('9796');
 const portalTask=remote.get('9797')!;
 await db.pool.query("UPDATE tasks SET bitrix_task_control=true WHERE id=$1",[task.id]);
 await db.pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id,state,error)
  VALUES('fixture.bitrix24.ru','task','9797','blocked','Ошибка тестовой привязки')`);
 await db.pool.query(`INSERT INTO bitrix_event_inbox(portal,dedupe_key,event,data,occurred_at)
  VALUES('fixture.bitrix24.ru','fixture-audit-event','ONTASKUPDATE','{"taskId":"9797"}','2026-12-10T12:00:00Z')`);
 const snapshot=async()=>(await db.pool.query(`SELECT t.version,s.raw,l.checked_at,
  (SELECT count(*) FROM bitrix_operations WHERE task_id=t.id) AS outbound,
  (SELECT count(*) FROM bitrix_refresh_queue WHERE external_id=l.external_id::text) AS inbound
  FROM tasks t JOIN bitrix_task_links l ON l.task_id=t.id JOIN bitrix_task_snapshots s USING(external_id)
  WHERE t.id=$1`,[task.id])).rows[0];
 const before=await snapshot();
 Object.assign(portalTask,{responsibleId:'203',deadline:'2026-12-10T18:00:00+03:00',changedDate:'2026-12-10T15:00:00+03:00'});
 delete portalTask.createdBy;
 remote.delete('9796');
 const request:BitrixRequest=Object.assign(async<T>(method:BitrixMethod,params:any)=>{
  if(method==='tasks.task.get')return {task:remote.get(params.taskId)} as T;
  assert.equal(method,'tasks.task.list');
  assert(params.filter.ID.length<=40);
  return {tasks:params.filter.ID.flatMap((id:string)=>remote.has(id)?[remote.get(id)]:[])} as T;
 },{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 try{
  const single=await auditBitrixTasks(request,'9797','UF_PRICE');
  assert('findings' in single);
  assert.deepEqual(single.findings[0].differences,['assignee']);
  assert.deepEqual(single.findings[0].unknown,['creator']);
  assert.equal(single.findings[0].inboundState,'blocked');
  assert.equal(single.findings[0].inboundError,'Ошибка тестовой привязки');
  assert.equal(single.findings[0].outboundState,null);
  assert.equal(single.findings[0].bitrixChangedAt,'2026-12-10T12:00:00.000Z');
  assert.equal(single.recentEvents?.[0]?.event,'ONTASKUPDATE');
  assert.deepEqual(single.findings[0].fields?.find(field=>field.field==='assignee'),
   {field:'assignee',local:'202',bitrix:'203',state:'different'});
  const bulk=await auditBitrixTasks(request,undefined,'UF_PRICE');
  assert('findings' in bulk);
  assert(bulk.summary.withDifferences>=1);
  assert(bulk.summary.byInboundState.blocked>=1);
  assert(bulk.summary.byOutboundState.none>=1);
  assert.deepEqual(bulk.findings.find(row=>row.id==='9797')?.differences,['assignee']);
  assert.equal(bulk.findings.find(row=>row.id==='9796')?.bitrixAvailable,false);
  assert.deepEqual(await auditBitrixTasks(request,'9795'),{id:'9795',linked:false});
  assert.deepEqual(await snapshot(),before);
 }finally{
  await db.pool.query("DELETE FROM bitrix_refresh_queue WHERE portal='fixture.bitrix24.ru' AND external_id='9797'");
  await db.pool.query("DELETE FROM bitrix_event_inbox WHERE dedupe_key='fixture-audit-event'");
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=ANY($1)',[[task.id,missing.id]]);
 }
});

test('a Bitrix price change keeps a pending request with its new version and price',async()=>{
 const linked=await makeLinked('9798');
 await live.tickLiveSync(transport,{taskIds:[linked.id],poll:false});
 const task=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[linked.id])).rows[0];
 const {id}=await service.requestApproval(anna,task.id,{type:'deadline',reason:'Требуется время на проверку исходных данных',
  plan:'Проверить данные и отправить результат',proposedDeadline:deadlineInDays(14),expectedVersion:task.version});
 const old=(await db.pool.query('SELECT * FROM approvals WHERE id=$1',[id])).rows[0];
 remote.get('9798')!.ufPrice=7488;
 await live.tickLiveSync(transport,{taskIds:[task.id],poll:false});
 const current=(await db.pool.query('SELECT * FROM approvals WHERE id=$1',[id])).rows[0];
 assert.equal(current.state,'pending');
 assert.equal(current.task_version,task.version+1);
 assert.equal(current.current_step,old.current_step);
 assert.equal(current.action_revision,old.action_revision+1);
 assert.equal(current.task_change.source,'bitrix');
 assert.deepEqual(current.task_change.fields,[{field:'price',before:10000,after:7488}]);
 const approver=(await db.pool.query<User>('SELECT * FROM users WHERE id=$1',[old.route[old.current_step].userId])).rows[0];
 await assert.rejects(()=>service.decide(approver,id,{decision:'approve',comment:'Подтвердил перенос',expectedRevision:old.action_revision}),/Версия согласования/);
 assert.equal((await service.decide(approver,id,{decision:'approve',comment:'Подтвердил перенос',expectedRevision:current.action_revision})).state,old.route.length===1?'approved':'pending');
 await db.pool.query("UPDATE bitrix_operations SET state='canceled' WHERE task_id=$1 AND state='pending'",[task.id]);
 await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1',[task.id]);
});

test('new RUSPET task creates one Bitrix task even if the result is lost and the webhook arrives first',async()=>{
 const portal='fixture.bitrix24.ru';
 const request=Object.assign(transport,{portal,mode:'webhook' as const});
 const {queueRefresh}=await import('../server/bitrix-events.js');
 const {tickInboundTasks}=await import('../server/bitrix-inbound.js');
 const {taskIntegration}=await import('../server/bitrix-fields.js');
 const {ruspetTaskReference}=await import('../server/bitrix-task-reference.js');
 await db.pool.query("UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1");
 try {
  const title='Новая связанная задача через РУСПЭТ',description='Проверить данные заявки';
  const task=await workflow.createTask(director,{title,description,assigneeId:anna.id,price:7488,deadline:deadlineInDays(30),
   plannedStart:null,plannedEnd:null,important:true,customerRisk:false,parentId:null});
  await service.addComment(anna,task.id,'Комментарий в ожидании создания');
  assert.equal((await taskIntegration(director,task.id)).state,'pending');
  const before=calls.length;
  lostCreation=true;
  await live.tickLiveSync(request,{taskIds:[task.id]});
  lostCreation=false;
  const op=(await db.pool.query("SELECT * FROM bitrix_operations WHERE task_id=$1 AND payload->>'kind'='created'",[task.id])).rows[0];
  assert.equal(op.state,'uncertain');
  const remoteTask=[...remote.values()].find(row=>row.title===title)!;
  assert.equal(ruspetTaskReference(remoteTask.description),task.id);
  assert.equal(remoteTask.createdBy,'201');assert.equal(remoteTask.responsibleId,'202');assert.equal(remoteTask.ufPrice,7488);
  await queueRefresh(db.pool,portal,'task_inbound_new',remoteTask.id);
  const webhook=await tickInboundTasks(request,remoteTask.id);
  assert(webhook?.result&&'linkedCreation' in webhook.result);
  assert.equal((await db.pool.query('SELECT id FROM tasks WHERE id=$1',[remoteTask.id])).rowCount,0);
  assert.equal((await db.pool.query('SELECT state FROM bitrix_operations WHERE event_id=$1',[op.event_id])).rows[0].state,'sent');
  await queueRefresh(db.pool,portal,'task_inbound_new',remoteTask.id);
  await tickInboundTasks(request,remoteTask.id);
  assert.equal((await db.pool.query('SELECT id FROM tasks WHERE id=$1',[remoteTask.id])).rowCount,0);
  const login=await fetch(base+'/api/demo/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:director.id})});
  assert.equal(login.status,200);
  const response=await fetch(base+'/api/tasks/'+remoteTask.id,{headers:{Cookie:login.headers.get('set-cookie')!.split(';')[0]}});
  assert.equal(response.status,200);
  const publicTask=(await response.json()).task;
  assert.equal(publicTask.id,task.id);
  assert.equal(publicTask.bitrix_id,remoteTask.id);
  assert.equal((await service.visibleTasks(anna)).find(row=>row.id===task.id)?.bitrix_id,remoteTask.id);
  await live.tickLiveSync(request,{taskIds:[task.id]});
  assert.equal((await taskIntegration(director,task.id)).externalId,remoteTask.id);
  assert.equal(calls.slice(before).filter(call=>call.method==='tasks.task.add').length,1);
  assert(messages.get(remoteTask.id)?.some(msg=>msg.text.includes('Комментарий в ожидании создания')));
  assert.equal((await db.pool.query('SELECT description FROM tasks WHERE id=$1',[task.id])).rows[0].description,description);
  const {refreshDeadlineHistory,loadDeadlineHistories}=await import('../server/deadline-history.js');
  remoteTask.deadlineHistory=[{id:4,field:'DEADLINE',createdDate:'2026-11-03T12:15:00+03:00',
   value:{from:'02.11.2026 17:00:00',to:'2026-11-03T17:00:00+03:00'},user:{name:'Мария',lastName:'Орлова'}}];
  await refreshDeadlineHistory(request,remoteTask.id);
  await db.pool.query(`INSERT INTO bitrix_task_activity(task_id,kind,external_id,occurred_at,author,body) VALUES
   ($1,'comment',810,'2026-11-05T09:00:00Z','Мария Орлова','[B]Причина переноса:[/B] клиент попросил перенести встречу на 03.11.'),
   ($1,'comment',811,'2026-11-03T09:15:00Z','Битрикс24','Изменён крайний срок на 03.11.'),
   ($1,'comment',812,'2026-11-03T09:15:00Z','Мария Орлова','Цена задачи на 03.11 была пересчитана'),
   ($1,'comment',813,'2026-11-03T09:16:00Z','Мария Орлова','Причина переноса: договорились на 04.11.')`,[task.id]);
  await db.pool.query(`INSERT INTO bitrix_task_results(task_id,external_id,comment_id,occurred_at,author,body,files) VALUES
   ($1,71,814,'2026-11-02T10:00:00Z','Анна','[p]Образцы пока в пути. Изменить срок на 03.11.2026[/p]','[]'),
   ($1,72,NULL,'2026-11-02T11:00:00Z','Анна','Поставка согласована на 05.11.','[]'),
   ($1,73,NULL,'2026-11-02T12:00:00Z','Анна','Работа принята, документ подписан.','[]')`,[task.id]);
  await db.pool.query(`INSERT INTO bitrix_task_activity(task_id,kind,external_id,occurred_at,author,body)
   VALUES($1,'comment',814,'2026-11-02T10:00:00Z','Анна','Образцы пока в пути. Изменить срок на 03.11.2026')`,[task.id]);
  await db.pool.query(`INSERT INTO task_events(id,task_id,kind,message,data,created_at)
   VALUES(gen_random_uuid(),$1,'source_refreshed','Задержанный снимок выгрузки',$2,'2026-11-08T12:00:00Z')`,
   [task.id,JSON.stringify({before:{deadline:'2026-11-02T14:00:00.000Z'},after:{deadline:'2026-11-03T14:00:00.000Z'}})]);
  await db.pool.query(`INSERT INTO bitrix_task_results(task_id,external_id,occurred_at,author,body,files) VALUES
   ($1,74,'2026-11-03T08:45:00Z','Анна','Клиент ждёт образцы. Прошу перенести срок на 04.11.02026','[]'),
   ($1,75,'2026-11-03T08:48:00Z','Анна','Клиент ждёт другую поставку. Прошу перенести срок на 05.11.2026','[]')`,[task.id]);
  const history=(await loadDeadlineHistories(db.pool,[task.id]))[task.id];
  assert.deepEqual(history.map(({from,to,author})=>({from,to,author})),[
   {from:'2026-11-02T14:00:00.000Z',to:'2026-11-03T14:00:00.000Z',author:'Мария Орлова'}]);
  assert.deepEqual(history[0].comments?.map(({text,source})=>({text,source})),[
   {text:'Образцы пока в пути. Изменить срок на 03.11.2026',source:'result'},
   {text:'Клиент ждёт образцы. Прошу перенести срок на 04.11.02026',source:'result'},
   {text:'Причина переноса: клиент попросил перенести встречу на 03.11.',source:'comment'}
  ]);
  assert.deepEqual(calls.at(-1)?.body.filter,{FIELD:'DEADLINE'});
  await db.pool.query('DELETE FROM bitrix_refresh_queue WHERE portal=$1 AND external_id=$2',[portal,remoteTask.id]);
 }finally{
  lostCreation=false;
  await db.pool.query("UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1");
 }
});

test('a closure request mirrors Bitrix control and either side can accept or return it once',async()=>{
 const request=Object.assign(transport,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 const {queueRefresh}=await import('../server/bitrix-events.js');
 const {tickInboundTasks}=await import('../server/bitrix-inbound.js');
 const id='9714',portalTask={id,chatId:id,title:'Обычная приёмка по обе стороны',description:'Сверка приёмки',
  status:'2',responsibleId:'202',createdBy:'201',createdDate:new Date().toISOString(),taskControl:'Y',deadline:null};
 remote.set(id,portalTask);
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 const refresh=async(resource='task_inbound')=>{
  await queueRefresh(db.pool,request.portal,resource,id);
  const updated=await tickInboundTasks(request,id);
  assert(updated?.result,JSON.stringify(updated));
  assert('conflict' in updated.result);
  assert.equal(updated.result.conflict,false);
 };
 const view=()=>service.detail(director,id);
 const send=()=>live.tickLiveSync(request,{taskIds:[id],poll:false});
 try{
  await refresh('task_inbound_new');
  const first=await service.requestApproval(anna,id,{type:'completion',reason:'Результат готов к проверке',plan:'Работа выполнена',expectedVersion:1});
  assert.equal((await view()).task.status,'review');
  assert.equal((await view()).submissions[0].state,'review');
  await send();
  assert.equal(portalTask.status,'4');
  // Return before the incoming worker has ever pulled the intermediate status.
  portalTask.status='2';
  await refresh();await refresh();
  let detail=await view();
  assert.equal(detail.task.status,'active');
  assert.equal(detail.submissions[0].state,'returned');
  assert.equal(detail.approvals.find(item=>item.id===first.id)?.state,'rejected');
  assert.equal(detail.events.filter(item=>item.kind==='review_returned').length,1);
  assert.equal((await send()).sent,0);

  await workflow.reviewTask(anna,id,'submit','Тестовый результат исправлен',detail.task.version);
  await send();
  assert.equal(portalTask.status,'4');
  await workflow.reviewTask(director,id,'return','Нужно уточнить результат',(await view()).task.version);
  await send();
  assert.equal(portalTask.status,'2');
  const returned=nativeResults.get(id)?.filter(item=>item.text.endsWith('Нужно уточнить результат'))??[];
  assert.equal(returned.length,1);
  assert.match(returned[0].text,new RegExp('^'+director.name+' · '));
  assert.equal(returned[0].text.includes('[ruspet:'),false);
  assert.equal(returned[0].text.includes('МСК'),false);
  await refresh();

  await workflow.reviewTask(anna,id,'submit','Тестовый результат дополнен',(await view()).task.version);
  await send();
  assert.equal(portalTask.status,'4');
  portalTask.status='5';
  await refresh();await refresh();
  detail=await view();
  assert.equal(detail.task.status,'completed');
  assert.equal(detail.submissions[0].state,'accepted');
  assert.equal(detail.events.filter(item=>item.kind==='task_completed').length,1);
  assert.equal((await send()).sent,0);

  portalTask.status='2';
  await refresh();
  portalTask.status='4';
  await refresh();
  detail=await view();
  assert.equal(detail.task.status,'review');
  await workflow.reviewTask(director,id,'accept','Результат принят в РУСПЭТ',detail.task.version);
  await send();
  assert.equal(portalTask.status,'5');
 }finally{
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
 }
});

test('task details load on demand and a confirmed result requirement synchronizes both ways',async()=>{
 const request=Object.assign(transport,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 const {queueRefresh}=await import('../server/bitrix-events.js');
 const {tickInboundTasks}=await import('../server/bitrix-inbound.js');
 const id='9715',task={id,chatId:id,title:'Сверка дополнительных полей',description:'Данные фикстуры',
  status:'3',responsibleId:'202',createdBy:'201',createdDate:new Date().toISOString(),taskControl:'Y',deadline:null,
  taskRequireResult:'N',auditors:['203'],groupId:12,ufTaskWebdavFiles:['77'],allowChangeDeadline:'N'};
 remote.set(id,task);
 await db.pool.query("UPDATE bitrix_event_capture SET enabled=true,portal=$1,mode='online' WHERE id=1",[request.portal]);
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 const login=await fetch(base+'/api/demo/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:director.id})});
 const headers={Cookie:login.headers.get('set-cookie')!.split(';')[0]};
 const {bitrixTaskDetails}=await import('../server/bitrix-task-details.js');
 const {taskBitrixFile}=await import('../server/bitrix-task-files.js');
 const root=await mkdtemp(join(tmpdir(),'ruspet-bitrix-task-file-'));
 const {rows:[gate]}=await db.pool.query('SELECT portal,next_at FROM bitrix_rest_gate WHERE id=1');
 const oldDirectory=process.env.BITRIX_TASK_DOWNLOAD_DIR;
 process.env.BITRIX_TASK_DOWNLOAD_DIR=root;
 try{
  await queueRefresh(db.pool,request.portal,'task_inbound_new',id);
  assert.equal((await tickInboundTasks(request,id))?.id,id);
  assert.equal((await bitrixTaskDetails(director,id,true,true))?.checklist.state,'pending');
  for(let i=0;i<3;i++)assert((await tickInboundTasks(request,id))?.result);
  const details=await bitrixTaskDetails(director,id,true,true);
  assert.deepEqual(details?.people,[{id:'203',role:'auditor',name:ivan.name}]);
  assert.equal(details?.checklist.items[1].parentId,'81');
  assert(details?.settings.some(item=>item.label==='Статус в Битрикс24'&&item.value==='Выполняется'));
  assert(details?.settings.some(item=>item.value==='Проект фикстуры'));
  assert(details?.settings.some(item=>item.label==='Автозавершение по подзадачам'&&item.value==='Да'));
  const stored=(await service.detail(director,id)).task;
  assert.equal(stored.result_required,false);
  assert.equal(stored.status,'active');
  await workflow.editTask(director,id,{title:task.title,description:task.description,assigneeId:anna.id,deadline:null,
   plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null,resultRequired:true},stored.version,'Запись признака результата');
  assert.equal((await live.tickLiveSync(request,{taskIds:[id],poll:false})).sent,1);
  assert.equal(task.taskRequireResult,'Y');
  const info=await fetch(base+'/api/tasks/'+id+'/bitrix-details?expanded=1',{headers});
  assert.equal(info.status,200);
  const file={source:'task' as const,owner:id,fileId:'77'};
  await assert.rejects(taskBitrixFile(ivan,id,file,true,false),{status:404});
  await assert.rejects(taskBitrixFile(director,id,{...file,fileId:'999'},true,false),{status:404});
  await db.pool.query('UPDATE bitrix_rest_gate SET portal=$1,next_at=now() WHERE id=1',[request.portal]);
  const binary=mock.method(globalThis,'fetch',async()=>new Response('mock'));
  const stat=fsPromises.stat;
  const posixMode=process.platform==='win32'?mock.method(fsPromises,'stat',async(path:Parameters<typeof stat>[0])=>{
   const info=await stat(path);
   if(typeof path==='string'&&path.startsWith(root)&&info.isDirectory())info.mode&=~0o077;
   return info;
  }):null;
  if(posixMode)syncBuiltinESMExports();
  try{
   assert.deepEqual(await taskBitrixFile(director,id,file,true,false),{state:'pending'});
    for(let i=0;i<4;i++){const tick=await tickInboundTasks(request,id);if(tick?.resource==='task_inbound_file'){assert(tick.result,JSON.stringify(tick));break;}}
   const cached=await taskBitrixFile(director,id,file,true,true);
   assert.equal(cached.state,'ready');
   if(cached.state==='ready')assert.equal(await readFile(cached.path,'utf8'),'mock');
   assert.equal(binary.mock.callCount(),1);
   }finally{binary.mock.restore();if(posixMode){posixMode.mock.restore();syncBuiltinESMExports();}}
  const download=await fetch(base+'/api/tasks/'+id+'/bitrix-files/task/'+id+'/77?download=1',{headers});
  assert.equal(download.status,200);
  assert.match(download.headers.get('content-disposition')??'',/^attachment/);
  assert.equal(await download.text(),'mock');
 }finally{
  if(oldDirectory===undefined)delete process.env.BITRIX_TASK_DOWNLOAD_DIR;else process.env.BITRIX_TASK_DOWNLOAD_DIR=oldDirectory;
  await rm(root,{force:true,recursive:true});
  await db.pool.query('UPDATE bitrix_rest_gate SET portal=$1,next_at=$2 WHERE id=1',[gate.portal,gate.next_at]);
  await db.pool.query('UPDATE bitrix_event_capture SET enabled=false WHERE id=1');
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
 }
});

test('deadline requests become Bitrix results without changing status and a lost acknowledgement is recovered once',async()=>{
 const task=await makeLinked('9716');
 const request=Object.assign(transport,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 try{
  const future=deadlineInDays(4);
  const reason='Клиент перенёс согласование документов',stamp=(value:string)=>businessDay(value).split('-').reverse().join(' ');
  const expected=['Кто запросил: '+anna.name,'Текущий крайний срок: '+stamp(task.deadline!),
   'Предложенный крайний срок: '+stamp(future),'Комментарий:',reason].join('\n');
  nativeResults.set('9716',[{id:1,taskId:'9716',text:expected}]);
  const approval=await service.requestApproval(anna,task.id,{type:'deadline',reason,proposedDeadline:future,expectedVersion:task.version});
  assert(approval.id);
  loseResultAck=true;
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  loseResultAck=false;
  const {rows:[op]}=await db.pool.query("SELECT event_id,state,phase FROM bitrix_operations WHERE task_id=$1 AND payload->>'kind'='approval_requested'",[task.id]);
  assert.equal(op.state,'uncertain');
  assert.equal(op.phase,'tasks.task.result.add');
  await live.recoverOperation(request,op.event_id,'verify');
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  assert.equal(remote.get('9716')?.status,'2');
  assert.equal(remote.get('9716')?.deadline,task.deadline);
  const created=nativeResults.get('9716');
  assert.deepEqual(created?.map(item=>item.text),[expected,expected]);
  assert.equal((await db.pool.query('SELECT result_external_id FROM bitrix_operations WHERE event_id=$1',[op.event_id])).rows[0].result_external_id,'2');
 }finally{
  loseResultAck=false;
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1',[task.id]);
 }
});

test('result files reach Bitrix and a lost attachment acknowledgement does not duplicate the file',async()=>{
 const task=await makeLinked('9717'),portal=remote.get('9717')!;
 const {uploadResultFile}=await import('../server/task-result-files.js');
 const {BitrixError}=await import('../server/bitrix-rest.js');
 const file=await uploadResultFile(anna,task.id,randomUUID(),'fixture.txt',Buffer.from('fixture'));
 const originalFolder=process.env.BITRIX_TASK_FILES_FOLDER_ID;
 process.env.BITRIX_TASK_FILES_FOLDER_ID='871';
 portal.ufTaskWebdavFiles=[];
 let uploads=0,attachments=0;
 const request:BitrixRequest=async<T>(method:BitrixMethod,body:any,observe?:Parameters<BitrixRequest>[2],options?:Parameters<BitrixRequest>[3]):Promise<T>=>{
  if(method==='disk.folder.uploadfile'){
   uploads++;
   assert.equal(body.id,871);
   assert.deepEqual(body.fileContent,[body.data.NAME,Buffer.from('fixture').toString('base64')]);
   return {ID:'811',NAME:body.data.NAME} as T;
  }
  if(method==='tasks.task.files.attach'){
   attachments++;
   assert.deepEqual(body,{taskId:9717,fileId:811});
   portal.ufTaskWebdavFiles=['812'];
   throw new BitrixError('Подтверждение потеряно','uncertain');
  }
  if(method==='disk.attachedObject.get'&&body.id===812)return {ID:'812',OBJECT_ID:'811'} as T;
  return transport<T>(method,body,observe,options);
 };
 request.portal='fixture.bitrix24.ru';
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 try{
  await workflow.reviewTask(anna,task.id,'record','Проверка передачи файла',task.version,[file.id]);
  assert.equal((await live.tickLiveSync(request,{taskIds:[task.id],poll:false})).sent,0);
  const {rows:[op]}=await db.pool.query("SELECT event_id,state,phase FROM bitrix_operations WHERE task_id=$1 AND payload->>'kind'='result_recorded'",[task.id]);
  assert.deepEqual([op.state,op.phase],['uncertain','tasks.task.files.attach']);
  await live.recoverOperation(request,op.event_id,'verify');
  assert.equal((await live.tickLiveSync(request,{taskIds:[task.id],poll:false})).sent,1);
  assert.deepEqual([uploads,attachments],[1,1]);
  assert.equal(nativeResults.get('9717')?.length,1);
  assert.equal((await db.pool.query('SELECT attachment_id FROM bitrix_result_attachments WHERE result_file_id=$1',[file.id])).rows[0].attachment_id,'812');
 }finally{
  if(originalFolder===undefined)delete process.env.BITRIX_TASK_FILES_FOLDER_ID;
  else process.env.BITRIX_TASK_FILES_FOLDER_ID=originalFolder;
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1',[task.id]);
 }
});

test('a linked comment is edited and removed without leaving a duplicate in the task discussion',async()=>{
 const task=await makeLinked('9718');
 const request:BitrixRequest=async<T>(method:BitrixMethod,body:any,observe?:Parameters<BitrixRequest>[2],options?:Parameters<BitrixRequest>[3]):Promise<T>=>{
  if(method==='im.message.update'||method==='im.message.delete'){
   const list=messages.get('9718')!;
   const index=list.findIndex(item=>String(item.id)===body.MESSAGE_ID);
   assert(index>=0);
   if(method==='im.message.update')list[index].text=body.MESSAGE;
   else list.splice(index,1);
   return true as T;
  }
  return transport<T>(method,body,observe,options);
 };
 request.portal='fixture.bitrix24.ru';
 const {syncActivity}=await import('../server/bitrix-sync.js');
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 try{
  await service.addComment(anna,task.id,'Первоначальный комментарий');
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  await syncActivity(request,task.id,undefined,{commentsOnly:true});
  const {rows:[comment]}=await db.pool.query("SELECT id,revision FROM comments WHERE task_id=$1",[task.id]);
  assert.equal((await service.taskBitrixDiscussion(anna,task.id,false)).messages.length,0);
  await service.changeOwnComment(anna,task.id,comment.id,comment.revision,'Исправленный комментарий');
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  assert.match(messages.get('9718')![0].text,/Исправленный комментарий/);
  messages.get('9718')![0].text='Уточнение из Битрикса';
  await syncActivity(request,task.id,undefined,{commentsOnly:true});
  const {rows:[updated]}=await db.pool.query("SELECT body,revision FROM comments WHERE id=$1",[comment.id]);
  assert.equal(updated.body,'Уточнение из Битрикса');
  await service.changeOwnComment(anna,task.id,comment.id,updated.revision,null);
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  assert.equal(messages.get('9718')?.length,0);
  assert.equal((await service.detail(anna,task.id)).comments.length,0);
 }finally{
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1',[task.id]);
 }
});

test('checklist edits and participant changes are written and verified without replacing an external observer',async()=>{
 const task=await makeLinked('9719'),portal=remote.get('9719')!;
 portal.auditors=['799'];portal.accomplices=[];
 const {queueBitrixChecklistChange,queueBitrixMemberChange}=await import('../server/bitrix-task-content.js');
 const {refreshBitrixChecklist}=await import('../server/bitrix-task-details.js');
 const item={ID:'81',TASK_ID:'9719',PARENT_ID:'0',TITLE:'Подготовить документы',IS_COMPLETE:'N'};
 const request:BitrixRequest=async<T>(method:BitrixMethod,body:any,observe?:Parameters<BitrixRequest>[2],options?:Parameters<BitrixRequest>[3]):Promise<T>=>{
  if(method==='task.checklistitem.getlist')return [{...item}] as T;
  if(method==='task.checklistitem.update'){
   assert.equal(body.ITEMID,item.ID);
   Object.assign(item,body.FIELDS);
   return null as T;
  }
  if(method==='tasks.task.update'&&body.fields.AUDITORS){
   portal.auditors=body.fields.AUDITORS;
   if(body.fields.ACCOMPLICES)portal.accomplices=body.fields.ACCOMPLICES;
   return {task:{...portal}} as T;
  }
  return transport<T>(method,body,observe,options);
 };
 request.portal='fixture.bitrix24.ru';
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 try{
  await live.readLiveTask(request,'9719');
  await refreshBitrixChecklist(request,'9719');
  await queueBitrixChecklistChange(anna,task.id,{action:'update',before:{id:'81',title:item.TITLE,done:false},
   title:'Проверить документы',done:true});
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  assert.equal(item.IS_COMPLETE,'Y');
  assert.equal((await db.pool.query('SELECT items FROM bitrix_task_checklists WHERE task_id=$1',[task.id])).rows[0].items[0].title,item.TITLE);
  const {operationId}=await queueBitrixMemberChange(director,task.id,{before:{auditors:['799'],accomplices:[]},editAuditors:[ivan.id],editAccomplices:[]});
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  assert.deepEqual(portal.auditors,['203','799']);
  assert.equal((await db.pool.query('SELECT state FROM bitrix_operations WHERE event_id=$1',[operationId])).rows[0].state,'sent');
 }finally{
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1',[task.id]);
 }
});

test('a different deadline received from Bitrix withdraws the approval, while the proposed deadline preserves it',async()=>{
 const externalId='9726';
 const request=Object.assign(transport,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 const {queueRefresh}=await import('../server/bitrix-events.js');
 const {tickInboundTasks}=await import('../server/bitrix-inbound.js');
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 remote.set(externalId,{id:externalId,title:'Тестовая задача для сверки срока',description:'Сверка согласования',
  status:'2',responsibleId:'202',createdBy:'201',createdDate:new Date().toISOString(),deadline:deadlineInDays(2)});
 const propose=async(version:number,deadline:string)=>service.requestApproval(anna,externalId,{type:'deadline',
  reason:'Проверяем новый график клиента',proposedDeadline:deadline,expectedVersion:version});
 const refresh=async(deadline:string)=>{
  Object.assign(remote.get(externalId)!,{deadline});
  await queueRefresh(db.pool,request.portal,'task_inbound',externalId);
  const inbound=await tickInboundTasks(request,externalId);
  assert.ok(inbound?.result,JSON.stringify(inbound));
  return service.detail(anna,externalId);
 };
 try{
  await queueRefresh(db.pool,request.portal,'task_inbound_new',externalId);
  const adopted=await tickInboundTasks(request,externalId);
  assert.ok(adopted?.result,JSON.stringify(adopted));
  const {task}=await service.detail(anna,externalId);
  const proposed=deadlineInDays(4);
  const {id}=await propose(task.version,proposed);
  assert.equal((await refresh(proposed)).approvals.find(approval=>approval.id===id)?.state,'pending');
  // Same calendar day, different time.
  const other=new Date(Date.parse(proposed)+60000).toISOString();
  const detail=await refresh(other);
  const withdrawn=detail.approvals.find(approval=>approval.id===id);
  assert.equal(detail.task.deadline,other);
  assert.equal(withdrawn?.state,'stale');
  assert.ok(withdrawn?.canceled_at);
  assert.ok(detail.events.some(event=>event.kind==='approval_canceled'&&event.data.approvalId===id));
  assert.equal((await db.pool.query("SELECT count(*)::int AS active FROM outbox WHERE dedupe_key LIKE $1 AND withdrawn_at IS NULL",['approval:'+id+':%'])).rows[0].active,0);
  await db.pool.query('UPDATE tasks SET deadline_reviewers=$2 WHERE id=$1',[externalId,['admin']]);
  const next=await propose(detail.task.version,deadlineInDays(6));
  assert.equal((await refresh(other)).approvals.find(approval=>approval.id===next.id)?.state,'pending');
  // Another exchange can cache the newer portal snapshot before the task event is processed.
  const cachedDeadline=deadlineInDays(5);
  await db.pool.query(`UPDATE bitrix_task_snapshots SET snapshot=jsonb_set(snapshot,'{deadline}',to_jsonb($2::text)),
   raw=jsonb_set(raw,'{deadline}',to_jsonb($2::text)) WHERE external_id=$1`,[externalId,cachedDeadline]);
  remote.get(externalId)!.description='В Битриксе изменили срок и уточнили описание';
  const cached=await refresh(cachedDeadline);
  assert.equal(cached.task.deadline,other);
  assert.equal(cached.approvals.find(approval=>approval.id===next.id)?.state,'stale');
  assert.equal(cached.events.filter(event=>event.kind==='approval_canceled'&&event.data.approvalId===next.id).length,1);
  assert.equal(cached.events.some(event=>event.kind==='approval_task_changed'&&event.data.approvalId===next.id),false);

  const {rows:[legacy]}=await db.pool.query(`INSERT INTO approvals(id,task_id,requester_id,type,reason,plan,proposed_deadline,task_version,state,route,route_version,created_at)
   SELECT gen_random_uuid(),$1,$2,'deadline','Проверяем старый запрос','',$3,$4,'pending',$5,version,now()-interval '2 seconds'
   FROM rule_versions ORDER BY version DESC LIMIT 1 RETURNING id,created_at`,
   [externalId,anna.id,deadlineInDays(7),cached.task.version,JSON.stringify([{userId:director.id,label:'Постановщик'}])]);
  remote.get(externalId)!.deadlineHistory=[{id:'9755',field:'DEADLINE',
   createdDate:new Date(Date.parse(legacy.created_at)+1000).toISOString(),value:{from:other,to:cachedDeadline}}];
  const {refreshDeadlineHistory}=await import('../server/deadline-history.js');
  await refreshDeadlineHistory(request,externalId);
  await refreshDeadlineHistory(request,externalId);
  const repaired=await service.detail(anna,externalId);
  assert.equal(repaired.approvals.find(approval=>approval.id===legacy.id)?.state,'stale');
  assert.equal(repaired.events.filter(event=>event.kind==='approval_canceled'&&event.data.approvalId===legacy.id).length,1);
  // A new request opened after the portal change stays open on repeat reads.
  const newer=await propose(repaired.task.version,deadlineInDays(8));
  assert.equal((await refresh(cachedDeadline)).approvals.find(approval=>approval.id===newer.id)?.state,'pending');
 }finally{
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
 }
});

test('a confirmed Bitrix closure finishes additional acceptance even with a pending outbound submission',async()=>{
 const request=Object.assign(transport,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 const {queueRefresh}=await import('../server/bitrix-events.js');
 const {tickInboundTasks}=await import('../server/bitrix-inbound.js');
 const {setTaskReviewers}=await import('../server/task-reviewers.js');
 const admin=(await db.pool.query<User>("SELECT * FROM users WHERE id='admin'")).rows[0];
 const id='9711',portalTask={id,chatId:id,title:'Тестовая задача с дополнительной приёмкой',description:'Сверка приёмки',
  status:'2',responsibleId:'202',createdBy:'201',createdDate:new Date().toISOString(),taskControl:'Y',deadline:null};
 remote.set(id,portalTask);
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 const refresh=async()=>{
  await queueRefresh(db.pool,request.portal,'task_inbound',id);
  const refreshed=await tickInboundTasks(request,id);
  assert(refreshed?.result,JSON.stringify(refreshed));
  assert('conflict' in refreshed.result);
  return refreshed.result.conflict;
 };
 try{
  await queueRefresh(db.pool,request.portal,'task_inbound_new',id);
  assert.equal((await tickInboundTasks(request,id))?.id,id);
  await setTaskReviewers(director,id,{revision:0,deadline:[],completion:[admin.id]});
  await workflow.reviewTask(anna,id,'submit','Тестовый результат выполнен',1);
  const approval=(await service.detail(director,id)).approvals.find(row=>row.type==='completion'&&row.state==='pending')!;
  await service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0});
  assert.equal(await refresh(),false);
  assert.equal((await service.detail(director,id)).task.status,'review');
  portalTask.status='4';
  assert.equal(await refresh(),false);
  portalTask.status='5';
  assert.equal(await refresh(),false);
  assert.equal(await refresh(),false);
  const detail=await service.detail(director,id);
  assert.equal(detail.task.status,'completed');
  assert.equal(detail.approvals.find(row=>row.id===approval.id)?.state,'approved');
  assert.equal(detail.submissions[0].state,'accepted');
  assert.equal(detail.events.filter(row=>row.kind==='task_completed').length,1);
  const oldNotices=(await db.pool.query("SELECT count(*)::int AS count FROM outbox WHERE dedupe_key LIKE $1 AND withdrawn_at IS NULL",['approval:'+approval.id+':%'])).rows[0].count;
  assert.equal(oldNotices,0);
  await live.tickLiveSync(request,{taskIds:[id],poll:false});
  assert.equal(portalTask.status,'5');
 }finally{
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false WHERE id=1');
 }
});

test('legacy live exchange sends completion when additional acceptance was local',async()=>{
 const task=await makeLinked('9712');
 const admin=(await db.pool.query<User>("SELECT * FROM users WHERE id='admin'")).rows[0];
 const {setTaskReviewers}=await import('../server/task-reviewers.js');
 await setTaskReviewers(director,task.id,{revision:0,deadline:[],completion:[admin.id]});
 await workflow.reviewTask(anna,task.id,'submit','Тестовый результат выполнен',1);
 assert.equal(remote.get('9712')?.status,'2');
 const approval=(await service.detail(director,task.id)).approvals.find(row=>row.type==='completion'&&row.state==='pending')!;
 await service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0});
 await service.decide(admin,approval.id,{decision:'approve',comment:'',expectedStep:1});
 for(let i=0;i<3;i++)await live.tickLiveSync(transport,{taskIds:[task.id],poll:false});
 const operations=(await db.pool.query("SELECT payload->>'kind' kind,state,error FROM bitrix_operations WHERE task_id=$1 ORDER BY sequence",[task.id])).rows;
 assert.equal(remote.get('9712')?.status,'5',JSON.stringify(operations));
});

test('delegated acceptance from Bitrix submits a source for its own acceptance before closing it',async()=>{
 const lead=(await db.pool.query<User>("SELECT * FROM users WHERE id='lead-msk'")).rows[0];
 await fields.mapBitrixUser(transport,lead.id,'204',true);await db.pool.query("INSERT INTO bitrix_pilot_members(user_id,pilot_role) VALUES($1,'leader')",[lead.id]);
 const source=await workflow.createTask(director,{title:'РОМ* Источник поручения',description:'Фикстура автоматической сдачи',assigneeId:lead.id,price:55000,deadline:null,plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null});
 const child=await workflow.delegateTask(lead,source.id,{assigneeId:anna.id,expectedVersion:1});
 for(const [id,externalId,owner,creator] of [[source.id,'9801','204','201'],[child.id,'9802','202','204']]){
  const task=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
  remote.set(externalId,{id:externalId,chatId:externalId,title:task.title,description:task.description,deadline:task.deadline,status:'2',responsibleId:owner,createdBy:creator,groupId:'123',taskControl:'Y',ufPrice:Number(task.price)});
  await (await import('../server/bitrix-sync.js')).linkTask(transport,id,externalId);await live.activateLiveTask(transport,id);
 }
 await workflow.reviewTask(anna,child.id,'submit','Результат делегированного поручения готов',1);await live.tickLiveSync(transport);
 assert.equal(remote.get('9802')!.status,'4');assert.equal((await db.pool.query('SELECT status FROM tasks WHERE id=$1',[source.id])).rows[0].status,'active');
 remote.get('9802')!.status='5';await live.tickLiveSync(transport);
 const states=(await db.pool.query('SELECT t.id,t.status,l.conflict FROM tasks t JOIN bitrix_task_links l ON l.task_id=t.id WHERE t.id=ANY($1)',[[source.id,child.id]])).rows;
 assert.equal(states.find(row=>row.id===source.id)?.status,'review',JSON.stringify(states));
 assert.equal((await db.pool.query('SELECT state FROM task_submissions WHERE task_id=$1 AND withdrawn_at IS NULL',[child.id])).rows[0].state,'accepted');
 const parentSubmission=(await db.pool.query('SELECT * FROM task_submissions WHERE task_id=$1',[source.id])).rows[0];assert.equal(parentSubmission.automatic,true);assert.match(parentSubmission.result,/Результат делегированного поручения готов/);
 const route=(await service.detail(director,source.id)).approvals.find(item=>item.state==='pending')!;
 await service.decide(director,route.id,{decision:'approve',comment:'',expectedStep:0});
 for(let i=0;i<2;i++)await live.tickLiveSync(transport);
 assert.equal(remote.get('9801')!.status,'5');
 assert.equal((await db.pool.query('SELECT count(*)::int n FROM delegation_auto_reviews WHERE source_id=$1',[source.id])).rows[0].n,1);
 const oldSource=await workflow.createTask(director,{title:'РОМ* Историческая сверка',description:'Фикстура первичного выравнивания',assigneeId:lead.id,price:0,deadline:null,plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null});
 const oldChild=await workflow.delegateTask(lead,oldSource.id,{assigneeId:anna.id,expectedVersion:1}),oldTask=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[oldChild.id])).rows[0];
 remote.set('9803',{id:'9803',chatId:'9803',title:oldTask.title,description:oldTask.description,deadline:null,status:'5',responsibleId:'202',createdBy:'204',groupId:'123',taskControl:'Y',ufPrice:0});
 await (await import('../server/bitrix-sync.js')).linkTask(transport,oldChild.id,'9803');await live.activateLiveTask(transport,oldChild.id,true);
 assert.equal((await db.pool.query('SELECT status FROM tasks WHERE id=$1',[oldSource.id])).rows[0].status,'active');
 // Keep the established pilot roster used by the readiness checks below.
 await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=ANY($1)',[[source.id,child.id,oldChild.id]]);
 await db.pool.query('DELETE FROM bitrix_pilot_members WHERE user_id=$1',[lead.id]);
});

test('all task fields survive staging and a live queue synchronizes edits, price, assignee, review, completion and comments in order',async()=>{
 let task=await makeLinked('901');
 const snapshot=(await db.pool.query("SELECT raw FROM bitrix_task_snapshots WHERE external_id=901")).rows[0].raw;
 assert.deepEqual(snapshot.ufNotes,{text:'Не терять вложенные значения',items:[1,2]});
 assert((calls.find(c=>c.method==='tasks.task.get')!.body.select as string[]).includes('UF_NOTES'));
 const edited={title:'РОМ* Изменена пилотная фикстура',description:task.description,assigneeId:ivan.id,price:55000,deadline:task.deadline,plannedStart:null,plannedEnd:null,important:task.important,customerRisk:task.customer_risk,parentId:null};
 await workflow.editTask(director,task.id,edited,task.version,'Проверка настоящего обмена');
 assert.equal((await fields.taskIntegration(ivan,task.id)).state,'pending');
 const result=await live.tickLiveSync(transport);assert.equal(result.sent,1);assert.equal(remote.get('901')!.ufPrice,55000);assert.equal(remote.get('901')!.responsibleId,'203');
 task=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[task.id])).rows[0];
 await workflow.reviewTask(ivan,task.id,'submit','Результат проверен и готов к приёмке',task.version);await live.tickLiveSync(transport);assert.equal(remote.get('901')!.status,'4');
 task=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[task.id])).rows[0];
 await workflow.reviewTask(director,task.id,'accept','',task.version);await live.tickLiveSync(transport);assert.equal(remote.get('901')!.status,'5');
 await service.addComment(director,task.id,'Проверка комментария из нашей системы');await live.tickLiveSync(transport);
 const writes=calls.filter(c=>c.method==='tasks.task.chat.message.send').length;await live.tickLiveSync(transport);assert.equal(calls.filter(c=>c.method==='tasks.task.chat.message.send').length,writes);
 assert.equal((await fields.taskIntegration(director,task.id)).state,'synced');
 assert.equal((await db.pool.query("SELECT count(*)::int n FROM bitrix_operations WHERE task_id=$1 AND state='sent'",[task.id])).rows[0].n,4);
 await assert.rejects(()=>fields.taskIntegration(anna,task.id),/недоступна/);
 const {lastUndo,undoLastAction}=await import('../server/undo.js');const undo=await lastUndo(director,task.id);assert(undo);await assert.rejects(()=>undoLastAction(director,undo.id),/Битрикс24/);
});

test('task acceptance can be changed independently of the result and verified against the portal snapshot',async()=>{
 const id='9713',task=await makeLinked(id),portalTask=remote.get(id)!;
 await workflow.editTask(director,task.id,{title:task.title.replace('РЗМ','РПМ'),description:task.description,deadline:task.deadline,
  plannedStart:null,plannedEnd:null,assigneeId:anna.id,important:task.important,customerRisk:task.customer_risk,
  parentId:null,acceptanceRequired:false,resultRequired:true},1,'Изменено правило приёмки');
 await live.tickLiveSync(transport,{taskIds:[task.id],poll:false});
 const integration=await fields.taskIntegration(director,task.id);
 const comparison=integration.changes?.find(row=>row.field==='Обязательная приёмка');
 assert.equal(portalTask.taskControl,'N');
 assert.equal(comparison?.matched,true);
 assert.equal(comparison?.local,false);
 assert(integration.confirmedAt);
 assert.notEqual((await service.detail(director,task.id)).task.result_required,false);
 const previous=(await db.pool.query('SELECT portal FROM bitrix_event_capture WHERE id=1')).rows[0].portal;
 try{
  await db.pool.query("UPDATE bitrix_event_capture SET portal='fixture.bitrix24.ru' WHERE id=1");
  const admin=(await db.pool.query<User>("SELECT * FROM users WHERE id='admin'")).rows[0];
  await assert.rejects(fields.requestTaskReconciliation(director,task.id),/администратору/);
  await fields.requestTaskReconciliation(admin,task.id);
  assert.equal((await db.pool.query("SELECT state FROM bitrix_refresh_queue WHERE resource='task' AND external_id=$1",[id])).rows[0].state,'pending');
 }finally{
  await db.pool.query("DELETE FROM bitrix_refresh_queue WHERE portal='fixture.bitrix24.ru' AND external_id=$1",[id]);
  await db.pool.query('UPDATE bitrix_event_capture SET portal=$1 WHERE id=1',[previous]);
 }
});

test('remote changes pull in with history; conflicts and unknown comment sends block only their task without duplicate retries',async()=>{
 let task=await makeLinked('902');remote.get('902')!.ufPrice=500000;remote.get('902')!.title='РОМ* Изменено на портале';await live.tickLiveSync(transport);
 task=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[task.id])).rows[0];assert.equal(Number(task.price),500000);assert.equal(task.title,'РОМ* Изменено на портале');
 const edit={title:'РОМ* Локальное название',description:task.description,assigneeId:anna.id,price:500000,deadline:task.deadline,plannedStart:null,plannedEnd:null,important:task.important,customerRisk:task.customer_risk,parentId:null};
 await workflow.editTask(director,task.id,edit,task.version,'Локальная правка для сверки');remote.get('902')!.title='РОМ* Конкурирующая правка';await live.tickLiveSync(transport);
 assert.equal((await fields.taskIntegration(anna,task.id)).state,'blocked');assert.equal(remote.get('902')!.title,'РОМ* Конкурирующая правка');
 const other=await makeLinked('903');await service.addComment(director,other.id,'Комментарий с неизвестным результатом отправки');lostComment=true;await live.tickLiveSync(transport);lostComment=false;
 assert.equal((await fields.taskIntegration(anna,other.id)).state,'uncertain');const writes=calls.filter(c=>c.method==='tasks.task.chat.message.send').length;
 await service.addComment(director,other.id,'Следующий комментарий ждёт сверки предыдущего');await live.tickLiveSync(transport);assert.equal(calls.filter(c=>c.method==='tasks.task.chat.message.send').length,writes);
 const uncertain=(await db.pool.query("SELECT event_id FROM bitrix_operations WHERE task_id=$1 AND state='uncertain'",[other.id])).rows[0].event_id;
 await assert.rejects(()=>live.recoverOperation(transport,uncertain,'retry'),/неизвестного/);
 const {exchangeOperations,manageExchangeOperation}=await import('../server/bitrix-monitoring.js');
 const admin={...director,role:'admin'} as User;
 assert.ok((await exchangeOperations(admin,'outboundUncertain',0)).rows.some(row=>row.key===uncertain));
 await assert.rejects(manageExchangeOperation(anna,{action:'verify',operationId:uncertain}),/администратору/);
 await assert.rejects(manageExchangeOperation(admin,{action:'retry',operationId:uncertain}),/неизвестного/);
 assert.deepEqual(await manageExchangeOperation(admin,{action:'verify',operationId:uncertain}),{state:'queued'});
 await live.tickLiveSync(transport,{taskIds:[other.id]});
 await live.tickLiveSync(transport,{taskIds:[other.id]});
 assert.equal((await db.pool.query('SELECT state FROM bitrix_operations WHERE event_id=$1',[uncertain])).rows[0].state,'sent');
 assert.equal(calls.filter(c=>c.method==='tasks.task.chat.message.send').length,writes+1);
 const pending=await makeLinked('904');await service.addComment(director,pending.id,'Комментарий ещё не ушёл и может быть отменён');
 const {lastUndo,undoLastAction}=await import('../server/undo.js');const undo=await lastUndo(director,pending.id);assert(undo);await undoLastAction(director,undo.id);
 assert.equal((await db.pool.query("SELECT count(*)::int n FROM bitrix_operations WHERE task_id=$1 AND state='canceled'",[pending.id])).rows[0].n,1);
 await db.pool.query('UPDATE bitrix_live_config SET enabled=false WHERE id=1');assert.equal((await live.tickLiveSync(transport)).paused,true);
 assert.equal((await fields.taskIntegration(anna,pending.id)).paused,true);
 const status=await (await import('../server/pilot-readiness.js')).pilotReadiness();assert.equal(status.ready,false);assert(status.checks.some(c=>c.level==='block'));
});

test('staff undo reverses a verified linked deadline in Bitrix and blocks uncertain sends',async()=>{
 const task=await makeLinked('9811');
 const admin=(await db.pool.query<User>("SELECT * FROM users WHERE id='admin'")).rows[0];
 const staff={...admin,staff_undo_access:true};
 const {staffUndoHistory,undoStaffAction}=await import('../server/undo.js');
 const request=Object.assign((...args:Parameters<BitrixRequest>)=>transport(...args),{portal:'fixture.bitrix24.ru',mode:'webhook' as const}) as BitrixRequest;
 const deadline=deadlineInDays(14);
 const previousRules=await service.config();
 const previousEnabled=(await db.pool.query('SELECT enabled FROM bitrix_live_config WHERE id=1')).rows[0].enabled;
 try{
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true,enabled=true WHERE id=1');
  await service.saveRules(admin,{...previousRules.config,routes:{deadline:['creator'],completion:['creator']}},previousRules.version);
  const approval=await service.requestApproval(anna,task.id,{type:'deadline',reason:'Требуется дополнительная проверка',proposedDeadline:deadline,expectedVersion:task.version});
  await service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0});
  await live.tickLiveSync(request,{taskIds:[task.id]});
  await live.tickLiveSync(request,{taskIds:[task.id]});
  assert.equal(remote.get('9811')!.deadline,deadline);
  const [edit]=await staffUndoHistory(staff,task.id);
  assert.equal(edit.problem,null);
  await undoStaffAction(staff,edit.id,'Вернуть согласованный срок');
  await live.tickLiveSync(request,{taskIds:[task.id]});
  assert.equal(remote.get('9811')!.deadline,task.deadline);
  assert.deepEqual((await db.pool.query("SELECT payload->>'kind' kind,state FROM bitrix_operations WHERE task_id=$1 ORDER BY sequence",[task.id])).rows,
   [{kind:'approval_requested',state:'sent'},{kind:'deadline_changed',state:'sent'},{kind:'action_undone',state:'sent'}]);
  assert.equal((await db.pool.query('SELECT state FROM approvals WHERE id=$1',[approval.id])).rows[0].state,'pending');

  await service.addComment(director,task.id,'Комментарий с неизвестным результатом отправки');
  lostComment=true;await live.tickLiveSync(request,{taskIds:[task.id]});lostComment=false;
  const [comment]=await staffUndoHistory(staff,task.id);
  assert.match(comment.problem!,/Битрикс24/);
  await assert.rejects(()=>undoStaffAction(staff,comment.id,'Комментарий нужно отозвать'),/Битрикс24/);
 }finally{
  lostComment=false;
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=false,enabled=$1 WHERE id=1',[previousEnabled]);
  await service.saveRules(admin,previousRules.config,(await service.config()).version);
 }
});

test('independent portal edits survive outbound writes; unknown messages without evidence and interrupted sends never replay blindly',async()=>{
 await db.pool.query('UPDATE bitrix_live_config SET enabled=true WHERE id=1');
 let task=await makeLinked('905');
 await workflow.editTask(director,task.id,{title:task.title,description:task.description,assigneeId:anna.id,price:12000,deadline:task.deadline,plannedStart:null,plannedEnd:null,important:task.important,customerRisk:task.customer_risk,parentId:null},task.version,'Изменяем только цену');
 remote.get('905')!.title='РОМ* Независимое изменение Битрикс24';await live.tickLiveSync(transport);
 task=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[task.id])).rows[0];assert.equal(task.title,'РОМ* Независимое изменение Битрикс24');assert.equal(Number(task.price),12000);assert.equal((await fields.taskIntegration(anna,task.id)).state,'synced');
 await service.addComment(director,task.id,'Комментарий мог не дойти до портала');lostBeforeDelivery=true;await live.tickLiveSync(transport);lostBeforeDelivery=false;
 const uncertain=(await db.pool.query("SELECT event_id FROM bitrix_operations WHERE task_id=$1 AND state='uncertain'",[task.id])).rows[0].event_id;
 await assert.rejects(()=>live.recoverOperation(transport,uncertain,'verify'),/не найден/);assert.equal((await fields.taskIntegration(anna,task.id)).state,'uncertain');
 const interrupted=await makeLinked('906');await service.addComment(director,interrupted.id,'Отправка ещё не начиналась');
 const op=(await db.pool.query("UPDATE bitrix_operations SET state='processing',phase='reading' WHERE task_id=$1 RETURNING event_id",[interrupted.id])).rows[0].event_id;
 const count=calls.filter(c=>c.method==='tasks.task.chat.message.send').length;await live.tickLiveSync(transport);assert.equal((await fields.taskIntegration(anna,interrupted.id)).state,'uncertain');assert.equal(calls.filter(c=>c.method==='tasks.task.chat.message.send').length,count);
 assert.equal((await live.recoverOperation(transport,op,'verify')).state,'pending');await live.tickLiveSync(transport);assert.equal((await fields.taskIntegration(anna,interrupted.id)).state,'synced');
});


test('linked deadlines pass unrelated blocked work, rebase queued changes, and preserve a newer portal value after an uncertain write',async()=>{
 const request=Object.assign((...args:Parameters<BitrixRequest>)=>transport(...args),{portal:'fixture.bitrix24.ru',mode:'webhook' as const}) as BitrixRequest;
 const cases:Task[]=[];
 for(const id of ['9821','9822','9823','9824'])cases.push(await makeLinked(id));
 const target='2036-12-12T15:00:00.000Z',portalEdit='2036-12-11T15:00:00.000Z';
 const status=(await db.pool.query('SELECT enabled,sync_linked_tasks FROM bitrix_live_config WHERE id=1')).rows[0];
 const start=calls.length;
 try{
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true,enabled=true WHERE id=1');
  for(const [i,task] of cases.entries()){
   const priceEdit={...task,price:12500};
   if(i===1)await service.event(db.pool,task.id,director.id,'task_edited','Новая цена',{before:task,after:priceEdit});
   else if(i!==3)await service.addComment(director,task.id,'Исход отправки комментария неизвестен.');
   await db.pool.query("UPDATE bitrix_operations SET state='uncertain',attempts=8 WHERE task_id=$1",[task.id]);
   const before=i===1?priceEdit:task;
   await db.pool.query('UPDATE tasks SET deadline=$2,price=$3,version=version+1 WHERE id=$1',[task.id,target,before.price]);
   await service.event(db.pool,task.id,director.id,'deadline_changed','Срок согласован',{before,after:{...before,deadline:target,version:before.version+1}});
   if(i===3)await db.pool.query("UPDATE bitrix_operations SET state='uncertain',phase='tasks.task.update',attempts=1 WHERE task_id=$1",[task.id]);
  }
  remote.get('9823')!.deadline=portalEdit;
  remote.get('9824')!.deadline=portalEdit;
  await live.tickLiveSync(request,{taskIds:cases.map(task=>task.id),poll:false});
  assert.equal(remote.get('9821')!.deadline,target);
  assert.equal(remote.get('9822')!.deadline,target);
  assert.equal(remote.get('9822')!.ufPrice,10000);
  assert.equal(remote.get('9823')!.deadline,target);
  assert.equal(remote.get('9824')!.deadline,portalEdit);
  const states=(await db.pool.query("SELECT state,error FROM bitrix_operations WHERE task_id=ANY($1) ORDER BY sequence",[cases.map(task=>task.id)])).rows;
  assert.deepEqual(states.map(row=>row.state),['uncertain','sent','uncertain','sent','uncertain','sent','canceled']);
  const audit=(await db.pool.query("SELECT task_id,data FROM task_events WHERE kind='bitrix_reconciled' AND task_id=ANY($1) ORDER BY created_at",[cases.map(task=>task.id)])).rows;
  assert.deepEqual(audit.find(event=>event.task_id===cases[2].id).data.rebased,['deadline']);
  assert.deepEqual(audit.find(event=>event.task_id===cases[3].id).data.retained,['deadline']);
  assert(!calls.slice(start).some(call=>call.method==='tasks.task.chat.message.send'&&['9821','9823'].includes(String(call.body.fields.taskId))));
 }finally{
  const ids=cases.map(task=>task.id);
  await db.pool.query("UPDATE bitrix_operations SET state='canceled' WHERE task_id=ANY($1) AND state NOT IN ('sent','canceled')",[ids]);
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=ANY($1)',[ids]);
  await db.pool.query('UPDATE bitrix_live_config SET enabled=$1,sync_linked_tasks=$2 WHERE id=1',[status.enabled,status.sync_linked_tasks]);
 }
});

test('a linked deadline acknowledged at minute precision is sent once',async()=>{
 const externalId='989802',task=await makeLinked(externalId);
 const proposed='2036-12-12T15:00:42.835Z',stored='2036-12-12T15:00:00.000Z';
 const status=(await db.pool.query('SELECT enabled,sync_linked_tasks FROM bitrix_live_config WHERE id=1')).rows[0];
 const start=calls.length;
 const roundDeadline:BitrixRequest=async<T>(method:BitrixMethod,body:any,observe?:Parameters<BitrixRequest>[2],options?:Parameters<BitrixRequest>[3])=>{
  if(method==='tasks.task.update'&&String(body.taskId)===externalId&&body.fields.DEADLINE===proposed){
   body={...body,fields:{...body.fields,DEADLINE:stored}};
  }
  return transport<T>(method,body,observe,options);
 };
 const request=Object.assign(roundDeadline,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 try{
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true,enabled=true WHERE id=1');
  await db.pool.query('UPDATE tasks SET deadline=$2,version=version+1 WHERE id=$1',[task.id,proposed]);
  const eventId=await service.event(db.pool,task.id,director.id,'deadline_changed','Срок согласован',
   {before:task,after:{...task,deadline:proposed,version:task.version+1}});
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  await live.tickLiveSync(request,{taskIds:[task.id],poll:false});
  const {rows:[result]}=await db.pool.query('SELECT state,attempts FROM bitrix_operations WHERE event_id=$1',[eventId]);
  assert.deepEqual(result,{state:'sent',attempts:1});
  assert.equal(remote.get(externalId)!.deadline,stored);
  assert.equal(calls.slice(start).filter(call=>call.method==='tasks.task.update'&&String(call.body.taskId)===externalId).length,1);
 }finally{
  await db.pool.query("UPDATE bitrix_operations SET state='canceled' WHERE task_id=$1 AND state NOT IN ('sent','canceled')",[task.id]);
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false WHERE task_id=$1',[task.id]);
  await db.pool.query('UPDATE bitrix_live_config SET enabled=$1,sync_linked_tasks=$2 WHERE id=1',[status.enabled,status.sync_linked_tasks]);
 }
});

test('pilot readiness and queue are admin-only, while all source fields require current task access',async()=>{
 const login=async(id:string)=>{const r=await fetch(base+'/api/demo/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:id})});assert.equal(r.status,200);return r.headers.get('set-cookie')!.split(';')[0]};
 assert.equal((await fetch(base+'/api/system/pilot')).status,401);
 for(const id of ['anna','director']){const cookie=await login(id);assert.equal((await fetch(base+'/api/system/pilot',{headers:{Cookie:cookie}})).status,403);assert.equal((await fetch(base+'/api/system/pilot/queue',{headers:{Cookie:cookie}})).status,403);}
 const cookie=await login('admin'),response=await fetch(base+'/api/system/pilot',{headers:{Cookie:cookie}});assert.equal(response.status,200);const status=await response.json();assert.equal(status.ready,false);assert(status.checks.some((c:{level:string})=>c.level==='block'));
 const queue=await fetch(base+'/api/system/pilot/queue',{headers:{Cookie:cookie}});assert.equal(queue.status,200);const text=await queue.text();assert(!text.includes('payload'));assert(!text.includes('password'));
});

test('initial baseline does not invent deadline transfers; a proposed deadline waits for approval and bot confirmation queues a comment once',async()=>{
 let task=await makeLinked('907');
 const initialDeadline=deadlineInDays(10),proposedDeadline=deadlineInDays(20);
 await db.pool.query('UPDATE bitrix_live_config SET enabled=false WHERE id=1');await live.deactivateLiveTask(task.id);
 remote.get('907')!.deadline=initialDeadline;assert.equal((await live.activateLiveTask(transport,task.id)).activated,false);await live.activateLiveTask(transport,task.id,true);
 task=(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[task.id])).rows[0];assert.equal(task.transfer_count,0);
 const cfg=await service.config(),admin=(await db.pool.query<User>("SELECT * FROM users WHERE role='admin'")).rows[0];await service.saveRules(admin,{...cfg.config,routes:{deadline:['creator'],completion:['creator']}},cfg.version);
 await db.pool.query('UPDATE bitrix_live_config SET enabled=true WHERE id=1');
 const request=await service.requestApproval(anna,task.id,{type:'deadline',reason:'Требуется дополнительное время для проверки',plan:'Завершить проверку и передать результат',proposedDeadline,expectedVersion:task.version});
 await live.tickLiveSync(transport);assert.equal(remote.get('907')!.deadline,initialDeadline);
 await service.decide(director,request.id,{decision:'approve',comment:'Срок подтверждён руководителем',expectedStep:0});await live.tickLiveSync(transport);assert.equal(remote.get('907')!.deadline,proposedDeadline);
 await assert.rejects(()=>service.decide(director,request.id,{decision:'approve',comment:'Повтор',expectedStep:0}),/принято|устарел|уже обработан/);
 const {botView,botClick,botText}=await import('../server/bot.js'),channel='fixture-pilot';
 const view=await botView(anna,channel,{op:'task',id:task.id});
 const discussion=await botClick(anna,channel,view.buttons.flat().find(b=>b.text==='Обсуждение')!.token);
 await botClick(anna,channel,discussion.buttons.flat().find(b=>b.text==='Написать комментарий')!.token);
 const ready=await botText(anna,channel,'Комментарий из Telegram для портала','fixture-comment-unique');const token=ready.buttons.flat().find(b=>b.text==='Подтвердить и отправить')!.token;
 const first=await botClick(anna,channel,token),second=await botClick(anna,channel,token);assert.equal(first.text,second.text);assert(first.text.includes('Обмен с Битрикс24 выполняется по очереди'));
 await live.tickLiveSync(transport);assert.equal(messages.get('907')!.filter(m=>m.text.includes('Комментарий из Telegram для портала')).length,1);
});

test('the REST transport routes the new task chat to REST 3.0 and keeps field discovery on the classic endpoint',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const folder=await mkdtemp(join(tmpdir(),'ruspet-rest-fixture-')),file=join(folder,'webhook');await writeFile(file,'https://fixture.example/rest/1/fixture-secret/',{mode:0o600});
 const previous={fetch:globalThis.fetch,portal:process.env.BITRIX_PORTAL,file:process.env.BITRIX_WEBHOOK_FILE};const paths:string[]=[];
 try{
  process.env.BITRIX_PORTAL='fixture.example';process.env.BITRIX_WEBHOOK_FILE=file;
  globalThis.fetch=async(input)=>{const url=new URL(String(input));paths.push(url.pathname);return new Response(JSON.stringify({result:{result:true}}),{status:200,headers:{'Content-Type':'application/json'}})};
  const request=await(await import('../server/bitrix-rest.js')).bitrixClient();await request('tasks.task.chat.message.send',{fields:{taskId:'907',text:'Изолированная фикстура'}});await request('tasks.task.getFields',{});
  assert.equal(paths[0],'/rest/api/1/fixture-secret/tasks.task.chat.message.send');assert.equal(paths[1],'/rest/1/fixture-secret/tasks.task.getFields');
 }finally{globalThis.fetch=previous.fetch;if(previous.portal===undefined)delete process.env.BITRIX_PORTAL;else process.env.BITRIX_PORTAL=previous.portal;if(previous.file===undefined)delete process.env.BITRIX_WEBHOOK_FILE;else process.env.BITRIX_WEBHOOK_FILE=previous.file;await rm(folder,{recursive:true,force:true});}
});

test('readiness passes a fully prepared two-manager fixture and blocks again when a personal login is disabled',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join}=await import('node:path');
 const folder=await mkdtemp(join(tmpdir(),'ruspet-ready-fixture-')),file=join(folder,'webhook');await writeFile(file,'https://thebest.bitrix24.ru/rest/1/fixture-not-real/',{mode:0o600});
 const saved={DEMO_AUTH:process.env.DEMO_AUTH,PUBLIC_ORIGIN:process.env.PUBLIC_ORIGIN,BITRIX_PORTAL:process.env.BITRIX_PORTAL,BITRIX_WEBHOOK_FILE:process.env.BITRIX_WEBHOOK_FILE};
 let restoreStat=()=>{};
 if(process.platform==='win32'){
  // Only emulate the mode of the fake webhook; the production guard stays POSIX-only.
  const original=fsPromises.stat;
  const stub=mock.method(fsPromises,'stat',async(path:string)=>{
   const info=await original(path);
   if(path===file)info.mode=0o100600;
   return info;
  });
  syncBuiltinESMExports();
  restoreStat=()=>{stub.mock.restore();syncBuiltinESMExports();};
 }
 try{
  await db.pool.query("UPDATE bitrix_operations SET state='canceled' WHERE state NOT IN ('sent','canceled')");await db.pool.query('UPDATE bitrix_task_links SET conflict=NULL,live_enabled=false WHERE external_id<>907');
  const task=await makeLinked('908');await workflow.editTask(director,task.id,{title:task.title,description:task.description,assigneeId:ivan.id,price:10000,deadline:task.deadline,plannedStart:null,plannedEnd:null,important:task.important,customerRisk:task.customer_risk,parentId:null},task.version,'Выделяем задачу второму участнику');await live.tickLiveSync(transport);
  const hash=await(await import('../server/passwords.js')).hashPassword('Fixture-only-not-real');
  for(const person of [anna,ivan,director]){await db.pool.query('INSERT INTO login_accounts(username,user_id,password_hash) VALUES($1,$2,$3)',['pilot-'+person.id,person.id,hash]);await db.pool.query('INSERT INTO telegram_binding(chat_id,user_id) VALUES($1,$2)',['fixture-chat-'+person.id,person.id]);}
  await db.pool.query('INSERT INTO org_reporting(employee_id,manager_id) VALUES($1,$3),($2,$3)',[anna.id,ivan.id,director.id]);
  await db.pool.query('UPDATE telegram_settings SET enabled=true,delivery=true WHERE id=1');await db.pool.query('INSERT INTO telegram_runtime(id,last_poll_at) VALUES(1,now()) ON CONFLICT(id) DO UPDATE SET last_poll_at=now(),error=NULL');
  await db.pool.query("UPDATE bitrix_rest_gate SET portal='thebest.bitrix24.ru',last_success_at=now() WHERE id=1");
  process.env.DEMO_AUTH='false';process.env.PUBLIC_ORIGIN='https://fixture.example';process.env.BITRIX_PORTAL='thebest.bitrix24.ru';process.env.BITRIX_WEBHOOK_FILE=file;
  const readiness=await(await import('../server/pilot-readiness.js')).pilotReadiness();assert.equal(readiness.ready,true,JSON.stringify(readiness.checks.filter(c=>c.level==='block')));
  await db.pool.query("UPDATE login_accounts SET enabled=false WHERE username='pilot-anna'");const revoked=await(await import('../server/pilot-readiness.js')).pilotReadiness();assert.equal(revoked.ready,false);assert(revoked.checks.some(c=>c.level==='block'&&c.message.includes('веб-вход')));
  await db.pool.query('UPDATE bitrix_task_links SET live_enabled=false');
  await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true,group_id=NULL,price_field=NULL WHERE id=1');
  await db.pool.query('UPDATE telegram_settings SET delivery=false WHERE id=1');
  const linked=await(await import('../server/pilot-readiness.js')).pilotReadiness();
  assert.equal(linked.linkedExchange,true);
  assert.equal(linked.ready,true,JSON.stringify(linked.checks.filter(c=>c.level==='block')));
 }finally{restoreStat();for(const [key,value] of Object.entries(saved)){if(value===undefined)delete process.env[key];else process.env[key]=value;}await rm(folder,{recursive:true,force:true});}
});

test('a newly received ordinary Bitrix task is planned when creation and deadline share a Moscow date',async()=>{
 const {queueRefresh}=await import('../server/bitrix-events.js');
 const {tickInboundTasks}=await import('../server/bitrix-inbound.js');
 const request=Object.assign(transport,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 const today=businessDay(new Date());
 const id='98260',createdDate=new Date(today+'T00:15:00+03:00').toISOString();
 const deadline=new Date(today+'T23:59:59+03:00').toISOString();
 assert.notEqual(createdDate.slice(0,10),deadline.slice(0,10));
 remote.set(id,{id,chatId:id,title:'РПМ* Проверить расчёт клиента',description:'Новая задача на сегодня',
  status:'2',responsibleId:'202',createdBy:'201',createdDate,deadline,taskControl:'Y'});
 await queueRefresh(db.pool,request.portal,'task_inbound_new',id);
 const tick=await tickInboundTasks(request,id);
 assert(tick?.result,JSON.stringify(tick));
 const detail=await service.detail(anna,id);
 assert.equal(detail.personalPlan?.plannedDay,today);
 assert.equal(detail.personalPlan?.needsAcceptance,false);
 assert.equal(detail.task.deadline,deadline);
});

test('partial REST responses retain the last CRM binding and an explicit empty value clears it',async()=>{
 const id='98261',request=Object.assign(transport,{portal:'fixture.bitrix24.ru',mode:'webhook' as const});
 const item={id,title:'Проверить привязку клиента',description:'Проверка',deadline:null,
  status:'2',responsibleId:'202',createdBy:'201',ufCrmTask:['CO_801']};
 remote.set(id,item);
 await live.readLiveTask(request,id);
 const {ufCrmTask,...partial}=item;
 remote.set(id,partial);
 await live.readLiveTask(request,id);
 const refs=async()=>(await db.pool.query("SELECT coalesce(raw->'ufCrmTask',raw->'UF_CRM_TASK') refs FROM bitrix_task_snapshots WHERE external_id=$1",[id])).rows[0].refs;
 assert.deepEqual(await refs(),ufCrmTask);
 remote.set(id,{...partial,ufCrmTask:[]});
 await live.readLiveTask(request,id);
 assert.deepEqual(await refs(),[]);
});
