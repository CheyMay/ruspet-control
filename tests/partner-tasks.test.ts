import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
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

test('server credentials and linked task boundaries apply to HTTP and socket',async()=>{
 const file=process.env.TASK_PARTNER_CONFIG_FILE!;
 delete process.env.TASK_PARTNER_CONFIG_FILE;
 try{await call('/changes',undefined,404);}
 finally{process.env.TASK_PARTNER_CONFIG_FILE=file;}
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
 await post({...input,actorId:'worker'},409);
 await post(create(input.externalId),409);
 const edit={type:'task.updated',eventId:randomUUID(),actorId:'author',externalId:input.externalId,expectedVersion:created.version,
  patch:{title:'РПМ* Проверить счёт и договор'}};
 const [one,two]=await Promise.all([post(edit),post(edit)]);
 assert.deepEqual(one,two);
 await post({...edit,eventId:randomUUID()},409);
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
 await call('/changes/'+updated.changeId+'/ack',{});
 await service.decide(author,approval.id,{decision:'approve',comment:'Принято',expectedRevision:approval.revision,expectedStep:approval.step});
 const changes=(await call('/changes')).changes;
 assert.equal(changes.find((item:any)=>item.externalId===externalId).status,'completed');
 const closed=await call('/state/'+externalId);
 assert.equal(closed.task.status,'completed');
 assert.equal(closed.results[1].state,'accepted');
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
