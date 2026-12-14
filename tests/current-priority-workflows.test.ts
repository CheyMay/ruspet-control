import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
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

test('clarification stays in the queue and the original returns if its only delegation is canceled',async()=>{
 await db.pool.query("UPDATE users SET position='Аналитик' WHERE id=$1",[director.id]);
 const {id}=await workflow.createTask(director,input(lead.id));
 const {pilotMonitoring:monitoring,delegationIntake}=await import('../server/pilot-monitoring.js');
 const intake=async()=>(await delegationIntake(lead)).find(row=>row.id===id);
 assert.equal((await intake())?.canDelegate,true);
 assert.equal((await delegationIntake(head)).find(row=>row.id===id),undefined);
 const queued=async()=>(await monitoring(admin)).delegation.flatMap(row=>row.items).find(row=>row.id===id);
 assert.ok(await queued());
 assert.equal((await workflow.requestDelegationClarification(lead,id,1,'Уточните критерий результата')).sent,true);
 assert.equal((await workflow.requestDelegationClarification(lead,id,1,'Уточните критерий результата')).sent,false);
 assert.equal((await queued())?.reason,'На уточнении у постановщика');
 assert.equal((await intake())?.canDelegate,false);
 assert.ok((await service.bootstrap(director,true)).delegationClarifications.some(item=>item.task_id===id));
 await assert.rejects(workflow.delegateTask(lead,id,{assigneeId:worker.id,expectedVersion:1}),/дождитесь уточнения/);
 await workflow.editTask(director,id,{...input(lead.id),title:'ТЕСТ* Подготовить проверяемый результат'},1,'Уточнено по запросу');
 assert.equal((await service.detail(director,id)).delegationClarification,null);
 assert.match((await queued())?.reason||'',/делегирования|рукфил/iu);
 const child=await workflow.delegateTask(lead,id,{assigneeId:worker.id,expectedVersion:(await task(id)).version});
 assert.equal(await queued(),undefined);
 const {changeTaskLifecycle}=await import('../server/task-lifecycle.js');
 await changeTaskLifecycle(lead,child.id,{action:'cancel',version:(await task(child.id)).version,reason:'Изменился состав поручения'});
 assert.match((await queued())?.reason||'',/Изменился состав поручения/);
 assert.match((await intake())?.reason||'',/Изменился состав поручения/);
 await workflow.delegateTask(lead,id,{assigneeId:worker.id,expectedVersion:(await task(id)).version});
 assert.equal(await queued(),undefined);
 assert.equal(await intake(),undefined);
});

test('each monitoring total counts the task rows shown for that manager',async()=>{
 const {pilotMonitoring,managerMetrics}=await import('../server/pilot-monitoring.js');
 const {id}=await workflow.createTask(director,{...input(worker.id),deadline:new Date(Date.now()+86_400_000).toISOString()});
 const before=(await pilotMonitoring(admin)).managers.find(row=>row.id===worker.id)!;
 assert.ok(before.tasks.find(task=>task.id===id)?.metrics.includes('unplanned'));
 const calendar=await import('../server/personal-calendar.js');
 const current=(await calendar.taskPersonalPlan(worker,await task(id)))!;
 await calendar.saveTaskPlan(worker,id,{accept:current.needsAcceptance,epoch:current.epoch,revision:current.revision,plannedDay:businessDay(new Date())});
 const after=(await pilotMonitoring(admin)).managers.find(row=>row.id===worker.id)!;
 assert.deepEqual(after.tasks.find(task=>task.id===id)?.metrics,['active','today']);
 for(const row of [before,after])for(const metric of managerMetrics)
  assert.equal(row[metric],row.tasks.filter(task=>task.metrics.includes(metric)).length);
 assert.equal((await service.detail(director,id)).workDay,businessDay(new Date()));
});

test('deadline preview shows the actual steps and adds a reviewer to one request only',async()=>{
 const {id}=await workflow.createTask(director,input(worker.id));
 const preview=await service.previewDeadlineApproval(worker,id,head.id);
 assert.deepEqual(preview.route.map(step=>[step.userId,step.name]),[[director.id,director.name],[head.id,head.name]]);
 assert.ok(preview.candidates.some(person=>person.id===head.id));
 assert.ok(!preview.candidates.some(person=>person.id===director.id||person.id===worker.id));
 const request={type:'deadline' as const,reason:'Клиент подтвердил дату встречи',proposedDeadline:new Date(Date.now()+4*86400000).toISOString(),
  expectedVersion:(await task(id)).version,additionalReviewerId:head.id};
 await assert.rejects(service.requestApproval(worker,id,{...request,expectedRoute:[director.id]}),/Маршрут согласования изменился/);
 const result=await service.requestApproval(worker,id,{...request,expectedRoute:preview.route.map(step=>step.userId)});
 const {approvals,reviewerSettings}=await service.detail(worker,id);
 assert.deepEqual(approvals.find(approval=>approval.id===result.id)?.route.map(step=>step.userId),[director.id,head.id]);
 assert.deepEqual(reviewerSettings?.deadline,[]);
});

test('letter policy governs both deadline and closing routes and gives selected branch leads only approval access',async()=>{
 const branch=(await db.pool.query<User>(`INSERT INTO users(id,name,role,branch_id,position)
  VALUES('approver-remote-branch','Другой рукфил','branch_manager','Другой филиал','Руководитель филиала') RETURNING *`)).rows[0];
 await db.pool.query('INSERT INTO login_accounts(username,user_id,password_hash) VALUES($1,$1,$2)',[branch.id,'unused test hash']);
 const deadline=new Date(Date.now()+4*86400000).toISOString();
 const make=async(letter:string,important:boolean,creator=director)=>(await workflow.createTask(creator,{...input(worker.id),
  title:`Р${letter}М* Проверка буквенного кода`,important,acceptanceRequired:letter==='З',price:1200})).id;
 const deadlineRequest=(id:string,additionalReviewerIds?:string[],reason='Проверяем новый график')=>service.requestApproval(worker,id,{type:'deadline',
  reason,proposedDeadline:deadline,expectedVersion:1,additionalReviewerIds});
 const route=async(id:string,type:'deadline'|'completion')=>(await service.detail(worker,id)).approvals.find(a=>a.type===type&&a.state==='pending')!;
 for(const [letter,important,people] of [['В',false,[head]],['П',false,[director]],['П',true,[director,head]],['З',true,[head]]] as const){
  const id=await make(letter,important);
  const expected=people.map(person=>person.id);
  assert.deepEqual((await service.previewDeadlineApproval(worker,id)).route.map(step=>step.userId),expected);
  await deadlineRequest(id);
  assert.deepEqual((await route(id,'deadline')).route.map(step=>step.userId),expected);
  await plan(worker,id);
  await assert.rejects(workflow.reviewTask(worker,id,'complete','Готовый результат',1),/Завершите свою задачу/);
  await workflow.reviewTask(worker,id,'submit','Готовый результат',1);
  const approval=await route(id,'completion');
  assert.deepEqual(approval.route.map(step=>step.userId),expected);
  for(let i=0;i<people.length;i++)await service.decide(people[i],approval.id,{decision:'approve',comment:'',expectedStep:i});
  assert.equal((await task(id)).status,'completed');
 }
 const same=await make('П',true,head);
 assert.deepEqual((await service.previewDeadlineApproval(worker,same)).route.map(step=>step.userId),[head.id]);

 const direct=await make('З',false);
 assert.deepEqual((await service.previewDeadlineApproval(worker,direct)).route,[]);
 assert.equal((await deadlineRequest(direct,undefined,'')).applied,true);
 await plan(worker,direct);
 await workflow.reviewTask(worker,direct,'complete','',2);
 assert.equal((await task(direct)).status,'completed');

 const extra=await make('З',false);
 const selected=[branch.id,head.id];
 const preview=await service.previewDeadlineApproval(worker,extra,selected);
 assert.deepEqual(preview.route.map(step=>step.userId),selected);
 assert.ok(preview.candidates.some(person=>person.id===branch.id));
 await deadlineRequest(extra,selected,'');
 let approval=await route(extra,'deadline');
 const scoped=(await service.detail(branch,extra)).task;
 assert.ok(scoped.approval_access);
 assert.equal(scoped.workspace_read_only,true);
 assert.ok((await service.bootstrap(branch,true)).tasks.some(item=>item.id===extra&&item.approval_access));
 await assert.rejects(service.requestApproval(branch,extra,{type:'deadline',reason:'Новый срок',proposedDeadline:deadline,expectedVersion:1}),/недоступна/);
 await service.decide(branch,approval.id,{decision:'approve',comment:'',expectedStep:0});
 await service.decide(head,approval.id,{decision:'approve',comment:'',expectedStep:1});
 await plan(worker,extra);
 await workflow.reviewTask(worker,extra,'complete','Готовый результат',2,[],selected);
 approval=await route(extra,'completion');
 assert.deepEqual(approval.route.map(step=>step.userId),selected);
 await workflow.reviewTask(branch,extra,'accept','',3);
 await workflow.reviewTask(head,extra,'accept','',3);
 assert.equal((await task(extra)).status,'completed');
 await assert.rejects(service.detail(branch,extra),/недоступна/);
});

test('sales oversight applies to deadline and completion only when explicitly selected',async()=>{
 const approvals=await import('../server/approval-hierarchy.js');
 await db.pool.query(`INSERT INTO approval_hierarchy(id,branch_manager_id,sales_head_id,sales_head_approves_all,creator_first)
  VALUES(1,$1,$2,true,true)`,[lead.id,head.id]);
 const proposedDeadline=new Date(Date.now()+4*86_400_000).toISOString();
 try{
  const {id:ordinary}=await workflow.createTask(director,{...input(worker.id),price:10000});
  assert.deepEqual((await service.previewDeadlineApproval(worker,ordinary)).route.map(step=>step.userId),[director.id]);
  const {id}=await workflow.createTask(director,{...input(worker.id),title:'РЗМ* Подготовить расчёт'});
  const reasonless={type:'deadline' as const,reason:'',proposedDeadline,expectedVersion:1};
  await approvals.setApprovalWatch(head,id,true);
  assert.deepEqual((await service.previewDeadlineApproval(worker,id)).route.map(step=>step.userId),[head.id]);
  const requested=await service.requestApproval(worker,id,reasonless);
  await plan(worker,id);
  assert.equal((await service.detail(worker,id)).task.approval_watch_required,true);
  await assert.rejects(workflow.reviewTask(worker,id,'complete','',1),/Завершите свою задачу/);
  await workflow.reviewTask(worker,id,'submit','',1);
  const detail=await service.detail(worker,id);
  assert.equal(detail.approvals.find(row=>row.id===requested.id)?.state,'stale');
  const submission=detail.approvals.find(row=>row.state==='pending')!;
  assert.deepEqual(submission.route.map(step=>step.userId),[head.id]);
  await service.decide(head,submission.id,{decision:'approve',comment:'',expectedStep:0});
  assert.equal((await task(id)).status,'completed');
 }finally{
  await db.pool.query('DELETE FROM approval_hierarchy WHERE id=1');
 }
});

test('reconciliation protects existing letter requests without applying a transfer that has become direct',async()=>{
 const {id}=await workflow.createTask(director,input(worker.id));
 const proposedDeadline=new Date(Date.now()+3*86400000).toISOString();
 const request=await service.requestApproval(worker,id,{type:'deadline',reason:'Проверка старой заявки',proposedDeadline,expectedVersion:1});
 const {reconcileLetterApprovals}=await import('../server/approval-updates.js');
 await db.pool.query("UPDATE tasks SET title='РВМ* Проверка существующей заявки' WHERE id=$1",[id]);
 await db.transaction(reconcileLetterApprovals);
 let approval=(await service.detail(worker,id)).approvals.find(value=>value.id===request.id)!;
 assert.deepEqual(approval.route.map(step=>[step.userId,step.requiredByPolicy]),[[head.id,'sales']]);
 const {replaceCurrentReviewer}=await import('../server/task-reviewers.js');
 await assert.rejects(replaceCurrentReviewer(director,approval.id,{userId:admin.id,reason:'Проверка замены этапа',revision:approval.action_revision,
  step:0}),/этап определяется/);
 await db.pool.query("UPDATE tasks SET title='РЗМ* Проверка существующей заявки' WHERE id=$1",[id]);
 await db.transaction(reconcileLetterApprovals);
 approval=(await service.detail(worker,id)).approvals.find(value=>value.id===request.id)!;
 assert.equal(approval.state,'stale');
 assert.equal((await task(id)).deadline,null);
});

test('checklist items retain revisions, follow the deadline day and keep their own progress',async()=>{
 const checklist=await import('../server/task-checklist.js');
 const deadline=new Date(Date.now()+4*86400000).toISOString();
 const day=businessDay(deadline);
 const later=businessDay(new Date(Date.parse(deadline)+86400000));
 const {id}=await workflow.createTask(director,{...input(worker.id),deadline});
 const fields={title:'Проверить документы',dueDay:day};
 await assert.rejects(checklist.addChecklistItem(other,id,fields),/недоступна|могут менять/);
 await assert.rejects(checklist.addChecklistItem(worker,id,{...fields,dueDay:later}),/позже крайнего срока/);
 const item=await checklist.addChecklistItem(worker,id,fields);
 const noDate=await checklist.addChecklistItem(director,id,{title:'Отправить письмо',dueDay:null});
 const updated=await checklist.updateChecklistItem(worker,id,item.id,{revision:item.revision,done:true});
 await assert.rejects(checklist.updateChecklistItem(worker,id,item.id,{revision:item.revision,done:false}),/Пункт изменился/);
 await assert.rejects(checklist.updateChecklistItem(worker,id,item.id,{...fields,dueDay:later,revision:updated.revision}),/позже крайнего срока/);
 const renamed=await checklist.updateChecklistItem(worker,id,item.id,{title:'Проверены все документы',dueDay:day,revision:updated.revision});
 await checklist.removeChecklistItem(director,id,noDate.id,noDate.revision);
 assert.deepEqual((await service.detail(worker,id)).checklist,{items:[renamed],editable:true});
 assert.equal(renamed.done,true);
 assert.equal((await task(id)).status,'active');
});

test('per-task approvers for deadlines are snapshotted and completion waits for the extra stage',async()=>{
 const {setTaskReviewers}=await import('../server/task-reviewers.js');
 const {id}=await workflow.createTask(director,input(worker.id));
 await setTaskReviewers(director,id,{revision:0,deadline:[head.id],completion:[admin.id]});
 assert.deepEqual((await service.detail(director,id)).reviewerSettings?.completion,[admin.id]);
 assert.equal((await service.detail(worker,id)).reviewerSettings?.canReplace,false);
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

test('workday queues separate missed plans and a date from the transfer form is applied only after approval',async()=>{
 const calendar=await import('../server/personal-calendar.js');
 const at=(offset:number)=>new Date(Date.now()+offset*86400000).toISOString();
 const day=(offset:number)=>businessDay(at(offset));
 const {id}=await workflow.createTask(director,{...input(worker.id),deadline:at(2)});
 assert((await calendar.personalPlanningQueues(worker)).unplanned.some(row=>row.id===id));
 const first=await calendar.taskPersonalPlan(worker,await task(id));
 assert(first);
 await calendar.saveTaskPlan(worker,id,{accept:first.needsAcceptance,epoch:first.epoch,revision:first.revision,plannedDay:day(0)});
 await db.pool.query("UPDATE personal_task_plans SET planned_at=$2 WHERE task_id=$1",[id,at(-1)]);
 assert((await calendar.personalPlanningQueues(worker)).overdue.some(row=>row.id===id));
 const before=await task(id);
 const approval=await service.requestApproval(worker,id,{type:'deadline',reason:'Нужно запланировать дополнительный день',
  plannedDay:day(4),proposedDeadline:at(5),expectedVersion:before.version});
 assert.equal((await calendar.taskPersonalPlan(worker,await task(id)))?.plannedDay,day(-1));
 await service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0});
 assert.equal((await calendar.taskPersonalPlan(worker,await task(id)))?.plannedDay,day(4));
 assert(!(await calendar.personalPlanningQueues(worker)).overdue.some(row=>row.id===id));
 const moved=await calendar.bulkPlanTasks(worker,{ids:[id],plannedDay:day(0),reschedule:true});
 assert.equal(moved[0].plannedDay,day(0));
 await calendar.notifyEveningPlan(new Date());
 await calendar.notifyEveningPlan(new Date());
 assert.equal((await db.pool.query(`SELECT count(*)::int AS n FROM outbox
  WHERE recipient_id=$1 AND management_notice->>'kind'='plan-review'`,[worker.id])).rows[0].n,1);
});

test('a required file can be the result of direct completion and only task participants can download it',async()=>{
 const files=await import('../server/task-result-files.js');
 const {id}=await workflow.createTask(director,{...input(worker.id),title:'РЗМ* Подготовить файл',resultRequirementOverride:true,acceptanceRequired:false});
 await plan(worker,id);
 const fileId=randomUUID();
 await assert.rejects(files.uploadResultFile(other,id,fileId,'fixture.txt',Buffer.from('fixture')),{status:404});
 await files.uploadResultFile(worker,id,fileId,'fixture.txt',Buffer.from('fixture'));
 await assert.rejects(files.readResultFile(director,id,fileId),{status:404});
 const done=await workflow.reviewTask(worker,id,'complete','',(await task(id)).version,[fileId]);
 assert.equal(done.state,'completed');
 const submission=(await service.detail(director,id)).submissions[0];
 assert.deepEqual(submission.files,[{id:fileId,name:'fixture.txt'}]);
 assert.equal((await files.readResultFile(director,id,fileId)).content.toString(),'fixture');
 await assert.rejects(files.readResultFile(other,id,fileId),{status:404});
});

test('an executor appends a live approval step and the manager replaces a pending step with the old reviewer observing',async()=>{
 const {replaceCurrentReviewer}=await import('../server/task-reviewers.js');
 const {id}=await workflow.createTask(director,{...input(worker.id),acceptanceRequired:true});
 await plan(worker,id);
 await workflow.reviewTask(worker,id,'submit','Работа готова к проверке',(await task(id)).version);
 const approval=(await service.detail(director,id)).approvals.find(item=>item.state==='pending')!;
 await replaceCurrentReviewer(worker,approval.id,{action:'append',userId:head.id,reason:'Нужна дополнительная проверка',
  revision:approval.action_revision,step:0});
 const after=(await service.detail(director,id)).approvals.find(item=>item.id===approval.id)!;
 assert.deepEqual(after.route.map(item=>item.userId),[director.id,head.id]);
 assert.equal((await replaceCurrentReviewer(worker,approval.id,{action:'replace',userId:admin.id,reason:'Просьба заменить согласующего',
  revision:after.action_revision,step:0})).requested,true);
 await replaceCurrentReviewer(director,approval.id,{action:'replace',targetStep:1,userId:admin.id,reason:'Передали проверку другому руководителю',
  revision:after.action_revision,step:0});
 const current=await service.detail(director,id);
 assert(current.approvalObservers.some(observer=>observer.id===head.id));
 const replaced=current.approvals.find(item=>item.id===approval.id)!;
 assert.deepEqual(replaced.route.map(item=>item.userId),[director.id,admin.id]);
 await assert.rejects(service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0,expectedRevision:after.action_revision}),{status:409});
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

test('optional plan deferral and a shortened deadline preserve acceptance and retire the stale plan',async()=>{
 const calendar=await import('../server/personal-calendar.js');
 const day=(offset:number)=>businessDay(new Date(Date.now()+offset*86400000));
 const {id}=await workflow.createTask(director,{...input(worker.id),deadline:day(6)+'T18:00:00+03:00'});
 const initial=await calendar.taskPersonalPlan(worker,await task(id));
 const waiting=await calendar.saveTaskPlan(worker,id,{epoch:initial!.epoch,revision:initial!.revision,accept:initial!.needsAcceptance,
  deferral:{reason:'Ожидаю подтверждения клиента',reviewOn:day(1)}});
 assert.equal(waiting.plannedDay,null);
 assert.equal(waiting.reviewOn,day(1));
 const selected=await calendar.saveTaskPlan(worker,id,{epoch:waiting.epoch,revision:waiting.revision,accept:false,plannedDay:day(5)});
 assert.equal(selected.plannedDay,day(5));
 assert.equal((await service.requestApproval(director,id,{type:'deadline',reason:'Клиенту нужен результат раньше',
  proposedDeadline:day(2)+'T18:00:00+03:00',expectedVersion:1})).applied,true);
 const detail=await service.detail(worker,id);
 assert.equal(detail.personalPlan?.plannedDay,null);
 assert.equal(detail.personalPlan?.acceptedAt,waiting.acceptedAt);
 assert.match(detail.personalPlan?.planReason??'',/нового крайнего срока/);
 assert.equal((await db.pool.query('SELECT 1 FROM task_alerts WHERE task_id=$1 AND personal_plan_epoch IS NOT NULL AND canceled_at IS NULL',[id])).rowCount,0);
});

test('current reviewer replacement preserves earlier decisions and invalidates the old button',async()=>{
 const {setTaskReviewers,replaceCurrentReviewer}=await import('../server/task-reviewers.js');
 const {id}=await workflow.createTask(director,input(worker.id));
 await setTaskReviewers(director,id,{revision:0,deadline:[],completion:[admin.id]});
 await plan(worker,id);
 await workflow.reviewTask(worker,id,'submit','Тестовый результат готов',1);
 const approval=(await service.detail(director,id)).approvals.find(item=>item.state==='pending')!;
 await service.decide(director,approval.id,{decision:'approve',comment:'Принято постановщиком',expectedStep:0});
 await replaceCurrentReviewer(director,approval.id,{userId:head.id,reason:'Согласующий в отпуске',revision:approval.action_revision,step:1});
 const detail=await service.detail(director,id);
 const current=detail.approvals.find(item=>item.id===approval.id)!;
 assert.equal(current.current_step,1);
 assert.equal(current.route[1].substituteFor,admin.id);
 assert.equal(detail.decisions.filter(decision=>decision.decision==='approve').length,1);
 await assert.rejects(service.decide(admin,approval.id,{decision:'approve',comment:'',expectedStep:1,expectedRevision:approval.action_revision}),/Версия согласования/);
 await service.decide(head,approval.id,{decision:'approve',comment:'',expectedStep:1,expectedRevision:current.action_revision});
 assert.equal((await task(id)).status,'completed');
});

test('submission withdrawal, task cancellation and reopening preserve distinct states and history',async()=>{
 const {changeTaskLifecycle}=await import('../server/task-lifecycle.js');
 const {id}=await workflow.createTask(director,{...input(worker.id),acceptanceRequired:true});
 await plan(worker,id);
 await workflow.reviewTask(worker,id,'submit','Тестовый результат готов',1);
 await changeTaskLifecycle(worker,id,{action:'withdraw',version:2,reason:'Детали результата нужно перепроверить'});
 assert.equal((await service.detail(director,id)).submissions[0].state,'withdrawn');
 await changeTaskLifecycle(director,id,{action:'cancel',version:3,reason:'Услуга больше не нужна клиенту'});
 const canceled=await task(id);
 assert.equal(canceled.status,'canceled');
 assert.equal(canceled.completed_at,null);
 await assert.rejects(workflow.reviewTask(director,id,'complete','Закрытие отменённой задачи',4));
 await changeTaskLifecycle(director,id,{action:'reopen',version:4,reason:'Клиент подтвердил новый объём работ'});
 const opened=await service.detail(worker,id);
 assert.equal(opened.task.status,'active');
 assert.equal(opened.personalPlan?.epoch,(canceled.assignment_epoch??0)+1);
 assert.ok(opened.events.some(item=>item.kind==='task_canceled'));
});

test('delegated dates stay within the main deadline and a proposed day awaits the executor',async()=>{
 const day=(offset:number)=>businessDay(new Date(Date.now()+offset*86400000));
 const {id}=await workflow.createTask(director,{...input(lead.id),deadline:day(6)+'T18:00:00+03:00'});
 const {workload}=await workflow.delegationTargets(lead,id);
 assert(workload[worker.id].days?.some(item=>item.day===day(3)));
 const child=await workflow.delegateTask(lead,id,{assigneeId:worker.id,expectedVersion:1,proposedDay:day(3)});
 const assigneeView=await service.detail(worker,child.id);
 assert.equal(assigneeView.personalPlan?.suggestedDay,day(3));
 assert.equal(assigneeView.personalPlan?.plannedDay,null);
 await assert.rejects(service.requestApproval(worker,child.id,{type:'deadline',reason:'Запрос новой даты на проверке',
  proposedDeadline:day(8)+'T18:00:00+03:00',expectedVersion:1}),/пределах срока исходной задачи/);
 await assert.rejects(service.requestApproval(director,id,{type:'deadline',reason:'Запрос новой даты на проверке',
  proposedDeadline:day(2)+'T18:00:00+03:00',expectedVersion:1}),/сроки открытых поручений/);
});

test('delegating several pieces preserves the original and a rejected batch creates no orphan tasks',async()=>{
 const deadline=new Date(Date.now()+4*86400000).toISOString();
 const make=()=>workflow.createTask(director,{...input(lead.id),deadline});
 const {id}=await make();
 await assert.rejects(workflow.delegateTasks(lead,id,{expectedVersion:1,parts:[
  {assigneeId:worker.id,title:'Проверить цену'},{assigneeId:director.id,title:'Недоступный сотрудник'},
 ]}),/доступного списка/);
 assert.equal((await workflow.delegationLinks(lead,id)).copies.length,0);

 const same=await workflow.delegateTasks(lead,id,{expectedVersion:1,parts:[{assigneeId:lead.id},{assigneeId:worker.id}]});
 assert.equal(same.tasks.length,2);
 for(const child of same.tasks)assert.equal((await task(child.id)).title,(await task(id)).title);

 const split=await workflow.delegateTasks(lead,id,{expectedVersion:1,parts:[
  {assigneeId:worker.id,title:'Проверить цену',instruction:'Сравнить два предложения'},
  {assigneeId:worker.id,title:'Сверить остатки'},
  {assigneeId:lead.id,title:'Проверить итог'},
 ]});
 assert.equal(split.tasks.length,3);
 assert.deepEqual((await Promise.all(split.tasks.map(child=>task(child.id)))).map(child=>child.delegation_part),
  ['Проверить цену','Сверить остатки','Проверить итог']);
 assert.match((await task(split.tasks[0].id)).description,/Сравнить два предложения/);
 assert.equal((await task(id)).assignee_id,lead.id);
 await assert.rejects(workflow.delegateTasks(lead,id,{expectedVersion:1,parts:[{assigneeId:worker.id,title:'сверить остатки'}]}),/уже есть такое поручение/);

 const self=await make();
 const {delegationIntake}=await import('../server/pilot-monitoring.js');
 assert.ok((await delegationIntake(lead)).some(row=>row.id===self.id));
 await workflow.takeDelegation(lead,self.id,1);
 assert.ok(!(await delegationIntake(lead)).some(row=>row.id===self.id));
 assert.equal((await workflow.delegationLinks(lead,self.id)).taken,true);
 assert.equal((await task(self.id)).status,'active');
});

test('a set of steps is inserted together and a linked step can only generate one active child',async()=>{
 const deadline=new Date(Date.now()+4*86400000).toISOString();
 const {id}=await workflow.createTask(director,{...input(lead.id),deadline});
 const checklist=await import('../server/task-checklist.js');
 const today=businessDay(new Date());
 await assert.rejects(checklist.addChecklistItems(lead,id,[{title:'Проверить',dueDay:today},{title:'Далеко',dueDay:'2099-12-30'}]),/крайнего срока/);
 assert.equal((await service.detail(lead,id)).checklist.items.length,0);
 const [first,second]=await checklist.addChecklistItems(lead,id,[{title:'Собрать данные',dueDay:today},{title:'Сверить итог',dueDay:today}]);
 const child=await workflow.createTask(lead,{...input(lead.id),parentId:id,deadline,checklistItemId:first.id});
 const {tasks:[part]}=await workflow.delegateTasks(lead,id,{expectedVersion:1,
  parts:[{assigneeId:worker.id,title:second.title,checklistItemId:second.id}]});
 assert.deepEqual((await service.detail(lead,id)).checklist.items.map(item=>item.action?.id),[child.id,part.id]);
 await assert.rejects(workflow.createTask(lead,{...input(lead.id),parentId:id,deadline,checklistItemId:first.id}),/уже закрыт или к нему привязана задача/);
 assert.equal((await db.pool.query("SELECT count(*)::int AS n FROM tasks WHERE parent_id=$1",[id])).rows[0].n,1);
});

test('a checklist reflects a completed child without revealing the child to an unrelated viewer',async()=>{
 const checklist=await import('../server/task-checklist.js');
 const {id}=await workflow.createTask(other,input(worker.id));
 const item=await checklist.addChecklistItem(worker,id,{title:'Собрать сведения',dueDay:null});
 const child=await workflow.createTask(worker,{...input(worker.id),parentId:id,checklistItemId:item.id});
 const before=(await service.detail(other,id)).checklist.items[0];
 assert.equal(before.linked,true);
 assert.equal(before.action,null);
 assert.equal(before.done,false);
 await assert.rejects(checklist.updateChecklistItem(other,id,item.id,{revision:before.revision,done:true}),/связанной задачи/);
 await workflow.reviewTask(worker,child.id,'complete','Сведения собраны',1);
 const after=(await service.detail(other,id)).checklist.items[0];
 assert.equal(after.action,null);
 assert.equal(after.done,true);
});

test('daily plan and outcomes retain moves and separate completed work outside the plan',async()=>{
 const calendar=await import('../server/personal-calendar.js');
 const {dailyPlanFact}=await import('../server/daily-plan-fact.js');
 const today=businessDay(new Date()),tomorrow=businessDay(new Date(Date.now()+86400000));
 const deadline=new Date(Date.now()+3*86400000).toISOString();
 const make=()=>workflow.createTask(worker,{...input(worker.id),title:'РЗМ* Дневная работа',deadline});
 const setDay=async(id:string,day:string)=>{
  const current=(await calendar.taskPersonalPlan(worker,await task(id)))!;
  await calendar.saveTaskPlan(worker,id,{accept:current.needsAcceptance,epoch:current.epoch,revision:current.revision,plannedDay:day});
 };
 const moved=await make(),planned=await make(),outside=await make();
 await setDay(moved.id,today);await setDay(moved.id,tomorrow);
 await setDay(planned.id,today);
 await workflow.reviewTask(worker,planned.id,'complete','Готовый результат',1);
 await workflow.reviewTask(worker,outside.id,'complete','Готовый результат',1);
 const result=(await dailyPlanFact(admin,today,worker.id)).tasks;
 const row=(id:string)=>result.find(item=>item.id===id)!;
 assert.equal(row(moved.id).outcome,'moved');assert.equal(row(moved.id).nextDay,tomorrow);
 assert.equal(row(planned.id).outcome,'completed');assert.equal(row(planned.id).planned,true);
 assert.equal(row(outside.id).outcome,'completed');assert.equal(row(outside.id).planned,false);
 await assert.rejects(dailyPlanFact(other,today,worker.id),/доступен руководителю/);
});

test('daily outcomes include a return from yesterday’s review and restore old Moscow plan dates',async()=>{
 const {dailyPlanFact}=await import('../server/daily-plan-fact.js');
 const today=businessDay(new Date()),yesterday=businessDay(new Date(Date.now()-86400000));
 const deadline=new Date(Date.now()+4*86400000).toISOString();
 const {id}=await workflow.createTask(director,{...input(worker.id),deadline,acceptanceRequired:true});
 const original=await task(id);
 const {rows:[review]}=await db.pool.query<Task>("UPDATE tasks SET status='review',version=2 WHERE id=$1 RETURNING *",[id]);
 await db.pool.query('UPDATE mock_provider_tasks SET revision=2,snapshot=$2 WHERE id=$1',[id,JSON.stringify(review)]);
 const previous=yesterday+'T09:00:00+03:00';
 await db.pool.query(`INSERT INTO task_events(id,task_id,actor_id,kind,message,created_at,data)
  VALUES($1,$2,$3,'review_submitted','Передано на приёмку',$4,$5)`,
 [randomUUID(),id,worker.id,previous,JSON.stringify({before:original,after:review})]);
 await workflow.reviewTask(director,id,'return','Проверьте итоговые цифры',2);
 const returned=(await dailyPlanFact(admin,today,worker.id)).tasks.find(row=>row.id===id);
 assert.equal(returned?.outcome,'returned');
 assert.equal(returned?.planned,false);

 const {id:legacy}=await workflow.createTask(worker,{...input(worker.id),deadline});
 const plannedAt=new Date(today+'T00:00:00+03:00').toISOString();
 await db.pool.query(`INSERT INTO task_events(id,task_id,actor_id,kind,message,data) VALUES($1,$2,$3,'personal_plan_set','План',
  jsonb_build_object('after',jsonb_build_object('plannedAt',$4::text)))`,[randomUUID(),legacy,worker.id,plannedAt]);
 const legacyPlan=(await dailyPlanFact(admin,today,worker.id)).tasks.find(row=>row.id===legacy);
 assert.equal(legacyPlan?.planned,true);
 assert.equal(legacyPlan?.nextDay,today);
});

test('mixed quick bulk planning reschedules only explicitly selected missed plans',async()=>{
 const calendar=await import('../server/personal-calendar.js');
 const midnight=(offset:number)=>businessDay(new Date(Date.now()+offset*86400000));
 const prepare=async()=>{
  const {id}=await workflow.createTask(worker,{...input(worker.id),title:'РЗМ* Проверить выборку',
   deadline:new Date(Date.now()+4*86400000).toISOString()});
  return id;
 };
 const missed=await prepare(),otherTask=await prepare(),free=await prepare();
 await db.pool.query(`INSERT INTO personal_task_plans(task_id,assignment_epoch,user_id,planned_at,revision)
  VALUES($1,1,$3,$4,1),($2,1,$3,$5,1)`,[missed,otherTask,worker.id,midnight(-1)+'T00:00:00+03:00',midnight(1)+'T00:00:00+03:00']);
 const result=await calendar.bulkPlanTasks(worker,{ids:[missed,otherTask,free],plannedDay:midnight(0),missedIds:[missed]});
 assert.equal(result.filter(row=>!row.error).length,2);
 assert.match(result.find(row=>row.id===otherTask)?.error??'',/уже есть план/);
});
