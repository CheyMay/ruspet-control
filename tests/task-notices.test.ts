import {isMoscowWeekend} from '../shared/notification-time.js';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {mkdtemp,readFile,writeFile,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import type {Server} from 'node:http';
import pg from 'pg';
import webpush from 'web-push';
import {deadlinePolicy} from '../shared/deadline-policy.js';
import type {Report,User} from '../shared/types.js';

const name='ruspet_task_notices_'+randomBytes(5).toString('hex'),chat='123456789';
let admin:pg.Client,db:typeof import('../server/db.js'),workflow:typeof import('../server/workflow.js');
let notices:typeof import('../server/task-notices.js'),push:typeof import('../server/web-push.js');
let director:User,worker:User,other:User,server:Server,origin:string,folder:string,keys:ReturnType<typeof webpush.generateVAPIDKeys>;
const cookies=new Map<string,string>();
const at=(day:string,time:string)=>new Date(day+'T'+time+':00+03:00');
const futureDay=(days:number)=>new Date(Date.now()+days*86400000+3*3600000).toISOString().slice(0,10);
const moscowMark=(value:string)=>new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',dateStyle:'short',timeStyle:'short'}).format(new Date(value))+' МСК';

async function api(user:User,path:string,method='GET',body?:unknown){
 const res=await fetch(origin+'/api'+path,{method,headers:{Cookie:cookies.get(user.id)||'','Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
 return {status:res.status,body:await res.json() as any};
}
async function login(user:User){
 const res=await fetch(origin+'/api/demo/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({userId:user.id})});
 assert.equal(res.status,200);cookies.set(user.id,res.headers.get('set-cookie')!.split(';')[0]);
}
async function makeTask(title:string,deadline:Date|null,assignee=worker){
 const imported=deadlinePolicy(deadline?.toISOString())!=='normal';
 const id=(await workflow.createTask(director,{title,description:'Фикстура уведомлений',assigneeId:assignee.id,price:1200,
  deadline:imported?null:deadline?.toISOString()??null, plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null})).id;
 // Historical source data can carry dates beyond the policy for local edits.
 if(imported){
  await db.pool.query('UPDATE tasks SET deadline=$2,original_deadline=$2 WHERE id=$1',[id,deadline]);
  await db.pool.query('UPDATE mock_provider_tasks SET snapshot=(SELECT to_jsonb(t) FROM tasks t WHERE id=$1) WHERE id=$1',[id]);
 }
 return id;
}
async function assignmentTime(id:string,date:Date){
 await db.pool.query('UPDATE outbox SET created_at=$2 WHERE task_id=$1 AND task_assignment',[id,date.toISOString()]);
}
async function setStatus(id:string,status:'active'|'review'|'completed'){
 await db.pool.query('UPDATE tasks SET status=$2 WHERE id=$1',[id,status]);
}

before(async()=>{
 const original=process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url;
 admin=new pg.Client({connectionString:original});await admin.connect();await admin.query('CREATE DATABASE '+name);
 const url=new URL(original);url.pathname='/'+name;process.env.DATABASE_URL=url.toString();process.env.DEMO_AUTH='true';
 folder=await mkdtemp(join(tmpdir(),'ruspet-notices-'));keys=webpush.generateVAPIDKeys();
 process.env.WEB_PUSH_KEYS_FILE=join(folder,'vapid.json');process.env.PUBLIC_ORIGIN='https://127.0.0.1:4311';
 await writeFile(process.env.WEB_PUSH_KEYS_FILE,JSON.stringify(keys),{mode:0o600});
 db=await import('../server/db.js');await (await import('../scripts/migrate.js')).migrate();
 const seed=await import('../scripts/seed.js');await seed.seed();
 director=seed.demoUsers.find(u=>u.id==='director')!;
 const account=(id:string,name:string):User=>({id,name,role:'employee',branch_id:'Тест',position:'Менеджер'});
 worker=account('fixture-worker','Сотрудник фикстуры');other=account('fixture-other','Другой сотрудник');
 for(const user of [worker,other])await db.pool.query('INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)',[user.id,user.name,user.role,user.branch_id,user.position]);
 await db.pool.query("UPDATE telegram_settings SET enabled=true,task_delivery=true,deadline_delivery=true,task_delivery_enabled_at='2035-01-01T00:00:00+03:00'");
 await db.pool.query("INSERT INTO telegram_binding(id,chat_id,user_id,paired_at) VALUES(1,$1,$2,'2035-01-01T00:00:00+03:00')",[chat,worker.id]);
 workflow=await import('../server/workflow.js');notices=await import('../server/task-notices.js');push=await import('../server/web-push.js');
 server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');
 await new Promise<void>(resolve=>server.once('listening',resolve));origin='http://127.0.0.1:'+(server.address() as {port:number}).port;
 for(const user of [worker,other])await login(user);
});
after(async()=>{
 if(server)await new Promise<void>(resolve=>server.close(()=>resolve()));
 await db?.pool.end();
 if(admin){await admin.query('DROP DATABASE IF EXISTS '+name);await admin.end();}
 if(folder){await unlink(join(folder,'vapid.json'));await rmdir(folder);}
});

test('deadlines use personal tasks, quiet hours and separate status groups in both channels',async()=>{
 const day='2035-01-02',yesterday='2035-01-01';
 const late=await makeTask('Просрочка из прошлого дня',at(yesterday,'17:00'));
 const early=await makeTask('Срок наступит утром',at(day,'10:10'));
 const later=await makeTask('Срок наступит вечером',at(day,'18:00'));
 const foreign=await makeTask('Чужая просрочка',at(yesterday,'16:00'),other);
 const self=await makeTask('Моя задача самому себе',at(yesterday,'15:00'));
 await db.pool.query('UPDATE tasks SET creator_id=assignee_id WHERE id=$1',[self]);
 const checklist=await makeTask('Дневной чек-лист',at(yesterday,'16:00'));
 const tick=(time:string)=>notices.claimTelegramTaskNotice(worker,chat,at(day,time));
 assert.equal(await tick('08:59'),null);
 const first=await tick('09:00');assert(first);
 assert.deepEqual(first.overdue.map(t=>t.id),[checklist,late]);
 assert.deepEqual(first.today.map(t=>t.id),[early,later]);
 assert(!first.overdue.some(t=>t.id===foreign||t.id===self));
 await setStatus(checklist,'completed');
 assert.equal(await tick('09:29'),null);
 const combined=await tick('09:30');assert(combined);
 assert.deepEqual(combined.overdue.map(t=>t.id),[late]);
 assert(combined.today.some(t=>t.id===early));
 assert.equal(await tick('09:45'),null);
 await setStatus(late,'review');
 const elapsed=await tick('10:10');assert(elapsed);
 assert.deepEqual(elapsed.elapsedToday.map(t=>t.id),[early]);
 assert.equal(elapsed.overdue.length,0);
 await setStatus(early,'completed');
 assert.equal(await tick('10:40'),null);
 assert.deepEqual((await tick('14:00'))?.today.map(t=>t.id),[later]);
 assert.equal(await tick('19:00'),null);
 await notices.generateWebTaskNotices(at(day,'14:00'));
 const feed=await api(worker,'/notifications');
 assert.equal(feed.status,200);
 const summary=feed.body.find((notice:any)=>notice.task_notice);
 assert.match(summary.body,/Крайний срок сегодня/);
 assert(!summary.body.includes('Чужая просрочка')&&!summary.body.includes('Дневной чек-лист')&&!summary.body.includes('Моя задача самому себе'));
 await setStatus(later,'completed');await setStatus(foreign,'completed');await setStatus(self,'completed');
});

test('turning off work control stops automatic checks while new assignments and personal reminders still arrive',async()=>{
 const day='2035-01-02',now=at(day,'14:10');
 const admin=(await db.pool.query<User>("SELECT * FROM users WHERE id='admin'")).rows[0];
 const {setStaffRollout,setStaffWorkOverride}=await import('../server/staff-rollout.js');
 const {pendingAlerts,tickTaskReminders}=await import('../server/reminders.js');
 const {runChecks}=await import('../server/service.js');
 const id=await makeTask('Назначение сотруднику вне контроля',at(day,'13:00'));
 await assignmentTime(id,at(day,'13:50'));
 const personal=randomUUID();
 const original=(await db.pool.query('SELECT delivery FROM telegram_settings WHERE id=1')).rows[0].delivery;
 try{
  await setStaffRollout({...admin,root_access:true},true);
  await setStaffWorkOverride(admin,worker.id,false);
  await db.pool.query("UPDATE telegram_settings SET delivery=true WHERE id=1");
  await db.pool.query(`INSERT INTO task_alerts(id,dedupe_key,recipient_id,task_id,kind,body,due_at,expires_at)
   VALUES($1,$2,$3,$4,'task','Личное напоминание',$5,$6)`,[personal,'task-once:'+personal,worker.id,id,now.toISOString(),at(day,'21:00').toISOString()]);
  await tickTaskReminders(now);
  assert.deepEqual((await pendingAlerts(worker,now)).map(alert=>alert.id),[personal]);
  const batch=await notices.claimTelegramTaskNotice(worker,chat,now);
  assert.deepEqual(batch?.assignments.map(task=>task.id),[id]);
  assert.equal(batch?.prepare,undefined);
  assert.deepEqual(batch?.elapsedToday,[]);
  await runChecks(admin,now);
  assert.equal((await db.pool.query("SELECT 1 FROM control_requests WHERE task_id=$1 AND state='waiting'",[id])).rowCount,0);
 }finally{
  await setStaffWorkOverride(admin,worker.id,null);
  await setStaffRollout({...admin,root_access:true},false);
  await db.pool.query('UPDATE telegram_settings SET delivery=$1 WHERE id=1',[original]);
  await setStatus(id,'completed');
 }
});

test('a fixed-time reminder is delivered once with general digests off',async()=>{
 const {saveFixedTime}=await import('../server/fixed-task-time.js');
 const {deliver}=await import('../server/telegram-pilot.js');
 const day=[3,4,5].map(futureDay).find(value=>!isMoscowWeekend(at(value,'10:32')))!;
 const now=at(day,'10:32');
 const id=await makeTask('Фиксированная встреча',null);
 await saveFixedTime(director,id,{start:at(day,'11:00').toISOString(),end:at(day,'12:00').toISOString(),version:1,revision:0});
 const config=(await db.pool.query('SELECT delivery,task_delivery,deadline_delivery FROM telegram_settings WHERE id=1')).rows[0];
 const originalFetch=globalThis.fetch,token=process.env.TELEGRAM_BOT_TOKEN,proxy=process.env.TELEGRAM_PROXY_URL;
 const sent:{text:string;chat_id:string}[]=[];
 process.env.TELEGRAM_BOT_TOKEN='fixture-fixed-time';
 delete process.env.TELEGRAM_PROXY_URL;
 globalThis.fetch=async(_input,options)=>{
  sent.push(JSON.parse(String(options?.body)));
  return new Response(JSON.stringify({ok:true,result:{message_id:902}}));
 };
 try{
  await db.pool.query('UPDATE telegram_settings SET delivery=false,task_delivery=false,deadline_delivery=false WHERE id=1');
  await deliver(now);await deliver(now);
  const reminders=sent.filter(message=>message.text.includes('Фиксированная задача'));
  assert.equal(reminders.length,1);
  assert.equal(reminders[0].chat_id,chat);
  assert.match(reminders[0].text,/Фиксированная встреча/);
 }finally{
  globalThis.fetch=originalFetch;
  for(const [key,value] of Object.entries({TELEGRAM_BOT_TOKEN:token,TELEGRAM_PROXY_URL:proxy})){
   if(value===undefined)delete process.env[key];else process.env[key]=value;
  }
  await db.pool.query('UPDATE telegram_settings SET delivery=$1,task_delivery=$2,deadline_delivery=$3 WHERE id=1',
   [config.delivery,config.task_delivery,config.deadline_delivery]);
  await setStatus(id,'completed');
 }
});

test('new assignments wait ten minutes and a concurrent tick only claims one personal batch',async()=>{
 const day='2035-01-03',tick=(time:string)=>notices.claimTelegramTaskNotice(worker,chat,at(day,time));
 const first=await makeTask('Назначение первое',null),second=await makeTask('Назначение второе',null),next=await makeTask('Назначение следующей пачки',null);
 await assignmentTime(first,at(day,'20:00'));await assignmentTime(second,at(day,'20:07'));await assignmentTime(next,at(day,'20:11'));
 await notices.generateWebTaskNotices(at(day,'20:09'));
 const hidden=(await api(worker,'/notifications')).body;assert(!hidden.some((notice:any)=>notice.body.includes('Назначение первое')));
 assert.equal(await tick('20:09'),null);
 const batches=(await Promise.all([tick('20:10'),tick('20:10')])).filter(Boolean);
 assert.equal(batches.length,1);assert.deepEqual(batches[0]?.assignments.map(t=>t.id),[first,second]);
 assert.equal(await tick('20:20'),null);
 assert.deepEqual((await tick('20:21'))?.assignments.map(t=>t.id),[next]);
 await Promise.all([notices.generateWebTaskNotices(at(day,'20:10')),notices.generateWebTaskNotices(at(day,'20:10'))]);
 const result=(await api(worker,'/notifications')).body.filter((row:any)=>row.body.includes('Назначение первое'));
 assert.equal(result.length,1);assert.match(result[0].body,/Новые задачи · 2/);assert.match(result[0].body,/Назначение второе/);
 assert(!result[0].body.includes('следующей пачки'));
 await setStatus(first,'completed');await setStatus(second,'completed');await setStatus(next,'completed');
});

test('checkpoints combine deadlines and leave pending transfers with their current decision maker',async()=>{
 const day='2035-01-04',tick=(time:string)=>notices.claimTelegramTaskNotice(worker,chat,at(day,time));
 const due=await makeTask('Сдать готовый результат к 15:00',at(day,'18:00'));
 const pending=await makeTask('Перенос у согласующего',at('2035-01-03','12:00'));
 await assignmentTime(due,at(day,'12:00'));
 await db.pool.query('UPDATE telegram_settings SET task_delivery=false WHERE id=1');
 const approval=randomUUID();
 await db.pool.query(`INSERT INTO approvals(id,task_id,requester_id,type,reason,plan,proposed_deadline,task_version,state,route,route_version)
  SELECT $1,id,$2,'deadline','Причина запроса','План работ',$3,version,'pending',$4,1 FROM tasks WHERE id=$5`,
  [approval,worker.id,at(day,'18:00').toISOString(),JSON.stringify([{userId:director.id,label:'Руководитель'}]),pending]);
 const prepare=await tick('13:00');
 assert.equal(prepare?.prepare,'prepare');assert.deepEqual(prepare?.today.map(t=>t.id),[due]);
 assert.deepEqual(prepare?.assignments,[]);
 assert.equal(prepare?.overdue.length,0);assert.ok(prepare?.waiting);
 assert.equal(await tick('13:01'),null);
 const lastCall=await tick('14:30');assert.equal(lastCall?.prepare,'last_call');
 assert.equal(await tick('14:31'),null);
 await setStatus(due,'completed');
 assert.equal(await tick('15:00'),null);
 await db.pool.query('UPDATE approvals SET clarification_requested_at=$2 WHERE id=$1',[approval,at(day,'15:00').toISOString()]);
 assert.equal(await tick('15:01'),null);
 const control=randomUUID(),pressing=randomUUID(),summary=randomUUID();
 await db.pool.query("INSERT INTO control_requests(id,task_id,assignee_id,state,due_at) VALUES($1,$2,$3,'waiting',$4)",
  [control,pending,worker.id,at(day,'14:00').toISOString()]);
 await db.pool.query("INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key,created_at) VALUES($1,$2,$3,'Запрос объяснений',$4,$5)",
  [pressing,pending,worker.id,'control:'+control,at(day,'14:10').toISOString()]);
 await db.pool.query("INSERT INTO outbox(id,recipient_id,body,dedupe_key,task_notice) VALUES($1::uuid,$2,'Старая сводка',($1::uuid)::text,$3)",
  [summary,worker.id,JSON.stringify({hasDeadlines:true,deadlineTaskIds:[pending],taskIds:[pending]})]);
 const {pendingOutbox}=await import('../server/telegram-pilot.js');
 const eligible=await pendingOutbox(worker,at(day,'09:00').toISOString(),at(day,'09:00').toISOString(),null,at(day,'15:01'));
 assert(!eligible.some(row=>row.id===pressing));
 const overview=(await api(worker,'/bootstrap')).body;
 assert(!overview.controls.some((row:{id:string})=>row.id===control));
 assert(!overview.notifications.some((row:{id:string})=>row.id===summary));
 const {remind}=await import('../server/service.js');
 await remind(director,at(day,'15:01'));
 assert.equal((await db.pool.query('SELECT reminders FROM control_requests WHERE id=$1',[control])).rows[0].reminders,0);
 await db.pool.query("UPDATE approvals SET state='rejected' WHERE id=$1",[approval]);
 assert.deepEqual((await tick('15:02'))?.overdue.map(t=>t.id),[pending]);
 await db.pool.query("UPDATE control_requests SET state='resolved' WHERE id=$1",[control]);
 await db.pool.query('UPDATE outbox SET withdrawn_at=now() WHERE id=ANY($1::uuid[])',[[pressing,summary]]);
 await setStatus(pending,'completed');
 await db.pool.query('UPDATE telegram_settings SET task_delivery=true WHERE id=1');
});

test('web push is opt-in per device, rejects internal URLs and sends one private summary',async()=>{
 const status=await api(worker,'/notifications/push');assert.deepEqual(status.body,{publicKey:keys.publicKey,active:false,enabled:true});
 const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/fixture',keys:{p256dh:keys.publicKey,auth:randomBytes(16).toString('base64url')}};
 assert.equal((await api(worker,'/notifications/push','POST',{...subscription,endpoint:'https://127.0.0.1/internal'})).status,400);
 assert.equal((await api(worker,'/notifications/push','POST',subscription)).status,200);
 await api(other,'/notifications/push','DELETE',{endpoint:subscription.endpoint});
 assert.equal((await api(worker,'/notifications/push')).body.active,true);
 const day='2035-01-04',id=await makeTask('Содержимое задачи остаётся внутри приложения',null);
 await assignmentTime(id,at(day,'20:00'));const time=at(day,'20:10');
 await notices.generateWebTaskNotices(time);
 const messages:string[]=[],send=webpush.sendNotification;
 try{
  webpush.sendNotification=async(_sub,payload)=>{messages.push(String(payload));return {statusCode:201,body:'',headers:{}};};
  assert.equal((await api(other,'/notifications/push/test','POST',{endpoint:subscription.endpoint})).status,409);
  assert.equal((await api(worker,'/notifications/push/test','POST',{endpoint:subscription.endpoint})).body.sent,true);
  assert.match(messages.shift()!,/ruspet-push-test/);
  await Promise.all([push.deliverWebPush(time),push.deliverWebPush(time)]);
  assert.equal(messages.length,1);
  assert.match(messages[0],/Вам поставили новые задачи/);assert(!messages[0].includes('Содержимое задачи'));
 }finally{webpush.sendNotification=send;}
 await api(worker,'/auth/logout','POST',{});
 assert.equal((await db.pool.query('SELECT 1 FROM web_push_subscriptions WHERE user_id=$1',[worker.id])).rowCount,0);
});

test('branch inactivity is captured once and reaches the next working day report',async()=>{
 const management=await import('../server/management-notices.js');
 await db.pool.query("INSERT INTO users(id,name,role,branch_id,position,company_branch_access) VALUES('branch-fixture','Руководитель фикстуры','branch_manager','Тест','Рукфил',true)");
 await db.pool.query("INSERT INTO approval_hierarchy(id,branch_manager_id,sales_head_id) VALUES(1,'branch-fixture',$1)",[director.id]);
 const day='2035-01-05',now=at(day,'17:30');
 const idle=await makeTask('Задача без действия',at('2035-01-04','11:30'),worker);
 const worked=await makeTask('Задача с ответом',at('2035-01-04','11:30'),other);
 await db.pool.query("INSERT INTO task_events(id,task_id,actor_id,kind,message,created_at) VALUES($1,$2,$3,'comment','Есть ответ',$4)",
  [randomUUID(),worked,other.id,at(day,'14:00').toISOString()]);
 await management.reviewInactivity(day,now);
 await management.reviewInactivity(day,now);
 const rows=(await db.pool.query("SELECT body FROM outbox WHERE recipient_id='branch-fixture' AND management_notice->>'kind'='inactivity'")).rows;
 assert.equal(rows.length,1);assert(rows[0].body.includes(worker.name));assert(!rows[0].body.includes(other.name));assert(rows[0].body.includes('#'+idle));
 await management.morningManagementReport('2035-01-08','fixture-report');
 const morning=(await db.pool.query("SELECT body,management_notice FROM outbox WHERE recipient_id=$1 AND management_notice->>'kind'='morning-report'",[director.id])).rows[0];
 assert(morning.body.includes(worker.name));assert.equal(morning.management_notice.reportId,'fixture-report');
});

test('an admin can send a single batch for pending director decisions without including completion reviews',async()=>{
 const service=await import('../server/service.js');
 const adminUser=(await db.pool.query<User>("SELECT * FROM users WHERE id='admin'")).rows[0];
 const branch=(await db.pool.query<User>("SELECT * FROM users WHERE id='branch-fixture'")).rows[0];
 await db.pool.query("INSERT INTO org_reporting(employee_id,manager_id) VALUES($1,$2),($2,$3)",[worker.id,branch.id,director.id]);
 const id=await makeTask('РВМ* Работа для проверки руководителями',null);
 await db.pool.query('UPDATE tasks SET price=5000 WHERE id=$1',[id]);
 const a=await service.requestApproval(worker,id,{type:'deadline',reason:'Уточнение нового срока задачи',
  proposedDeadline:at(futureDay(14),'16:00').toISOString(),expectedVersion:1});
 const result=await makeTask('Отдельная приёмка у постановщика',null);
 assert.equal((await workflow.reviewTask(worker,result,'submit','Подготовили результат',1)).state,'review');
 const {rows:[completion]}=await db.pool.query("SELECT route FROM approvals WHERE task_id=$1 AND type='completion'",[result]);
 assert.deepEqual(completion.route,[{userId:director.id,label:'Постановщик'}]);
 assert.equal((await db.pool.query("SELECT count(*)::int n FROM outbox WHERE recipient_id=$1 AND dedupe_key LIKE $2",[director.id,'approval:'+a.id+':%'])).rows[0].n,1);
 await login(adminUser);
 const batch=await api(adminUser,'/director-approval-batches','POST',{});
 assert.equal(batch.status,200);assert(batch.body.count>0);
 assert.equal((await api(adminUser,'/director-approval-batches','POST',{})).body.count,0);
 const packageId=(await db.pool.query("SELECT management_notice->>'batchId' id FROM outbox WHERE management_notice->>'kind'='director-approvals' AND recipient_id=$1",[director.id])).rows[0].id;
 const {directorBatchTasks}=await import('../server/management-notices.js');
 const items=await directorBatchTasks(director,packageId);
 assert(items.some(item=>item.id===a.id));
 assert(items.every(item=>item.task_id!==result));
 const bot=await import('../server/bot.js');
 const home=await bot.botView(director,'team-test');
 assert(home.buttons.flat().some(button=>button.text==='Мои задачи'));
 const team=await bot.botClick(director,'team-test',home.buttons.flat().find(button=>button.text==='Задачи команды')!.token);
 assert(!team.text.includes('Работа для проверки руководителями'));
 assert(!team.buttons.flat().some(button=>button.text===other.name));
 const personal=await bot.botClick(director,'team-test',team.buttons.flat().find(button=>button.text===worker.name)!.token);
 assert(personal.text.includes(worker.name));assert(!personal.text.includes(other.name));
});

test('personal, team and company reports are independent and use the reporting hierarchy',async()=>{
 const service=await import('../server/service.js');
 const branch=(await db.pool.query<User>("SELECT * FROM users WHERE id='branch-fixture'")).rows[0];
 const deadline=at('2035-01-09','11:30'),now=at('2035-01-09','15:00');
 const mine=await makeTask('Личная задача руководителя',deadline,branch);
 const team=await makeTask('Подчинённый в отчёте',deadline,worker);
 const outside=await makeTask('Другой сотрудник компании',deadline,other);
 const requests={queue:'today' as const};
 const personal=await service.makeReport(branch,'snapshot','scope-personal',now,requests);
 const group=await service.makeReport(branch,'snapshot','scope-team',now,{...requests,view:'team'});
 const company=await service.makeReport(director,'snapshot','scope-company',now,requests);
 assert.deepEqual(personal.rows.map(task=>task.id),[mine]);
 assert.deepEqual(group.rows.map(task=>task.id),[team]);
 assert.deepEqual(new Set(company.rows.map(task=>task.id)),new Set([mine,team,outside]));
 assert.equal((await service.getReport(branch,group.id)).id,group.id);
 await assert.rejects(()=>service.getReport(director,personal.id),/недоступен/);
 await assert.rejects(()=>service.makeReport(branch,'snapshot','scope-forbidden',now,{view:'company'}),/недоступен/);
 assert.deepEqual((await service.listReports(branch,{view:'mine',page:0})).items.map(report=>report.id),[personal.id]);
 assert.deepEqual((await service.listReports(branch,{view:'team',page:0})).items.map(report=>report.id),[group.id]);
 const bot=await import('../server/bot.js');
 const entry=await bot.botView(branch,'team-reports');
 const archive=await bot.botClick(branch,'team-reports',entry.buttons.flat().find(button=>button.text==='Мои отчёты')!.token);
 assert.match(archive.text,/Отчёты · Мои задачи/);
});

test('Friday evening sends one private digest with the Monday plan and creator report',async()=>{
 const service=await import('../server/service.js'),automation=await import('../server/automation.js'),telegram=await import('../server/telegram-pilot.js');
 const day='2035-01-12',now=at(day,'19:02'),monday='2035-01-15';
 const work=await makeTask('Задача к понедельнику',at(monday,'12:00'));
 const tooLate=await makeTask('Задача на вторник',at('2035-01-16','11:00'));
 const self=await makeTask('Личная задача на понедельник',at(monday,'09:00'));
 await db.pool.query('UPDATE tasks SET creator_id=assignee_id WHERE id=$1',[self]);
 const withoutDate=await makeTask('Задача без срока в плане',null);
 const placed=await makeTask('Моя поставленная просрочка',at(day,'12:00'),other);
 await db.pool.query('UPDATE tasks SET creator_id=$2 WHERE id=$1',[placed,worker.id]);
 await db.pool.query('UPDATE approval_hierarchy SET direct_assignee_ids=ARRAY[$1,$2]::text[] WHERE id=1',[worker.id,other.id]);
 await db.pool.query("UPDATE automation_config SET enabled=true,morning='09:00',evening='19:01' WHERE id=1");
 await db.pool.query('UPDATE telegram_settings SET enabled=true,delivery=false,task_delivery=false,deadline_delivery=false,workday_delivery=true WHERE id=1');
 assert.equal((await db.pool.query("SELECT 1 FROM outbox WHERE dedupe_key=$1",['workday:'+day+':'+worker.id])).rows.length,0);
 await automation.tick(now);await automation.tick(now);
 const rows=(await db.pool.query("SELECT body,management_notice FROM outbox WHERE dedupe_key=$1",['workday:'+day+':'+worker.id])).rows;
 assert.equal(rows.length,1);
 const {planReportId,creatorReportId}=rows[0].management_notice;
 const plan:Report=await service.getReport(worker,planReportId),creator:Report=await service.getReport(worker,creatorReportId);
 assert.equal(plan.summary?.tomorrow.day,monday);
 assert(plan.summary?.tomorrow.ids.includes(work));
 assert(!plan.summary?.tomorrow.ids.some(id=>[tooLate,withoutDate,placed,self].includes(id)));
 assert.deepEqual(creator.summary?.creatorProgress?.idleOverdueIds,[placed]);
 assert.deepEqual(creator.rows.map(t=>t.id),[placed]);
 await login(worker);await login(other);
 const archive=await api(worker,'/reports?view=created');
 assert.equal(archive.status,200,JSON.stringify(archive.body));
 assert.equal(archive.body.items[0].id,creatorReportId);
 assert.equal((await api(other,'/reports/'+creatorReportId)).status,404);
 assert.equal((await api(worker,'/reports','POST',{kind:'daily',parameters:{view:'created',creatorId:director.id}})).status,403);
 assert(rows[0].body.includes('понедельник'));
 const previous=process.env.TELEGRAM_BOT_TOKEN,fetch=globalThis.fetch,sent:any[]=[];
 process.env.TELEGRAM_BOT_TOKEN='fixture-workday';
 globalThis.fetch=(async(_url,options)=>{
  sent.push(JSON.parse(String(options?.body)));
  return new Response(JSON.stringify({ok:true,result:{message_id:901}}));
 }) as typeof globalThis.fetch;
 try{
  await Promise.all([telegram.deliver(now),telegram.deliver(now)]);
  assert.equal(sent.length,1);assert.equal(sent[0].chat_id,chat);
  const buttons:{callback_data:string;url?:string}[]=sent[0].reply_markup.inline_keyboard.flat();
  assert.equal(buttons.filter(button=>button.callback_data).length,3);
  assert(buttons.some(button=>button.url?.endsWith('/?view=calendar&date='+monday)));
  assert(buttons.some(button=>button.url?.endsWith('/?view=tasks&scope=mine&filter=my_due')));
  const bot=await import('../server/bot.js');
  const view=await bot.botClick(worker,'telegram:'+chat,buttons[0].callback_data);
  const tasks=await bot.botClick(worker,'telegram:'+chat,view.buttons.flat().find(b=>b.text==='Задачи из плана')!.token);
  assert.match(tasks.text,/Задачи из плана/);
 }finally{
  globalThis.fetch=fetch;
  if(previous===undefined)delete process.env.TELEGRAM_BOT_TOKEN;else process.env.TELEGRAM_BOT_TOKEN=previous;
 }
});

test('deadline control and reviewer selections leave ordinary completion with the creator',async t=>{
 const hierarchy=await import('../server/approval-hierarchy.js'),service=await import('../server/service.js');
 const adminUser=(await db.pool.query<User>("SELECT * FROM users WHERE id='admin'")).rows[0];
 const liza=(await db.pool.query<User>("SELECT * FROM users WHERE id='anna'")).rows[0];
 await db.pool.query(`INSERT INTO users(id,name,role,branch_id,position,company_branch_access)
  VALUES('branch-fixture','Руководитель фикстуры','branch_manager','Тест','Рукфил',true) ON CONFLICT(id) DO NOTHING`);
 const day=futureDay(14),old=at(day,'12:00').toISOString(),next=at(futureDay(15),'12:00').toISOString();
 const create=async(creator:User,assignee:User,price:number)=>{
  const input={title:'Задача проверки маршрута',description:'Фикстура маршрута согласования',assigneeId:assignee.id,price,deadline:old,
   plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null};
  const task=await workflow.createTask(creator.id===assignee.id?creator:director,input);
  if(creator.id!==assignee.id)await db.pool.query('UPDATE tasks SET creator_id=$2 WHERE id=$1',[task.id,creator.id]);
  return task.id;
 };
 const request=(id:string,actor:User,additionalReviewerIds?:string[])=>service.requestApproval(actor,id,{type:'deadline',reason:'Причина переноса проверена',
  proposedDeadline:next,expectedVersion:1,additionalReviewerIds});
 const deadline=async(id:string)=>(await db.pool.query('SELECT deadline FROM tasks WHERE id=$1',[id])).rows[0].deadline;
 const approval=async(taskId:string)=>(await db.pool.query("SELECT * FROM approvals WHERE task_id=$1 AND state='pending'",[taskId])).rows[0];
 const route=async(id:string)=>(await approval(id))?.route.map((step:{userId:string})=>step.userId);
 const allow=async(taskId:string,actor:User)=>{
  const current=await approval(taskId);
  return service.decide(actor,current.id,{decision:'approve',comment:'Согласовано',expectedStep:current.current_step,expectedRevision:current.action_revision});
 };
 await hierarchy.setApprovalHierarchy(adminUser,'branch-fixture',director.id,false,[worker.id]);
 const previous=await create(liza,worker,85);
 await request(previous,worker);
 assert.deepEqual(await route(previous),[liza.id]);
 await hierarchy.setApprovalHierarchy(adminUser,'branch-fixture',director.id,false,[worker.id],{
  creatorApproverId:liza.id,extraDeadlineAssigneeIds:[worker.id],onlySelfDirect:true,
 });
 assert.deepEqual(await route(previous),[liza.id]);
 assert.equal((await approval(previous)).action_revision,1);
 assert.equal(await deadline(previous),old);

 const self=await create(worker,worker,200);
 assert.equal((await request(self,worker)).applied,true);
 assert.equal(await deadline(self),next);
 assert.equal(await approval(self),undefined);
 assert.equal((await workflow.reviewTask(worker,self,'complete','',2)).state,'completed');

 const ordinary=await create(adminUser,other,85);
 await assert.rejects(()=>workflow.reviewTask(other,ordinary,'submit','',1),/Укажите результат/);
 await request(ordinary,other);
 assert.deepEqual(await route(ordinary),[adminUser.id]);
 assert.equal(await deadline(ordinary),old);

 const low=await create(liza,other,4999.99),boundary=await create(liza,other,5000),maksim=await create(liza,worker,85);
 await hierarchy.setApprovalWatch(director,boundary,true);
 await db.pool.query("INSERT INTO bitrix_task_snapshots(external_id,snapshot) VALUES(890009,'{}')");
 await db.pool.query("INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version) VALUES($1,890009,'{}',1)",[maksim]);
 await db.pool.query('UPDATE bitrix_live_config SET sync_linked_tasks=true WHERE id=1');
 const writeCount=async()=>Number((await db.pool.query("SELECT count(*) FROM bitrix_operations WHERE task_id=$1 AND payload->>'kind'='deadline_changed'",[maksim])).rows[0].count);
 for(const [id,actor,expected] of [[low,other,[liza.id]],[boundary,other,[liza.id,director.id]],[maksim,worker,[liza.id]]] as const){
  await request(id,actor);
  assert.deepEqual(await route(id),expected);
  assert.equal(await deadline(id),old);
 }
 assert.equal(await writeCount(),0);
 await assert.rejects(()=>allow(maksim,director),/другой согласующий/);
 const original=await approval(maksim),earlier=at(day,'17:00').toISOString();
 await login(liza);await login(director);
 await (await import('../server/branch-approvals.js')).saveBranchApprovalLeads(adminUser,[{branchId:'Тест',userId:director.id}]);
 t.after(()=>db.pool.query("DELETE FROM approval_branch_leads WHERE branch_id='Тест'"));
 const decidePath='/approvals/'+original.id+'/decision';
 const first={expectedStep:0,expectedRevision:original.action_revision};
 assert.equal(original.plan,'');
 assert.equal((await api(liza,decidePath,'POST',{...first,decision:'reject'})).status,400);
 assert.equal((await api(liza,decidePath,'POST',{...first,decision:'clarify'})).status,400);
 const lizaComment='Расчёт нужен до отгрузки.';
 assert.equal((await api(liza,decidePath,'POST',{...first,decision:'approve',approvedDeadline:earlier,comment:lizaComment,forwardToBranch:true})).body.state,'pending');
 assert.equal((await approval(maksim)).approved_deadline,earlier);
 assert((await api(director,'/tasks/'+maksim)).body.comments.some((item:any)=>item.approval_id===original.id&&item.author_id===liza.id&&item.body.includes(lizaComment)));
 assert.equal(await deadline(maksim),old);assert.equal(await writeCount(),0);
 const final={expectedStep:1,expectedRevision:(await approval(maksim)).action_revision};
 assert.equal((await api(director,decidePath,'POST',{...final,decision:'approve',approvedDeadline:'2000-01-01T12:00:00+03:00'})).status,400);
 assert.equal((await api(director,decidePath,'POST',{...final,decision:'approve'})).body.state,'approved');
 assert.equal(await deadline(maksim),earlier);assert.equal(await writeCount(),1);
 const history=(await api(director,'/tasks/'+maksim)).body;
 assert.equal(history.approvals[0].proposed_deadline,next);assert.equal(history.approvals[0].approved_deadline,earlier);
 assert.equal(history.deadlineHistory[0].from,old);assert.equal(history.deadlineHistory[0].to,earlier);
 const notice=(await db.pool.query('SELECT body FROM outbox WHERE dedupe_key=$1',['approved:'+original.id])).rows[0]?.body;
 assert(notice.includes(moscowMark(earlier))&&notice.includes(moscowMark(next)));
 assert.match(notice,/Комментарий: Расчёт нужен до отгрузки\./);
 const bot=await import('../server/bot.js');
 const lowCard=await bot.botView(liza,'deadline-creator-fixture',{op:'task_approval',id:low});
 const upperCard=await bot.botView(liza,'deadline-creator-fixture',{op:'task_approval',id:boundary});
 assert(lowCard.buttons.flat().some(button=>button.text==='Выбрать другой срок'));
 assert(!upperCard.buttons.flat().some(button=>button.text==='Выбрать другой срок'));
 const lowRequest=await approval(low),boundaryRequest=await approval(boundary);
 const lizaDecision=(request:typeof lowRequest)=>api(liza,'/approvals/'+request.id+'/decision','POST',{
  decision:'approve',expectedStep:0,expectedRevision:request.action_revision,approvedDeadline:earlier
 });
 assert.equal((await lizaDecision(boundaryRequest)).status,403);
 const click=async(actor:User,channel:string,screen:Awaited<ReturnType<typeof bot.botView>>,label:string)=>{
  const selected=screen.buttons.flat().find(button=>button.text===label);
  assert(selected,label);
  return bot.botClick(actor,channel,selected.token);
 };
 const lowChannel='deadline-creator-fixture';
 await click(liza,lowChannel,lowCard,'Выбрать другой срок');
 const lowPrompt=await bot.botText(liza,lowChannel,day.split('-').reverse().join('.')+' 17:00','low-date');
 assert.match(lowPrompt.text,/Почему выбран этот срок/);
 assert.match((await click(liza,lowChannel,lowPrompt,'Согласовать без комментария')).text,/Срок согласован/);
 assert.equal(await deadline(low),earlier);
 const lowHistory=(await api(liza,'/tasks/'+low)).body;
 assert.equal(lowHistory.approvals[0].proposed_deadline,next);
 assert.equal(lowHistory.approvals[0].approved_deadline,earlier);
 assert.equal(lowHistory.deadlineHistory[0].to,earlier);
 const lowNotice=(await db.pool.query('SELECT body FROM outbox WHERE dedupe_key=$1',['approved:'+lowRequest.id])).rows[0]?.body;
 assert(lowNotice.includes(moscowMark(earlier))&&lowNotice.includes(moscowMark(next)));
 assert.doesNotMatch(lowNotice,/Комментарий:/);

 await allow(boundary,liza);
 const directorChannel='deadline-director-fixture';
 const directorCard=await bot.botView(director,directorChannel,{op:'task_approval',id:boundary});
 await click(director,directorChannel,directorCard,'Выбрать другой срок');
 const directorPrompt=await bot.botText(director,directorChannel,day.split('-').reverse().join('.')+' 17:00','director-date');
 const directorDraft=await bot.botText(director,directorChannel,'Клиент согласовал встречу утром.','director-reason');
 assert.match(directorDraft.text,/Клиент согласовал встречу утром\./);
 await assert.rejects(()=>click(director,directorChannel,directorPrompt,'Согласовать без комментария'),/отменён или заменён/);
 assert.match((await click(director,directorChannel,directorDraft,'Подтвердить и отправить')).text,/Срок согласован/);
 assert.equal(await deadline(boundary),earlier);
 const boundaryNotice=(await db.pool.query('SELECT body FROM outbox WHERE dedupe_key=$1',['approved:'+boundaryRequest.id])).rows[0]?.body;
 assert.match(boundaryNotice,/Комментарий: Клиент согласовал встречу утром\./);

 const work=await create(liza,other,5000);
 await db.pool.query(`INSERT INTO login_accounts(username,user_id,password_hash)
  VALUES('deadline-director-fixture',$1,'unused test hash') ON CONFLICT DO NOTHING`,[director.id]);
 t.after(()=>db.pool.query("DELETE FROM login_accounts WHERE username='deadline-director-fixture'"));
 await request(work,other,[director.id]);
 assert.equal((await allow(work,liza)).state,'pending');
 const transfer=await approval(work);
 assert.equal(transfer.current_step,1);
 await service.decide(director,transfer.id,{decision:'clarify',comment:'Почему нужно переносить крайний срок?',
  expectedStep:transfer.current_step,expectedRevision:transfer.action_revision});
 const asked=await approval(work);
 await assert.rejects(()=>workflow.reviewTask(other,work,'submit','',1),/Укажите результат/);
 assert.equal((await approval(work)).id,transfer.id);
 assert.equal(await deadline(work),old);
 const {prepareVoiceAction}=await import('../server/bot-voice-actions.js');
 const {findVoiceTasks}=await import('../server/voice-task-search.js');
 assert.equal((await findVoiceTasks(other,work,'submit',db.pool))[0].task.id,work);
 assert.equal((await prepareVoiceAction(other,{kind:'submit',id:work,values:{}},db.pool)).payload.kind,'submit');
 await assert.rejects(()=>workflow.reviewTask(liza,work,'complete','',1),/приёмке/);
 const submitChannel='finish-with-pending-deadline';
 const submitView=await bot.botView(other,submitChannel,{op:'task',id:work});
 const prompt=await click(other,submitChannel,submitView,'Сдать результат');
 assert.match(prompt.text,/Опишите готовый результат/);
 const submitDraft=await bot.botText(other,submitChannel,'Результат подготовлен','finish-draft');
 assert.match(submitDraft.text,/Запрос на перенос снимется/);
 assert.equal((await approval(work)).id,transfer.id);
 assert.match((await click(other,submitChannel,submitDraft,'Подтвердить и отправить')).text,/Результат передан на приёмку/);
 const taskAfter=(await db.pool.query('SELECT status,deadline,transfer_count FROM tasks WHERE id=$1',[work])).rows[0];
 assert.deepEqual(taskAfter,{status:'review',deadline:old,transfer_count:0});
 const withdrawn=(await db.pool.query('SELECT state,canceled_at,action_revision FROM approvals WHERE id=$1',[transfer.id])).rows[0];
 assert.equal(withdrawn.state,'stale');assert(withdrawn.canceled_at);
 assert.equal(withdrawn.action_revision,asked.action_revision+1);
 const notices=(await db.pool.query('SELECT withdrawn_at FROM outbox WHERE task_id=$1 AND split_part(dedupe_key,\':\',2)=$2',[work,transfer.id])).rows;
 assert(notices.length>0&&notices.every(row=>row.withdrawn_at));
 assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM decisions WHERE approval_id=$1 AND decision='approve'",[transfer.id])).rows[0].n,1);
 await assert.rejects(()=>service.decide(director,transfer.id,{decision:'approve',comment:'',
  expectedStep:asked.current_step,expectedRevision:asked.action_revision}),/Версия согласования изменилась/);
 assert.deepEqual(await route(work),[liza.id]);
 await assert.rejects(()=>allow(work,director),/постановщик/);
 const beforeEdit=await approval(work);
 await login(liza);await login(other);
 assert.equal((await api(other,'/tasks/'+work+'/price','PATCH',{price:7800,expectedVersion:2})).status,403);
 assert.equal((await api(liza,'/tasks/'+work+'/price','PATCH',{price:7800,expectedVersion:2})).status,200);
 const changed=await approval(work);
 assert.equal(changed.id,beforeEdit.id);
 assert.equal(changed.task_version,3);assert.equal(changed.current_step,0);
 assert.equal(changed.action_revision,beforeEdit.action_revision+1);
 assert.deepEqual(changed.task_change.fields,[{field:'price',before:5000,after:7800}]);
 const {lastUndo,undoLastAction}=await import('../server/undo.js');
 const last=await lastUndo(liza,work);assert(last);
 await undoLastAction(liza,last.id);
 assert.equal((await approval(work)).task_change,null);
 assert.equal((await approval(work)).current_step,0);
 assert.equal((await api(liza,'/tasks/'+work+'/price','PATCH',{price:4999.99,expectedVersion:4})).status,200);
 assert.deepEqual(await route(work),[liza.id]);assert.equal((await approval(work)).current_step,0);
 assert.equal((await approval(work)).task_change.routeChanged,false);
 const voice=await prepareVoiceAction(liza,{kind:'accept',id:work,values:{}},db.pool);
 assert.equal(voice.payload.kind,'approve');assert.equal(voice.payload.target,(await approval(work)).id);
 assert.equal((await allow(work,liza)).state,'approved');
 const existing=await create(liza,other,5000);
 await setStatus(existing,'review');
 await assert.rejects(()=>workflow.reviewTask(director,existing,'accept','',1),/постановщик/);
 assert.equal((await workflow.reviewTask(liza,existing,'accept','',1)).state,'completed');
 assert.equal(await approval(existing),undefined);
 const submittedForWorker=await create(liza,other,7000);
 assert.equal((await workflow.reviewTask(liza,submittedForWorker,'submit','Результат сотрудника передан',1)).state,'review');
 assert.deepEqual(await route(submittedForWorker),[liza.id]);
 const legacy=await approval(submittedForWorker);
 await db.pool.query("UPDATE approvals SET current_step=1,route=$2 WHERE id=$1",
  [legacy.id,JSON.stringify([{userId:liza.id,label:'Постановщик'},{userId:director.id,label:'Руководитель продаж'}])]);
 const previousDecision=randomUUID();
 await db.pool.query("INSERT INTO decisions(id,approval_id,actor_id,step_index,decision,comment) VALUES($1,$2,$3,0,'approve','Ранее проверенный результат')",
  [previousDecision,legacy.id,liza.id]);
 await db.pool.query(await readFile(new URL('../server/migrations/051_creator_accepts_completion.sql',import.meta.url),'utf8'));
 assert.deepEqual(await route(submittedForWorker),[liza.id]);
 assert.equal((await approval(submittedForWorker)).action_revision,legacy.action_revision+1);
 assert.equal((await db.pool.query('SELECT actor_id FROM decisions WHERE id=$1',[previousDecision])).rows[0].actor_id,liza.id);
 await assert.rejects(()=>service.decide(director,legacy.id,{decision:'approve',comment:'',expectedRevision:legacy.action_revision,expectedStep:1}),/Версия согласования изменилась/);
 await assert.rejects(()=>allow(submittedForWorker,director),/постановщик/);
 assert.equal((await workflow.reviewTask(liza,submittedForWorker,'accept','',2)).state,'completed');
});

test('mobile Tasks switches between assigned and created without changing who can see them',async()=>{
 const {displayTaskNumber}=await import('../server/task-numbers.js');
 const withMe=await makeTask('Список только исполнителя',at('2000-01-03','12:00'));
 const fromMe=await makeTask('Список только постановщика',at('2000-01-03','13:00'),other);
 const foreign=await makeTask('Задача другого сотрудника',at('2000-01-03','14:00'),other);
 const [assignedNumber,createdNumber,foreignNumber]=await Promise.all([withMe,fromMe,foreign].map(id=>displayTaskNumber(id)));
 const hasNumber=(text:string,number:string)=>new RegExp('#'+number+'\\b').test(text);
 await db.pool.query('UPDATE tasks SET creator_id=$2 WHERE id=$1',[fromMe,worker.id]);
 await login(worker);
 const open=(scope?:'mine'|'created')=>api(worker,'/bot/screen?channel=mobile','POST',{screen:'tasks',scope});
 const assigned=await open();
 assert.equal(assigned.status,200);
 assert.equal(assigned.body.taskScope,'mine');
 assert(hasNumber(assigned.body.text,assignedNumber));
 assert(!hasNumber(assigned.body.text,createdNumber)&&!hasNumber(assigned.body.text,foreignNumber));
 const created=await open('created');
 assert.equal(created.status,200);
 assert.equal(created.body.taskScope,'created');
 assert(hasNumber(created.body.text,createdNumber));
 assert(!hasNumber(created.body.text,assignedNumber)&&!hasNumber(created.body.text,foreignNumber));
 assert.equal((await open('mine')).body.taskScope,'mine');
});

test('an employee can assign a new task across branches from the form, chat and voice',async()=>{
 const colleague:User={id:'fixture-cross-branch',name:'Кирилл Зареченский',role:'employee',branch_id:'Другой филиал',position:'Менеджер'};
 await db.pool.query("INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)",[colleague.id,colleague.name,colleague.role,colleague.branch_id,colleague.position]);
 await db.pool.query("INSERT INTO login_accounts(username,user_id,password_hash,enabled) VALUES('blocked-colleague',$1,'fixture',false)",[other.id]);
 await login(worker);await login(colleague);
 const people=await api(worker,'/task-assignees');
 assert.equal(people.status,200);
 assert(people.body.some((person:User)=>person.id===colleague.id));
 assert(!people.body.some((person:User)=>person.id===other.id));

 const input={title:'Проверить макет наклейки',description:'Задача сотруднику из другого филиала',assigneeId:colleague.id,price:2000,deadline:null,
  plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null};
 const made=await api(worker,'/tasks','POST',input);
 assert.equal(made.status,201);
 const own=await api(worker,'/tasks/'+made.body.id);
 const incoming=await api(colleague,'/tasks/'+made.body.id);
 assert.equal(incoming.status,200);
 assert.equal(own.body.task.creator_id,worker.id);
 assert.equal(incoming.body.task.assignee_id,colleague.id);
 assert.equal(incoming.body.task.branch_id,colleague.branch_id);
 assert.equal((await api(worker,'/tasks','POST',{...input,assigneeId:other.id})).status,403);
 assert.equal((await db.pool.query('SELECT recipient_id FROM outbox WHERE task_id=$1 AND task_assignment',[made.body.id])).rows[0].recipient_id,colleague.id);

 const {botClick,botText,botView,botVoiceDraft}=await import('../server/bot.js');
 const pick=(screen:Awaited<ReturnType<typeof botView>>,label:string)=>screen.buttons.flat().find(choice=>choice.text===label)!.token;
 const channel='mobile:assignment';
 const home=await botView(worker,channel);
 await botClick(worker,channel,pick(home,'Новая задача'));
 const title=await botText(worker,channel,'Уточнить готовность макета',randomUUID());
 assert.match(title.text,/Имя и фамилия исполнителя/);
 assert(title.buttons.flat().some(item=>item.text==='Себе'));
 const who=await botText(worker,channel,'Зареченскому',randomUUID());
 assert.match(who.text,/Цена задачи/);
 for(const value of ['2000','без срока'])await botText(worker,channel,value,randomUUID());
 const confirmation=await botText(worker,channel,'Сверить макет с клиентом',randomUUID());
 assert.match(confirmation.text,/Исполнитель: Кирилл Зареченский/);
 const saved=await botClick(worker,channel,pick(confirmation,'Подтвердить и отправить'));
 assert.match(saved.text,/поставлена/);

 const voice=await botVoiceDraft(worker,channel,'Поставь задачу Зареченскому: Сверить цвета макета. Цена 2000.',randomUUID());
 assert.match(voice.text,/Исполнитель: Кирилл Зареченский/);
 assert(voice.buttons.flat().some(item=>item.text==='Подтвердить и отправить'),voice.text);
 assert.match((await botClick(worker,channel,pick(voice,'Подтвердить и отправить'))).text,/поставлена/);
 const voiceNoOwner=await botVoiceDraft(worker,channel,'Поставь задачу: сверить макет. Цена 2000.',randomUUID());
 assert.match(voiceNoOwner.text,/Имя и фамилия исполнителя/);
});

test('admin locks morning independently by channel, even for muted users, and unlock restores personal choices',async()=>{
 const manager=(await import('../scripts/seed.js')).demoUsers.find(u=>u.id==='admin')!;
 await login(manager);
 const recipient={...other,id:'fixture-locked'},lockedChat='733993498';
 await db.pool.query('INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)',
  [recipient.id,recipient.name,recipient.role,recipient.branch_id,recipient.position]);
 await login(recipient);
 const day='2035-02-01',now=at(day,'10:10'),paired=at(day,'08:15');
 await db.pool.query('INSERT INTO telegram_binding(id,chat_id,user_id,paired_at) VALUES(1001,$1,$2,$3)',[lockedChat,recipient.id,paired]);
 const endpoint='https://fcm.googleapis.com/fcm/send/fixture-locked';
 assert.equal((await api(recipient,'/notifications/push','POST',{endpoint,keys:{p256dh:keys.publicKey,auth:randomBytes(16).toString('base64url')}})).status,200);
 await db.pool.query('UPDATE web_push_subscriptions SET created_at=$2 WHERE endpoint=$1',[endpoint,paired]);
 const save=(morning?:boolean)=>api(recipient,'/notifications/preferences','PUT',{
  telegramDigest:false,pushEnabled:false,telegramTopics:{digests:false,morning},pushTopics:{morning:false}
 });
 const rule=(actor:User,channel:string,locked:boolean,topic='morning')=>api(actor,'/notifications/locks','PUT',{channel,locked,topic});
 assert.equal((await save()).body.telegramTopics.morning,false);
 assert.equal((await rule(recipient,'telegram',true)).status,403);
 assert.equal((await rule(manager,'telegram',true,'unknown')).status,400);
 assert.equal((await rule(manager,'telegram',true)).body.locks.telegramTopics.morning,true);
 const muted=await save(false);
 assert.equal(muted.body.telegramTopics.morning,true);
 assert.equal(muted.body.pushTopics.morning,false);
 assert.equal(muted.body.canLock,false);
 const effective=async()=>(await db.pool.query('SELECT * FROM delivery_preferences WHERE user_id=$1',[recipient.id])).rows[0];
 const flags=await effective();
 assert.equal(flags.telegram_digest,true);assert.equal(flags.push_enabled,false);
 assert.deepEqual(Object.keys(flags.telegram_topics).filter(key=>flags.telegram_topics[key]),['morning']);
 for(const slot of ['morning','evening']){
  await db.pool.query('INSERT INTO outbox(id,recipient_id,body,dedupe_key,management_notice,created_at) VALUES($1,$2,$3,$4,$5,$6)',
   [randomUUID(),recipient.id,'plan-'+slot,'work-plan:'+slot+':'+day+':'+recipient.id,{kind:'work-plan',day},now]);
 }
 const telegram=await import('../server/telegram-pilot.js');
 const send=webpush.sendNotification,originalFetch=globalThis.fetch,token=process.env.TELEGRAM_BOT_TOKEN,proxy=process.env.TELEGRAM_PROXY_URL;
 const messages:string[]=[],pushes:string[]=[];
 process.env.TELEGRAM_BOT_TOKEN='fixture-locked';delete process.env.TELEGRAM_PROXY_URL;
 globalThis.fetch=async(input,...args)=>{
  if(String(input).startsWith(origin))return originalFetch(input,...args);
  const payload=JSON.parse(String(args[0]?.body));
  if(payload.chat_id===lockedChat)messages.push(payload.text);
  return Response.json({ok:true,result:{message_id:808}});
 };
 webpush.sendNotification=async(subscription,payload)=>{
  if(subscription.endpoint===endpoint)pushes.push(JSON.parse(String(payload)).body);
  return {statusCode:201,body:'',headers:{}};
 };
 try{
  await telegram.deliver(now);await push.deliverWebPush(now);
  assert.equal(messages.length,1);assert.match(messages[0],/plan-morning/);assert.deepEqual(pushes,[]);
  assert.equal((await rule(manager,'push',true)).status,200);
  await push.deliverWebPush(now);
  assert.deepEqual(pushes,['plan-morning']);
  await save(true);
  await rule(manager,'telegram',false);
  assert.equal((await effective()).telegram_digest,false);
  assert.equal((await api(recipient,'/notifications/preferences')).body.telegramTopics.morning,false);
  assert.equal((await effective()).push_enabled,true);
  await rule(manager,'push',false);
  assert.equal((await effective()).push_enabled,false);
 }finally{
  globalThis.fetch=originalFetch;webpush.sendNotification=send;
  if(token===undefined)delete process.env.TELEGRAM_BOT_TOKEN;else process.env.TELEGRAM_BOT_TOKEN=token;
  if(proxy===undefined)delete process.env.TELEGRAM_PROXY_URL;else process.env.TELEGRAM_PROXY_URL=proxy;
  await db.pool.query('DELETE FROM notification_locks');
  await db.pool.query('DELETE FROM telegram_binding WHERE user_id=$1',[recipient.id]);
 }
});

test('Telegram topics and push settings are independent',async()=>{
 assert.equal((await api(worker,'/notifications/preferences','PUT',{
  telegramDigest:true,telegramTopics:{assignments:false},pushEnabled:false,pushTopics:{deadlines:false}
 })).status,200);
 const saved=await api(worker,'/notifications/preferences');
 assert.deepEqual(saved.body,{telegramDigest:true,telegramTopics:{assignments:false},pushEnabled:false,pushTopics:{deadlines:false},fixedLeadMinutes:30});
 const id=await makeTask('Проверка подписки на назначения',null);
 const now=at('2035-02-01','10:15');
 await assignmentTime(id,at('2035-02-01','10:00'));
 const notice=await notices.claimTelegramTaskNotice(worker,chat,now);
 assert(!notice?.assignments.some(task=>task.id===id));
 await notices.generateWebTaskNotices(now);
 const feed=await api(worker,'/notifications');
 assert(feed.body.some((item:{task_notice?:{taskIds:string[]}})=>item.task_notice?.taskIds.includes(id)));
});

test('an unacknowledged assignment stays pending and combined acceptance with planning preserves calendar dates',async()=>{
 const calendar=await import('../server/personal-calendar.js'),service=await import('../server/service.js');
 const actor={...other,id:'calendar-manager',position:'Менеджер по продажам'};
 await db.pool.query('INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)',[actor.id,actor.name,actor.role,actor.branch_id,actor.position]);
 const stamp=at('2035-03-12','12:00'),plannedDay='2035-03-11';
 const id=await makeTask('Назначение с отдельным личным планом',stamp,actor);
 const pending=(await service.visibleTasks(actor)).find(task=>task.id===id);
 assert.equal(pending?.assignment_pending,true);
 const {personalPlan}=await service.detail(actor,id);
 assert.equal(personalPlan?.needsAcceptance,true);
 await calendar.saveTaskPlan(actor,id,{epoch:personalPlan!.epoch,revision:personalPlan!.revision,plannedDay,accept:true});
 assert.equal((await service.visibleTasks(actor)).find(task=>task.id===id)?.assignment_pending,false);
 const month=await calendar.personalCalendar(actor,'2035-03');
 assert.equal(Date.parse(month.deadlines?.find(task=>task.id===id)?.deadline??''),+stamp);
 assert.equal(month.scheduled.find(task=>task.id===id)!.plan.plannedDay,plannedDay);
 const {notifyWorkPlans}=await import('../server/workday-digests.js');
 await notifyWorkPlans(at(plannedDay,'09:00'),'morning');
 const {rows:[notice]}=await db.pool.query('SELECT body FROM outbox WHERE dedupe_key=$1',['work-plan:morning:'+plannedDay+':'+actor.id]);
 assert.match(notice.body,/Планируемый день работы/);
 assert.match(notice.body,/Назначение с отдельным личным планом/);
 assert.equal((await db.pool.query('SELECT 1 FROM task_alerts WHERE task_id=$1',[id])).rowCount,0);
});

test('clearing existing assignments leaves the task active without recording acceptance',async()=>{
 const service=await import('../server/service.js'),calendar=await import('../server/personal-calendar.js');
 const manager={...other,id:'cleared-assignment-manager',position:'Менеджер по продажам'};
 await db.pool.query('INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)',[manager.id,manager.name,manager.role,manager.branch_id,manager.position]);
 await login(manager);
 const assigned=await makeTask('Старое назначение без принятия',at('2035-03-20','16:00'),manager);
 const prior=(await service.detail(manager,assigned)).personalPlan!;
 assert.equal(prior.needsAcceptance,true);
 await db.pool.query(await readFile(new URL('../server/migrations/056_reset_existing_assignment_queue.sql',import.meta.url),'utf8'));
 const detail=await service.detail(manager,assigned);
 assert.equal(detail.task.status,'active');
 assert.equal(detail.personalPlan?.needsAcceptance,false);
 assert.equal(detail.personalPlan?.acceptedAt,null);
 assert.equal(detail.personalPlan?.plannedAt,null);
 assert(!(await api(manager,'/notifications')).body.some((item:{task_id:string;task_assignment?:boolean})=>item.task_id===assigned&&item.task_assignment));
 await assert.rejects(()=>calendar.saveTaskPlan(manager,assigned,{epoch:prior.epoch,revision:prior.revision,plannedDay:'2035-03-19',accept:true}),/измени/);
 const next=await makeTask('Новое назначение требует принятия',at('2035-03-20','16:00'),manager);
 assert.equal((await service.detail(manager,next)).personalPlan?.needsAcceptance,true);
});

test('Telegram plans new assignments and can submit expired work directly from an old assignment button',async()=>{
 const bot=await import('../server/bot.js'),service=await import('../server/service.js');
 const {displayTaskNumber}=await import('../server/task-numbers.js');
 const manager={...other,id:'acceptance-manager',position:'Тестовый менеджер'};
 await db.pool.query('INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)',[manager.id,manager.name,manager.role,manager.branch_id,manager.position]);
 await login(manager);
 const assigned=await makeTask('Новая задача для приёма из Telegram',at('2035-03-20','16:00'),manager);
 const old=at('2035-03-09','10:00'),paired=at('2035-03-13','10:00');
 await assignmentTime(assigned,old);
 const current=await api(manager,'/notifications');
 const message=current.body.find((item:{task_id:string;task_assignment?:boolean})=>item.task_id===assigned&&item.task_assignment);
 assert(message);
 assert.match(message.body,/Откройте задачу, чтобы запланировать работу/);
 await api(manager,'/notifications/read','POST',{ids:[message.id]});
 const chatId='93819382',channel='telegram:'+chatId;
 await db.pool.query("UPDATE telegram_settings SET enabled=true,task_delivery=true,deadline_delivery=false WHERE id=1");
 await db.pool.query('INSERT INTO telegram_binding(id,chat_id,user_id,paired_at) VALUES(9021,$1,$2,$3)',[chatId,manager.id,paired.toISOString()]);
 const before=await bot.botView(manager,channel,{op:'tasks',filter:'mine'});
 assert.match(before.text,/Новые задачи · 1/);
 const notice=await notices.claimTelegramTaskNotice(manager,chatId,paired);
 assert(notice);
 const screen=await notices.taskNoticeScreen(manager,channel,notice,paired);
 assert.match(screen.text,/У вас новая задача/);
 assert.doesNotMatch(screen.text,/Фикстура уведомлений|Крайний срок/);
 const assignedNumber=await displayTaskNumber(assigned);
 const first=screen.buttons.flat().find(button=>button.text==='Запланировать #'+assignedNumber);
 assert(first);
 const prompt=await bot.botClick(manager,channel,first.token);
 assert.match(prompt.text,/день работы/);
 assert((await service.detail(manager,assigned)).personalPlan?.needsAcceptance);
 const draft=await bot.botText(manager,channel,'20.03.2035','plan-day');
 const save=draft.buttons.flat().find(button=>button.text==='Сохранить день');assert(save,draft.text);
 const result=await bot.botClick(manager,channel,save.token);
 assert.match(result.text,/День в календаре/);
 assert(result.buttons.flat().some(button=>button.text==='Сдать результат'));
 assert.deepEqual(await bot.botClick(manager,channel,save.token),result);
 const planned=await service.detail(manager,assigned);
 assert.equal(planned.personalPlan?.needsAcceptance,false);
 assert.equal(planned.personalPlan?.plannedDay,'2035-03-20');
 assert(planned.personalPlan?.plannedAt&&planned.personalPlan?.acceptedAt);
 assert.equal(planned.events.filter(event=>event.kind==='assignment_accepted').length,1);
 assert.equal((await db.pool.query('SELECT id FROM task_alerts WHERE task_id=$1 AND personal_plan_epoch IS NOT NULL',[assigned])).rowCount,0);
 assert.equal(planned.task.deadline,at('2035-03-20','16:00').toISOString());
 assert(!(await api(manager,'/notifications')).body.some((item:{task_id:string;task_assignment?:boolean})=>item.task_id===assigned&&item.task_assignment));
 assert.equal(await notices.claimTelegramTaskNotice(manager,chatId,at('2035-03-13','10:10')),null);
 const expired=await makeTask('Назначение с прошедшим сроком',new Date(Date.now()-86400000),manager);
 await assignmentTime(expired,paired);
 const expiredNotice=await notices.claimTelegramTaskNotice(manager,chatId,at('2035-03-13','10:15'));
 assert(expiredNotice);
 const expiredScreen=await notices.taskNoticeScreen(manager,channel,expiredNotice,paired);
 const expiredNumber=await displayTaskNumber(expired);
 const expiredAccept=expiredScreen.buttons.flat().find(item=>item.text==='Открыть #'+expiredNumber);
 assert(expiredAccept);
 const expiredPrompt=await bot.botClick(manager,channel,expiredAccept.token);
 assert(!expiredPrompt.buttons.flat().some(item=>/ознаком|запланировать/i.test(item.text)));
 const submit=expiredPrompt.buttons.flat().find(item=>item.text==='Сдать результат');assert(submit);
 const expiredDetail=await service.detail(manager,expired);
 assert.equal(expiredDetail.personalPlan?.plannedAt,null);
 assert(expiredDetail.personalPlan?.needsAcceptance);
 await bot.botClick(manager,channel,submit.token);
 const draftResult=await bot.botText(manager,channel,'Готовый результат просроченной задачи','expired-task-result');
 const send=draftResult.buttons.flat().find(item=>item.text==='Подтвердить и отправить');assert(send);
 assert.match((await bot.botClick(manager,channel,send.token)).text,/Результат передан на приёмку/);
 const reviewed=await service.detail(manager,expired);
 assert.equal(reviewed.task.status,'review');
 assert.equal(reviewed.task.deadline,expiredDetail.task.deadline);
 assert.equal(reviewed.task.transfer_count,expiredDetail.task.transfer_count);
 assert.equal(reviewed.personalPlan?.acceptedAt,null);
});

test('web acknowledgement requires a plan and cannot schedule beyond the task deadline',async()=>{
 await login(director);
 const service=await import('../server/service.js');
 const manager={...other,id:'optional-plan-manager',position:'Тестовый менеджер'};
 await db.pool.query('INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)',[manager.id,manager.name,manager.role,manager.branch_id,manager.position]);
 await login(manager);
 for(const deadline of [new Date(Date.now()+7*86400000),new Date(Date.now()-86400000),null]){
  const id=await makeTask('Проверка рабочего слота',deadline,manager),path='/tasks/'+id;
  const before=await service.detail(manager,id),plan=before.personalPlan!;
  assert(plan.needsAcceptance);
  const input={epoch:plan.epoch,revision:plan.revision,accept:true,plannedDay:deadline&&+deadline>Date.now()?futureDay(7):futureDay(1)};
  assert.equal((await api(director,path+'/personal-plan','PUT',input)).status,403);
  assert.equal((await api(manager,path+'/personal-plan','PUT',{...input,epoch:input.epoch+1})).status,409);
  assert.equal((await api(manager,path+'/personal-plan','PUT',{...input,revision:input.revision+1})).status,409);
  assert.equal((await api(manager,path+'/personal-plan','PUT',{...input,accept:false})).status,409);
  if(!deadline||+deadline>Date.now()){
   assert.equal((await api(manager,path+'/personal-plan','PUT',{...input,plannedDay:undefined})).status,400);
  }
  if(deadline&&+deadline>Date.now())assert.equal((await api(manager,path+'/personal-plan','PUT',{...input,plannedDay:futureDay(8)})).status,400);
  const review={action:'submit',comment:'Готовый результат задачи',expectedVersion:before.task.version};
  if(!deadline||+deadline>Date.now())assert.equal((await api(manager,path+'/review','POST',review)).status,409);
  const acknowledged=await api(manager,path+'/personal-plan','PUT',input);
  if(deadline&&+deadline<Date.now()){
   assert.equal(acknowledged.status,400);
   assert((await service.detail(manager,id)).personalPlan?.needsAcceptance);
   assert.equal((await api(manager,path+'/review','POST',{...review,action:'complete'})).status,403);
   assert.equal((await api(manager,path+'/review','POST',review)).status,200);
   assert.equal((await api(director,path+'/review','POST',{action:'accept',comment:'',expectedVersion:before.task.version+1})).status,200);
   const completed=await service.detail(manager,id);
   assert.equal(completed.task.status,'completed');
   assert.equal(completed.task.deadline,before.task.deadline);
   assert.equal(completed.task.transfer_count,before.task.transfer_count);
   assert.equal(completed.personalPlan?.acceptedAt,null);
   assert(!completed.events.some(event=>event.kind==='assignment_accepted'));
   continue;
  }
  assert.equal(acknowledged.status,200);
  assert(acknowledged.body.acceptedAt);assert(acknowledged.body.plannedAt);assert.equal(acknowledged.body.needsAcceptance,false);
  assert.equal(acknowledged.body.plannedDay,input.plannedDay);
  assert.deepEqual((await api(manager,path+'/personal-plan','PUT',input)).body,acknowledged.body);
  const after=await service.detail(manager,id);
  assert.equal(after.task.deadline,before.task.deadline);assert.equal(after.task.version,before.task.version);
  assert.equal(after.assignmentReceipt?.state,'accepted');assert.equal(after.events.filter(event=>event.kind==='assignment_accepted').length,1);
  assert.equal((await db.pool.query('SELECT id FROM task_alerts WHERE task_id=$1 AND personal_plan_epoch IS NOT NULL',[id])).rowCount,0);
  const submitted=await api(manager,path+'/review','POST',{action:'submit',comment:'Готовый результат после ознакомления',expectedVersion:after.task.version});
  assert.equal(submitted.status,200);assert.equal((await service.detail(manager,id)).task.status,'review');
  assert.equal((await api(director,path+'/review','POST',{action:'accept',comment:'',expectedVersion:after.task.version+1})).status,200);
 }
});

test('assignment acknowledgement and the opened bot card commit together and old assignment buttons cannot accept a reassignment',async()=>{
 const bot=await import('../server/bot.js'),service=await import('../server/service.js');
 const manager=(await db.pool.query<User>("SELECT * FROM users WHERE id='optional-plan-manager'")).rows[0],channel='acknowledgement-rollback';
 const id=await makeTask('Проверка атомарного ознакомления',null,manager);
 const card=await bot.botView(manager,channel,{op:'task',id}),button=card.buttons.flat().find(item=>item.text==='Запланировать');assert(button);
 assert(!card.buttons.flat().some(item=>item.text==='Сдать результат'));
 await bot.botClick(manager,channel,button.token);
 const draft=await bot.botText(manager,channel,'завтра','acknowledgement-rollback-day');
 const confirm=draft.buttons.flat().find(item=>item.text==='Сохранить день');assert(confirm,draft.text);
 await db.pool.query('ALTER TABLE bot_buttons ADD CONSTRAINT test_assignment_receipt CHECK (receipt IS NULL) NOT VALID');
 try{await assert.rejects(()=>bot.botClick(manager,channel,confirm.token));}
 finally{await db.pool.query('ALTER TABLE bot_buttons DROP CONSTRAINT test_assignment_receipt');}
 const unchanged=await service.detail(manager,id);assert.equal(unchanged.personalPlan?.acceptedAt,null);assert(unchanged.personalPlan?.needsAcceptance);
 assert.equal(unchanged.events.filter(event=>event.kind==='assignment_accepted').length,0);
 const result=await bot.botClick(manager,channel,confirm.token);assert(result.buttons.flat().some(item=>item.text==='Сдать результат'));
 assert.deepEqual(await bot.botClick(manager,channel,confirm.token),result);
 const oldId=await makeTask('Защита нового назначения',null,manager),oldPlan=(await service.detail(manager,oldId)).personalPlan!;
 await db.pool.query('UPDATE tasks SET assignee_id=$2 WHERE id=$1',[oldId,other.id]);
 assert([403,404].includes((await api(manager,'/tasks/'+oldId+'/personal-plan','PUT',{epoch:oldPlan.epoch,revision:oldPlan.revision,accept:true})).status));
});

test('creator decides first and the sales head only receives required or selected deadline requests',async()=>{
 const service=await import('../server/service.js'),management=await import('../server/management-notices.js');
 const creator=(await db.pool.query<User>("SELECT * FROM users WHERE id='admin'")).rows[0];
 const branch=(await db.pool.query<User>("SELECT * FROM users WHERE id='branch-fixture'")).rows[0];
 await db.pool.query('UPDATE login_accounts SET enabled=true WHERE user_id=ANY($1)',[[worker.id,other.id,branch.id]]);
 await db.pool.query("UPDATE users SET position='Менеджер по продажам' WHERE id=$1",[worker.id]);
 await db.pool.query('UPDATE approval_hierarchy SET creator_first=true WHERE id=1');
 const make=async(assignee:User,title:string)=>(await workflow.createTask(creator,{title,assigneeId:assignee.id,description:'Проверка маршрута',
  deadline:at(futureDay(12),'16:00').toISOString(),plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null,price:5000})).id;
 const input={type:'deadline' as const,proposedDeadline:at(futureDay(13),'16:00').toISOString(),reason:'Клиент подтвердил другую дату.',expectedVersion:1};
 const salesTask=await make(worker,'Продажи · проверка первого этапа'),ordinaryTask=await make(other,'Закупки · проверка первого этапа');
 const sales=await service.requestApproval(worker,salesTask,input),ordinary=await service.requestApproval(other,ordinaryTask,input);
 const route=async(id:string)=>((await db.pool.query('SELECT route FROM approvals WHERE id=$1',[id])).rows[0].route as {userId:string}[]).map(step=>step.userId);
 assert.deepEqual(await route(sales.id),[creator.id]);
 assert.deepEqual(await route(ordinary.id),[creator.id]);
 const watch=await import('../server/approval-hierarchy.js');
 await watch.setApprovalWatch(director,ordinaryTask,true);
 assert.deepEqual(await route(ordinary.id),[creator.id,director.id]);
 const mine=await make(branch,'Закрытая задача в прошлой неделе');
 await db.pool.query("UPDATE tasks SET created_at='2035-03-22T09:00:00+03:00' WHERE id=ANY($1)",[[salesTask,ordinaryTask,mine]]);
 await setStatus(mine,'completed');
 const monday=management.mondayOfWeek(at('2035-03-26','10:00'));
 const rows=await management.weeklyDirectorTasks(director,monday,at('2035-03-26','10:00'));
 assert(rows.some(row=>row.id===salesTask&&!row.required&&!row.watched));
 assert(rows.some(row=>row.id===ordinaryTask&&row.watched));
 assert(!rows.some(row=>row.id===mine));
});


test('push invitations are daily, target active accounts without push and stop after opt-in',async t=>{
 const {generatePushInvitations}=await import('../server/notifications.js');
 const disabled='fixture-push-inactive';
 await db.pool.query("INSERT INTO users(id,name,role,branch_id,position) VALUES($1,'Неактивный профиль','employee','Тест','Сотрудник')",[disabled]);
 await db.pool.query(`INSERT INTO login_accounts(username,user_id,password_hash,enabled)
  VALUES('fixture-push-active',$1,'not-a-real-password',true),('fixture-push-disabled',$2,'not-a-real-password',false)`,[worker.id,disabled]);
 t.after(async()=>{
  await db.pool.query("DELETE FROM outbox WHERE dedupe_key LIKE 'enable-push:%'");
  await db.pool.query("DELETE FROM login_accounts WHERE username IN ('fixture-push-active','fixture-push-disabled')");
 });
 const day='2035-03-22',next='2035-03-23';
 const rows=async()=> (await api(worker,'/notifications')).body.filter((item:{push_invitation?:boolean})=>item.push_invitation);
 await generatePushInvitations(at('2035-03-24','10:00'));assert.equal((await rows()).length,0);
 await generatePushInvitations(at(day,'09:59'));assert.equal((await rows()).length,0);
 await Promise.all([generatePushInvitations(at(day,'10:00')),generatePushInvitations(at(day,'10:00'))]);
 const first=(await rows())[0];assert(first);assert.equal((await rows()).length,1);
 assert.equal((await db.pool.query("SELECT 1 FROM outbox WHERE recipient_id=$1 AND dedupe_key LIKE 'enable-push:%'",[disabled])).rowCount,0);
 const {deliver}=await import('../server/telegram-pilot.js');
 const originalFetch=globalThis.fetch,originalToken=process.env.TELEGRAM_BOT_TOKEN,originalProxy=process.env.TELEGRAM_PROXY_URL;
 const settings=(await db.pool.query('SELECT delivery,task_delivery,deadline_delivery FROM telegram_settings WHERE id=1')).rows[0];
 const sent:{chat_id:string;text:string;reply_markup:{inline_keyboard:{url?:string}[][]}}[]=[];
 process.env.TELEGRAM_BOT_TOKEN='FIXTURE_TOKEN';delete process.env.TELEGRAM_PROXY_URL;
 globalThis.fetch=async(input,init)=>{
  if(String(input).startsWith('https://api.telegram.org/')){
   sent.push(JSON.parse(String(init?.body)));
   return Response.json({ok:true,result:{message_id:1}});
  }
  return originalFetch(input,init);
 };
 try{
  await db.pool.query('UPDATE telegram_settings SET delivery=true,task_delivery=false,deadline_delivery=false WHERE id=1');
  await db.pool.query(`INSERT INTO notification_preferences(user_id,telegram_digest) VALUES($1,false)
   ON CONFLICT(user_id) DO UPDATE SET telegram_digest=false`,[worker.id]);
  await deliver(at(day,'10:01'));
  assert(!sent.some(message=>message.chat_id===chat&&message.text===first.body));
  await db.pool.query('UPDATE notification_preferences SET telegram_digest=true WHERE user_id=$1',[worker.id]);
  await deliver(at(day,'10:02'));await deliver(at(day,'10:03'));
  const invitations=sent.filter(message=>message.chat_id===chat&&message.text===first.body);
  assert.equal(invitations.length,1);
  assert.equal(invitations[0].chat_id,chat);
  assert.equal(invitations[0].reply_markup.inline_keyboard[0][0].url,'https://127.0.0.1:4311/?view=notifications&setup=1&full=1');
 }finally{
  globalThis.fetch=originalFetch;
  if(originalToken===undefined)delete process.env.TELEGRAM_BOT_TOKEN;else process.env.TELEGRAM_BOT_TOKEN=originalToken;
  if(originalProxy===undefined)delete process.env.TELEGRAM_PROXY_URL;else process.env.TELEGRAM_PROXY_URL=originalProxy;
  await db.pool.query('UPDATE telegram_settings SET delivery=$1,task_delivery=$2,deadline_delivery=$3 WHERE id=1',
   [settings.delivery,settings.task_delivery,settings.deadline_delivery]);
  await db.pool.query("DELETE FROM telegram_delivery WHERE outbox_ids ? $1",[first.id]);
 }
 await generatePushInvitations(at(next,'10:00'));assert.equal((await rows()).length,1);assert.notEqual((await rows())[0].id,first.id);
 const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/fixture-invitation',keys:{p256dh:keys.publicKey,auth:randomBytes(16).toString('base64url')}};
 t.after(async()=>{await api(worker,'/notifications/push','DELETE',{endpoint:subscription.endpoint});});
 assert.equal((await api(worker,'/notifications/push','POST',{...subscription,enableDelivery:true})).status,200);
 assert.equal((await api(worker,'/notifications/preferences')).body.pushEnabled,true);
 assert.equal((await rows()).length,0);
 await generatePushInvitations(at('2035-03-27','10:00'));assert.equal((await rows()).length,0);
});

test('pilot monitoring, important branch requests and bulk actions use the same task state',async()=>{
 const seed=await import('../scripts/seed.js'),service=await import('../server/service.js');
 const adminUser=seed.demoUsers.find(user=>user.id==='admin')!,lead=seed.demoUsers.find(user=>user.id==='lead-msk')!;
 await login(adminUser);await login(lead);await login(director);
 const manager={...other,id:'pilot-planning-manager',position:'Менеджер по продажам'};
 await db.pool.query('INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)',[manager.id,manager.name,manager.role,manager.branch_id,manager.position]);
 await login(manager);
 const due=new Date(Date.now()+7*86400000),split=await makeTask('Старый план по шагам',due,manager),bulk=await makeTask('Массовый план',due,manager);
 const expired=await makeTask('День позже срока',new Date(Date.now()-86400000),manager);
 const plan=(await service.detail(manager,split)).personalPlan!;
 const plannedDay=futureDay(0);
 const oldTime=at(plannedDay,'14:00').toISOString();
 const steps=[{id:randomUUID(),title:'Проверить данные',durationMinutes:20,plannedAt:oldTime,completedAt:oldTime},
  {id:randomUUID(),title:'Отправить расчёт',durationMinutes:15,plannedAt:at(futureDay(1),'10:00').toISOString(),completedAt:null}];
 await db.pool.query('UPDATE personal_task_plans SET planned_at=$2,next_step=$3,duration_minutes=35,steps=$4 WHERE task_id=$1',
  [split,oldTime,'Старое действие',JSON.stringify(steps)]);
 const calendar=await api(manager,'/personal-calendar?month='+plannedDay.slice(0,7));
 assert.equal(calendar.body.scheduled.filter((item:{id:string})=>item.id===split).length,1);
 assert.equal(calendar.body.scheduled.find((item:{id:string})=>item.id===split).plan.plannedDay,plannedDay);
 const saved=await api(manager,'/tasks/'+split+'/personal-plan','PUT',{epoch:plan.epoch,revision:plan.revision,accept:true,plannedDay});
 assert.equal(saved.status,200,JSON.stringify(saved.body));assert.equal(saved.body.plannedDay,plannedDay);
 const legacy=(await db.pool.query('SELECT next_step,duration_minutes,steps FROM personal_task_plans WHERE task_id=$1',[split])).rows[0];
 assert.deepEqual(legacy,{next_step:'Старое действие',duration_minutes:35,steps});
 const batch=await api(manager,'/personal-calendar/bulk-plan','POST',{ids:[bulk,expired,split],plannedDay});
 assert.equal(batch.status,200,JSON.stringify(batch.body));
 assert.equal(batch.body.results.find((row:{id:string})=>row.id===bulk).plannedDay,plannedDay);
 assert(batch.body.results.find((row:{id:string})=>row.id===expired).error);
 assert(batch.body.results.find((row:{id:string})=>row.id===split).error);
 const branchTask=(await workflow.createTask(director,{title:'Просьба рукфилу посмотреть результат',description:'Фикстура',assigneeId:lead.id,
  price:0,deadline:due.toISOString(),plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null})).id;
 const clarification=await api(lead,'/tasks/'+branchTask+'/delegation-clarification','POST',{expectedVersion:1,reason:'Уточните ожидаемый результат.'});
 assert.equal(clarification.status,200,JSON.stringify(clarification.body));
 assert((await api(director,'/notifications')).body.some((row:{task_id:string;body:string;important:boolean})=>
  row.task_id===branchTask&&row.important&&row.body.includes('Уточните ожидаемый результат.')));
 const branchPath='/tasks/'+branchTask+'/notify-branch-lead',request={expectedVersion:1,note:'Проверьте результат'};
 assert.equal((await api(lead,branchPath,'POST',request)).status,403);
 assert.deepEqual((await api(director,branchPath,'POST',request)).body,{sent:true,recipient:lead.name});
 assert.deepEqual((await api(director,branchPath,'POST',request)).body,{sent:false,recipient:lead.name});
 const inbox=await api(lead,'/notifications');
 assert(inbox.body.some((row:{task_id:string;body:string;important:boolean})=>row.task_id===branchTask&&row.important&&row.body.endsWith(request.note)));
 assert.equal((await api(manager,'/pilot/monitoring')).status,403);
 const monitoring=await api(adminUser,'/pilot/monitoring');
 assert.equal(monitoring.status,200,JSON.stringify(monitoring.body));
 const managerRow=monitoring.body.managers.find((row:{id:string})=>row.id===manager.id);
 assert.equal(managerRow.active,3);assert.equal(managerRow.awaiting,1);assert.equal(managerRow.today,2);
 assert.equal(managerRow.lastAction,'Ознакомление');
 const task=(await service.detail(manager,split)).task;
 assert.equal((await api(manager,'/tasks/'+split+'/review','POST',{action:'submit',comment:'Готовый результат',expectedVersion:task.version})).status,200);
 const accepted=await api(director,'/tasks/bulk-accept-results','POST',[{id:split,version:task.version+1},{id:bulk,version:1}]);
 assert.equal(accepted.status,200);
 assert.equal(accepted.body.results[0].state,'completed');assert(accepted.body.results[1].error);
});

test('local deadlines over three months need a reason and the six month cap applies',async()=>{
 const fields={title:'Длительный внешний процесс',description:'Фикстура',assigneeId:worker.id,price:0,
  plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null};
 const fourMonths=new Date(Date.now()+120*86400000).toISOString(),sevenMonths=new Date(Date.now()+215*86400000).toISOString();
 await assert.rejects(()=>workflow.createTask(director,{...fields,deadline:fourMonths}),/объясните причину/);
 await assert.rejects(()=>workflow.createTask(director,{...fields,deadline:sevenMonths,deadlineReason:'Длительный цикл внешней экспертизы'}),/шесть месяцев/);
 const task=await workflow.createTask(director,{...fields,deadline:fourMonths,deadlineReason:'Длительный цикл внешней экспертизы'});
 assert.equal((await db.pool.query("SELECT data->>'deadlineReason' AS reason FROM task_events WHERE task_id=$1 AND kind='created'",[task.id])).rows[0].reason,
  'Длительный цикл внешней экспертизы');
 assert.equal(deadlinePolicy('2027-02-28T12:00:00+03:00',at('2026-11-30','12:00')),'normal');
 assert.equal(deadlinePolicy('2027-05-31T12:00:00+03:00',at('2026-11-30','12:00')),'excessive');
});

test('weekend events appear together on Monday at 09:00 MSK and deliver once per channel',async()=>{
 const telegram=await import('../server/telegram-pilot.js'),{taskNotifications}=await import('../server/notifications.js');
 const {collectWeekendReminders}=await import('../server/weekend-digest.js');
 const {weekendNoticeWindow}=await import('../shared/notification-time.js');
 const {groupNotifications}=await import('../shared/notifications.js');
 const recipient={...other,id:'fixture-weekend'},weekendChat='733993499';
 await db.pool.query('INSERT INTO users(id,name,role,branch_id,position) VALUES($1,$2,$3,$4,$5)',
  [recipient.id,recipient.name,recipient.role,recipient.branch_id,recipient.position]);
 await login(recipient);
 const friday=at('2035-01-05','12:00'),saturday=at('2035-01-06','00:01'),sunday=at('2035-01-07','23:59');
 const early=at('2035-01-08','08:59'),monday=at('2035-01-08','09:00');
 await db.pool.query('INSERT INTO telegram_binding(chat_id,user_id,paired_at) VALUES($1,$2,$3)',[weekendChat,recipient.id,friday]);
 await db.pool.query('UPDATE telegram_settings SET enabled=true,delivery=false,task_delivery=true,deadline_delivery=false');
 await db.pool.query("INSERT INTO notification_preferences(user_id,push_topics,telegram_topics) VALUES($1,'{\"changes\": false}','{\"changes\": false}')",[recipient.id]);
 const endpoint='https://fcm.googleapis.com/fcm/send/fixture-weekend';
 assert.equal((await api(recipient,'/notifications/push','POST',{endpoint,keys:{p256dh:keys.publicKey,auth:randomBytes(16).toString('base64url')}})).status,200);
 await db.pool.query('UPDATE web_push_subscriptions SET created_at=$2 WHERE endpoint=$1',[endpoint,friday]);
 const task=await makeTask('Назначение за субботу',null,recipient);
 await assignmentTime(task,saturday);
 const changes=[
  {body:'Принять решение за воскресенье',key:'approval:weekend',at:sunday,withdrawn:null},
  {body:'Исключённая тема',key:'task-fields:weekend',at:sunday,withdrawn:null},
  {body:'Отозванный запрос',key:'approval:weekend-withdrawn',at:sunday,withdrawn:sunday},
 ];
 for(const row of changes)await db.pool.query('INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key,created_at,withdrawn_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
  [randomUUID(),task,recipient.id,row.body,row.key,row.at,row.withdrawn]);
 const reminder=randomUUID();
 await db.pool.query("INSERT INTO task_alerts(id,dedupe_key,recipient_id,task_id,kind,body,due_at,expires_at) VALUES($1,$2,$3,$4,'task',$5,$6,$7)",
  [reminder,'task-once:weekend',recipient.id,task,'Личное напоминание\nПроверить задачу',sunday,at('2035-01-08','00:00')]);
 const remoteTask=await makeTask('Чужая задача',null,other);
 await db.pool.query("INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key,created_at) VALUES($1,$2,$3,'Чужое событие','approval:weekend-private',$4)",
  [randomUUID(),remoteTask,recipient.id,sunday]);
 const webInbox=(now:Date)=>taskNotifications(recipient.id,[task],db.pool,{now});
 const send=webpush.sendNotification,originalFetch=globalThis.fetch,token=process.env.TELEGRAM_BOT_TOKEN,proxy=process.env.TELEGRAM_PROXY_URL;
 const pushed:{tag:string;body:string}[]=[],messages:string[]=[];
 process.env.TELEGRAM_BOT_TOKEN='fixture-weekend';delete process.env.TELEGRAM_PROXY_URL;
 globalThis.fetch=async(input,...args)=>{
  if(!String(input).startsWith('https://api.telegram.org/'))return originalFetch(input,...args);
  const payload=JSON.parse(String(args[0]?.body));
  if(payload.chat_id===weekendChat)messages.push(payload.text);
  return Response.json({ok:true,result:{message_id:806}});
 };
 webpush.sendNotification=async(subscription,payload)=>{
  if(subscription.endpoint===endpoint)pushed.push(JSON.parse(String(payload)));
  return {statusCode:201,body:'',headers:{}};
 };
 try{
  for(const stamp of [saturday,sunday,early]){
   assert.deepEqual(await webInbox(stamp),[]);
   await notices.generateWebTaskNotices(stamp);
   await telegram.deliver(stamp);
   await push.deliverWebPush(stamp);
  }
  assert.equal(messages.length,0);assert.equal(pushed.length,0);
  await collectWeekendReminders(weekendNoticeWindow(monday)!);
  await telegram.deliver(monday);
  await Promise.all([push.deliverWebPush(monday),push.deliverWebPush(monday)]);
  const inbox=await webInbox(monday);
  assert.deepEqual(groupNotifications(inbox,true).map(rows=>rows.length),[4]);
  assert.equal(messages.length,1);
  for(const snippet of ['уведомления за выходные (3)','Принять решение','Проверить задачу','Назначение за субботу'])assert(messages[0].includes(snippet),messages[0]);
  assert(!messages[0].includes('Чужое событие'));
  assert.deepEqual(pushed,[{tag:'ruspet-weekend',body:'Новых уведомлений за выходные · 3'}]);
  await notices.generateWebTaskNotices(at('2035-01-08','10:00'));
  await telegram.deliver(at('2035-01-08','10:00'));
  await push.deliverWebPush(at('2035-01-08','10:00'));
  assert.equal(messages.length,1);assert.equal(pushed.length,1);
 }finally{
  webpush.sendNotification=send;globalThis.fetch=originalFetch;
  if(token===undefined)delete process.env.TELEGRAM_BOT_TOKEN;else process.env.TELEGRAM_BOT_TOKEN=token;
  if(proxy!==undefined)process.env.TELEGRAM_PROXY_URL=proxy;
 }
});
