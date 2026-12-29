import assert from 'node:assert/strict';
import {test} from 'node:test';
import {workCount,workQueue} from '../shared/work-queue.js';
import {isOpenTask,personalTaskList} from '../shared/work-user.js';
import {petWork,workMotion} from '../web/pet-work.js';
import {quickWorkActions} from '../shared/work-actions.js';
import {quickReviewItems,reviewIsDeferred} from '../shared/quick-review.js';
import {branchApprovalLead} from '../shared/branches.js';
import type {CalendarTask,PlanningQueues} from '../shared/personal-calendar.js';
import type {Approval,Bootstrap,ControlRequest,Task,User} from '../shared/types.js';

const now='2026-11-20T12:00:00+03:00',today='2026-11-20T16:00:00+03:00',tomorrow='2026-11-21T09:00:00+03:00';
const user=(id:string,role:User['role']='employee'):User=>({id,name:id,role,position:'',branch_id:'Крым'});
function task(id:string,assignee_id:string,deadline:string|null,values:Partial<Task>={}):Task{
 return {id,title:id,description:'',branch_id:'Крым',assignee_id,creator_id:'director',deadline,original_deadline:deadline,
  planned_end:null,status:'active',priority:'normal',code:'РЗМ*',important:null,customer_risk:null,version:1,transfer_count:0,
  created_at:'2026-11-16T09:00:00+03:00',updated_at:now,completed_at:null,...values};
}
function approval(id:string,taskId:string,owner:string,values:Partial<Approval>={}):Approval{
 return {id,task_id:taskId,requester_id:'worker',type:'deadline',reason:'Запрос',plan:'',proposed_deadline:tomorrow,
  task_version:1,state:'pending',current_step:0,route:[{label:'Руководитель',userId:owner}],
  route_version:1,action_revision:1,deferred_until:null,created_at:now,clarification_question:null,clarification_answer:null,
  clarification_requested_at:null,clarification_answered_at:null,...values};
}
const data=(actor:User,values:Partial<Bootstrap>):Bootstrap=>({
 user:actor,users:[actor],tasks:[],approvals:[],controls:[],submissions:[],serverTime:now,
 events:[],findings:[],reports:[],notifications:[],rulesVersion:1,source:null,rules:{} as Bootstrap['rules'],metrics:{} as Bootstrap['metrics'],...values
});

test('sidebar counts All mine once across roles and retains closed history only for explicit filters',()=>{
 const tasks=[
  task('assigned','me',today),
  task('created','other',null,{creator_id:'me',status:'review'}),
  task('self','me',null,{creator_id:'me'}),
  task('closed','me',today,{status:'completed'}),
  task('canceled','other',null,{creator_id:'me',status:'canceled'}),
  task('team','other',today)
 ];
 const personal=personalTaskList(user('me'),tasks);
 assert.equal(personal.openCount,3);
 assert.deepEqual(personal.tasks.filter(isOpenTask).map(t=>t.id),['assigned','created','self']);
 assert.equal(personal.tasks.length,5);
 assert.equal(personalTaskList(user('observer'),tasks).openCount,0);
 const linked={...user('me','admin'),root_access:true,owner_account_id:'director'};
 assert.equal(personalTaskList(linked,tasks).openCount,4);
});

test('pet counts decisions separately from tasks waiting on colleagues and tracks pressure without double counting',()=>{
 const state=data(user('worker'),{
  tasks:[task('mine','worker',today),task('waiting','worker','2026-11-18T12:00:00+03:00'),
   task('check','another',today,{status:'review',creator_id:'worker'}),
   task('approve','another',today,{creator_id:'worker'})],
  approvals:[approval('a','waiting','director'),approval('b','approve','worker',{requester_id:'another'})],
  pendingAssignmentIds:['mine']
 });
 const queue=workQueue(state),pet=petWork(queue,['mine','waiting']);
 assert.deepEqual(pet.approvals.map(row=>row.task.id).sort(),['approve','check']);
 assert.deepEqual(pet.waiting.map(row=>row.task.id),['waiting']);
 assert.deepEqual(pet.assignments.map(row=>row.task.id),['mine']);
 assert.deepEqual(pet.unplanned.map(row=>row.task.id),['mine']);
 assert.equal(queue.overdue.length,0);
 assert.deepEqual([0,1,3,5].map(count=>workMotion(count,1,2)),['stamp','clock','boil','pop']);
});

test('ordinary assignees get close and deadline shortcuts for overdue and today while self tasks complete directly',()=>{
 const worker=user('worker'),tasks=[task('late','worker','2026-11-19T12:00:00+03:00'),task('today','worker',today)];
 const state=data(worker,{tasks}),queue=workQueue(state);
 for(const item of [queue.overdue[0],queue.today[0]]){const quick=quickWorkActions(state,item);assert.equal(quick.finish,'submit');assert(quick.deadline);}
 const self=task('self','worker',today,{creator_id:'worker'}),own=data(worker,{tasks:[self]});
 assert.equal(quickWorkActions(own,workQueue(own).today[0]).finish,'complete');
 const awaiting=data(worker,{tasks,pendingAssignmentIds:['late','today']});
 const awaitingQueue=workQueue(awaiting);
 assert.equal(quickWorkActions(awaiting,awaitingQueue.overdue[0]).finish,'submit');
 assert.equal(quickWorkActions(awaiting,awaitingQueue.today[0]).finish,null);
 const readonly=data(worker,{tasks:[{...tasks[0],workspace_read_only:true}]});
 const row={...queue.overdue[0],task:readonly.tasks[0]};assert.equal(quickWorkActions(readonly,row).finish,null);assert.equal(quickWorkActions(readonly,row).deadline,false);
});

test('quick approval and result acceptance belong to the current actor and keep branch responsibilities separate from the sales role',()=>{
 const creator=user('creator'),head={...user('head','sales_head'),branch_id:'Головной офис / Продажи'},lead=user('lead','branch_manager');lead.branch_id='Краснодар';
 const request=approval('a','low','creator'),low=task('low','worker',today,{creator_id:'creator',price:4999.99});
 const state=data(creator,{users:[creator,head,lead],tasks:[low],approvals:[request],branchApprovalLeads:[{branchId:'Крым',userId:head.id},{branchId:'Краснодар',userId:lead.id}]});
 const quick=quickWorkActions(state,workQueue(state).next[0]);assert.equal(quick.approval?.id,request.id);assert(quick.forward);assert.equal(quick.branchLead?.id,head.id);
 assert.equal(branchApprovalLead('Краснодар',state.users,state.branchApprovalLeads)?.id,lead.id);
 const missing={...state,branchApprovalLeads:[{branchId:'Крым',userId:null}]};assert.equal(quickWorkActions(missing,workQueue(missing).next[0]).branchLead,null);
 const high={...state,tasks:[{...low,price:5000}]};assert.equal(quickWorkActions(high,workQueue(high).next[0]).forward,false);
 const review=data(creator,{tasks:[{...low,status:'review'}]});assert(quickWorkActions(review,workQueue(review).next[0]).accept);
 const foreign=data(user('worker'),{tasks:[{...low,status:'review'}]});assert.equal(quickWorkActions(foreign,workQueue(foreign).waiting[0]).accept,false);
});

test('personal work queue separates expired tasks, remaining deadlines, next steps and waiting without duplicates',()=>{
 const worker=user('worker');
 const items=[
  task('earlier','worker','2026-11-19T16:00:00+03:00'),task('expired','worker',now),task('today','worker',today),
  task('waiting','worker',today),task('other-review','another',today,{status:'review',creator_id:'worker'}),
  task('new','worker',tomorrow),task('new-today','worker',today),task('not-mine','another',today),
  task('no-step','worker',tomorrow),task('done','worker',today,{status:'completed'}),task('inactive-approval','worker',today),
  task('self-review','worker',today,{creator_id:'worker',status:'review'})
 ];
 const answer:ControlRequest={id:'answer',task_id:'today',assignee_id:'worker',state:'waiting',due_at:today,created_at:now,reminders:0,
  reason:null,progress:null,plan:null};
 const result=workQueue(data(worker,{
  tasks:items,approvals:[approval('active','waiting','director'),approval('stale','inactive-approval','director',{task_version:2})],
  pendingAssignmentIds:['new','new-today'],controls:[answer]
 }));
 assert.deepEqual(result.overdue.map(row=>[row.task.id,row.deadlineState]),[['earlier','earlier'],['expired','expired']]);
 assert.deepEqual(result.today.map(row=>row.task.id),['inactive-approval','new-today','today']);
 assert.deepEqual(result.today.find(row=>row.task.id==='today')?.tab,'discussion');
 assert.equal(result.today.find(row=>row.task.id==='new-today')?.needsAcceptance,true);
 assert.equal(result.today.find(row=>row.task.id==='new-today')?.label,'Запланировать');
 assert.equal(result.today.find(row=>row.task.id==='new-today')?.tab,'plan');
 assert.deepEqual(result.next.map(row=>row.task.id),['new','other-review']);
 assert.equal(result.next.find(row=>row.task.id==='other-review')?.tab,'result');
 assert.equal(result.waiting.find(row=>row.task.id==='waiting')?.ownerId,'director');
 assert.equal(result.waiting.find(row=>row.task.id==='self-review')?.ownerId,null);
 assert.equal(workCount(result),7);
 const ids=Object.values(result).flat().map(row=>row.task.id);
 assert.equal(ids.length,new Set(ids).size);
});

test('one-card review includes today assignments and linked owner actions, excluding deferred and read-only requests',()=>{
 const owner={...user('root','admin'),root_access:true,owner_account_id:'worker'};
 const fixture=data(owner,{
  tasks:[task('assigned','worker',today),task('late','worker',now),task('future','worker',tomorrow),task('decision','employee',today),
   task('deferred','employee',today),task('read-only','employee',today,{workspace_read_only:true}),
   task('needs-answer','worker',today)],
  pendingAssignmentIds:['assigned'],
  approvals:[
   approval('decision-approval','decision','worker',{requester_id:'employee'}),
   approval('deferred-approval','deferred','worker',{requester_id:'employee',deferred_until:tomorrow}),
   approval('read-only-approval','read-only','worker',{requester_id:'employee'}),
   approval('needs-answer-approval','needs-answer','director',{clarification_requested_at:now}),
  ],
 });
 assert.deepEqual(quickReviewItems(fixture,workQueue(fixture)).map(item=>[item.task.id,item.kind]),[
  ['late','deadlines'],['assigned','assignment'],['decision','decision'],['needs-answer','rework'],
 ]);
});

test('one task takes one turn in quick review even if it also lacks a plan',()=>{
 const late=task('late','worker','2026-11-19T10:00:00+03:00');
 const future=task('future','worker',tomorrow);
 const fixture=data(user('worker'),{tasks:[late,future]});
 const queues:PlanningQueues={unplanned:[late,future].map(item=>({...item,plan:{
  epoch:1,revision:1,needsAcceptance:false,acceptedAt:null,plannedDay:null,plannedAt:null,
 }})),today:[],overdue:[]};
 const work=workQueue(fixture);
 const combined=quickReviewItems(fixture,work,queues);
 assert.deepEqual(combined.map(item=>item.key),['deadlines:late','unplanned:future']);
 assert.equal(quickReviewItems(fixture,work,queues,'unplanned').length,2);
 const until={'deadlines:late':'2026-11-21','unplanned:future':'2026-11-21'};
 assert.deepEqual(combined.filter(item=>!reviewIsDeferred(item,until,'2026-11-20')).map(item=>item.task.id),['late']);
 assert(!combined.some(item=>reviewIsDeferred(item,until,'2026-11-21')));
});

test('opening a planning queue reviews just those tasks in calendar order',()=>{
 const pending=task('pending','worker',today),unplanned=task('unplanned','worker',null),missed=task('missed','worker',tomorrow);
 const recurring=task('recurring','worker',today,{title:'ПЗМ* Проверить остатки'});
 const fixed=task('fixed','worker',today,{fixed_start:today});
 const fixture=data(user('worker'),{tasks:[pending,unplanned,missed,recurring,fixed],pendingAssignmentIds:[pending.id]});
 const row=(item:Task,day:string|null,needsAcceptance=false):CalendarTask=>({...item,plan:{
  epoch:1,revision:1,needsAcceptance,acceptedAt:null,plannedDay:day,plannedAt:null,
 }});
 const queues:PlanningQueues={
  unplanned:[row(pending,null,true),row(unplanned,null)],
  overdue:[row(missed,'2026-11-19')],
  today:[row(recurring,'2026-11-20'),row(fixed,'2026-11-20')],
 };
 const work=workQueue(fixture);
 assert.deepEqual(quickReviewItems(fixture,work,queues,'unplanned').map(item=>[item.task.id,item.kind]),
  [['pending','assignment'],['unplanned','unplanned']]);
 assert.deepEqual(quickReviewItems(fixture,work,queues,'overdue').map(item=>item.task.id),['missed']);
 assert.deepEqual(quickReviewItems(fixture,work,queues,'today').map(item=>item.task.id),['recurring']);
 assert(!quickReviewItems(fixture,work,queues).some(item=>item.task.id==='recurring'));
});

test('quick review filters cached planning rows against the current approval and task status',()=>{
 const worker=user('worker');
 const items=[
  task('transfer','worker',today),task('closing','worker',today),
  task('review','worker',today,{status:'review'}),task('closed','worker',today,{status:'completed'}),
  task('new-version','worker',today,{version:2}),task('returned','worker',today),task('missed','worker',tomorrow),
 ];
 const fixture=data(worker,{tasks:items,approvals:[
  approval('waiting','transfer','director',{deferred_until:tomorrow}),
  approval('close','closing','director',{type:'completion',clarification_requested_at:now}),
  approval('stale','new-version','director'),
  approval('refused','returned','director',{type:'completion',state:'rejected'}),
 ]});
 const missed=items.map(item=>({...item,status:'active' as const,plan:{
  epoch:1,revision:1,needsAcceptance:false,acceptedAt:null,plannedDay:'2026-11-19',plannedAt:null,
 }}));
 const queues:PlanningQueues={unplanned:missed,overdue:missed,today:missed};
 const work=workQueue(fixture);
 for(const bucket of ['unplanned','overdue','today'] as const){
  assert.deepEqual(quickReviewItems(fixture,work,queues,bucket).map(item=>item.task.id),['new-version','returned','missed']);
 }
 const combined=quickReviewItems(fixture,work,queues);
 // A deadline today takes precedence over a stale planning row in the combined queue.
 for(const id of ['new-version','returned']){
  assert.deepEqual(combined.filter(item=>item.task.id===id).map(item=>item.kind),['dueToday']);
 }
 assert.deepEqual(combined.filter(item=>item.kind==='replan').map(item=>item.task.id),['missed']);
 assert.deepEqual(combined.filter(item=>item.task.id==='closing').map(item=>item.kind),['rework']);
});

test('team work requires explicit scope and respects the manager team and current decision owner',()=>{
 const head=user('lead','branch_manager');
 const fixture=data(head,{
  teamIds:['worker'],tasks:[task('own','lead',today),task('team','worker',today),
   task('outside','outside',today),task('request','worker',today)],approvals:[approval('request','request','outside')]
 });
 const own=workQueue(fixture),team=workQueue(fixture,'team');
 assert.deepEqual(own.today.map(row=>row.task.id),['own']);
 assert.deepEqual(team.today.map(row=>row.task.id),['team']);
 assert.equal(team.waiting[0].ownerId,'outside');
 assert.equal(team.waiting[0].tab,'approvals');
 assert.equal(workCount(workQueue({...fixture,user:user('worker')},'team')),0);
});

test('clarification shows as a question instead of overdue work or a control request',()=>{
 const worker=user('worker'),item=task('paused','worker','2026-11-19T16:00:00+03:00');
 const result=workQueue(data(worker,{
  tasks:[item],approvals:[approval('request',item.id,'director',{clarification_requested_at:now})],
  controls:[{id:'old-check',task_id:item.id,assignee_id:worker.id,state:'waiting',due_at:today,
   created_at:now,reminders:0,reason:null,progress:null,plan:null}]
 }));
 assert.equal(result.overdue.length,0);
 assert.equal(result.next.length,1);
 assert.equal(result.next[0].action?.kind,'clarification');
 assert.equal(result.next[0].deadlineState,null);
});
