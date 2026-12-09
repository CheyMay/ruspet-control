import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {businessDay} from '../shared/queues.js';
import type {Task,User} from '../shared/types.js';

const database='ruspet_priority_'+randomBytes(5).toString('hex');
let adminConnection:pg.Client;
let db:typeof import('../server/db.js'),workflow:typeof import('../server/workflow.js'),service:typeof import('../server/service.js');
let director:User,admin:User,head:User,lead:User,worker:User,other:User;
const input=(assigneeId:string)=>({title:'ТЕСТ* Подготовить результат',description:'Исходное описание',assigneeId,price:1200,
 deadline:null,plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null});
const task=async(id:string)=>(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
const plan=async(user:User,id:string)=>{
 const calendar=await import('../server/personal-calendar.js'),row=await task(id);
 const current=await calendar.taskPersonalPlan(user,row);
 if(current?.needsAcceptance)await calendar.saveTaskPlan(user,id,{accept:true,epoch:current.epoch,revision:current.revision,plannedDay:businessDay(new Date())});
};

before(async()=>{
 const url=new URL(process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url);
 adminConnection=new pg.Client({connectionString:url.toString()});await adminConnection.connect();
 await adminConnection.query(`CREATE DATABASE ${database}`);url.pathname='/'+database;process.env.DATABASE_URL=url.toString();
 process.env.TELEGRAM_WORKER_DISABLED='true';process.env.BITRIX_WRITE_ENABLED='false';
 db=await import('../server/db.js');await(await import('../scripts/migrate.js')).migrate();
 const seed=await import('../scripts/seed.js');await seed.seed();
 const person=(id:string)=>seed.demoUsers.find(u=>u.id===id)!;
 director=person('director');admin=person('admin');head=person('head');lead=person('lead-msk');worker=person('anna');other=person('ivan');
 for(const actor of [admin,head,lead,worker,other])await db.pool.query('INSERT INTO login_accounts(username,user_id,password_hash) VALUES($1,$2,$3)',[actor.id,actor.id,'unused test hash']);
 workflow=await import('../server/workflow.js');service=await import('../server/service.js');
});
after(async()=>{
 await db?.pool.end();
 if(adminConnection){await adminConnection.query(`DROP DATABASE IF EXISTS ${database}`);await adminConnection.end();}
});

test('clarification stays in the queue until the original task is edited, then delegation removes it',async()=>{
 await db.pool.query("UPDATE users SET position='Аналитик' WHERE id=$1",[director.id]);
 const {id}=await workflow.createTask(director,input(lead.id));
 const monitoring=(await import('../server/pilot-monitoring.js')).pilotMonitoring;
 const queued=async()=>(await monitoring(admin)).delegation.flatMap(row=>row.items).find(row=>row.id===id);
 assert.ok(await queued());
 assert.equal((await workflow.requestDelegationClarification(lead,id,1,'Уточните критерий результата')).sent,true);
 assert.equal((await workflow.requestDelegationClarification(lead,id,1,'Уточните критерий результата')).sent,false);
 assert.equal((await queued())?.reason,'На уточнении у постановщика');
 assert.ok((await service.bootstrap(director,true)).delegationClarifications.some(item=>item.task_id===id));
 await assert.rejects(workflow.delegateTask(lead,id,{assigneeId:worker.id,expectedVersion:1}),/дождитесь уточнения/);
 await workflow.editTask(director,id,{...input(lead.id),title:'ТЕСТ* Подготовить проверяемый результат'},1,'Уточнено по запросу');
 assert.equal((await service.detail(director,id)).delegationClarification,null);
 assert.match((await queued())?.reason||'',/делегирования|рукфил/iu);
 await workflow.delegateTask(lead,id,{assigneeId:worker.id,expectedVersion:(await task(id)).version});
 assert.equal(await queued(),undefined);
});

test('per-task approvers for deadlines are snapshotted and completion waits for the extra stage',async()=>{
 const {setTaskReviewers}=await import('../server/task-reviewers.js');
 const {id}=await workflow.createTask(director,input(worker.id));
 await setTaskReviewers(director,id,{revision:0,deadline:[head.id],completion:[admin.id]});
 assert.deepEqual((await service.detail(director,id)).reviewerSettings?.completion,[admin.id]);
 assert.equal((await service.detail(worker,id)).reviewerSettings,null);
 const next=new Date(Date.now()+5*86400000).toISOString();
 const change=await service.requestApproval(director,id,{type:'deadline',reason:'Клиент согласовал новую дату выполнения',proposedDeadline:next,expectedVersion:1});
 assert.equal(change.applied,undefined);
 let approval=(await service.detail(director,id)).approvals.find(a=>a.id===change.id)!;
 assert.deepEqual(approval.route.map(s=>s.userId),[head.id]);
 await setTaskReviewers(director,id,{revision:1,deadline:[admin.id],completion:[admin.id]});
 approval=(await service.detail(director,id)).approvals.find(a=>a.id===change.id)!;
 assert.deepEqual(approval.route.map(s=>s.userId),[head.id]);
 await service.decide(head,approval.id,{decision:'approve',comment:'',expectedStep:0});
 assert.equal(new Date((await task(id)).deadline!).toISOString(),next);
 await plan(worker,id);
 await assert.rejects(workflow.reviewTask(director,id,'complete','Готовый результат',(await task(id)).version));
 await workflow.reviewTask(worker,id,'submit','Готовый результат',(await task(id)).version);
 approval=(await service.detail(director,id)).approvals.find(a=>a.type==='completion'&&a.state==='pending')!;
 assert.deepEqual(approval.route.map(s=>s.userId),[director.id,admin.id]);
 await service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0});
 assert.equal((await task(id)).status,'review');
 await assert.rejects(service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0}),/этап/);
 await service.decide(admin,approval.id,{decision:'approve',comment:'',expectedStep:1});
 assert.equal((await task(id)).status,'completed');
});

test('a fixed slot prevents overlap and deadline changes, with reminders retracted on release',async()=>{
 const {saveFixedTime}=await import('../server/fixed-task-time.js');
 const calendar=await import('../server/personal-calendar.js');
 const day=businessDay(new Date(Date.now()+3*86400000));
 const start=day+'T14:00:00+03:00',end=day+'T15:00:00+03:00';
 const {id}=await workflow.createTask(director,{...input(worker.id),deadline:day+'T17:00:00+03:00'});
 const otherTask=await workflow.createTask(director,input(worker.id));
 await saveFixedTime(director,id,{start,end,version:1,revision:0});
 await assert.rejects(saveFixedTime(director,otherTask.id,{start,end,version:1,revision:0}),/пересекается/);
 const alerts=await db.pool.query('SELECT 1 FROM task_alerts WHERE task_id=$1 AND canceled_at IS NULL AND dedupe_key LIKE $2',[id,'fixed-task:%']);assert.equal(alerts.rowCount,3);
 assert.ok((await calendar.personalCalendar(worker,day.slice(0,7))).fixed?.some(row=>row.id===id));
 await assert.rejects(service.requestApproval(worker,id,{type:'deadline',reason:'Клиент перенёс встречу',proposedDeadline:day+'T19:00:00+03:00',expectedVersion:1}),/фиксированное время/);
 await saveFixedTime(director,id,{start:null,end:null,version:1,revision:1});
 assert.equal((await db.pool.query('SELECT 1 FROM task_alerts WHERE task_id=$1 AND canceled_at IS NULL AND dedupe_key LIKE $2',[id,'fixed-task:%'])).rowCount,0);
 const simultaneous=await workflow.createTask(director,input(worker.id));
 const outcomes=await Promise.allSettled([otherTask.id,simultaneous.id].map(taskId=>
  saveFixedTime(director,taskId,{start,end,version:1,revision:0})));
 assert.equal(outcomes.filter(item=>item.status==='fulfilled').length,1);
 assert.match(String(outcomes.find(item=>item.status==='rejected')?.reason),/пересекается/);
});

test('the evening question is idempotent and only accepts a self-assigned task from the respondent',async()=>{
 const {scheduleClientRequestChecks,clientRequestScreen}=await import('../server/client-request-checks.js');
 const now=new Date(),date=businessDay(now);
 const manager={...worker,position:'Менеджер по продажам'};
 await db.pool.query('UPDATE users SET position=$2 WHERE id=$1',[worker.id,manager.position]);
 await scheduleClientRequestChecks(now);await scheduleClientRequestChecks(now);
 assert.equal((await db.pool.query("SELECT 1 FROM outbox WHERE dedupe_key=$1",[`client-requests:${date}:${worker.id}`])).rowCount,1);
 await clientRequestScreen(manager,'preview',{op:'client_requests',target:date,values:{answer:'yes'}},now);
 const created=await workflow.createTask(manager,input(worker.id));
 const denied=await workflow.createTask(other,input(other.id));
 await assert.rejects(clientRequestScreen(manager,'preview',{op:'client_request_task',id:denied.id,values:{linked:'true'}},now),/поставленную себе/);
 for(let i=0;i<2;i++)await clientRequestScreen(manager,'preview',{op:'client_request_task',id:created.id,values:{linked:'true'}},now);
 const rows=(await(await import('../server/pilot-monitoring.js')).pilotMonitoring(admin,date)).checks;
 assert.deepEqual(rows.find(row=>row.id===worker.id)?.taskIds,[created.id]);
});
