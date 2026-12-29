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
test('one approval shifts all linked deadlines from the approved date',async()=>{
 const day=(offset:number)=>new Date(Date.now()+offset*86400000).toISOString();
 const main=await workflow.createTask(director,{...input(worker.id),deadline:day(6)});
 const child=await workflow.createTask(director,{...input(worker.id),parentId:main.id,deadline:day(4)});
 const sibling=await workflow.createTask(director,{...input(worker.id),parentId:main.id,deadline:day(5)});
 const before=await Promise.all([main.id,child.id,sibling.id].map(task));
 const proposed=new Date(Date.parse(before[1].deadline!)+86400000).toISOString();
 const result=await service.requestApproval(worker,child.id,{type:'deadline',reason:'Клиент перенёс дату встречи',proposedDeadline:proposed,moveLinked:true,expectedVersion:before[1].version});
 assert(!result.applied);
 const approval=(await service.detail(worker,child.id)).approvals.find(a=>a.id===result.id)!;
 assert.equal(approval.linked_deadlines?.tasks.length,2);
 for(const [index,step] of approval.route.entries()){
  const {rows:[actor]}=await db.pool.query<User>('SELECT * FROM users WHERE id=$1',[step.userId]);
  await service.decide(actor,result.id,{decision:'approve',comment:'',expectedStep:index});
 }
 const after=await Promise.all([main.id,child.id,sibling.id].map(task));
 for(const [i,row] of after.entries())assert.equal(Date.parse(row.deadline!)-Date.parse(before[i].deadline!),86400000);
});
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

test('bot records an intermediate result and acknowledges the new creator without rescheduling the task',async()=>{
 const bot=await import('../server/bot.js'),channel='fixture:result-and-handoff';
 const {id}=await workflow.createTask(director,input(worker.id));
 const token=(screen:import('../server/bot.js').BotScreen,label:string)=>{
  const button=screen.buttons.flat().find(item=>item.text===label);
  assert(button,screen.text);return button.token;
 };
 let screen=await bot.botView(worker,channel,{op:'task',id});
 await bot.botClick(worker,channel,token(screen,'Добавить результат'));
 screen=await bot.botText(worker,channel,'Клиент подтвердил реквизиты',randomUUID());
 const confirm=token(screen,'Подтвердить и отправить');
 assert.match((await bot.botClick(worker,channel,confirm)).text,/Задача остаётся в работе/);
 await bot.botClick(worker,channel,confirm);
 assert.equal((await task(id)).status,'active');
 assert.equal((await service.detail(worker,id)).submissions.filter(item=>item.state==='recorded').length,1);
 const screenWithResult=await bot.botView(worker,channel,{op:'task',id});
 assert.match((await bot.botClick(worker,channel,token(screenWithResult,'Результат работы'))).text,/Клиент подтвердил реквизиты/);
 const originalPlan=(await service.detail(worker,id)).personalPlan;
 await workflow.transferTaskRole(director,id,'creator',head.id,(await task(id)).version);
 screen=await bot.botView(head,channel,{op:'task',id});
 await bot.botClick(head,channel,token(screen,'Принять роль постановщика'));
 assert.equal((await service.detail(head,id)).creatorHandoffPending,false);
 const currentPlan=(await service.detail(worker,id)).personalPlan;
 assert.equal(currentPlan?.needsAcceptance,originalPlan?.needsAcceptance);
 assert.equal(currentPlan?.plannedDay,originalPlan?.plannedDay);
});

test('one task draft can move from the panel to Telegram and back without creating duplicates',async()=>{
 const bot=await import('../server/bot.js'),drafts=await import('../server/shared-task-draft.js');
 const channel='fixture:shared-task-draft',title='Сверить документы с клиентом';
 const original=await drafts.saveSharedDraft(worker,{values:{title,assignee:worker.id,price:'none',deadline:'none'},
  settings:{resultRequirementOverride:true,workDay:businessDay(new Date())}});
 assert.equal(await drafts.activeSharedDraft(other),null);
 let screen=await bot.botView(worker,channel);
 const click=async(label:string)=>{
  const found=screen.buttons.flat().find(item=>item.text===label);
  assert(found,screen.text);screen=await bot.botClick(worker,channel,found.token);
 };
 await click('Продолжить общий черновик');
 screen=await bot.botText(worker,channel,'Уточнить статус подписания документов',randomUUID());
 await click('Сохранить для панели');
 const saved=await drafts.activeSharedDraft(worker);
 assert(saved);
 assert.equal(saved.id,original.id);
 assert.equal(saved.revision,2);
 assert.equal(saved.data.settings?.resultRequirementOverride,true);
 assert.equal(saved.data.values.description,'Уточнить статус подписания документов');
 await assert.rejects(drafts.saveSharedDraft(worker,original.data,original),{status:409});
 await click('Продолжить здесь');
 await click('Подтвердить и отправить');
 assert.match(screen.text,/поставлена/);
 const published=await drafts.readSharedDraft(worker,saved);
 assert(published.task_id);
 const again=await drafts.publishSharedDraft(worker,saved,input(worker.id));
 assert.equal(again.id,published.task_id);
 assert.equal(await drafts.activeSharedDraft(worker),null);
 assert.equal((await task(again.id)).description,saved.data.values.description);
});

test('Telegram adds two reviewers to a deadline request and lets the creator hand over another task',async()=>{
 const bot=await import('../server/bot.js'),channel='fixture:reviewers-and-creator';
 const {id}=await workflow.createTask(director,{...input(worker.id),title:'РПМ* Проверить документы клиента'});
 let actor=worker,screen=await bot.botView(actor,channel,{op:'task_more',id});
 const click=async(label:string)=>{
  const found=screen.buttons.flat().find(item=>item.text===label);
  assert(found,screen.text);screen=await bot.botClick(actor,channel,found.token);
 };
 await click('Предложить новый срок');
 screen=await bot.botText(actor,channel,'через 4 дня в 17:00',randomUUID());
 screen=await bot.botText(actor,channel,'Клиент попросил дополнительное время',randomUUID());
 await click('Дополнительные согласующие');
 await click(admin.name);
 await click(head.name);
 await click('К подтверждению');
 await click('Подтвердить и отправить');
 const approval=(await service.detail(worker,id)).approvals.find(entry=>entry.type==='deadline');
 assert.deepEqual(approval?.route.map(step=>step.userId),[director.id,admin.id,head.id]);
 const next=await workflow.createTask(director,input(worker.id));
 actor=director;screen=await bot.botView(actor,channel,{op:'task_more',id:next.id});
 await click('Передать роль постановщика');
 await click(head.name);
 await click('Подтвердить передачу');
 assert.equal((await task(next.id)).creator_id,director.id);
 assert((await service.detail(head,next.id)).creatorHandoffPending);
 await workflow.acceptCreatorHandoff(head,next.id);
 assert.equal((await task(next.id)).creator_id,head.id);
});

test('bot starts a deadline request for a selected plan day and uses the configured default time',async()=>{
 const bot=await import('../server/bot.js'),channel='fixture:plan-deadline';
 const old=await service.config();
 await service.saveRules(admin,{...old.config,defaultDeadlineTime:'16:45'},old.version);
 try{
  const days=(n:number)=>businessDay(new Date(Date.now()+n*86400000));
  const {id}=await workflow.createTask(director,{...input(worker.id),deadline:days(1)+'T18:00:00+03:00'});
  const {personalPlan}=await service.detail(worker,id);
  assert(personalPlan);
  await (await import('../server/personal-calendar.js')).saveTaskPlan(worker,id,{
   epoch:personalPlan.epoch,revision:personalPlan.revision,accept:personalPlan.needsAcceptance,plannedDay:days(0)
  });
  let screen=await bot.botView(worker,channel,{op:'task',id});
  const click=async(label:string)=>{
   const button=screen.buttons.flat().find(item=>item.text===label);
   assert(button,screen.text);screen=await bot.botClick(worker,channel,button.token);
  };
  await click('Изменить мой план');
  screen=await bot.botText(worker,channel,days(3),randomUUID());
  await click('Запросить перенос крайнего срока');
  screen=await bot.botText(worker,channel,days(3).split('-').reverse().join('.'),randomUUID());
  screen=await bot.botText(worker,channel,'Клиент подтвердил новый день работы',randomUUID());
  assert.match(screen.text,/16:45/);
  await click('Подтвердить и отправить');
  const {rows:[approval]}=await db.pool.query("SELECT id,proposed_deadline,planning_intent FROM approvals WHERE task_id=$1 AND state='pending'",[id]);
  assert.equal(approval.planning_intent.day,days(3));
  assert.equal(approval.proposed_deadline,new Date(days(3)+'T16:45:00+03:00').toISOString());
  await service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0});
  assert.equal((await service.detail(worker,id)).personalPlan?.plannedDay,days(3));
 }finally{
  await service.saveRules(admin,old.config,(await service.config()).version);
 }
});

test('changing the small-budget limit routes new deadline requests without overriding the task letter',async()=>{
 const old=await service.config();
 const ordinary=(await workflow.createTask(director,input(worker.id))).id;
 const required=(await workflow.createTask(director,{...input(worker.id),title:'РПМ* Запрос постановщику'})).id;
 const preview=(actor:User,id:string)=>service.previewDeadlineApproval(actor,id);
 assert.deepEqual((await preview(director,ordinary)).route,[]);
 await service.saveRules(admin,{...old.config,lowBudgetApprovalLimit:1200},old.version);
 try{
  assert((await preview(director,ordinary)).route.length>0);
  assert.deepEqual((await preview(worker,required)).route.map(step=>step.userId),[director.id]);
 }finally{
  await service.saveRules(admin,old.config,(await service.config()).version);
 }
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
  title:`Р${letter}М* Проверка буквенного кода`,important,acceptanceRequired:letter!=='З'||important,price:1200})).id;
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
  const reviewers=expected.includes(head.id)?[director,head]:[director];
  assert.deepEqual(approval.route.map(step=>step.userId),reviewers.map(person=>person.id));
  if(reviewers.length===2)await assert.rejects(workflow.reviewTask(head,id,'accept','',2),{status:403});
  for(const [i,person] of reviewers.entries()){
   await service.decide(person,approval.id,{decision:'approve',comment:'',expectedStep:i});
   if(i<reviewers.length-1)assert.equal((await task(id)).status,'review');
  }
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
 assert.deepEqual(approval.route.map(step=>step.userId),[branch.id,director.id,head.id]);
 await workflow.reviewTask(branch,extra,'accept','',3);
 await workflow.reviewTask(director,extra,'accept','',3);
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
  assert.deepEqual(submission.route.map(step=>step.userId),[director.id,head.id]);
  await service.decide(director,submission.id,{decision:'approve',comment:'',expectedStep:0});
  assert.equal((await task(id)).status,'review');
  await service.decide(head,submission.id,{decision:'approve',comment:'',expectedStep:1});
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
 assert(!(await calendar.personalPlanningQueues(worker)).overdue.some(row=>row.id===id));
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

test('a missed plan is actionable again once the transfer is decided or the result is returned',async()=>{
 const calendar=await import('../server/personal-calendar.js');
 const at=(offset:number)=>new Date(Date.now()+offset*86400000).toISOString();
 const day=(offset:number)=>businessDay(at(offset));
 for(const outcome of ['approve','reject'] as const){
  const {id}=await workflow.createTask(director,{...input(worker.id),title:'РПМ* Проверить расчёт',deadline:at(2)});
  await plan(worker,id);
  const current=await calendar.taskPersonalPlan(worker,await task(id));
  assert(current);
  if(!current.plannedDay)await calendar.saveTaskPlan(worker,id,{
   accept:current.needsAcceptance,epoch:current.epoch,revision:current.revision,plannedDay:day(0),
  });
  await db.pool.query('UPDATE personal_task_plans SET planned_at=$2 WHERE task_id=$1',[id,at(-1)]);
  const queues=async()=>(await calendar.personalPlanningQueues(worker)).overdue.some(row=>row.id===id);
  assert(await queues());
  const request=await service.requestApproval(worker,id,{type:'deadline',reason:'Клиент попросил другой срок',
   proposedDeadline:at(4),expectedVersion:(await task(id)).version});
  assert.equal(await queues(),false);
  await service.decide(director,request.id,{decision:outcome,comment:'Решение по крайнему сроку',expectedStep:0});
  assert(await queues());
  await workflow.reviewTask(worker,id,'submit','Расчёт подготовлен',(await task(id)).version);
  assert.equal(await queues(),false);
  await workflow.reviewTask(director,id,outcome==='approve'?'accept':'return','Проверить итоговую сумму',(await task(id)).version);
  assert.equal(await queues(),outcome==='reject');
 }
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
 const {saveNotificationPreference}=await import('../server/notifications.js');
 await saveNotificationPreference(worker,{telegramDigest:true,fixedLeadMinutes:60});
 const {refreshFixedTaskAlerts}=await import('../server/fixed-task-time.js');
 await refreshFixedTaskAlerts(new Date(Date.parse(start)-24*3600000));
 const alerts=await db.pool.query('SELECT due_at FROM task_alerts WHERE task_id=$1 AND canceled_at IS NULL AND dedupe_key LIKE $2',[id,'fixed-task:%']);
 assert.equal(alerts.rowCount,1);
 assert.equal(Date.parse(alerts.rows[0].due_at),Date.parse(start)-3600000);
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
  {assigneeId:worker.id,title:'Проверить цену'},{assigneeId:'absent-user',title:'Недоступный сотрудник'},
 ]}),/доступного списка/);
 assert.equal((await workflow.delegationLinks(lead,id)).copies.length,0);

 const same=await workflow.delegateTasks(lead,id,{expectedVersion:1,parts:[{assigneeId:lead.id},{assigneeId:worker.id}]});
 assert.equal(same.tasks.length,2);
 for(const child of same.tasks)assert.equal((await task(child.id)).title,(await task(id)).title);

 const split=await workflow.delegateTasks(lead,id,{expectedVersion:1,parts:[
  {assigneeId:worker.id,title:'Проверить цену',instruction:'Сравнить два предложения'},
  {assigneeId:worker.id,title:'Сверить остатки'},
  {assigneeId:lead.id,title:'Проверить итог'},
  {assigneeId:director.id,title:'Сверить итог с директором'},
 ]});
 assert.equal(split.tasks.length,4);
 assert.equal((await task(split.tasks[3].id)).assignee_id,director.id);
 assert.deepEqual((await Promise.all(split.tasks.map(child=>task(child.id)))).map(child=>child.delegation_part),
  ['Проверить цену','Сверить остатки','Проверить итог','Сверить итог с директором']);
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

test('task composition plans self work, records progress, and transfers the creator without changing the execution plan',async()=>{
 const day=businessDay(new Date(Date.now()+86400000));
 const {id}=await workflow.createTask(worker,{...input(worker.id),price:undefined,title:'Подготовить договор',
  codeOptions:{frequency:'once',route:'З',size:'М'},workDay:day,resultRequirementOverride:true});
 let current=await task(id);
 assert.equal(current.title,'РЗМ* Подготовить договор');
 assert.equal(current.price,null);
 assert.equal((await service.detail(worker,id)).personalPlan?.plannedDay,day);
 await workflow.reviewTask(worker,id,'record','Согласованы реквизиты',current.version);
 assert.equal((await task(id)).status,'active');
 assert.equal((await service.detail(worker,id)).submissions[0].state,'recorded');
 await workflow.transferTaskRole(worker,id,'creator',head.id,current.version);
 current=await task(id);
 assert.equal(current.creator_id,worker.id);
 assert.equal(current.assignee_id,worker.id);
 const handoff=await service.detail(head,id);
 assert.equal(handoff.creatorHandoffPending,true);
 assert.equal(handoff.personalPlan,null);
 await workflow.acceptCreatorHandoff(head,id);
 current=await task(id);
 assert.equal(current.creator_id,head.id);
 assert.equal((await service.detail(head,id)).creatorHandoffPending,false);
 assert.equal((await service.detail(worker,id)).personalPlan?.plannedDay,day);
 await workflow.reviewTask(worker,id,'complete','',current.version);
 assert.equal((await task(id)).status,'completed');
 const calendar=await import('../server/personal-calendar.js');
 assert.ok(!(await calendar.personalCalendar(worker,day.slice(0,7))).scheduled.some(item=>item.id===id));
});

test('a cancellation requiring the sales head stays open until approval',async()=>{
 const {id}=await workflow.createTask(director,{...input(worker.id),title:'РВМ* Проверить отмену'});
 const {changeTaskLifecycle}=await import('../server/task-lifecycle.js');
 const request=await changeTaskLifecycle(director,id,{action:'cancel',version:(await task(id)).version,reason:'Работа больше не требуется'});
 assert.equal(request.state,'pending');
 assert.equal((await task(id)).status,'active');
 const approval=(await service.detail(head,id)).approvals.find(item=>item.cancel_task&&item.state==='pending')!;
 assert.ok(approval);
 assert.equal(approval.route[0].userId,head.id);
 const {botView,botClick}=await import('../server/bot.js');
 const channel='web:cancel-check';
 const review=await botView(head,channel,{op:'task_approval',id});
 assert.match(review.text,/Запрос: отмена задачи/);
 const action=review.buttons.flat().find(button=>button.text==='Согласовать отмену')!;
 const confirmation=await botClick(head,channel,action.token);
 assert.match(confirmation.text,/Согласовать отмену задачи/);
 const confirm=confirmation.buttons.flat().find(button=>button.text==='Да, согласовать отмену')!;
 await botClick(head,channel,confirm.token);
 assert.equal((await task(id)).status,'canceled');
});

test('daily work is planned and digests group multiple tasks in one notification',async()=>{
 const now=new Date(Date.now()+86400000),day=businessDay(now);
 for(let index=0;index<2;index++)await workflow.createTask(worker,{...input(worker.id),
  title:'Проверить план '+index,codeOptions:{frequency:'repeat',route:'З',size:'М'},deadline:day+'T23:59:00+03:00'},day);
 const {notifyWorkPlans}=await import('../server/workday-digests.js');
 await notifyWorkPlans(now,'morning');await notifyWorkPlans(now,'morning');
 const notices=(await db.pool.query("SELECT body FROM outbox WHERE dedupe_key=$1",['work-plan:morning:'+day+':'+worker.id])).rows;
 assert.equal(notices.length,1);
 assert.match(notices[0].body,/Проверить план 0/);
 assert.match(notices[0].body,/Проверить план 1/);
 const calendar=await import('../server/personal-calendar.js');
 assert.equal((await calendar.personalCalendar(worker,day.slice(0,7))).scheduled.filter(item=>item.title.includes('Проверить план')).length,2);
});

test('meeting guests can read the finished transcript and only the owner can change access',async()=>{
 const id=randomUUID();
 await db.pool.query('INSERT INTO owner_meetings(id,owner_id,title) VALUES($1,$2,$3)',[id,worker.id,'Обсуждение плана']);
 const meetings=await import('../server/meetings.js');
 await meetings.shareMeeting(worker,id,[head.id]);
 await assert.rejects(meetings.meetingDetail(head,id),{status:404});
 await db.pool.query('INSERT INTO owner_meeting_parts(meeting_id,part,transcript) VALUES($1,0,$2)',[id,'Готовая расшифровка']);
 await meetings.finishMeeting(worker,id,1);
 const filters={title:'ПЛАНА обсужд',participant:head.name,day:businessDay(new Date())};
 assert.equal((await meetings.listMeetings(head,undefined,filters)).items[0]?.id,id);
 assert.equal((await meetings.listMeetings(other,undefined,filters)).items.length,0);
 assert.equal((await meetings.listMeetings(head,undefined,{...filters,participant:'другой гость'})).items.length,0);
 assert.equal((await meetings.listMeetings(head,undefined,{q:head.name,person:worker.id})).items[0]?.id,id);
 assert.equal((await meetings.listMeetings(head,undefined,{q:filters.title,person:[other.id,head.id]})).items[0]?.id,id);
 assert.equal((await meetings.listMeetings(head,undefined,{person:[other.id]})).items.length,0);
 assert.equal((await meetings.listMeetings(other,undefined,{q:filters.title,person:worker.id})).items.length,0);
 assert.equal((await meetings.meetingDetail(head,id)).transcript,'Готовая расшифровка');
 await assert.rejects(meetings.shareMeeting(head,id,[other.id]),{status:404});
 await meetings.shareMeeting(worker,id,[other.id]);
 await assert.rejects(meetings.meetingDetail(head,id),{status:404});
 assert.equal((await meetings.meetingDetail(other,id)).canManage,false);
});

test('deferrals are personal, bounded by two Moscow dates and cannot be extended by a retry',async()=>{
 const calendar=await import('../server/personal-calendar.js');
 const {reviewIsDue}=await import('../shared/quick-review.js');
 const day=(offset:number)=>businessDay(new Date(Date.now()+offset*86400000));
 const {id}=await workflow.createTask(director,{...input(worker.id),deadline:day(6)+'T18:00:00+03:00'});
 const first=await calendar.taskPersonalPlan(worker,await task(id));
 const save=(offset:number)=>calendar.saveTaskPlan(worker,id,{epoch:first!.epoch,revision:first!.revision,
  accept:first!.needsAcceptance,deferral:{reason:'Ждём ответ клиента',reviewOn:day(offset)}});
 await assert.rejects(save(3),/два дня/);
 const saved=await save(2);
 assert.equal(saved.deferredFrom,day(0));
 assert(!(await calendar.personalPlanningQueues(worker)).unplanned.some(t=>t.id===id));
 const future=await calendar.personalPlanningQueues(worker,new Date(Date.now()+2*86400000));
 assert(future.unplanned.some(t=>t.id===id));
 await db.pool.query("UPDATE tasks SET deadline=$2 WHERE id=$1",[id,day(1)+'T18:00:00+03:00']);
 assert.equal((await calendar.taskPersonalPlan(worker,await task(id)))?.reviewOn,day(1));
 const otherTask=await workflow.createTask(director,{...input(worker.id),deadline:day(1)+'T18:00:00+03:00'});
 const current=await task(otherTask.id),key='unplanned:'+otherTask.id;
 const date=await service.deferQuickReview(worker,current.id,key,current.version);
 assert.equal(date.until,day(1));
 const data=await service.bootstrap(worker);
 assert.equal(data.quickReviewUntil?.[key],day(1));
 assert.equal((await service.bootstrap(director)).quickReviewUntil?.[key],undefined);
 const row={key,kind:'unplanned' as const,task:current};
 assert(!reviewIsDue(row,data.quickReviewUntil,day(0)));
 assert(reviewIsDue(row,data.quickReviewUntil,day(1)));
 const plan=await calendar.taskPersonalPlan(worker,current);
 await assert.rejects(calendar.saveTaskPlan(worker,current.id,{epoch:plan!.epoch,revision:plan!.revision,
  accept:plan!.needsAcceptance,deferral:{reason:'Ждём ответ клиента',reviewOn:day(2)}}),/крайнего срока/);
 const later=await workflow.createTask(director,input(worker.id)),item='unplanned:'+later.id;
 await service.deferQuickReview(worker,later.id,item,1);
 assert.equal((await service.deferQuickReview(worker,later.id,item,1,new Date(Date.now()+86400000))).until,day(2));
 await assert.rejects(service.deferQuickReview(worker,later.id,item,1,new Date(Date.now()+2*86400000)),/истёк/);
});

test('cancellation has its own next action in lists and the quick queue',async()=>{
 const {changeTaskLifecycle}=await import('../server/task-lifecycle.js');
 const {taskNextAction,actionItems}=await import('../shared/actions.js');
 const {quickReviewItems}=await import('../shared/quick-review.js');
 const {workQueue}=await import('../shared/work-queue.js');
 const {id}=await workflow.createTask(director,{...input(worker.id),title:'РВМ* Проверить отмену'});
 await changeTaskLifecycle(director,id,{action:'cancel',reason:'Клиент отменил заказ',version:1});
 const data=await service.bootstrap(head);
 const approval=data.approvals.find(a=>a.task_id===id);
 assert(approval?.cancel_task);
 assert.equal(taskNextAction(await task(id),approval)?.label,'Рассмотреть отмену');
 assert.equal(actionItems(data).find(a=>a.taskId===id)?.label,'Рассмотреть отмену');
 assert.equal(quickReviewItems(data,workQueue(data)).find(i=>i.task.id===id)?.kind,'cancel');
});

test('compact workspace keeps the latest return while task detail retains every result',async()=>{
 const {actionItems}=await import('../shared/actions.js');
 const {id}=await workflow.createTask(director,input(worker.id));
 await db.pool.query(`INSERT INTO task_submissions(id,task_id,round,result,author_id,state)
  VALUES(gen_random_uuid(),$1,1,'Первая сдача',$2,'returned'),
        (gen_random_uuid(),$1,2,'Повторная сдача',$2,'returned'),
        (gen_random_uuid(),$1,3,'Промежуточный результат',$2,'recorded')`,[id,worker.id]);
 const compact=await service.bootstrap(worker,false,true);
 assert.deepEqual(compact.submissions.filter(s=>s.task_id===id).map(s=>s.round),[2]);
 assert(actionItems(compact).some(item=>item.taskId===id&&item.kind==='rework'));
 assert.deepEqual((await service.detail(worker,id)).submissions.map(s=>s.round),[3,2,1]);
 assert.equal((await service.bootstrap(worker,true)).submissions.filter(s=>s.task_id===id).length,3);
});

test('closing with a saved result carries its text and attached files into the current submission',async()=>{
 const {id}=await workflow.createTask(worker,{...input(worker.id),title:'РЗМ* Подготовить расчёт'});
 const file=randomUUID();
 await db.pool.query('INSERT INTO task_result_files(id,task_id,owner_id,name,content) VALUES($1,$2,$3,$4,$5)',
  [file,id,worker.id,'Расчёт.txt',Buffer.from('Готово')]);
 await workflow.reviewTask(worker,id,'record','Сохранил расчёт',1,[file]);
 const previous=(await service.detail(worker,id)).submissions[0];
 await workflow.reviewTask(worker,id,'complete','',1,[],[],undefined,previous.id);
 const detail=await service.detail(worker,id);
 assert.equal(detail.task.status,'completed');
 assert.equal(detail.submissions[0].result,'Сохранил расчёт');
 assert.equal(detail.submissions[0].files?.[0].name,'Расчёт.txt');
 assert.notEqual(detail.submissions[0].files?.[0].id,file);
 assert.equal(detail.submissions[1].files?.[0].id,file);
});

test('assignee change takes effect after the current creator approves the exact request',async()=>{
 const {id}=await workflow.createTask(director,input(worker.id));
 await workflow.requestAssigneeChange(worker,id,head.id,1,'Передать продолжение работы по клиенту');
 assert.equal((await task(id)).assignee_id,worker.id);
 const proposal=(await service.detail(director,id)).assigneeChange!;
 assert.equal(proposal.personId,head.id);
 await assert.rejects(workflow.decideAssigneeChange(worker,id,proposal.revision,'approve'),/постановщик/);
 await workflow.decideAssigneeChange(director,id,proposal.revision,'approve');
 assert.equal((await task(id)).assignee_id,head.id);
 assert.equal((await service.detail(director,id)).assigneeChange,null);
});

test('import maps alternate headers and previews the same direct and reviewed deadlines as the card',async()=>{
 const transfer=await import('../server/task-import.js');
 const make=async(letter:string)=>(await workflow.createTask(director,{...input(worker.id),
  title:'Р'+letter+'М* Проверка переноса из таблицы',acceptanceRequired:letter!=='З'})).id;
 const direct=await make('З'),review=await make('П');
 const deadline=new Date(Date.now()+4*86400000).toISOString();
 const csv=Buffer.from('Отчёт\r\n№ задачи\tНовый крайний срок\tПричина переноса\r\n'+direct+'\t'+deadline+'\t\r\n'+review+'\t'+deadline+'\tЖдём подтверждение клиента');
 const rows=await transfer.readTaskSpreadsheet(csv,false);
 const preview=await transfer.previewTaskImport(worker,rows);
 assert.deepEqual(preview.map(p=>p.error),[undefined,undefined]);
 assert.deepEqual(preview.map(p=>p.deadlineRoute?.map(step=>step.userId)),[[],[director.id]]);
 const duplicate=await transfer.previewTaskImport(worker,[rows[0],{...rows[0],number:'#'+direct}]);
 assert(duplicate.every(p=>p.errors?.number));
 assert.equal((await task(direct)).deadline,null);
 const missing=(await transfer.previewTaskImport(worker,[{...rows[1],deadlineReason:''}]))[0];
 assert(missing.errors?.deadlineReason);
 const changes=rows.map((row,i)=>({row,version:preview[i].version,expectedRoute:preview[i].deadlineRoute?.map(s=>s.userId)}));
 const result=await transfer.applyTaskImport(worker,changes);
 assert.deepEqual(result.results.map(r=>r.error),[undefined,undefined]);
 assert.equal((await task(direct)).deadline,deadline);
 assert.equal((await task(review)).deadline,null);
 assert.equal((await service.detail(worker,review)).approvals.filter(a=>a.state==='pending'&&a.proposed_deadline===deadline).length,1);
 assert((await transfer.previewTaskImport(worker,[rows[1]]))[0].error);
 const report={recognized:[],unknown:[],reference:[]};
 const remapped=await transfer.readTaskSpreadsheet(Buffer.from('Заказ;Когда;Сумма\nРемонт;5.01.2027 9:05;2 100,50 ₽'),false,report,['title','deadline','price']);
 assert.equal(remapped[0].title,'Ремонт');
 assert.equal(remapped[0].price,'2 100,50');
 const own=await workflow.createTask(director,{...input(director.id),title:'РЗМ* Договор'});
 const mixed={...rows[0],number:own.id,title:'РЗМ* Новое название'};
 const conflict=await transfer.applyTaskImport(director,[{row:mixed,version:1,expectedRoute:['changed']}]);
 assert(conflict.results[0].error);
 assert.equal((await task(own.id)).title,'РЗМ* Договор');
 const applied=await transfer.applyTaskImport(director,[{row:mixed,version:1,expectedRoute:[]}]);
 assert.equal(applied.results[0].error,undefined);
 assert.equal((await task(own.id)).deadline,deadline);
 assert.equal((await task(own.id)).title,mixed.title);
});

test('import explains unknown columns and highlights all invalid cells before any writes',async()=>{
 const transfer=await import('../server/task-import.js');
 const columns={recognized:[] as string[],unknown:[] as string[],reference:[] as string[]};
 const [row]=await transfer.readTaskSpreadsheet(Buffer.from('Заголовок;Контрагент;Статус;Приоритет;Цена;Дедлайн;Исполнитель;Важная\nДоговор;Клиент;Готов;!!;xx;31.02.2027;anna;может'),false,columns);
 assert.deepEqual(columns.unknown,['Контрагент']);
 assert.deepEqual(columns.reference,['Статус']);
 assert.ok(columns.recognized.includes('Заголовок → Название'));
 const [preview]=await transfer.previewTaskImport(director,[row]);
 assert.deepEqual(Object.keys(preview.errors??{}).sort(),['deadline','important','price','priority']);
 assert.ok((await transfer.applyTaskImport(director,[{row}])).results[0].error);
});

test('price changes restart only an open acceptance and keep the previous result',async()=>{
 const {id}=await workflow.createTask(director,{...input(worker.id),title:'РПМ* Повторная проверка договора'});
 await plan(worker,id);
 await workflow.reviewTask(worker,id,'submit','Договор подготовлен',1,[],[admin.id]);
 await workflow.reviewTask(director,id,'accept','',2);
 const before=(await service.detail(worker,id)).approvals.find(a=>a.state==='pending')!;
 assert.equal(before.current_step,1);
 await workflow.editTaskPrice(director,id,2200,2,'Изменили состав работ');
 const approval=(await service.detail(worker,id)).approvals.find(a=>a.state==='pending')!;
 assert.equal(approval.current_step,0);
 assert.equal(approval.route[0].userId,director.id);
 assert.equal(approval.id,before.id);
 assert.ok(approval.action_revision!>before.action_revision!);
 assert.equal(approval.plan,before.plan);
 await assert.rejects(workflow.reviewTask(admin,id,'accept','',2));
 await workflow.reviewTask(director,id,'accept','',3);
 await workflow.reviewTask(admin,id,'accept','',3);
 assert.equal((await task(id)).status,'completed');
 await assert.rejects(workflow.editTaskPrice(director,id,5000,(await task(id)).version,'Повторная правка'));
});

test('selected commands plan and comment on explicit tasks, respecting task access and versions',async()=>{
 const {applyTaskBatch}=await import('../server/task-batch.js');
 const calendar=await import('../server/personal-calendar.js');
 const rows=await Promise.all([0,1].map(async()=>({id:(await workflow.createTask(worker,input(worker.id))).id,version:1})));
 const day=businessDay(new Date(Date.now()+86400000));
 const planned=await applyTaskBatch(worker,{tasks:rows,action:{type:'plan',plannedDay:day}});
 assert.deepEqual(planned.results.map(r=>r.state),['planned','planned']);
 for(const {id} of rows)assert.equal((await calendar.taskPersonalPlan(worker,await task(id)))?.plannedDay,day);
 const comments=await applyTaskBatch(worker,{tasks:rows,action:{type:'comment',reason:'Проверить поставку завтра'}});
 assert.deepEqual(comments.results.map(r=>r.state),['commented','commented']);
 const stale=await applyTaskBatch(worker,{tasks:[{id:rows[0].id,version:99}],action:{type:'plan',plannedDay:day}});
 assert.ok(stale.results[0].error);
});

test('import previews changes, honors task versions and creates each row only once',async()=>{
 const transfer=await import('../server/task-import.js');
 const csv='Номер;Название;Исполнитель;Описание;Цена\r\n;"Договор; уточнить";'+worker.id+';"Первая строка\nВторая строка";1250';
 const [row]=await transfer.readTaskSpreadsheet(Buffer.from(csv),false);
 const [preview]=await transfer.previewTaskImport(director,[row]);
 assert.equal(preview.change,'create');assert.equal(preview.error,undefined);
 const created=(await transfer.applyTaskImport(director,[{row}])).results[0];
 assert(created.id);
 assert.equal((await transfer.applyTaskImport(director,[{row}])).results[0].id,created.id);
 assert.equal((await task(created.id)).title,'Договор; уточнить');
 const change={...row,number:created.id,title:'Проверить изменённый договор'};
 const [update]=await transfer.previewTaskImport(director,[change]);
 assert.deepEqual(update.fields?.map(field=>field.label),['Название']);
 assert((await transfer.applyTaskImport(director,[{row:change,version:99}])).results[0].error);
 assert.equal((await transfer.applyTaskImport(director,[{row:change,version:update.version}])).results[0].id,created.id);
 assert.equal((await task(created.id)).title,change.title);
 const [extended]=await transfer.readTaskSpreadsheet(Buffer.from(
  'ID задачи;Заголовок;Приоритет;Критичность\r\n'+created.id+';'+change.title+';Высокий;Да'),false);
 const [next]=await transfer.previewTaskImport(director,[extended]);
 assert.deepEqual(next.fields?.map(field=>field.label),['Приоритет','Критичная']);
 assert.equal((await transfer.applyTaskImport(director,[{row:extended,version:next.version}])).results[0].id,created.id);
 const updated=await task(created.id);
 assert.equal(updated.priority,'high');
 assert.equal(updated.critical,true);
 const {taskSpreadsheetCsv}=await import('../shared/task-spreadsheet.js');
 const [exported]=await transfer.readTaskSpreadsheet(Buffer.from(taskSpreadsheetCsv([updated],[worker,director])),false);
 assert.deepEqual((await transfer.previewTaskImport(director,[exported]))[0].fields,[]);
 await assert.rejects(transfer.readTaskSpreadsheet(Buffer.from('ID;Название;Заголовок\n;Первая;Вторая'),false),/несколько столбцов/);
});

test('a task creator can assign an explicit letter code to an uncoded Bitrix task',async()=>{
 const values={...input(worker.id),title:'Связаться с клиентом'};
 const {id}=await workflow.createTask(director,values);
 await db.pool.query("INSERT INTO bitrix_task_snapshots(external_id,snapshot) VALUES (456321,'{}')");
 await db.pool.query("INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version) VALUES ($1,456321,'{}',1)",[id]);
 await workflow.editTask(director,id,{...values,codeOptions:{frequency:'repeat',route:'В',size:'Б'}},1,'Уточнён буквенный код');
 assert.equal((await task(id)).title,'ПВБ* Связаться с клиентом');
});

test('bulk actions report stale rows and apply valid task changes',async()=>{
 const {applyTaskBatch}=await import('../server/task-batch.js');
 const good=await workflow.createTask(worker,{...input(worker.id),title:'РЗМ* Закрыть расчёт'});
 const stale=await workflow.createTask(worker,input(worker.id));
 const {results}=await db.transaction(()=>applyTaskBatch(worker,{
  tasks:[{id:stale.id,version:99},{id:good.id,version:1}],action:{type:'complete',reason:''}
 }));
 assert(results[0].error);
 assert.equal(results[1].state,'completed');
 assert.equal((await task(stale.id)).status,'active');
});

test('a calendar reminder is private, appears when due and can be removed',async()=>{
 const reminders=await import('../server/calendar-reminders.js');
 const notifications=await import('../server/notifications.js');
 const due=new Date(Date.now()+60_000),id=randomUUID();
 await reminders.createCalendarReminder(worker,id,'Позвонить клиенту',due.toISOString());
 const month=businessDay(due).slice(0,7)+'-01';
 assert((await reminders.calendarReminders(worker,month)).some(item=>item.id===id));
 assert(!(await reminders.calendarReminders(director,month)).some(item=>item.id===id));
 assert(!(await notifications.taskNotifications(worker.id,[],db.pool)).some(item=>item.id===id));
 assert((await notifications.taskNotifications(worker.id,[],db.pool,{now:due})).some(item=>item.id===id));
 await assert.rejects(reminders.removeCalendarReminder(director,id),/не найдено/);
 await reminders.removeCalendarReminder(worker,id);
 assert(!(await reminders.calendarReminders(worker,month)).some(item=>item.id===id));
});

test('sales head joins a completion via settings, submit, open request or control without bypassing the creator',async()=>{
 const {setTaskReviewers,replaceCurrentReviewer}=await import('../server/task-reviewers.js');
 const {setApprovalWatch}=await import('../server/approval-hierarchy.js');
 const {reconcileLetterApprovals}=await import('../server/approval-updates.js');
 await db.pool.query('INSERT INTO approval_hierarchy(id,branch_manager_id,sales_head_id,creator_first) VALUES(1,$1,$2,true)',[lead.id,head.id]);
 try{
  for(const entry of ['settings','submit','request','append','liveSettings','watch','important','bitrix']){
   const direct=['settings','submit','request','important'].includes(entry);
   const {id}=await workflow.createTask(director,{...input(worker.id),title:(direct?'РЗМ* ':entry==='bitrix'?'РВМ* ':'РПМ* ')+entry,important:entry==='important'});
   await plan(worker,id);
   const pending=async()=>(await service.detail(worker,id)).approvals.find(a=>a.state==='pending')!;
   const configure=()=>setTaskReviewers(worker,id,{revision:0,deadline:[],completion:[head.id]});
   if(entry==='settings')await configure();
   if(entry==='settings'||entry==='submit'||entry==='important'){
    const preview=await service.previewCompletionApproval(worker,id,entry==='submit'?[head.id]:[]);
    assert.deepEqual(preview.route.map(s=>s.name),[director.name,head.name],entry);
   }
   if(entry==='request')await service.requestApproval(worker,id,{type:'completion',reason:'Подготовили расчёт',expectedVersion:1,
    plan:'Результат подготовлен',additionalReviewerId:head.id});
   else if(entry==='bitrix'){
    await db.pool.query("UPDATE tasks SET status='review',version=version+1 WHERE id=$1",[id]);
    const {recordBitrixReviewDecision}=await import('../server/bitrix-acceptance.js');
    const imported=await task(id);
    await db.transaction(tx=>recordBitrixReviewDecision(tx,{...imported,status:'active',version:1},imported));
   }else await workflow.reviewTask(worker,id,entry==='submit'?'complete':'submit','Подготовили расчёт',1,[],entry==='submit'?[head.id]:[]);
   const first=await pending();
   if(entry==='append')await replaceCurrentReviewer(worker,first.id,{action:'append',userId:head.id,reason:'Проверить дополнительно',revision:first.action_revision,step:0});
   if(entry==='liveSettings')await configure();
   if(entry==='watch')await setApprovalWatch(head,id,true);
   const current=await pending();
   assert.equal(current.id,first.id,entry);
   assert.deepEqual(current.route.map(s=>s.userId),[director.id,head.id],entry);
   await assert.rejects(workflow.reviewTask(head,id,'accept','',2),{status:403});
   if(entry==='bitrix')continue;
   await workflow.reviewTask(director,id,'accept','',2);
   assert.equal((await task(id)).status,'review',entry);
   await db.transaction(tx=>reconcileLetterApprovals(tx,{taskId:id,includeLegacy:true}));
   const last=await pending();
   assert.equal(last.current_step,1,entry);
   assert.deepEqual(last.route.map(s=>s.userId),[director.id,head.id],entry);
   await workflow.reviewTask(head,id,'accept','',2);
   assert.equal((await task(id)).status,'completed',entry);
  }
 }finally{await db.pool.query('DELETE FROM approval_hierarchy WHERE id=1');}
});

test('one sales head stage for their own assignment, no self-approval, explicit substitution stays intentional',async()=>{
 const {setTaskReviewers}=await import('../server/task-reviewers.js');
 for(const [author,expected] of [[head,head],[worker,head]] as const){
  const {id}=await workflow.createTask(author,{...input(worker.id),title:'РВМ* Проверить расчёт'});
  await plan(worker,id);
  await workflow.reviewTask(worker,id,'submit','Работа выполнена',1);
  const review=(await service.detail(worker,id)).approvals.find(a=>a.state==='pending')!;
  assert.deepEqual(review.route.map(s=>s.userId),[expected.id]);
 }
 const own=await workflow.createTask(director,{...input(head.id),title:'РВМ* Проверить отчёт руководителя'});
 await plan(head,own.id);
 await workflow.reviewTask(head,own.id,'submit','Работа выполнена',1);
 const byHead=(await service.detail(head,own.id)).approvals.find(a=>a.state==='pending')!;
 assert.deepEqual(byHead.route.map(s=>s.userId),[director.id]);
 const {id}=await workflow.createTask(director,{...input(worker.id),acceptanceRequired:true});
 await setTaskReviewers(director,id,{revision:0,deadline:[],completion:[],completionReviewerId:head.id});
 await plan(worker,id);
 await workflow.reviewTask(worker,id,'submit','Проверить сумму',1);
 const approval=(await service.detail(worker,id)).approvals.find(a=>a.state==='pending')!;
 assert.deepEqual(approval.route.map(s=>s.userId),[head.id]);
 assert.equal(approval.route[0].substituteFor,director.id);
});

test('upgrading an existing review restores the missing creator only once and invalidates stale decisions',async()=>{
 const {restorePendingCompletionCreators}=await import('../server/approval-updates.js');
 const {id}=await workflow.createTask(director,{...input(worker.id),title:'РВМ* Проверить объём'});
 await plan(worker,id);
 await workflow.reviewTask(worker,id,'submit','Расчёт объёма выполнен',1);
 const pending=async()=>(await service.detail(worker,id)).approvals.find(a=>a.state==='pending')!;
 const before=await pending();
 await db.pool.query('UPDATE approvals SET route=$2 WHERE id=$1',[before.id,JSON.stringify([before.route[1]])]);
 await db.transaction(restorePendingCompletionCreators);
 await db.transaction(restorePendingCompletionCreators);
 const fixed=await pending();
 assert.equal(fixed.id,before.id);
 assert.equal(fixed.action_revision,before.action_revision+1);
 assert.deepEqual(fixed.route.map(s=>s.userId),[director.id,head.id]);
 await assert.rejects(service.decide(head,fixed.id,{decision:'approve',comment:'',expectedStep:0,expectedRevision:before.action_revision}),{status:409});
 await workflow.reviewTask(director,id,'accept','',2);
 await db.transaction(restorePendingCompletionCreators);
 assert.equal((await pending()).current_step,1);
 await workflow.reviewTask(head,id,'return','Проверить объём ещё раз',2);
 assert.equal((await task(id)).status,'active');
 await workflow.reviewTask(worker,id,'submit','Исправлено по замечаниям',3);
 assert.deepEqual((await pending()).route.map(s=>s.userId),[director.id,head.id]);
});

test('adding oversight after the creator approved keeps their decision and other pending reviewers',async()=>{
 const {setApprovalWatch}=await import('../server/approval-hierarchy.js');
 await db.pool.query('INSERT INTO approval_hierarchy(id,branch_manager_id,sales_head_id,creator_first) VALUES(1,$1,$2,true)',[lead.id,head.id]);
 try{
  const {id}=await workflow.createTask(director,{...input(worker.id),title:'РПМ* Проверить договор'});
  await plan(worker,id);
  await workflow.reviewTask(worker,id,'submit','Договор подготовлен',1,[],[admin.id]);
  await workflow.reviewTask(director,id,'accept','',2);
  await setApprovalWatch(head,id,true);
  const review=(await service.detail(worker,id)).approvals.find(a=>a.state==='pending')!;
  assert.equal(review.current_step,1);
  assert.deepEqual(review.route.map(step=>step.userId),[director.id,head.id,admin.id]);
  await workflow.reviewTask(head,id,'accept','',2);
  assert.equal((await task(id)).status,'review');
  await workflow.reviewTask(admin,id,'accept','',2);
  assert.equal((await task(id)).status,'completed');
 }finally{await db.pool.query('DELETE FROM approval_hierarchy WHERE id=1');}
});

test('the executor confirms a fixed time in the bot without choosing a second day',async t=>{
 const original=(await db.pool.query('SELECT position FROM users WHERE id=$1',[worker.id])).rows[0].position;
 await db.pool.query('UPDATE users SET position=$2 WHERE id=$1',[worker.id,'Менеджер по продажам']);
 t.after(async()=>{await db.pool.query('UPDATE users SET position=$2 WHERE id=$1',[worker.id,original]);});
 const {saveFixedTime}=await import('../server/fixed-task-time.js');
 const bot=await import('../server/bot.js');
 const {id}=await workflow.createTask(director,input(worker.id));
 const day=businessDay(new Date(Date.now()+86400000));
 await saveFixedTime(director,id,{start:day+'T13:00:00+03:00',end:day+'T14:00:00+03:00',version:1,revision:0});
 const channel='fixed-assignment-confirmation';
 const card=await bot.botView(worker,channel,{op:'task',id});
 const confirm=card.buttons.flat().find(item=>item.text==='Подтвердить время');
 assert(confirm,card.text);
 assert(!card.buttons.flat().some(item=>/ознаком/i.test(item.text)));
 await bot.botClick(worker,channel,confirm.token);
 const detail=await service.detail(worker,id);
 assert.equal(detail.personalPlan?.plannedDay,day);
 assert.equal(detail.personalPlan?.needsAcceptance,false);
 assert.equal(detail.task.status,'active');
});

test('ordinary tasks due on the Moscow day they are assigned already have a day in the executor calendar',async()=>{
 const calendar=await import('../server/personal-calendar.js');
 const today=businessDay(new Date());
 const deadline=today+'T23:59:59.999+03:00';
 const {id}=await workflow.createTask(director,{...input(worker.id),title:'РЗМ* Подготовить расчёт сегодня',deadline});
 const detail=await service.detail(worker,id);
 assert.equal(detail.personalPlan?.plannedDay,today);
 assert.equal(detail.personalPlan?.needsAcceptance,false);
 assert.equal(detail.personalPlan?.acceptedAt,null);
 assert.equal((await service.bootstrap(worker)).workDays?.[id],today);
 assert((await calendar.personalPlanningQueues(worker)).today.some(item=>item.id===id));
 assert((await calendar.personalCalendar(worker,today.slice(0,7))).scheduled.some(item=>item.id===id));
 await workflow.reviewTask(worker,id,'complete','',1);
 assert.equal((await task(id)).status,'completed');

 const tomorrow=businessDay(new Date(Date.now()+86400000));
 const next=await workflow.createTask(director,{...input(worker.id),deadline:tomorrow+'T23:59:59+03:00'});
 assert.equal((await service.detail(worker,next.id)).personalPlan?.plannedDay,null);
});

test('the update fills missing same-day plans once and preserves a saved plan or deferral',async()=>{
 const today=businessDay(new Date());
 const deadline=today+'T23:59:59.999+03:00';
 const tomorrow=businessDay(new Date(Date.now()+86400000));
 const create=async()=>await workflow.createTask(director,{...input(worker.id),deadline:tomorrow+'T23:59:59+03:00'});
 const missing=await create(),planned=await create(),deferred=await create();
 await db.pool.query('UPDATE tasks SET deadline=$2,original_deadline=$2 WHERE id=ANY($1)',[
  [missing.id,planned.id,deferred.id],deadline,
 ]);
 await db.pool.query('UPDATE personal_task_plans SET planned_at=$2 WHERE task_id=$1',[planned.id,today+'T00:00:00+03:00']);
 await db.pool.query("UPDATE personal_task_plans SET plan_reason='Ждём ответ клиента',review_on=$2 WHERE task_id=$1",[deferred.id,today]);
 const before=(await service.detail(worker,planned.id)).personalPlan;
 const migration=await readFile(new URL('../server/migrations/101_same_day_task_plans.sql',import.meta.url),'utf8');
 await db.pool.query(migration);
 await db.pool.query(migration);
 const view=await service.detail(worker,missing.id);
 assert.equal(view.personalPlan?.plannedDay,today);
 assert.equal(view.personalPlan?.needsAcceptance,false);
 assert.equal(view.events.filter(e=>e.kind==='personal_plan_changed').length,1);
 const preserved=(await service.detail(worker,planned.id)).personalPlan;
 assert.equal(preserved?.plannedDay,before?.plannedDay);
 assert.equal(preserved?.revision,before?.revision);
 assert.equal((await service.detail(worker,deferred.id)).personalPlan?.planReason,'Ждём ответ клиента');
});
