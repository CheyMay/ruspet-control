import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,writeFile,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Server} from 'node:http';
import {once} from 'node:events';
import pg from 'pg';
import WebSocket from 'ws';

const name='ruspet_partner_'+randomBytes(6).toString('hex');
const token=randomBytes(32).toString('hex'),authorization='Bearer '+token;
let admin:pg.Client,db:typeof import('../server/db.js'),server:Server,stop:()=>void,base:string,folder:string;
const users={author:'ivan',worker:'anna',other:'olga'};
const create=(externalId:string)=>({type:'task.created',externalId,eventId:randomUUID(),actorId:'author',
 task:{title:'РПМ* Проверить документы',assigneeId:'worker',description:'Нужны договор и счёт',price:1200,
  checklist:[{title:'Проверить подпись',dueDay:null}]}});

async function call(path:string,body?:object,status=200){
 const response=await fetch(base+path,{method:body?'POST':'GET',headers:{authorization,'content-type':'application/json'},
  body:body?JSON.stringify(body):undefined});
 const data=await response.json() as any;
 assert.equal(response.status,status,JSON.stringify(data));
 return data;
}
const post=(body:object,status=200)=>call('/events',body,status);

test('signed handoff, direct callback, state, revocation and logout use mapped employees only',async()=>{
 const config=process.env.TASK_PARTNER_CONFIG_FILE!,path=join(folder,'sso.json'),original=await readFile(config);
 const keys={publicKey:randomUUID(),privateKey:randomUUID(),token:randomBytes(32).toString('hex')};
 const previousOrigin=process.env.PUBLIC_ORIGIN,oldFile=process.env.TASK_PARTNER_SSO_CONFIG_FILE;
 const origin=new URL(base).origin,request=globalThis.fetch;
 const callLocal=(endpoint:string,init:RequestInit={})=>request(origin+endpoint,{redirect:'manual',...init});
 const cookie=(response:Response,name:string)=>response.headers.getSetCookie().find(s=>s.startsWith(name+'='))?.split(';')[0]??'';
 const user={id:18,is_fired:false,is_blocked:false,has_portal_access:true};
 let active=true,loggedOut=false,signal:Record<string,string>|undefined;
 const remoteToken=randomUUID();
 try{
  const source={id:'approval-fixture',users:{'18':'anna','42':'ivan'}};
  await writeFile(config,JSON.stringify({...source,token}));
  await writeFile(path,JSON.stringify(keys),{mode:0o600});
  process.env.TASK_PARTNER_SSO_CONFIG_FILE=path;
  process.env.PUBLIC_ORIGIN='https://workspace.example';
  globalThis.fetch=async(input,init)=>{
   const url=new URL(String(input)),h=new Headers(init?.headers);
   assert.equal(url.origin,'https://api.ruspet-preforma.ru');
   assert.equal(h.get('authorization'),'Bearer '+keys.token);
   assert.equal(h.get('x-device-id'),'task-partner');
   assert.equal(h.get('apikey'),createHmac('sha256',keys.privateKey).update(keys.publicKey+':'+h.get('x-timestamp')).digest('hex'));
   if(url.pathname.endsWith('/users'))return Response.json({users:[user,{...user,id:19,is_blocked:true}]});
   const values=JSON.parse(String(init?.body));
   if(url.pathname.endsWith('/tasks/changed')){signal=values;return new Response(null,{status:204});}
   if(url.pathname.endsWith('/sso/token'))return Response.json({token:remoteToken,user:{...user,is_fired:values.code==='fired',id:values.code==='other'?99:18}});
   if(url.pathname.endsWith('/handoff')){
    assert.deepEqual(values,{user_id:18});
    return Response.json({code:'abc',url:'https://panel.ruspet-preforma.ru/sso/enter?code=abc'});
   }
   assert.deepEqual(values,{token:remoteToken});
   if(url.pathname.endsWith('/logout')){loggedOut=true;return new Response(null,{status:204});}
   assert(url.pathname.endsWith('/auth/introspect'));
   return Response.json({active,user});
  };
  assert.deepEqual(await (await import('../server/partner-sso.js')).directoryCheck(),{active:1,matched:1,unmapped:0});
  const start=await callLocal('/sso/start'),login=new URL(start.headers.get('location')!);
  assert.equal(login.searchParams.get('redirect_uri'),'https://workspace.example/sso/callback');
  const state=cookie(start,'ruspet_sso_state');
  assert.equal((await callLocal('/sso/callback?code=one&state=wrong',{headers:{cookie:state}})).status,403);
  for(const code of ['other','fired'])assert.equal((await callLocal('/sso/callback?code='+code)).status,403);
  const ok=await callLocal('/sso/callback?code=from-panel&state='+login.searchParams.get('state'),{headers:{cookie:state}});
  const session=cookie(ok,'ruspet_session');
  assert.equal(ok.status,303);assert(session&&!session.includes(remoteToken));
  const me=await callLocal('/api/auth/me',{headers:{cookie:session}});
  const identity=await me.json();
  assert.equal(me.status,200,identity.error);
  assert.equal(identity.id,'anna');assert(!('partner_session' in identity));
  const link=await callLocal('/api/auth/partner/handoff',{method:'POST',headers:{cookie:session}});
  assert.equal((await link.json()).url,'https://panel.ruspet-preforma.ru/sso/enter?code=abc');
  const expires=async()=>String((await db.pool.query("SELECT expires_at FROM sessions WHERE auth_method='partner'")).rows[0].expires_at);
  const originalExpiry=await expires();
  assert.equal((await callLocal('/api/auth/activity',{method:'POST',headers:{cookie:session}})).status,200);
  assert.equal(await expires(),originalExpiry);
  await db.pool.query("UPDATE sessions SET partner_checked_at=now()-interval '2 minutes' WHERE auth_method='partner'");
  active=false;
  assert.equal((await callLocal('/api/auth/me',{headers:{cookie:session}})).status,401);
  active=true;
  const direct=await callLocal('/sso/callback?code=from-sidebar');
  assert(!cookie(direct,'ruspet_session'));
  const proof=(await direct.text()).match(/name="proof" value="([a-f0-9]+)"/)?.[1];
  assert(proof);
  const verify=()=>callLocal('/sso/confirm',{method:'POST',body:new URLSearchParams({proof}),headers:{cookie:cookie(direct,'ruspet_sso_pending')}});
  const approved=await verify();
  assert.equal(approved.status,303);assert.equal((await verify()).status,403);
  await callLocal('/api/auth/logout',{method:'POST',headers:{cookie:cookie(approved,'ruspet_session')}});
  assert(loggedOut);
  const {receivePartnerEvent}=await import('../server/partner-tasks.js');
  const {deliverPartnerSignal}=await import('../server/partner-signals.js');
  const {partnerTaskState,acknowledgePartnerChange}=await import('../server/partner-task-state.js');
  const externalId='approval-task-15',title='Заявка #8\nТекст заявки: Сверка\n\nЗадача:\nСверить цены';
  const draft={type:'task.created',eventId:'create-approval-task-15',externalId,actorId:'42',
   task:{title,assigneeId:'18',description:title,acceptanceRequired:false,resultRequirementOverride:false}};
  const created=await receivePartnerEvent(source,draft);
  assert.deepEqual(await receivePartnerEvent(source,draft),created);
  const initial=await partnerTaskState(source,externalId);
  assert.equal(initial.task.assigneeId,'anna');
  assert.equal(initial.task.creatorId,'ivan');
  assert.equal(await deliverPartnerSignal(),false);
  await writeFile(path,JSON.stringify({...keys,notifyFrom:new Date(Date.now()+3600000).toISOString()}));
  assert.equal(await deliverPartnerSignal(),false);
  await writeFile(path,JSON.stringify({...keys,notifyFrom:new Date(Date.now()-60000).toISOString()}));
  const message=await receivePartnerEvent(source,{type:'chat.message',eventId:'chat-15-90',externalId,actorId:'42',body:'Нужны цены'});
  assert(message.commentId);
  const done=await receivePartnerEvent(source,{type:'task.review',eventId:'complete-15',externalId,actorId:'18',
   expectedVersion:created.version,action:'complete',comment:'Сверка выполнена'});
  assert.equal(done.status,'completed');
  assert(await deliverPartnerSignal());
  assert(signal);
  assert.equal(signal.type,'task.changed');
  const snapshot=await partnerTaskState(source,externalId);
  assert.equal(signal.changeId,snapshot.changeId);
  assert.equal(signal.revision,snapshot.revision);
  assert.equal(await deliverPartnerSignal(),false);
  assert.equal((await acknowledgePartnerChange(source,signal.changeId)).cleared,true);
 }finally{
  globalThis.fetch=request;
  if(oldFile)process.env.TASK_PARTNER_SSO_CONFIG_FILE=oldFile;else delete process.env.TASK_PARTNER_SSO_CONFIG_FILE;
  if(previousOrigin)process.env.PUBLIC_ORIGIN=previousOrigin;else delete process.env.PUBLIC_ORIGIN;
  await writeFile(config,original);await unlink(path);
 }
});
test('setup authenticates HTTP and WS but never accepts actions or enables login',async()=>{
 const file=process.env.TASK_PARTNER_CONFIG_FILE!,original=await readFile(file);
 const old=process.env.TASK_PARTNER_SSO_CONFIG_FILE,origin=process.env.PUBLIC_ORIGIN;
 const path=join(folder,'setup-sso.json');
 await writeFile(path,JSON.stringify({token,publicKey:'public',privateKey:'private'}));
 try{
  process.env.TASK_PARTNER_SSO_CONFIG_FILE=path;process.env.PUBLIC_ORIGIN='https://workspace.example';
  await writeFile(file,JSON.stringify({id:'partner',users:{},setup:true,token}));
  assert.equal((await fetch(base+'/changes')).status,401);
  assert.deepEqual(await call('/changes'),{changes:[]});
  const root=new URL(base).origin;
  assert.deepEqual(await (await fetch(root+'/api/auth/partner')).json(),{enabled:false});
  assert.equal((await fetch(root+'/sso/start',{redirect:'manual'})).status,503);
  const event=create('pending-setup');
  await post(event,503);
  const {socket,next}=connect();
  try{
   await once(socket,'open');socket.send(JSON.stringify(event));
   const error=await next('error');
   assert.equal(error.status,503);assert.equal(error.eventId,event.eventId);
  }finally{socket.close();}
  assert.equal((await db.pool.query("SELECT 1 FROM partner_tasks WHERE external_id='pending-setup'")).rowCount,0);
 }finally{
  if(old)process.env.TASK_PARTNER_SSO_CONFIG_FILE=old;else delete process.env.TASK_PARTNER_SSO_CONFIG_FILE;
  if(origin)process.env.PUBLIC_ORIGIN=origin;else delete process.env.PUBLIC_ORIGIN;
  await writeFile(file,original);await unlink(path);
 }
});
function connect(){
 const socket=new WebSocket(base.replace('http:','ws:')+'/ws',{headers:{authorization}});
 const received:any[]=[];
 socket.on('message',raw=>received.push(JSON.parse(raw.toString())));
 async function next(type:string){
  const until=Date.now()+6000;
  while(Date.now()<until){
   const index=received.findIndex(item=>item.type===type);
   if(index>=0)return received.splice(index,1)[0];
   await new Promise(resolve=>setTimeout(resolve,20));
  }
  throw new Error('Missing '+type+' '+JSON.stringify(received));
 }
 return {socket,next};
}

before(async()=>{
 const original=process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url;
 admin=new pg.Client({connectionString:original});await admin.connect();await admin.query('CREATE DATABASE '+name);
 const url=new URL(original);url.pathname='/'+name;process.env.DATABASE_URL=url.toString();
 folder=await mkdtemp(join(tmpdir(),'partner-tests-'));
 process.env.TASK_PARTNER_CONFIG_FILE=join(folder,'config.json');
 await writeFile(process.env.TASK_PARTNER_CONFIG_FILE,JSON.stringify({id:'partner',users,token}),{mode:0o600});
 db=await import('../server/db.js');
 await (await import('../scripts/migrate.js')).migrate();
 await (await import('../scripts/seed.js')).seed();
 const {attachPartnerSocket,partnerPath}=await import('../server/partner-task-api.js');
 server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');
 stop=attachPartnerSocket(server);
 await once(server,'listening');
 base='http://127.0.0.1:'+(server.address() as {port:number}).port+partnerPath;
});
after(async()=>{
 stop?.();
 if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
 await db?.pool.end();
 if(admin){await admin.query('DROP DATABASE IF EXISTS '+name);await admin.end();}
 if(folder){await unlink(join(folder,'config.json'));await rmdir(folder);}
});

test('task-only directory routes both IDs, permits no login, holds unknown IDs and preserves receipts',async()=>{
 const file=process.env.TASK_PARTNER_CONFIG_FILE!,original=await readFile(file),path=join(folder,'directory.json');
 const old=process.env.TASK_PARTNER_SSO_CONFIG_FILE,origin=process.env.PUBLIC_ORIGIN,real=globalThis.fetch;
 const {syncPartnerStaff,staffLinks,decideStaff,reconcileStaff}=await import('../server/partner-staff.js');
 const staff=[
  {id:18,full_name:'Миронов Иван',is_fired:false,is_blocked:false,has_portal_access:true},
  {id:73,full_name:'Лебедева Анна',is_fired:false,is_blocked:false,has_portal_access:false},
  {id:66,full_name:'Нет Пары',is_fired:false,is_blocked:false,has_portal_access:true}
 ];
 const local={id:'local',name:'Анна Лебедева Ивановна',tg:['110'],hint:''};
 assert.equal(reconcileStaff([{...staff[1],telegram_id:111}],[local],[])[0].issue,'conflict');
 const verified={...local,directoryNames:['Лебедева Анна']};
 assert.equal(reconcileStaff([{...staff[1],telegram_id:111}],[verified],[])[0].localId,'local');
 assert.equal(reconcileStaff([{...staff[1],telegram_id:111}],[verified,{...local,id:'other',name:'Другой Человек',tg:['111']}],[])[0].issue,'conflict');
 assert.equal(reconcileStaff([staff[1]],[local,{...local,id:'double'}],[])[0].issue,'ambiguous');
 assert.equal(reconcileStaff([{...staff[1],is_fired:true}],[local],[])[0].issue,'inactive');
 await writeFile(path,JSON.stringify({token,publicKey:'public',privateKey:'private'}));
 try{
  process.env.TASK_PARTNER_SSO_CONFIG_FILE=path;process.env.PUBLIC_ORIGIN='https://workspace.example';
  await writeFile(file,JSON.stringify({id:'directory-fixture',users:{},taskDirectory:true,token}));
  globalThis.fetch=async (input,init)=>{
   if(String(input).startsWith(new URL(base).origin+'/'))return real(input,init);
   assert.equal(new URL(String(input)).pathname,'/api/integrations/v1/users');
   return Response.json({users:staff});
  };
  await syncPartnerStaff();
  const site=new URL(base).origin;
  assert.deepEqual(await (await fetch(site+'/api/auth/partner')).json(),{enabled:false});
  assert.equal((await fetch(site+'/sso/start',{redirect:'manual'})).status,503);
  const input=create('directory-job');
  const event={...input,actorId:18,task:{...input.task,assigneeId:73}};
  const receipt=await post(event);
  assert.deepEqual(await post({...event,actorId:'18',task:{...event.task,assigneeId:'73'}}),receipt);
  const state=await call('/state/'+input.externalId);
  assert.equal(state.task.assigneeId,'anna');assert.equal(state.task.creatorId,'ivan');
  assert.equal(state.people.find((p:{id:string})=>p.id==='anna').externalId,'73');
  const unresolved={...event,externalId:'to-check',eventId:randomUUID(),task:{...event.task,assigneeId:'66'}};
  await post(unresolved,503);
  const item=(await staffLinks()).rows.find(p=>p.ref==='66')!;
  await assert.rejects(decideStaff('ivan',{ref:'66',revision:item.revision,localId:'anna'}));
  await decideStaff('ivan',{ref:'66',revision:item.revision,localId:'olga'});
  await assert.rejects(decideStaff('ivan',{ref:'66',revision:item.revision,localId:null}));
  staff[1].is_blocked=true;
  await syncPartnerStaff();
  assert.equal((await staffLinks()).rows.find(p=>p.ref==='73')?.issue,'inactive');
  await post({...event,eventId:randomUUID(),externalId:'disabled'},503);
  await post(unresolved);
  assert.equal((await call('/state/to-check')).task.assigneeId,'olga');
  assert.deepEqual(await post(event),receipt);
  staff.push(staff[0]);
  await assert.rejects(syncPartnerStaff());
  assert.equal((await staffLinks()).rows.length,3);
 }finally{
  globalThis.fetch=real;
  if(old)process.env.TASK_PARTNER_SSO_CONFIG_FILE=old;else delete process.env.TASK_PARTNER_SSO_CONFIG_FILE;
  if(origin)process.env.PUBLIC_ORIGIN=origin;else delete process.env.PUBLIC_ORIGIN;
  await writeFile(file,original);await unlink(path);
 }
});

test('server credentials and linked task boundaries apply to HTTP and socket',async()=>{
 const {incomingStatus}=await import('../server/incoming-status.js');
 const file=process.env.TASK_PARTNER_CONFIG_FILE!;
 delete process.env.TASK_PARTNER_CONFIG_FILE;
 try{await call('/changes',undefined,404);assert.equal((await incomingStatus()).tasks.state,'off');}
 finally{process.env.TASK_PARTNER_CONFIG_FILE=file;}
 const status=await incomingStatus();
 assert.equal(status.tasks.state,'waiting');
 assert(!JSON.stringify(status).includes(token));
 assert.equal((await fetch(base+'/changes')).status,401);
 const bad=new WebSocket(base.replace('http:','ws:')+'/ws');
 bad.on('error',()=>{});
 const [,response]=await once(bad,'unexpected-response');
 assert.equal(response.statusCode,401);bad.terminate();
 await call('/state/2401',undefined,404);
 await post({...create('denied'),actorId:'root'},422);
 await post({...create('denied'),task:{...create('denied').task,assigneeId:'unknown'}},422);
 assert.deepEqual((await call('/changes')).changes,[]);
});

test('deadline, checklist and role changes are returned with the correct employee IDs',async()=>{
 const externalId='approval-transfer';
 const input=create(externalId);
 const created=await post({...input,task:{...input.task,title:'РЗМ* Подготовить расчёт'}});
 const deadline=new Date(Date.now()+7*86400000).toISOString();
 const change=await post({type:'deadline.requested',externalId,eventId:randomUUID(),actorId:'worker',
  expectedVersion:created.version,deadline,reason:'Согласован новый день отправки'});
 const state=await call('/state/'+externalId);
 assert.equal(state.task.deadline,deadline);
 const item=state.checklist[0];
 await post({type:'checklist.updated',externalId,eventId:randomUUID(),actorId:'worker',expectedVersion:change.version,
  itemId:item.id,patch:{done:true,revision:item.revision}});
 await post({type:'task.transferred',externalId,eventId:randomUUID(),actorId:'author',expectedVersion:change.version,
  role:'assignee',personId:'other'});
 const current=await call('/state/'+externalId);
 assert.equal(current.checklist[0].done,true);
 assert.equal(current.task.assigneeId,users.other);
 assert.equal(current.people.find((person:any)=>person.id===users.other).externalId,'other');
 await post({type:'chat.message',externalId,eventId:randomUUID(),actorId:'worker',body:'После передачи'},403);
 await call('/changes/'+current.changeId+'/ack',{});
});

test('socket creation and HTTP retries share a receipt, stale acknowledgements preserve edits',async()=>{
 const input=create('approval-10'),client=connect();
 await once(client.socket,'open');
 client.socket.send(JSON.stringify(input));
 const created=await client.next('event.applied');
 assert.equal(created.status,'active');
 const first=await client.next('task.changed');
 assert.equal(first.taskId,created.taskId);
 client.socket.terminate();
 assert.deepEqual(await post(input),created);
 assert.equal((await post({...input,actorId:'worker'},409)).code,'event_id_reused');
 const duplicate=await post(create(input.externalId),409);
 assert.equal(duplicate.code,'task_already_linked');
 assert.equal(duplicate.taskId,created.taskId);
 const edit={type:'task.updated',eventId:randomUUID(),actorId:'author',externalId:input.externalId,expectedVersion:created.version,
  patch:{title:'РПМ* Проверить счёт и договор'}};
 const [one,two]=await Promise.all([post(edit),post(edit)]);
 assert.deepEqual(one,two);
 assert.equal((await post({...edit,eventId:randomUUID()},409)).code,'task_version_changed');
 const current=await call('/state/approval-10');
 assert.equal(current.task.version,2);assert.equal(current.task.description,input.task.description);
 assert.equal(current.checklist.length,1);assert.equal(current.task.creatorId,'ivan');
 assert.equal((await call('/changes/'+first.changeId+'/ack',{})).cleared,false);
 const resumed=connect();
 const change=await resumed.next('task.changed');
 assert.equal(change.changeId,current.changeId);
 resumed.socket.send(JSON.stringify({type:'change.ack',changeId:change.changeId}));
 assert.equal((await resumed.next('change.acknowledged')).cleared,true);
 resumed.socket.terminate();
 assert.deepEqual((await call('/changes')).changes,[]);
});

test('a temporary database conflict allows retrying the original creation',async()=>{
 const input=create('retry-conflict');
 await db.pool.query(`CREATE FUNCTION partner_retry_fixture() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'fixture' USING ERRCODE='40001'; END; $$;
  CREATE TRIGGER partner_retry_fixture BEFORE INSERT ON partner_tasks
   FOR EACH ROW WHEN(NEW.external_id='retry-conflict') EXECUTE FUNCTION partner_retry_fixture();`);
 try{
  assert.equal((await post(input,503)).code,'retry_event');
  await call('/state/'+input.externalId,undefined,404);
 }finally{
  await db.pool.query('DROP TRIGGER partner_retry_fixture ON partner_tasks; DROP FUNCTION partner_retry_fixture()');
 }
 const applied=await post(input);
 assert.deepEqual(await post(input),applied);
 const state=await call('/state/'+input.externalId);
 assert.equal(state.task.id,applied.taskId);
 const {partnerExchangeJournal}=await import('../server/partner-exchange.js');
 const beforeAck=await partnerExchangeJournal(input.externalId);
 assert.equal(beforeAck.link?.pending,true);
 assert.deepEqual(beforeAck.events.map(event=>[event.status,event.code,event.taskId]),[
  [200,null,applied.taskId],[503,'retry_event',applied.taskId],
 ]);
 await call('/changes/'+state.changeId+'/ack',{});
 const afterAck=await partnerExchangeJournal(input.externalId);
 assert.equal(afterAck.link?.pending,false);
 assert.ok(afterAck.link?.acknowledgedAt);
 assert(!JSON.stringify(afterAck).includes(input.task.description));
});

test('workspace polling separates quiet reads, notices and task changes without sharing accounts',async t=>{
 const now=Math.floor(Date.now()/120000)*120000+60000;
 t.mock.timers.enable({apis:['Date'],now});
 const {workspaceChanges}=await import('../server/workspace-changes.js');
 await workspaceChanges.start();
 try{
  const origin=new URL(base).origin;
  const login=async(userId:string)=>{
   const token=randomBytes(32).toString('hex');
   await db.pool.query("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '10 minutes')",
    [createHash('sha256').update(token).digest('hex'),userId]);
   return 'ruspet_session='+token;
  };
  const anna=await login('anna'),ivan=await login('ivan');
  const read=(cookie:string,stamp?:string)=>fetch(origin+'/api/bootstrap?view=workspace',{headers:{
   Cookie:cookie,...(stamp?{'X-Ruspet-Workspace-Stamp':stamp}:{})}});
  const first=await read(anna);
  const stamp=first.headers.get('x-ruspet-workspace-stamp')!;
  assert.ok(stamp);
  await first.json();
  const idleTabs=await Promise.all([read(anna,stamp),read(anna,stamp),read(anna,stamp)]);
  assert.deepEqual(idleTabs.map(response=>response.status),[204,204,204]);
  assert.equal((await read('',stamp)).status,401);
  const other=await read(ivan,stamp);
  assert.equal(other.status,200);
  assert.equal((await other.json()).user.id,'ivan');
  assert.equal((await fetch(origin+'/api/owner/partner-exchange',{headers:{Cookie:anna}})).status,403);

  const id=randomUUID();
  await db.pool.query("INSERT INTO outbox(id,recipient_id,body,dedupe_key,created_at) VALUES($1,'anna','Пробное уведомление',$2,$3)",
   [id,'calendar-reminder:'+id,new Date(now-30000).toISOString()]);
  const changed=await read(anna,stamp);
  assert.equal(changed.headers.get('x-ruspet-workspace-delta'),'notifications');
  const noticeStamp=changed.headers.get('x-ruspet-workspace-stamp')!;
  const notices=await changed.json();
  assert.equal(notices.tasks,undefined);
  assert.ok(notices.notifications.some((notice:{id:string})=>notice.id===id));
  assert.equal((await read(anna,noticeStamp)).status,204);

  const task=await post(create('workspace-fresh-task'));
  const updated=await read(anna,noticeStamp);
  assert.equal(updated.status,200);
  assert.equal(updated.headers.get('x-ruspet-workspace-delta'),null);
  assert.ok((await updated.json()).tasks.some((row:{id:string})=>row.id===task.taskId));
  const state=await call('/state/workspace-fresh-task');
  await call('/changes/'+state.changeId+'/ack',{});
 }finally{
  await workspaceChanges.stop();
  t.mock.timers.reset();
 }
});

test('review, files, approval chat and a local decision synchronize without bypassing the route',async()=>{
 const externalId='approval-20';
 const {taskId,version}=await post(create(externalId));
 const action={type:'task.review',externalId,actorId:'worker',expectedVersion:version};
 await post({...action,eventId:randomUUID(),action:'complete',comment:'Выполнено'},403);
 const fileId=randomUUID();
 const filePath='/'+externalId+'/files/'+fileId;
 const uploaded=await fetch(base+filePath+'?actorId=worker&name=result.txt',{method:'PUT',
  headers:{authorization,'content-type':'application/octet-stream'},body:'Fixture result'});
 assert.equal(uploaded.status,200);
 await call(filePath,undefined,404);
 await post({...action,eventId:randomUUID(),action:'record',fileIds:[fileId],comment:'Проверен договор'});
 const file=await fetch(base+filePath,{headers:{authorization}});
 assert.equal(await file.text(),'Fixture result');
 await call('/approval-10/files/'+fileId,undefined,404);
 const submitted=await post({...action,eventId:randomUUID(),action:'submit',comment:'Оба документа готовы'});
 assert.equal(submitted.status,'review');
 const state=await call('/state/'+externalId);
 assert.equal(state.results[0].files[0].id,fileId);assert.equal(state.results.length,2);
 const approval=state.approvals[0];
 const message={type:'chat.message',eventId:randomUUID(),actorId:'worker',externalId,body:'Какие есть вопросы?',approvalId:approval.id};
 await post({...message,actorId:'other'},403);
 await post({...message,externalId:'approval-10'},404);
 const [first,retry]=await Promise.all([post(message),post(message)]);
 assert(first.commentId);assert.equal(retry.commentId,first.commentId);
 const service=await import('../server/service.js');
 const author=(await db.pool.query("SELECT * FROM users WHERE id='ivan'")).rows[0];
 await service.addComment(author,taskId,'Всё проверено',approval.id);
 const updated=await call('/state/'+externalId);
 assert.deepEqual(updated.messages.filter((m:any)=>m.approvalId===approval.id).map((m:any)=>m.body),[message.body,'Всё проверено']);
 assert.deepEqual(updated.messages.filter((m:any)=>m.approvalId===approval.id).map((m:any)=>[m.authorId,m.authorExternalId]),
  [['anna','worker'],['ivan','author']]);
 await call('/changes/'+updated.changeId+'/ack',{});
 await service.decide(author,approval.id,{decision:'approve',comment:'Принято',expectedRevision:approval.revision,expectedStep:approval.step});
 const changes=(await call('/changes')).changes;
 assert.equal(changes.find((item:any)=>item.externalId===externalId).status,'completed');
 const closed=await call('/state/'+externalId);
 assert.equal(closed.task.status,'completed');
 assert.deepEqual([closed.taskId,closed.version,closed.status],[taskId,closed.task.version,'completed']);
 assert.equal(closed.results[1].state,'accepted');
 assert.equal(closed.results[1].comment,closed.results[1].body);
 assert.equal(closed.decisions[0].comment,'Принято');
});

test('a remote reviewer can return work and accept a second submission only at the current stage',async()=>{
 const externalId='approval-return';
 const created=await post(create(externalId));
 const submit=(expectedVersion:number)=>post({type:'task.review',externalId,eventId:randomUUID(),
  actorId:'worker',expectedVersion,action:'submit',comment:'Документы прикреплены'});
 const first=await submit(created.version);
 const approval=(await call('/state/'+externalId)).approvals[0];
 const decision={type:'approval.decision',externalId,actorId:'author',approvalId:approval.id,
  expectedVersion:first.version,expectedRevision:approval.revision,expectedStep:approval.step,decision:'reject',
  comment:'Исправить дату договора',eventId:randomUUID()};
 await post({...decision,expectedRevision:approval.revision+1},409);
 const back=await post(decision);
 assert.equal(back.status,'active');
 const second=await submit(back.version);
 const next=(await call('/state/'+externalId)).approvals.find((a:any)=>a.state==='pending');
 assert.notEqual(next.id,approval.id);
 await post({...decision,expectedVersion:second.version,eventId:randomUUID()},409);
 const accepted=await post({...decision,expectedVersion:second.version,eventId:randomUUID(),
  approvalId:next.id,expectedRevision:next.revision,expectedStep:next.step,decision:'approve',comment:'Проверено'});
 assert.equal(accepted.status,'completed');
 const final=await call('/state/'+externalId);
 assert.deepEqual(final.results.map((r:any)=>r.state),['returned','accepted']);
});

test('direct completion, reopening and planning follow native task rules',async()=>{
 const input=create('approval-30');
 await db.pool.query("UPDATE users SET position='Менеджер по продажам' WHERE id='anna'");
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true');
 const created=await post({...input,task:{...input.task,title:'РЗМ* Подготовить расчёт'}});
 const baseEvent={actorId:'worker',externalId:input.externalId,expectedVersion:created.version};
 const complete={...baseEvent,type:'task.review',eventId:randomUUID(),action:'complete'};
 await post(complete,409);
 const state=await call('/state/approval-30');
 assert(state.plan.needsAcceptance);
 await post({...baseEvent,type:'task.planned',eventId:randomUUID(),plan:{epoch:state.plan.epoch,revision:0,accept:true,
  plannedDay:new Date(Date.now()+86400000).toISOString().slice(0,10)}});
 const done=await post(complete);
 assert.equal(done.status,'completed');
 assert.equal((await db.pool.query('SELECT status FROM tasks WHERE id=$1',[done.taskId])).rows[0].status,'completed');
 const reopened=await post({...baseEvent,type:'task.lifecycle',actorId:'author',action:'reopen',reason:'Уточнить расчёт',
  expectedVersion:done.version,eventId:randomUUID()});
 assert.equal(reopened.status,'active');
 assert.equal((await db.pool.query('SELECT 1 FROM bitrix_operations WHERE task_id=$1',[done.taskId])).rowCount,0);
});

test('uncoded external assignments close directly and a customer checklist remains visible',async()=>{
 const externalId='customer-checklist',input=create(externalId);
 const {taskId,version}=await post({...input,task:{title:'Подготовить чек-лист для клиента',assigneeId:'other'}});
 const state=await call('/state/'+externalId);
 assert.equal(state.task.acceptanceRequired,false);
 const actor=(await db.pool.query("SELECT * FROM users WHERE id='olga'")).rows[0];
 const service=await import('../server/service.js');
 assert.ok((await service.visibleTasks(actor)).some(t=>t.id===taskId));
 const event={actorId:'other',type:'task.review',externalId,expectedVersion:version,action:'complete'};
 await post({...event,eventId:randomUUID()},400);
 const closed=await post({...event,eventId:randomUUID(),comment:'Готовый чек-лист приложен'});
 assert.equal(closed.status,'completed');
});

test('acceptance switch updates the code and preserves result rules',async()=>{
 const externalId='switch',input=create(externalId);
 const created=await post({...input,task:{title:'ПЗБ* Сверить приложение',assigneeId:'other'}});
 const patch={actorId:'author',type:'task.updated',externalId,patch:{acceptanceRequired:true}};
 const edited=await post({...patch,expectedVersion:created.version,eventId:randomUUID()});
 const state=await call('/state/'+externalId);
 assert.equal(state.task.title,'ППБ* Сверить приложение');
 assert.equal(state.task.code,'ППБ*');
 assert.equal(state.task.acceptanceRequired,true);
 assert.equal(state.task.resultRequired,false);
 const complete={type:'task.review',actorId:'other',externalId,action:'complete'};
 await post({...complete,eventId:randomUUID(),expectedVersion:edited.version},403);
 const direct=await post({...patch,patch:{acceptanceRequired:false},expectedVersion:edited.version,eventId:randomUUID()});
 assert.equal((await call('/state/'+externalId)).task.title,'ПЗБ* Сверить приложение');
 assert.equal((await post({...complete,eventId:randomUUID(),expectedVersion:direct.version})).status,'completed');
});

test('withdrawn comment disappears from live notifications but remains in task history',async()=>{
 const externalId='withdraw-comment';
 const {taskId}=await post(create(externalId));
 const message={actorId:'worker',externalId,type:'chat.message',eventId:randomUUID(),body:'Отгрузить 17 тонн'};
 const {commentId}=await post(message);
 const notices=async()=>Number((await db.pool.query("SELECT count(*) FROM outbox WHERE task_id=$1 AND recipient_id='ivan' AND dedupe_key LIKE 'comment:%' AND withdrawn_at IS NULL",[taskId])).rows[0].count);
 assert.equal(await notices(),1);
 const [first]=(await call('/state/'+externalId)).messages;
 const edit={type:'chat.edited',actorId:'worker',externalId,commentId};
 await post({...edit,eventId:randomUUID(),revision:first.revision,body:'Объём изменён'});
 assert.equal(await notices(),0);
 const [updated]=(await call('/state/'+externalId)).messages;
 await post({...edit,eventId:randomUUID(),revision:updated.revision,body:null});
 assert.deepEqual((await call('/state/'+externalId)).messages,[]);
 const history=(await db.pool.query("SELECT data FROM task_events WHERE task_id=$1 AND kind='comment_deleted'",[taskId])).rows;
 assert.equal(history[0].data.beforeBody,'Объём изменён');
});

test('unacknowledged first page never blocks the next changes over HTTP or WebSocket',async()=>{
 await db.pool.query("UPDATE partner_tasks SET change_id=NULL WHERE source='partner'");
 await db.pool.query(`INSERT INTO tasks(id,title,description,assignee_id,creator_id,branch_id,status,priority,code)
  SELECT 'q'||i,'Проверка','','anna','ivan','Москва','active','normal','РЗМ*' FROM generate_series(1,51) i`);
 await db.pool.query(`INSERT INTO partner_tasks(source,external_id,task_id,changed_at)
  SELECT 'partner','q'||i,'q'||i,now()+i*interval '1 second' FROM generate_series(1,51) i`);
 const first=(await call('/changes')).changes;
 assert.equal(first.length,50);
 assert(!first.some((c:any)=>c.externalId==='q51'));
 const second=(await call('/changes')).changes;
 assert.equal(second[0].externalId,'q51');
 const client=connect(),received=new Set<string>();
 try{
  for(let n=0;n<51;n++)received.add((await client.next('task.changed')).externalId);
  assert.equal(received.size,51);
  assert.equal((await call('/changes/'+first[0].changeId+'/ack',{})).cleared,true);
 }finally{client.socket.terminate();}
});
