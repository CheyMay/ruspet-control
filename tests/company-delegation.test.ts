import {before,after,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import type {Server} from 'node:http';
import type {User,Task} from '../shared/types.js';
import {businessDay} from '../shared/queues.js';
import type {BitrixRequest} from '../server/bitrix-rest.js';
const name='ruspet_delegation_'+randomBytes(5).toString('hex'),okbName=name+'_okb';
const saved={demo:process.env.DEMO_AUTH,okb:process.env.OKB_DATABASE_URL};
let adminConnection:pg.Client,server:Server,base:string;const cookies=new Map<string,string>();
let db:typeof import('../server/db.js'),workflow:typeof import('../server/workflow.js'),okb:typeof import('../server/okb.js'),companies:typeof import('../server/company-responsibility.js'),reviews:typeof import('../server/delegation-review.js');
let people:User[],admin:User,director:User,lead:User,anna:User,ivan:User;
const person=(id:string)=>people.find(p=>p.id===id)!;
const input=(assigneeId:string,companyId?:string)=>({title:'ТЕСТ* Поручение по компании',description:'Тестовая проверка результата',price:12000,assigneeId,deadline:null,plannedStart:null,plannedEnd:null,important:false,customerRisk:false,parentId:null,companyId});
const row=async(id:string)=>(await db.pool.query<Task>('SELECT * FROM tasks WHERE id=$1',[id])).rows[0];
async function source(companyId?:string){return (await workflow.createTask(director,input(lead.id,companyId))).id;}
async function submit(id:string,actor:User){
 const task=await row(id),calendar=await import('../server/personal-calendar.js');
 const plan=await calendar.taskPersonalPlan(actor,task);
 if(plan?.needsAcceptance)await calendar.saveTaskPlan(actor,id,{accept:true,plannedDay:businessDay(new Date()),epoch:plan.epoch,revision:plan.revision});
 return workflow.reviewTask(actor,id,'submit','Проверка выполнена, результат приложен',task.version);
}
async function accept(id:string){return workflow.reviewTask(lead,id,'accept','',(await row(id)).version);}
async function company(managerId:string|null=anna.id){return okb.saveCompany(director,{name:'Вымышленная компания',taxId:null,status:'active',contact:'',notes:'',managerId});}
async function request(actor:User,path:string,body?:unknown,method=body?'POST':'GET'){
 const result=await fetch(base+'/api'+path,{method,headers:{'content-type':'application/json',Cookie:cookies.get(actor.id)||''},body:body===undefined?undefined:JSON.stringify(body)});
 return {status:result.status,data:await result.json() as any};
}
before(async()=>{
 const current=process.env.DATABASE_URL||JSON.parse(await readFile('.local/connection.json','utf8')).url;
 adminConnection=new pg.Client({connectionString:current});await adminConnection.connect();
 await adminConnection.query('CREATE DATABASE '+name);await adminConnection.query('CREATE DATABASE '+okbName);
 const url=new URL(current);url.pathname='/'+name;process.env.DATABASE_URL=url.toString();url.pathname='/'+okbName;process.env.OKB_DATABASE_URL=url.toString();process.env.DEMO_AUTH='true';
 db=await import('../server/db.js');await (await import('../scripts/migrate.js')).migrate();
 const seed=await import('../scripts/seed.js');await seed.seed();people=seed.demoUsers;
 admin=person('admin');director=person('director');lead=person('lead-msk');anna=person('anna');ivan=person('ivan');
 workflow=await import('../server/workflow.js');okb=await import('../server/okb.js');await okb.migrateOkb();await okb.migrateOkb();
 companies=await import('../server/company-responsibility.js');reviews=await import('../server/delegation-review.js');
 await db.pool.query("UPDATE bitrix_rest_gate SET portal='fixture.bitrix24.ru' WHERE id=1");
 await db.pool.query("INSERT INTO bitrix_user_links(user_id,external_id) VALUES('anna',202),('ivan',203)");
 server=(await import('../server/app.js')).createApp().listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base='http://127.0.0.1:'+(server.address() as {port:number}).port;
 for(const actor of people){const login=await fetch(base+'/api/demo/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({userId:actor.id})});assert.equal(login.status,200);cookies.set(actor.id,login.headers.get('set-cookie')!.split(';')[0]);}
});
after(async()=>{
 if(server)await new Promise<void>(r=>server.close(()=>r()));await okb?.closeOkb();await db?.pool.end();
 for(const [key,value] of Object.entries({DEMO_AUTH:saved.demo,OKB_DATABASE_URL:saved.okb}))if(value===undefined)delete process.env[key];else process.env[key]=value;
 if(adminConnection){await adminConnection.query('DROP DATABASE IF EXISTS '+name);await adminConnection.query('DROP DATABASE IF EXISTS '+okbName);await adminConnection.end();}
});

test('company manager drives delegation through shared API; a changed recommendation cannot be confirmed',async()=>{
 const c=await company(),id=await source(c.id);
 const targets=await request(lead,'/tasks/'+id+'/delegation-targets');assert.equal(targets.status,200);
 assert.equal(targets.data.responsibility.managerId,anna.id);assert.equal(targets.data.responsibility.source,'okb');
 assert.equal((await request(anna,'/okb/companies/'+c.id+'/responsibility')).status,403);
 assert.equal((await request(director,'/okb/companies/'+c.id+'/responsibility')).data.manager.id,anna.id);
 await okb.saveCompany(director,{name:c.name,taxId:null,status:c.status,contact:'',notes:'',managerId:ivan.id,version:c.version},c.id);
 assert.equal((await request(lead,'/tasks/'+id+'/delegate',{expectedVersion:1,responsibilityToken:targets.data.responsibility.token})).status,409);
 const next=(await workflow.delegationTargets(lead,id)).responsibility;
 const made=await request(lead,'/tasks/'+id+'/delegate',{expectedVersion:1,responsibilityToken:next.token});assert.equal(made.status,201);
 assert.equal((await row(made.data.id)).assignee_id,ivan.id);assert.equal(Number((await row(id)).price),12000);
 const c2=await company(person('olga').id),id2=await source(c2.id);
 assert.equal((await workflow.delegationTargets(lead,id2)).responsibility.managerId,null);
 assert.equal((await request(lead,'/tasks/'+id2+'/delegate',{expectedVersion:1})).status,422);
 assert.equal((await request(lead,'/tasks/'+id2+'/delegate',{expectedVersion:1,assigneeId:'olga'})).status,403);
 assert.equal((await request(lead,'/tasks/'+id2+'/delegate',{expectedVersion:1,assigneeId:anna.id})).status,201);
 assert.equal((await request(director,'/tasks/'+id2+'/delegate',{expectedVersion:1})).status,403);
});

test('a delegated task inherits its business fields and links with fresh execution state',async()=>{
 const client=await company(),parentId=await source();
 const fromNow=(hours:number)=>new Date(Date.now()+hours*3600000).toISOString();
 const sharedEpic=(await (await import('../server/task-groups.js')).createTaskGroup(admin,'Тестовый общий эпик',true)).id;
 const original=(await workflow.createTask(director,{...input(lead.id,client.id),parentId,companyEpicId:sharedEpic,
  deadline:fromNow(48),plannedStart:fromNow(24),plannedEnd:fromNow(25),priority:'high',critical:true,
  important:true,customerRisk:true,resultRequired:false,customFields:[{label:'Тестовый заказ',value:'123'}]})).id;
 const before=await row(original);
 const earlier=new Date(businessDay(before.created_at)+'T23:59:59.999+03:00').toISOString();
 const short=await row((await workflow.delegateTask(lead,original,{assigneeId:ivan.id,expectedVersion:before.version,deadline:earlier})).id);
 assert.equal(short.deadline,earlier);assert.equal(short.planned_start,null);assert.equal(short.planned_end,null);
 assert.equal((await row(original)).planned_end,before.planned_end);
 assert.equal((await (await import('../server/service.js')).detail(ivan,short.id)).personalPlan?.plannedDay,businessDay(earlier));
 const created=await workflow.delegateTask(lead,original,{assigneeId:anna.id,expectedVersion:before.version});
 const delegated=await row(created.id);
 for(const field of ['title','description','branch_id','price','deadline','planned_start','planned_end','priority','critical',
  'important','customer_risk','result_required','custom_fields','company_id','parent_id'] as const){
  assert.deepEqual(delegated[field],before[field],field);
 }
 assert.equal(delegated.assignee_id,anna.id);assert.equal(delegated.creator_id,lead.id);
 assert.equal(delegated.delegated_from_id,original);assert.equal(delegated.transfer_count,0);
 assert.equal((await db.pool.query('SELECT epic_id FROM company_task_epic_items WHERE task_id=$1',[delegated.id])).rows[0].epic_id,sharedEpic);
 const {measureTasks}=await import('../shared/process-metrics.js');
 assert.equal(measureTasks([before,delegated],{metric:'price',filters:[],operator:'>=',threshold:0},new Date()).value,12000);
 const imported=await source();
 await db.pool.query('UPDATE tasks SET price=NULL WHERE id=$1',[imported]);
 const withoutPrice=await workflow.delegateTask(lead,imported,{assigneeId:anna.id,expectedVersion:1});
 assert.equal((await row(withoutPrice.id)).price,null);
});

test('the delegated assignee can choose a bounded deadline and extend the source with a notice',async()=>{
 const inDays=(days:number)=>new Date(Date.now()+days*86400000).toISOString();
 const original=(await workflow.createTask(director,{...input(lead.id),deadline:inDays(3)})).id;
 const before=await row(original);
 const child=await workflow.delegateTask(lead,original,{assigneeId:anna.id,chooseDeadline:true,expectedVersion:before.version});
 const calendar=await import('../server/personal-calendar.js');
 const plan=(await calendar.taskPersonalPlan(anna,await row(child.id)))!;
 assert.equal(plan.needsAcceptance,true);
 assert.equal(plan.delegatedDeadlineBase,before.deadline);
 const chosen=inDays(11);
 const choice={epoch:plan.epoch,revision:plan.revision,accept:true,plannedDay:businessDay(inDays(1)),delegatedDeadline:chosen};
 await assert.rejects(calendar.saveTaskPlan(anna,child.id,choice),/Укажите причину/);
 await assert.rejects(calendar.saveTaskPlan(anna,child.id,{...choice,delegatedDeadline:inDays(36),delegatedDeadlineReason:'Причина'}),/не больше чем на месяц/);
 assert.equal((await row(original)).deadline,before.deadline);
 const saved=await calendar.saveTaskPlan(anna,child.id,{...choice,delegatedDeadlineReason:'Клиент подтвердил дату'});
 assert.equal(saved.needsAcceptance,false);
 assert.equal((await row(original)).deadline,chosen);
 assert.equal((await row(child.id)).deadline,chosen);
 const {rowCount}=await db.pool.query("SELECT 1 FROM outbox WHERE task_id=$1 AND recipient_id=$2 AND body LIKE '%Клиент подтвердил дату%'",[original,director.id]);
 assert.equal(rowCount,1);
});

test('imports and current client work supply a manager and allow explicit client selection',async()=>{
 const imported=await okb.saveCompany(director,{name:'Импорт Тест-ОКБ',taxId:null,status:'active',contact:'',notes:''});
 await okb.okbPool().query("UPDATE companies SET xlsx_source=$2 WHERE id=$1",[imported.id,JSON.stringify({manager:anna.name.split(' ').reverse().join(' ').toUpperCase()})]);
 const id=await source(),path='/tasks/'+id;
 assert.deepEqual((await request(lead,path+'/delegation-clients?q='+encodeURIComponent('Импорт Тест'))).data,[{id:imported.id,name:imported.name}]);
 const targets=await request(lead,path+'/delegation-targets?companyId='+imported.id);
 assert.equal(targets.data.responsibility.source,'excel');
 assert.equal(targets.data.responsibility.managerId,anna.id);
 const made=await request(lead,path+'/delegate',{expectedVersion:1,companyId:imported.id,responsibilityToken:targets.data.responsibility.token});
 assert.equal(made.status,201);assert.equal((await row(made.data.id)).company_id,imported.id);
 assert.equal((await row(made.data.id)).assignee_id,anna.id);

 const working=await okb.saveCompany(director,{name:'Клиент Тест-Текущая работа',taxId:null,status:'active',contact:'',notes:''});
 await workflow.createTask(director,input(ivan.id,working.id));
 const local=await source();
 await db.pool.query("UPDATE tasks SET source_fields=$2 WHERE id=$1",[local,JSON.stringify({'Компания':working.name.toUpperCase()})]);
 const hint=(await workflow.delegationTargets(lead,local)).responsibility;
 assert.equal(hint.companyId,working.id);assert.equal(hint.managerId,ivan.id);assert.equal(hint.source,'tasks');
 await workflow.createTask(director,input(anna.id,working.id));
 assert.match((await workflow.delegationTargets(lead,local)).responsibility.reason!,/несколько менеджеров/);
 await assert.rejects(()=>workflow.delegateTask(lead,local,{expectedVersion:1,responsibilityToken:hint.token!}),/Ответственный компании изменился/);
 const autoSource=await source();
 await db.pool.query('UPDATE tasks SET source_fields=$2 WHERE id=$1',[autoSource,JSON.stringify({'Компания':imported.name})]);
 const auto=await workflow.delegateTask(lead,autoSource,{expectedVersion:1});
 assert.equal((await row(auto.id)).assignee_id,anna.id);
 assert.equal((await row(auto.id)).company_id,null);
});

test('CRM snapshots preserve all fields, map external managers, keep business status and support dry-run and repeat sync',async()=>{
 const item={externalId:'7101',name:'Фиктивный клиент CRM',externalManagerId:'202',raw:{ID:'7101',TITLE:'Фиктивный клиент CRM',ASSIGNED_BY_ID:'202',UF_SPECIAL:{code:'fixture'}}};
 const batch={portal:'fixture.bitrix24.ru',companies:[item]};
 assert.equal((await request(lead,'/integrations/v1/companies/batch',batch)).status,403);
 assert.equal((await request(director,'/integrations/v1/companies/batch',batch)).status,403);
 assert.equal((await request(admin,'/integrations/v1/companies/batch',{...batch,portal:'other.bitrix24.ru'})).status,409);
 const dry=await request(admin,'/integrations/v1/companies/batch',batch);assert.equal(dry.status,200);assert.equal(dry.data.dryRun,true);
 assert.equal((await okb.okbPool().query('SELECT count(*)::int n FROM companies WHERE bitrix_id=7101')).rows[0].n,0);
 const applied=await request(admin,'/integrations/v1/companies/batch',{...batch,dryRun:false});assert.equal(applied.status,200);
 const id=applied.data.companies[0].companyId,c=await okb.getCompany(director,id);
 assert.equal(c.status,'unclassified');assert.equal(c.manager_id,anna.id);assert.deepEqual(c.bitrix_snapshot,item.raw);
 await companies.syncCompanySnapshots(admin,{...batch,dryRun:false});assert.equal((await okb.getCompany(director,id)).version,c.version);
 const savedCompany=await okb.saveCompany(director,{name:c.name,taxId:null,status:'active',contact:'Сохранить контакт',notes:'Сохранить заметку',version:c.version},id);
 assert.equal(savedCompany.manager_id,anna.id);assert.equal(savedCompany.manager_source,'bitrix');
 const changed={...item,externalManagerId:'203',raw:{...item.raw,ASSIGNED_BY_ID:'203'}};
 await companies.syncCompanySnapshots(admin,{...batch,dryRun:false,companies:[changed]});const updated=await okb.getCompany(director,id);
 assert.equal(updated.manager_id,ivan.id);assert.equal(updated.status,'active');assert.equal(updated.contact,savedCompany.contact);assert.equal(updated.notes,savedCompany.notes);
 assert.equal(updated.version,savedCompany.version+1);
 const sourceId=await source(id);assert.equal((await workflow.delegationTargets(lead,sourceId)).responsibility.managerId,ivan.id);
 await okb.saveCompany(director,{name:updated.name,taxId:null,status:updated.status,contact:updated.contact,notes:updated.notes,version:updated.version,managerId:null},id);
 assert.match((await workflow.delegationTargets(lead,sourceId)).responsibility.reason!,/не указан/);
 assert.equal((await request(admin,'/integrations/v1/companies/batch',{...batch,companies:[{...item,externalManagerId:'203'}]})).status,400);
 await companies.syncCompanySnapshots(admin,{...batch,dryRun:false,companies:[{...item,externalManagerId:'9999',raw:{...item.raw,ASSIGNED_BY_ID:'9999'}}]});
 assert.match((await workflow.delegationTargets(lead,sourceId)).responsibility.reason!,/не сопоставлен/);
 assert.equal((await request(admin,'/integrations/v1/companies/batch',{...batch,companies:[item,item]})).status,400);
 assert.equal((await okb.okbPool().query('SELECT count(*)::int n FROM companies WHERE bitrix_id=7101')).rows[0].n,1);
});

test('task CRM company references resolve without exposing the registry; contacts and ambiguous companies are not guessed',async()=>{
 const id=await source(),c=await company();await okb.okbPool().query("UPDATE companies SET bitrix_portal='fixture.bitrix24.ru',bitrix_id=7201 WHERE id=$1",[c.id]);
 await db.pool.query("INSERT INTO bitrix_task_snapshots(external_id,snapshot,raw) VALUES(7301,'{}',$1)",[JSON.stringify({ufCrmTask:['CO_7201','C_888']})]);
 await db.pool.query("INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version) VALUES($1,7301,'{}',1)",[id]);
 assert.equal((await workflow.delegationTargets(lead,id)).responsibility.managerId,anna.id);
 const autoCopy=await workflow.delegateTask(lead,id,{expectedVersion:1});assert.equal((await row(autoCopy.id)).company_id,c.id);
 await db.pool.query("UPDATE bitrix_task_snapshots SET raw=$1 WHERE external_id=7301",[JSON.stringify({UF_CRM_TASK:['CO_7201','CO_7202']})]);
 assert.match((await workflow.delegationTargets(lead,id)).responsibility.reason!,/несколько компаний/);
 await db.pool.query("UPDATE bitrix_task_snapshots SET raw=$1 WHERE external_id=7301",[JSON.stringify({UF_CRM_TASK:['C_7201']})]);
 assert.equal((await workflow.delegationTargets(lead,id)).responsibility.managerId,null);
});

test('CRM pagination uses documented fields and stable IDs, rejects malformed pages',async()=>{
 const request:BitrixRequest=async<T>(method:Parameters<BitrixRequest>[0],params:object)=>{assert.equal(method,'crm.company.list');assert.deepEqual(params,{order:{ID:'ASC'},filter:{'>ID':'7'},select:['*','UF_*'],start:-1});return [{ID:'8',TITLE:'Фикстура',ASSIGNED_BY_ID:'202',UF_EXTRA:'value'}] as T;};
 const result=await companies.fetchBitrixCompanies(request,'7');assert.equal(result.cursor,'8');assert.equal(result.complete,true);assert.equal(result.companies[0].externalManagerId,'202');assert.equal(result.companies[0].raw.UF_EXTRA,'value');
 await assert.rejects(()=>companies.fetchBitrixCompanies((async()=>[{ID:'7',TITLE:'Фикстура'}]) as BitrixRequest,'7'),/порядок/);
});

test('the source closes once after every delegated task is accepted, with the accepted results recorded',async()=>{
 const id=await source();const a=await workflow.delegateTask(lead,id,{assigneeId:anna.id,expectedVersion:1}),b=await workflow.delegateTask(lead,id,{assigneeId:ivan.id,expectedVersion:1});
 await assert.rejects(()=>submit(id,lead),/всех делегированных/);
 await submit(a.id,anna);assert.equal((await row(id)).status,'active');await accept(a.id);assert.equal((await row(id)).status,'active');
 await submit(b.id,ivan);assert.equal((await row(id)).status,'active');
 await workflow.reviewTask(lead,b.id,'return','Уточните результат',(await row(b.id)).version);
 assert.equal((await row(id)).status,'active');await submit(b.id,ivan);await accept(b.id);
 const closed=await row(id);assert.equal(closed.status,'completed');assert(closed.completed_at);
 assert.equal(closed.version,2);assert.equal(Number(closed.price),12000);assert.equal(closed.assignee_id,lead.id);
 const submission=(await db.pool.query('SELECT * FROM task_submissions WHERE task_id=$1',[id])).rows[0];
 assert.equal(submission.automatic,true);assert.equal(submission.state,'accepted');assert(submission.decided_at);
 assert.deepEqual(submission.based_on_tasks.sort(),[a.id,b.id].sort());assert.match(submission.result,/Проверка выполнена/);
 assert.equal((await db.pool.query('SELECT count(*)::int n FROM outbox WHERE task_id=$1 AND recipient_id=$2',[id,director.id])).rows[0].n,1);
 await db.transaction(client=>reviews.delegatedTaskAccepted(client,b.id));assert.equal(await reviews.runDelegationReviews(),0);
 assert.equal((await db.pool.query('SELECT count(*)::int n FROM task_submissions WHERE task_id=$1',[id])).rows[0].n,1);
 assert.equal((await db.pool.query("SELECT count(*)::int n FROM task_events WHERE task_id=$1 AND kind='task_completed'",[id])).rows[0].n,1);
});

test('concurrent acceptances close the source once and ordinary parent links do not close it',async()=>{
 const id=await source(),a=await workflow.delegateTask(lead,id,{assigneeId:anna.id,expectedVersion:1}),b=await workflow.delegateTask(lead,id,{assigneeId:ivan.id,expectedVersion:1});
 await submit(a.id,anna);await submit(b.id,ivan);await Promise.all([accept(a.id),accept(b.id)]);
 assert.equal((await row(id)).status,'completed');assert.equal((await db.pool.query('SELECT count(*)::int n FROM delegation_auto_reviews WHERE source_id=$1',[id])).rows[0].n,1);
 const plainParent=await source(),plain=await workflow.createTask(lead,{...input(anna.id),parentId:plainParent});await submit(plain.id,anna);await accept(plain.id);assert.equal((await row(plainParent)).status,'active');
});

test('an active source approval defers automatic completion until it is resolved',async()=>{
 const id=await source(),child=await workflow.delegateTask(lead,id,{assigneeId:anna.id,expectedVersion:1});
 const approval=randomUUID();await db.pool.query("INSERT INTO approvals(id,task_id,requester_id,type,reason,plan,task_version,state,route,route_version) SELECT $1,$2,$3,'completion','Фикстура согласования','Проверить результат',1,'pending',$4,max(version) FROM rule_versions",[approval,id,lead.id,JSON.stringify([{userId:director.id,label:'Директор'}])]);
 await submit(child.id,anna);await accept(child.id);assert.equal((await row(id)).status,'active');assert.equal(await reviews.runDelegationReviews(),0);
 // Fixture resolves the source route without making an unrelated external call.
 await db.pool.query("UPDATE approvals SET state='rejected' WHERE task_id=$1 AND state='pending'",[id]);assert(approval);
 assert.equal(await reviews.runDelegationReviews(),1);assert.equal((await row(id)).status,'completed');
 assert.equal(await reviews.runDelegationReviews(),0);assert.equal((await row(id)).version,2);
});

test('all accepted delegations submit the source to its own additional review exactly once',async()=>{
 const id=await source(),child=await workflow.delegateTask(lead,id,{assigneeId:anna.id,expectedVersion:1});
 await db.pool.query('INSERT INTO login_accounts(username,user_id,password_hash) VALUES($1,$2,$3)',[admin.id,admin.id,'unused test hash']);
 assert.equal((await request(director,'/tasks/'+id+'/reviewers',{revision:0,deadline:[],completion:[admin.id]},'PUT')).status,200);
 await submit(child.id,anna);await accept(child.id);
 assert.equal(await reviews.runDelegationReviews(),0);
 assert.equal((await row(id)).status,'review');
 const service=await import('../server/service.js');
 const detail=await service.detail(director,id);
 assert.deepEqual(detail.submissions[0].based_on_tasks,[child.id]);
 const approval=detail.approvals.find(item=>item.state==='pending')!;
 assert.deepEqual(approval.route.map(step=>step.userId),[director.id,admin.id]);
 await service.decide(director,approval.id,{decision:'approve',comment:'',expectedStep:0});
 assert.equal((await row(id)).status,'review');
 await service.decide(admin,approval.id,{decision:'approve',comment:'',expectedStep:1});
 assert.equal((await row(id)).status,'completed');
});

test('undo of a contributing acceptance reopens the source and preserves history',async()=>{
 const id=await source(),child=await workflow.delegateTask(lead,id,{assigneeId:anna.id,expectedVersion:1});await submit(child.id,anna);await accept(child.id);
 const undo=await import('../server/undo.js'),action=await undo.lastUndo(lead,child.id);assert(action);await undo.undoLastAction(lead,action.id);
 assert.equal((await row(child.id)).status,'review');assert.equal((await row(id)).status,'active');
 const entries=(await db.pool.query('SELECT * FROM task_submissions WHERE task_id=$1',[id])).rows;assert.equal(entries.length,1);assert(entries[0].withdrawn_at);
 assert((await db.pool.query('SELECT reverted_at FROM delegation_auto_reviews WHERE source_id=$1',[id])).rows[0].reverted_at);
 await accept(child.id);assert.equal((await row(id)).status,'completed');
});

test('undo refuses to revert a source after later activity or external publication, leaving both tasks consistent',async()=>{
 const undo=await import('../server/undo.js');
 for(const mode of ['activity','published']){
  const id=await source(),child=await workflow.delegateTask(lead,id,{assigneeId:anna.id,expectedVersion:1});await submit(child.id,anna);await accept(child.id);
  const action=await undo.lastUndo(lead,child.id);assert(action);
  if(mode==='activity')await (await import('../server/service.js')).addComment(director,id,'Проверяем принятый результат');
  else await db.pool.query("UPDATE task_sync_queue SET attempts=1,state='sent' WHERE task_id=$1 AND task_version=2",[id]);
  await assert.rejects(()=>undo.undoLastAction(lead,action.id),/Основная задача|Основная|основной/);
  assert.equal((await row(child.id)).status,'completed');assert.equal((await row(id)).status,'completed');
 }
});

test('undo handles an earlier accepted contributor and deferred completion',async()=>{
 const id=await source(),a=await workflow.delegateTask(lead,id,{assigneeId:anna.id,expectedVersion:1}),b=await workflow.delegateTask(lead,id,{assigneeId:ivan.id,expectedVersion:1});
 await submit(a.id,anna);await submit(b.id,ivan);await accept(a.id);
 const undo=await import('../server/undo.js'),action=await undo.lastUndo(lead,a.id);assert(action);
 const version=(await row(b.id)).version;
 await assert.rejects(()=>workflow.reviewTask(director,b.id,'accept','',version),/постановщик/);
 await accept(b.id);assert.equal((await row(id)).status,'completed');
 await undo.undoLastAction(lead,action.id);assert.equal((await row(a.id)).status,'review');assert.equal((await row(b.id)).status,'completed');assert.equal((await row(id)).status,'active');
 // A pending route makes the next acceptance produce its automatic effect later.
 await db.pool.query("INSERT INTO approvals(id,task_id,requester_id,type,reason,plan,task_version,state,route,route_version) SELECT $1,$2,$3,'completion','Фикстура','Проверить',3,'pending',$4,max(version) FROM rule_versions",[randomUUID(),id,lead.id,JSON.stringify([{userId:director.id,label:'Директор'}])]);
 await accept(a.id);const deferred=await undo.lastUndo(lead,a.id);assert(deferred);assert.equal((await row(id)).status,'active');
 await db.pool.query("UPDATE approvals SET state='rejected' WHERE task_id=$1 AND state='pending'",[id]);await reviews.runDelegationReviews();assert.equal((await row(id)).status,'completed');
 await undo.undoLastAction(lead,deferred.id);assert.equal((await row(id)).status,'active');assert.equal((await row(a.id)).status,'review');
});

test('undo of a leaf acceptance withdraws the automatically submitted middle review',async()=>{
 const top=await workflow.createTask(director,input(director.id));
 const middle=await workflow.delegateTask(director,top.id,{assigneeId:lead.id,expectedVersion:1});
 const leaf=await workflow.delegateTask(lead,middle.id,{assigneeId:anna.id,expectedVersion:1});
 await submit(leaf.id,anna);await accept(leaf.id);
 assert.equal((await row(middle.id)).status,'review');assert.equal((await row(top.id)).status,'active');
 const undo=await import('../server/undo.js'),action=await undo.lastUndo(lead,leaf.id);assert(action);
 await undo.undoLastAction(lead,action.id);
 assert.equal((await row(leaf.id)).status,'review');assert.equal((await row(middle.id)).status,'active');assert.equal((await row(top.id)).status,'active');
 assert.equal((await db.pool.query("SELECT id FROM approvals WHERE task_id=$1 AND state='pending'",[middle.id])).rowCount,0);
 assert.equal((await db.pool.query('SELECT id FROM delegation_auto_reviews WHERE source_id=$1 AND reverted_at IS NOT NULL',[middle.id])).rowCount,1);
});

test('Telegram previews the company manager, keeps manual fallback and makes confirmation idempotent',async()=>{
 const c=await company(),id=await source(c.id),bot=await import('../server/bot.js'),channel='fixture-company-delegation';
 const preview=await bot.botView(lead,channel,{op:'delegate_list',id});assert.match(preview.text,/Менеджер клиента/);assert.match(preview.text,new RegExp(anna.name));
 const manual=await bot.botClick(lead,channel,preview.buttons.flat().find(b=>b.text==='Другой сотрудник')!.token);assert(manual.buttons.flat().some(b=>b.text===ivan.name));
 const fresh=await bot.botView(lead,channel,{op:'delegate_list',id});
 const confirm=fresh.buttons.flat().find(b=>b.text==='Создать поручение')!.token;
 const result=await bot.botClick(lead,channel,confirm);assert.deepEqual(await bot.botClick(lead,channel,confirm),result);
 const copies=(await db.pool.query('SELECT * FROM tasks WHERE delegated_from_id=$1',[id])).rows;assert.equal(copies.length,1);assert.equal(copies[0].assignee_id,anna.id);
 const id2=await source(c.id),stale=await bot.botView(lead,channel,{op:'delegate_list',id:id2});
 const updated=await okb.getCompany(director,c.id);await okb.saveCompany(director,{name:c.name,taxId:null,status:'active',contact:'',notes:'',version:updated.version,managerId:ivan.id},c.id);
 await assert.rejects(()=>bot.botClick(lead,channel,stale.buttons.flat().find(b=>b.text==='Создать поручение')!.token),/Ответственный компании изменился/);
});

test('Telegram finds the company and voice delegation suggests its manager before confirmation',async()=>{
 const bot=await import('../server/bot.js'),channel='fixture-delegation-voice';
 const c=await okb.saveCompany(director,{name:'Клиент голосового теста',taxId:null,status:'active',contact:'',notes:'',managerId:anna.id});
 const unlinked=await source();
 const list=await bot.botView(lead,channel,{op:'delegate_list',id:unlinked});
 const find=(screen:typeof list,label:string)=>screen.buttons.flat().find(b=>b.text===label)!.token;
 await bot.botClick(lead,channel,find(list,'Найти клиента в ОКБ'));
 const results=await bot.botVoiceDraft(lead,channel,'голосового теста','client-search');
 const selected=await bot.botClick(lead,channel,find(results,c.name));assert.match(selected.text,new RegExp(anna.name));
 await bot.botClick(lead,channel,find(selected,'Создать поручение'));
 assert.equal((await db.pool.query('SELECT company_id FROM tasks WHERE delegated_from_id=$1',[unlinked])).rows[0].company_id,c.id);

 const linked=await source(c.id);await bot.botView(lead,channel,{op:'task',id:linked});
 const voice=await bot.botVoiceDraft(lead,channel,'Делегируй эту задачу менеджеру клиента','delegate-voice');
 assert.match(voice.text,new RegExp(anna.name));assert.match(voice.text,new RegExp(c.name));
 const confirm=voice.buttons.flat().find(b=>b.text==='Подтвердить и отправить');assert(confirm);
 await bot.botClick(lead,channel,confirm.token);
 assert.equal((await db.pool.query('SELECT assignee_id FROM tasks WHERE delegated_from_id=$1',[linked])).rows[0].assignee_id,anna.id);
});

test('client notes use the same history in OKB and in authorized task cards',async()=>{
 const client=await company(),related=await source(client.id),unrelated=await source();
 const path='/okb/companies/'+client.id+'/notes',body='Важные условия поставки. '.repeat(200);
 const saved=await request(lead,path+'?task='+related,{body});
 assert.equal(saved.status,201);
 assert.equal(saved.data.author,lead.name);
 assert.equal((await request(director,path)).data.notes[0].body,body.trim());
 assert.equal((await request(lead,path+'?task='+related)).data.notes[0].id,saved.data.id);
 assert.equal((await request(lead,path+'?task='+unrelated)).status,404);
 assert.equal((await request(anna,path+'?task='+related)).status,404);
});

test('a personal group, subtasks and task options are saved atomically',async()=>{
 const group=await request(director,'/task-groups',{name:'Запуск клиентов'});
 assert.equal(group.status,201);
 const duplicate=await request(director,'/task-groups',{name:'запуск клиентов'});
 assert.equal(duplicate.data.id,group.data.id);
 const parent=await source();
 const options={...input(anna.id),parentId:parent,groupId:group.data.id,priority:'high',critical:true,resultRequired:false};
 const child=await request(director,'/tasks',options);
 assert.equal(child.status,201);
 const task=await row(child.data.id);
 assert.equal(task.parent_id,parent);
 assert.equal(task.result_required,false);
 assert.equal(task.critical,true);
 assert.equal(task.priority,'high');
 assert.equal((await row(parent)).result_required,true);
 assert.equal((await request(director,'/task-groups')).data.items[task.id],group.data.id);
 assert.equal((await request(anna,'/task-groups')).data.items[task.id],undefined);
 assert.equal((await request(anna,'/tasks/'+task.id+'/group',{groupId:group.data.id},'PUT')).status,404);
 assert.equal((await workflow.reviewTask(anna,task.id,'submit','',task.version)).state,'review');
});

test('clients, contacts, catalog and voice notes respect company ownership',async()=>{
 const client=await company(anna.id);
 const path='/okb/companies/'+client.id;
 const own=await request(anna,'/okb/companies?scope=mine&q='+encodeURIComponent(client.name.toLocaleLowerCase('ru')));
 assert(own.data.some((row:{id:string})=>row.id===client.id));
 assert.equal((await request(ivan,path)).status,404);
 const contact=await request(anna,path+'/people',{name:'Тестовый технолог',position:'Проверяет образцы',phone:'',email:'',notes:''});
 assert.equal(contact.status,201);
 assert.equal((await request(ivan,path+'/people/'+contact.data.id,{name:'Чужой контакт'},'PUT')).status,404);
 assert.equal((await request(director,path+'/people')).data[0].position,'Проверяет образцы');
 const bot=await import('../server/bot.js'),ch='crm-fixture';
 const body='сейчас на стопе до января из-за ремонта';
 // An INN uniquely identifies the company even when similar names appear in the registry.
 await okb.okbPool().query("UPDATE companies SET tax_id='9990000001' WHERE id=$1",[client.id]);
 const draft=await bot.botVoiceDraft(anna,ch,'Клиент 9990000001 '+body,'crm-note-fixture');
 const confirm=draft.buttons.flat().find(button=>button.text==='Сохранить заметку');
 assert(confirm);
 assert.equal((await request(anna,path+'/notes')).data.notes.length,0);
 await bot.botClick(anna,ch,confirm.token);
 await bot.botClick(anna,ch,confirm.token);
 const notes=await request(anna,path+'/notes');
 assert.deepEqual(notes.data.notes.map((n:{body:string})=>n.body),[body]);
 assert.equal((await request(ivan,path+'/notes')).status,404);
 await db.pool.query("UPDATE users SET position='Аналитик' WHERE id=$1",[ivan.id]);
 try{
  const directory=await request(ivan,'/okb/companies?q='+encodeURIComponent(client.name));
  assert(directory.data.some((row:{id:string})=>row.id===client.id));
  assert.equal((await request(ivan,path)).data.work_allowed,false);
  assert.equal((await request(ivan,path+'/notes')).status,404);
 }finally{await db.pool.query('UPDATE users SET position=$2 WHERE id=$1',[ivan.id,ivan.position]);}
 const product={sku:'FIXTURE-P01',name:'Преформа для проверки',category:'preform',specs:'Тестовая запись'};
 assert.equal((await request(anna,'/catalog',product)).status,403);
 const saved=await request(director,'/catalog',product);
 assert.equal(saved.status,201);
 assert.equal((await request(anna,'/catalog?q=FIXTURE-P01')).data[0].id,saved.data.id);
 assert.equal((await request(director,'/catalog/'+saved.data.id,{...product,active:false,version:saved.data.version},'PUT')).status,200);
 assert.equal((await request(anna,'/catalog?q=FIXTURE-P01')).data.length,0);
});

test('DaData fills a focused set of registry fields and keeps its key on the server',async()=>{
 const fetchBefore=globalThis.fetch;
 process.env.DADATA_API_KEY='fixture-api-token';
 globalThis.fetch=async(input,init)=>{
  if(!String(input).startsWith('https://suggestions.dadata.ru/'))return fetchBefore(input,init);
  const {query}=JSON.parse(String(init?.body));
  assert(String(input).endsWith(query==='9990000002'?'/findById/party':'/suggest/party'));
  assert.equal(new Headers(init?.headers).get('Authorization'),'Token fixture-api-token');
  return Response.json({suggestions:[{value:'Тестовое предприятие',data:{inn:'9990000002',kpp:'999001001',
   ogrn:'1234567890123',address:{value:'Тестовый адрес'},state:{status:'ACTIVE'},management:{name:'Не нужен для карточки'}}}]});
 };
 try{
  const result=await request(anna,'/okb/registry/search',{query:'9990000002'});
  assert.equal(result.status,200);
  assert.equal(result.data[0].taxId,'9990000002');
  assert.equal(result.data[0].legalAddress,'Тестовый адрес');
  assert.equal(result.data[0].management,undefined);
  const saved=await request(anna,'/okb/companies',{...result.data[0],status:'prospect',contact:'',notes:''});
  assert.equal(saved.status,201);
  assert.equal(saved.data.manager_id,anna.id);
  assert.equal(saved.data.kpp,'999001001');
  const matched=await request(director,'/okb/registry/search',{query:'Название из нового реестра'});
  assert.equal(matched.data[0].existingId,saved.data.id);
  const restricted=await request(ivan,'/okb/registry/search',{query:'Название из нового реестра'});
  assert.equal(restricted.data[0].existingId,null);
 }finally{globalThis.fetch=fetchBefore;delete process.env.DADATA_API_KEY;}
});

test('client deals group local and Bitrix tasks without changing deadlines, versions or access',async()=>{
 const c=await company(),other=await company(ivan.id);
 await okb.okbPool().query("UPDATE companies SET bitrix_portal='fixture.bitrix24.ru',bitrix_id=7281 WHERE id=$1",[c.id]);
 const local=await source(c.id),imported=await source(),overridden=await source(other.id);
 await db.pool.query(`INSERT INTO bitrix_task_snapshots(external_id,snapshot,raw) VALUES
  (7381,'{}','{"uf_crm_task":"CO_7281"}'),(7382,'{}','{"UF_CRM_TASK":["CO_7281","CO_7281"]}'),
  (7383,'{}','{"ufCrmTask":["CO_7281"]}')`);
 await db.pool.query("INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version) VALUES($1,7381,'{}',1),($2,7382,'{}',1),($3,7383,'{}',1)",[imported,local,overridden]);
 const path='/okb/companies/'+c.id,body={name:'Подготовка предложения',note:'Действия по запросу клиента'};
 assert.equal((await request(ivan,path+'/deals',body)).status,404);
 const work=await request(director,path+'/work');
 assert.equal(work.status,200);
 assert.deepEqual(work.data.tasks.map((task:Task)=>task.id).sort(),[local,imported].sort());
 assert.equal((await request(director,path+'/work?q=%237381')).data.tasks[0].id,imported);
 const ownWork=await request(anna,path+'/work');
 assert.equal(ownWork.data.canManageDeals,true);assert.equal(ownWork.data.total,0);

 const result=await request(anna,path+'/deals',body);
 assert.equal(result.status,201);
 const deal=result.data.id,dealPath=path+'/deals/'+deal,taskPath=dealPath+'/tasks';
 assert.equal((await request(anna,taskPath,{action:'add',ids:[local]},'PUT')).status,404);
 assert.equal((await request(director,taskPath,{action:'add',ids:[local,overridden]},'PUT')).status,409);
 assert.equal((await row(local)).client_deal_id,null);

 const before=await row(imported);
 assert.deepEqual((await request(director,taskPath,{action:'add',ids:[imported,local]},'PUT')).data,{count:2});
 assert.deepEqual((await request(director,taskPath,{action:'add',ids:[imported]},'PUT')).data,{count:0});
 const after=await row(imported);
 assert.equal(after.client_deal_id,deal);assert.equal(after.company_id,null);
 assert.equal(after.status,before.status);assert.equal(after.version,before.version);assert.equal(after.deadline,before.deadline);
 assert.equal((await request(director,'/tasks/'+imported)).data.clientDeal.id,deal);
 const filtered=await request(director,path+'/work?deal='+deal);
 assert.equal(filtered.data.total,2);assert.equal(filtered.data.deals[0].active,2);
 assert.equal((await request(director,path+'/work?deal=free')).data.total,0);

 const another=(await request(director,path+'/deals',{name:'Другое предложение'})).data.id;
 assert.equal((await request(director,path+'/deals/'+another+'/tasks',{action:'add',ids:[local]},'PUT')).status,409);
 assert.equal((await request(director,'/tasks',{...input(lead.id,other.id),clientDealId:deal})).status,400);
 const created=await request(director,'/tasks',{...input(lead.id),clientDealId:deal});
 assert.equal(created.status,201);
 assert.equal((await row(created.data.id)).company_id,c.id);
 assert.equal((await row(created.data.id)).client_deal_id,deal);
 const archived=await request(director,dealPath,{...body,revision:result.data.revision,archived:true},'PUT');
 assert.equal(archived.status,200);assert(archived.data.archivedAt);
 assert.equal((await request(director,path+'/work?deal='+deal)).data.total,3);
 assert.equal((await request(director,'/tasks',{...input(lead.id,c.id),clientDealId:deal})).status,409);
 assert.equal((await request(director,taskPath,{action:'remove',ids:[imported]},'PUT')).status,409);
 assert.equal((await request(director,dealPath,{...body,revision:result.data.revision,archived:false},'PUT')).status,409);
 assert.equal((await request(director,dealPath,{...body,revision:archived.data.revision,archived:false},'PUT')).status,200);

 assert.equal((await request(director,taskPath,{action:'remove',ids:[imported]},'PUT')).data.count,1);
 assert.equal((await request(director,'/tasks/'+imported)).data.clientDeal,null);
 assert.equal((await request(director,path+'/work?deal=free')).data.tasks[0].id,imported);
 assert.equal((await request(director,path+'/work?deal='+deal+'&page=1')).data.tasks.length,0);

 const previous=await row(local);
 const moved=await request(director,'/tasks/'+local,{...input(lead.id,other.id),expectedVersion:previous.version,reason:'Уточнили связь с клиентом'},'PUT');
 assert.equal(moved.status,200);assert.equal((await row(local)).client_deal_id,null);
 const undo=await request(director,'/undo/last?taskId='+local);
 assert.equal((await request(director,'/undo',{id:undo.data.id,confirmed:true})).status,200);
 assert.equal((await row(local)).client_deal_id,deal);
});

test('only direct CRM company elements connect task and company views',async()=>{
 const service=await import('../server/service.js');
 const portal='fixture.bitrix24.ru',companyRow=await company();
 await okb.okbPool().query('UPDATE companies SET bitrix_portal=$1,bitrix_id=7512 WHERE id=$2',[portal,companyRow.id]);
 const {rows:[run]}=await db.pool.query("INSERT INTO bitrix_archive_runs(id,portal,state,scope) VALUES(gen_random_uuid(),$1,'ready','{}') RETURNING id",[portal]);
 const archive=(resource:string,id:string,raw:object)=>db.pool.query(
  'INSERT INTO bitrix_archive_objects(portal,resource,external_id,raw,run_id) VALUES($1,$2,$3,$4,$5)',[portal,resource,id,JSON.stringify(raw),run.id],
 );
 await archive('deal','7515',{ID:'7515',COMPANY_ID:'7512'});
 await archive('contact','7515',{ID:'7515',COMPANY_ID:'7512'});
 await archive('lead','7516',{ID:'7516',COMPANY_ID:'7512'});
 await archive('company','7517',{ID:'7517',TITLE:'Компания только в архиве'});
 const items=await Promise.all([
  source(),source(),source(),source(),source(),source(companyRow.id),source(),
 ]);
 const refs=[['D_7515','C_7515','L_7516'],['CO_7512','C_7515'],['D_7515','CO_7517'],null,null,['D_7515','CO_7517'],['C_7515']];
 for(const [i,id] of items.entries()){
  const external=7520+i;
  const raw=refs[i]===null?{}:{UF_CRM_TASK:refs[i]};
  await db.pool.query("INSERT INTO bitrix_task_snapshots(external_id,snapshot,raw) VALUES($1,'{}',$2)",[external,JSON.stringify(raw)]);
  await db.pool.query("INSERT INTO bitrix_task_links(task_id,external_id,baseline,linked_version) VALUES($1,$2,'{}',1)",[id,external]);
 }
 await archive('tasks','7524',{id:'7524',ufCrmTask:['D_7515']});
 await archive('tasks','7523',{id:'7523',ufCrmTask:['CO_7512']});

 for(const id of [items[1],items[3],items[5]]){
  const detail=await service.detail(director,id);
  assert.deepEqual(detail.task.client_refs,[{id:companyRow.id,name:companyRow.name}]);
  assert.equal((await workflow.delegationTargets(lead,id)).responsibility.confirmedCompanyId,companyRow.id);
 }
 assert.deepEqual((await service.detail(director,items[2])).task.client_names,['Компания только в архиве']);
 assert.deepEqual((await service.detail(director,items[2])).task.client_refs,[]);
 for(const id of [items[0],items[4],items[6]]){
  assert.equal((await service.detail(director,id)).task.client_names,undefined);
  assert.equal((await workflow.delegationTargets(lead,id)).responsibility.confirmedCompanyId,undefined);
 }
 const work=await request(director,'/okb/companies/'+companyRow.id+'/work');
 assert.equal(work.status,200);
 assert.deepEqual(work.data.tasks.map((t:Task)=>t.id).sort(),[items[1],items[3],items[5]].sort());

 await db.pool.query("UPDATE bitrix_task_snapshots SET raw='{\"ufCrmTask\":[\"D_7515\"]}' WHERE external_id=7523");
 assert.equal((await service.detail(director,items[3])).task.client_refs,undefined);
 const after=await request(director,'/okb/companies/'+companyRow.id+'/work');
 assert(!after.data.tasks.some((t:Task)=>t.id===items[3]));
});

test('CRM link pass is update-only, includes contact phones and refuses a changed preview',async()=>{
 const {readCrmDirectory,reconcileOkb}=await import('../server/okb-link.js');
 const portal='fixture.bitrix24.ru',id=randomUUID(),id2=randomUUID(),id3=randomUUID();
 const pool=okb.okbPool();
 await pool.query(`INSERT INTO companies(id,name,status,contact,notes,manager_id) VALUES
  ($1,'Сверка ОКБ','active','','Важная заметка','anna'),
  ($2,'Два совпадения','prospect','','',NULL),
  ($3,'Другой телефон','former','Кабинет 12','',NULL)`,[id,id2,id3]);
 const duplicate={externalId:'98761',name:'сверка  ОКБ',externalManagerId:null,raw:{ID:'98761',TITLE:'сверка  ОКБ'}};
 await assert.rejects(companies.syncCompanySnapshots(admin,{portal,companies:[duplicate],dryRun:false}),/сверьте ID/);
 const total=async()=>(await pool.query('SELECT count(*) n FROM companies')).rows[0].n;
 const before=await total();
 const read:BitrixRequest=async<T>(method:Parameters<BitrixRequest>[0],params:object)=>{
  assert.ok((params as {select:string[]}).select.includes('PHONE'));
  if(method==='crm.company.list')return [
   {ID:'98761',TITLE:'СВЕРКА  ОКБ',PHONE:[{VALUE:'8(900)000-41-57'},{VALUE:'89000000111'}]},
   {ID:'98762',TITLE:'Два совпадения'},
   {ID:'98763',TITLE:'Два совпадения '},
   {ID:'98764',TITLE:'Новая компания',PHONE:[{VALUE:'+7 900 000 01 11'}]},
   {ID:'98765',TITLE:'Другой телефон',PHONE:[{VALUE:'+79001117701'}]}
  ] as T;
  assert.equal(method,'crm.contact.list');
  return [{ID:'3',COMPANY_ID:'98761',NAME:'Контакт',PHONE:[{VALUE:'79000004157'},{VALUE:'9000004158'}]},
   {ID:'5',COMPANY_ID:0,PHONE:[{VALUE:'79000009999'}]}] as T;
 };
 const snapshot=await readCrmDirectory(read);
 assert.equal(snapshot.unlinked,1);
 const dry=await reconcileOkb(portal,snapshot.companies);
 assert.equal(dry.linked,2);assert.equal(dry.ambiguous,1);assert.equal(dry.primary,1);assert.equal(dry.additional,2);
 assert.equal(dry.sharedNumbers,1);
 assert.equal((await pool.query('SELECT bitrix_id FROM companies WHERE id=$1',[id])).rows[0].bitrix_id,null);
 await pool.query('UPDATE companies SET version=version+1 WHERE id=$1',[id]);
 await assert.rejects(reconcileOkb(portal,snapshot.companies,dry.sha256),/изменился/);
 const next=await reconcileOkb(portal,snapshot.companies);
 await reconcileOkb(portal,snapshot.companies,next.sha256);
 assert.equal((await reconcileOkb(portal,snapshot.companies)).changed,0);
 assert.equal(await total(),before);
 const r=(await pool.query('SELECT * FROM companies WHERE id=$1',[id])).rows[0];
 assert.equal(r.contact,'+79000004157');assert.equal(r.bitrix_id,'98761');assert.equal(r.manager_id,'anna');
 assert.equal(r.notes,'Важная заметка');assert.equal(r.name,'Сверка ОКБ');assert.equal(r.status,'active');
 assert.equal((await pool.query('SELECT phone FROM company_people WHERE company_id=$1',[id])).rows[0].phone,'+79000004158');
 assert.equal((await pool.query('SELECT contact FROM companies WHERE id=$1',[id3])).rows[0].contact,'Кабинет 12');
 assert.equal((await pool.query('SELECT bitrix_id FROM companies WHERE id=$1',[id2])).rows[0].bitrix_id,null);
 await assert.rejects(readCrmDirectory((async()=>[{ID:'42',TITLE:'A',HAS_PHONE:'Y'}]) as BitrixRequest),/PHONE/);
});
