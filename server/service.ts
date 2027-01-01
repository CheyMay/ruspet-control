import {approvalReminderMinutes} from '../shared/task-defaults.js';
import {compactTaskTitle} from '../shared/task-title.js';
import {actingManager} from './org.js';
import {buildTaskReviewerRoute,taskReviewerSettings} from './task-reviewers.js';
import {completionPolicySteps,policyApprovalSteps} from './approval-policy.js';
import {hasTaskApprovalAccess,taskApprovalAccessSql} from './approval-access.js';
import {requiresDeadlineReason,taskApprovalPolicy} from '../shared/approval-policy.js';
import {taskChecklist} from './task-checklist.js';
import {canReadCreatorTask,creatorViews} from './task-creator-views.js';
import {taskNotifications} from './notifications.js';
import {validateDeadlinePolicy} from './task-input.js';
import {branchApprovalLeads,lowBudgetDeadlineRoute,resolveBranchApprovalLead} from './branch-approvals.js';
import {additionalReviewerLabel,bitrixAllowsDirectCompletion,activeTaskApproval,canForwardDeadlineToBranch,canReview,canSetApprovedDeadline} from '../shared/actions.js';
import {loadDeadlineHistories,queueDeadlineHistories} from './deadline-history.js';
import {taskPrice} from '../shared/pricing.js';
import {cancelTaskApproval,keepTaskApprovals} from './approval-updates.js';
import {delegatedTaskAccepted} from './delegation-review.js';
import {taskEditAccess} from './task-edit-permissions.js';
import {controlsTask,staffWorkIds} from './staff-rollout.js';
import {approvalHierarchy,approvalScope,approvalWatch,branchApprover,creatorFirstRoute,hierarchyRoute,requiresDeadlineApproval,withTaskApprovalWatches} from './approval-hierarchy.js';
import {branchCovers,canApproveBranch,unassignedBranch} from '../shared/branches.js';
import {assertDelegationDeadline,lockDelegationChain,requireAcceptedDelegations} from './delegation-lock.js';
import {recordTaskAction} from './undo-record.js';
import {enqueueBitrixOperation} from './bitrix-live.js';
import {loadBitrixResults} from './bitrix-results.js';
import {publicBitrixFile} from './bitrix-task-files.js';
import {teamMemberIds} from './org.js';
import {generateReport,reportScopes} from './reports-v5.js';
import type {ReportParameters,ReportView} from '../shared/report-parameters.js';
import {parseWrittenRule} from '../shared/written-rules.js';
import {exclusionReason} from '../shared/task-selection.js';
import {reportAnalysis} from '../shared/reporting.js';
import {plannedMinutesOn,plannedInterval} from '../shared/analytics.js';
import { taskQueue, taskRequiresResult } from '../shared/queues.js';
import { randomUUID } from 'node:crypto';
import { pool, transaction, type Db } from './db.js';
import type { Task, User, Rules, Approval, Comment, ControlRequest, Step, BitrixDiscussion, TaskApprovalProgress, DeadlineRoutePreview } from '../shared/types.js';
import { assert, canAccess, canSee, canRequest, canManage, globalAccess, evaluate, metrics, moscowDay } from './domain.js';
import { providers } from './providers.js';
import {applyPlanningIntent,capturePlanningIntent,pendingAssignmentTasks,registerTaskAcceptance,requireTaskAcceptance,taskAssignmentSummary,taskPersonalPlan} from './personal-calendar.js';
import {businessDay} from '../shared/queues.js';
import {lastDeferralDay} from '../shared/personal-calendar.js';
import type {PlanningIntent} from '../shared/personal-calendar.js';
import {ownerPetProgress} from './owner-pet.js';
import {accountUserId,isWorkingUser} from '../shared/work-user.js';
import {analyticsAccess,loadAnalyticsScope,type AnalyticsScope} from './analytics-scope.js';
import {hasSplitTeams,type TeamTaskIds} from '../shared/team-scopes.js';
import {displayTaskNumber,linkedTaskNumber,resolveTaskNumber} from './task-numbers.js';
import {companyTaskRows,withTaskClients} from './task-clients.js';
import {taskClientDeal} from './client-deals.js';
import {hasPendingTaskAcceptance,pendingTaskWorkIds} from './pending-task-work.js';
import {departmentPaths,type BitrixWorkDepartment} from '../shared/bitrix-staff.js';
const adapters=providers();
const invitedCreatorSql=`EXISTS(SELECT 1 FROM task_creator_handoffs h WHERE h.task_id=t.id AND h.creator_id=$2
 AND h.previous_creator_id=t.creator_id AND h.accepted_at IS NULL AND t.status='active')`;
const planningFindings=new Set(['planned_overdue','missing_plan_start','missing_plan_end','negative_plan','long_plan','plan_after_deadline','plan_before_creation','child_plan','parent_unavailable','child_deadline','children_unavailable']);
export async function event(db:Db,taskId:string|null,actor:string|null,kind:string,message:string,data:object={}) {
 const {after,source}=data as {after?:Task;source?:string};
 if(taskId&&source!=='bitrix'&&['review_submitted','task_completed'].includes(kind))await requireAcceptedDelegations(db,taskId);
 if(taskId&&after?.version&&source!=='bitrix'&&['created','task_edited','review_submitted','review_returned','review_withdrawn','task_reopened','task_completed','deadline_changed','action_undone'].includes(kind))await db.query('INSERT INTO task_sync_queue(id,task_id,task_version,payload) VALUES($1,$2,$3,$4) ON CONFLICT(task_id,task_version) DO NOTHING',[randomUUID(),taskId,after.version,JSON.stringify({kind,after,context:Object.fromEntries(Object.entries(data).filter(([key])=>!['before','after'].includes(key)))})]);
 const id=randomUUID();
 await db.query('INSERT INTO task_events(id,task_id,actor_id,kind,message,data) VALUES ($1,$2,$3,$4,$5,$6)',[id,taskId,actor,kind,message,JSON.stringify(data)]);
 if(taskId&&after&&!(data as {silent?:boolean}).silent&&(kind==='task_edited'||kind==='bitrix_change')){
  const before=(data as {before?:Task}).before;
  if(before){
   const fields=[before.title!==after.title?'название':'',before.description!==after.description?'описание':'',
    (before.deadline?Date.parse(before.deadline):null)!==(after.deadline?Date.parse(after.deadline):null)?'крайний срок':''].filter(Boolean);
   if(fields.length){
    const author=await noticeAuthor(db,actor);
    for(const recipient of new Set([after.assignee_id,after.creator_id])){
     if(author.ids.has(recipient))continue;
     await notify(db,taskId,recipient,(author.name?author.name+' · ':kind==='bitrix_change'?'Битрикс24 · ':'')+'Изменены: '+fields.join(', ')+'.'+(fields.includes('крайний срок')&&after.deadline?' Новый срок '+moscowDeadline(after.deadline)+' МСК.':''),'task-fields:'+id+':'+recipient);
    }
   }
  }
 }
 if(taskId&&source!=='bitrix')await enqueueBitrixOperation(db,id,taskId,kind,message,data as Record<string,unknown>,actor);
 if(taskId&&kind==='task_completed')await db.query(`INSERT INTO task_acceptance_events(event_id,task_id,occurred_at,available_at)
  SELECT $1,$2,clock_timestamp(),clock_timestamp()+interval '5 minutes' WHERE NOT EXISTS(SELECT 1 FROM business_runs WHERE task_id=$2)
  AND NOT EXISTS(SELECT 1 FROM business_run_tasks WHERE task_id=$2)`,[id,taskId]);
 if(taskId&&kind==='task_completed')await delegatedTaskAccepted(db,taskId);
 return id;
}
export async function noticeAuthor(db:Db,actor:string|null){
 if(!actor)return {name:null,ids:new Set<string>()};
 const {rows}=await db.query<{id:string;name:string;owner_work_profile_id:string|null}>(`SELECT id,name,owner_work_profile_id
  FROM users WHERE id=$1 OR owner_work_profile_id=$1 ORDER BY (id=$1) DESC`,[actor]);
 return {name:rows[0]?.name??null,ids:new Set([actor,...rows.map(row=>row.id),...rows.flatMap(row=>row.owner_work_profile_id?[row.owner_work_profile_id]:[])])};
}
export async function notify(db:Db,taskId:string|null,recipient:string,body:string,key:string,taskAssignment=false) {
 if(taskId&&/^(approval|clarify|clarification-answer|rejected|review|review-return|review-accepted|approved|approved-assignee|bitrix-review|task-fields|branch-review|role-transfer|role-transfer-confirmed|assignee-change|assignee-change-decision):/.test(key)){
  const title=(await db.query<{title:string}>('SELECT title FROM tasks WHERE id=$1',[taskId])).rows[0]?.title;
  if(title)body=compactTaskTitle(title,91)+'\n'+body;
 }
 if(taskId?.startsWith('L-')&&body.includes('#'+taskId))body=body.replaceAll('#'+taskId,'#'+await displayTaskNumber(taskId,db));
 await db.query('INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key,task_assignment) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT(dedupe_key) DO NOTHING',[randomUUID(),taskId,recipient,body,key,taskAssignment]);
}
export async function notifyTaskAssignment(db:Db,task:Task,actorId:string|null,label='Вам поставили задачу'){
 const acceptance=await registerTaskAcceptance(db,task);
 const key=`task-assignment:${task.id}:${task.version}`;
 await db.query('UPDATE outbox SET withdrawn_at=now() WHERE task_assignment AND task_id=$1 AND dedupe_key<>$2 AND withdrawn_at IS NULL',[task.id,key]);
 const author=await noticeAuthor(db,actorId);
 if(author.ids.has(task.assignee_id))return;
 const number=await displayTaskNumber(task.id,db);
 const name=number+' · '+compactTaskTitle(task.title,120)+(author.name?'\nНазначил сотрудник · '+author.name:'');
 const body=acceptance?'У вас новая задача #'+name+'\nОткройте задачу, чтобы запланировать работу.':label+' #'+name;
 await notify(db,task.id,task.assignee_id,body,key,true);
}
export async function config(db:Db=pool):Promise<{version:number;config:Rules}> { const row=(await db.query('SELECT * FROM rule_versions ORDER BY version DESC LIMIT 1')).rows[0];return {...row,config:{requiredPrice:true,showPlanning:false,writtenRules:[],...row.config}}; }
export async function visibleTasksForCompany(user:User,id:string):Promise<Task[]>{
 return (await companyTaskRows(id)).filter(task=>canSee(user,task));
}
async function scopedTasks(user:User,db:Db,analytics?:AnalyticsScope,ids?:string[]):Promise<Task[]> {
 return (await db.query<Task>(`SELECT t.*, ${linkedTaskNumber}, ${hasPendingTaskAcceptance} AS assignment_pending,
  (EXISTS(SELECT 1 FROM task_approval_observers o WHERE o.task_id=t.id AND o.user_id=$2) OR ${invitedCreatorSql}) AS approval_observed,
  ${taskApprovalAccessSql('t','$2')} AS approval_access
  FROM ruspet_work_tasks t WHERE ($6::text[] IS NULL OR t.id=ANY($6)) AND ($1 OR assignee_id=$2 OR creator_id=$2
  OR ($3 AND (branch_id=$4 OR starts_with(branch_id,$4 || ' / '))) OR assignee_id=ANY($5::text[])
  OR EXISTS(SELECT 1 FROM task_approval_observers o WHERE o.task_id=t.id AND o.user_id=$2)
  OR ${invitedCreatorSql}
  OR ${taskApprovalAccessSql('t','$2')})
  ORDER BY deadline ASC NULLS LAST,id`,[globalAccess(user)||user.role==='branch_manager'&&!!user.company_branch_access,user.id,
   user.role==='branch_manager'&&!!user.branch_id&&user.branch_id!==unassignedBranch,user.branch_id,[...(analytics?.salesIds??[])],ids??null])).rows;
}
function filterVisible(rows:Task[],user:User,analytics?:AnalyticsScope):Task[]{
 return rows.flatMap(t=>canSee(user,t)?[t]:t.approval_access||t.approval_observed||analytics?.teamFor(t)?[{...t,workspace_read_only:true}]:[]);
}
export async function visibleTasks(user:User,db:Db=pool,analytics?:AnalyticsScope){
 return filterVisible(await scopedTasks(user,db,analytics),user,analytics);
}
export async function visibleTasksByIds(user:User,ids:string[],db:Db=pool){
 if(!ids.length)return [];
 return filterVisible(await scopedTasks(user,db,undefined,ids),user);
}
export async function workspaceTasks(user:User,db:Db=pool){
 const {tasks,salesTeams}=await loadWorkspaceTasks(user,db);
 return {tasks,salesTeams};
}
async function loadWorkspaceTasks(user:User,db:Db,ids?:string[]){
 const scope=hasSplitTeams(user)?await loadAnalyticsScope(user,db):undefined;
 const rows=await scopedTasks(user,db,scope,ids);
 const tasks=filterVisible(rows,user,scope);
 const salesTeams:TeamTaskIds|undefined=scope?{team:[],sales:[]}:undefined;
 if(scope&&salesTeams)for(const task of tasks){
  const team=scope.teamFor(task);
  if(team)salesTeams[team].push(task.id);
 }
 return {tasks,salesTeams,rows};
}
async function taskFor(db:Db,id:string,user:User,lock=false,approvalAccess=false):Promise<Task> {
 if(lock)await lockDelegationChain(db,id);
 const task=(await db.query(`SELECT * FROM ruspet_work_tasks WHERE id=$1${lock?' FOR UPDATE':''}`,[id])).rows[0];
 assert(task&&(canSee(user,task)||approvalAccess&&await hasTaskApprovalAccess(db,task,user)),404,'Задача не найдена или недоступна.'); return task;
}
async function workspaceTaskForRead(db:Db,id:string,user:User):Promise<Task>{
 const task=(await db.query<Task>('SELECT * FROM ruspet_work_tasks WHERE id=$1',[id])).rows[0];
 assert(task,404,'Задача недоступна.');
 if(canSee(user,task))return task;
 if(await hasTaskApprovalAccess(db,task,user))return {...task,approval_access:true,workspace_read_only:true};
 const observer=(await db.query(`SELECT 1 FROM tasks t WHERE t.id=$1 AND
  (EXISTS(SELECT 1 FROM task_approval_observers o WHERE o.task_id=t.id AND o.user_id=$2) OR ${invitedCreatorSql})`,[id,user.id])).rowCount;
 assert(observer||await canReadCreatorTask(user,task,db)||hasSplitTeams(user)&&(await loadAnalyticsScope(user,db)).teamFor(task),404,'Задача недоступна.');
 return {...task,workspace_read_only:true};
}
export async function deferQuickReview(user:User,id:string,key:string,version:number,now=new Date()){
 return transaction(async db=>{
  const task=await taskFor(db,id,user,true,true);
  assert(task.version===version&&['active','review'].includes(task.status),409,'Обновите задачу перед переносом разбора.');
  const personal=['assignment','unplanned','replan','planned','deadlines','dueToday','rework','review'].some(kind=>key===kind+':'+id);
  const approval=personal?null:(await db.query<Approval>(`SELECT * FROM approvals
   WHERE task_id=$1 AND id::text=$2 AND state='pending' AND canceled_at IS NULL AND task_version=$3`,[id,key,version])).rows[0];
  assert(personal||approval,409,'Этот запрос уже изменился.');
  const today=businessDay(now);
  const until=lastDeferralDay(today,task.deadline);
  assert(until>today,409,'Сегодня крайний срок или он уже прошёл. Разберите задачу сегодня.');
  const {rows:[saved]}=await db.query<{until:string}>(`INSERT INTO quick_review_deferrals AS old
   (user_id,task_id,item_key,task_version,approval_revision,review_on) VALUES($1,$2,$3,$4,$5,$6)
   ON CONFLICT(user_id,item_key) DO UPDATE SET task_version=excluded.task_version,approval_revision=excluded.approval_revision,
    review_on=CASE WHEN old.task_version=excluded.task_version AND old.approval_revision IS NOT DISTINCT FROM excluded.approval_revision
     THEN least(old.review_on,excluded.review_on) ELSE excluded.review_on END
   RETURNING review_on AS until`,[user.id,id,key,version,approval?.action_revision??null,until]);
  assert(saved.until>today,409,'Срок отсрочки истёк. Разберите задачу сегодня.');
  return saved;
 });
}

async function quickReviewDates(db:Db,userId:string,ids:string[]){
 const {rows}=await db.query(`SELECT d.item_key,d.review_on FROM quick_review_deferrals d
  JOIN tasks t ON t.id=d.task_id AND t.version=d.task_version AND t.status IN ('active','review')
  WHERE d.user_id=$1 AND d.task_id=ANY($2) AND (d.approval_revision IS NULL OR EXISTS(
   SELECT 1 FROM approvals a WHERE a.task_id=d.task_id AND a.id::text=d.item_key
    AND a.action_revision=d.approval_revision AND a.state='pending' AND a.canceled_at IS NULL))`,[userId,ids]);
 return Object.fromEntries(rows.map(row=>[row.item_key,row.review_on]));
}
export async function workspaceNotifications(user:User,includePrivate:boolean,now:Date){
 return transaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const {rows}=await db.query<{task_id:string}>(`SELECT DISTINCT task_id FROM outbox
   WHERE recipient_id=$1 AND withdrawn_at IS NULL AND task_id IS NOT NULL AND ($2 OR personal_plan_alert_id IS NULL)`,
   [user.id,includePrivate]);
  const tasks=rows.length?(await loadWorkspaceTasks(user,db,rows.map(row=>row.task_id))).tasks:[];
  return taskNotifications(user.id,tasks.map(task=>task.id),db,{includePersonal:includePrivate,now});
 });
}

export async function bootstrap(user:User,light=false,compactWorkspace=false,includePrivate=true) {
 return transaction(async db=>{
 await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
 const {tasks:visible,salesTeams,rows:scopeRows}=await loadWorkspaceTasks(user,db);
 const tasks=await withTaskClients(await withTaskApprovalWatches(db,visible),db), ids=tasks.map(t=>t.id), cfg=await config(db);
 if(user.role==='admin'&&includePrivate&&!light){
  const participants=[...new Set(tasks.filter(t=>t.status==='active'||t.status==='review').flatMap(t=>[t.assignee_id,t.creator_id]))];
  const inactive=new Set((await db.query<{user_id:string}>(`SELECT user_id FROM staff_directory
   WHERE user_id=ANY($1) GROUP BY user_id HAVING NOT bool_or(enabled)`,[participants])).rows.map(row=>row.user_id));
  for(const task of tasks)if(task.status==='active'||task.status==='review')
   task.inactive_actor=inactive.has(task.assignee_id)||inactive.has(task.creator_id);
 }
 const creatorTaskViews=includePrivate?await creatorViews(user,db):[];
 const hierarchy=await approvalHierarchy(db),scope=approvalScope(hierarchy);
 const approvals=(await db.query<Approval>('SELECT * FROM approvals WHERE task_id=ANY($1) ORDER BY created_at DESC',[ids])).rows;
 const taskIndex=new Map(tasks.map(task=>[task.id,task]));
 const paused=new Set(approvals.filter(a=>activeTaskApproval(taskIndex.get(a.task_id)!,a)).map(a=>a.task_id));
 const editRequests=(await db.query(`SELECT p.id,p.task_id,t.creator_id,p.created_at FROM task_edit_permissions p JOIN tasks t ON t.id=p.task_id
  WHERE p.task_id=ANY($1) AND t.status='active' AND p.state='pending' AND p.task_version=t.version AND p.requester_id=t.assignee_id`,[ids])).rows;
 const controls=(await db.query('SELECT * FROM control_requests WHERE task_id=ANY($1) ORDER BY created_at DESC',[ids])).rows
  .filter(c=>!paused.has(c.task_id)||!['waiting','escalated'].includes(c.state));
 const delegationClarifications=(await db.query<{task_id:string;created_at:string}>(`SELECT c.task_id,c.requested_at AS created_at
  FROM task_delegation_clarifications c JOIN tasks t ON t.id=c.task_id WHERE c.resolved_at IS NULL
  AND t.status='active' AND c.task_id=ANY($1)`,[ids])).rows;
 const branchLeads=await branchApprovalLeads(db);
 const people=new Set([...tasks.flatMap(t=>[t.assignee_id,t.creator_id]),...approvals.flatMap((a:Approval)=>a.route.map(step=>step.userId))]);
 for(const binding of branchLeads)if(binding.userId&&tasks.some(task=>branchCovers(binding.branchId,task.branch_id)))people.add(binding.userId);
 const users=(await db.query<User>(`SELECT u.*,p.profile->'departments' AS bitrix_departments
  FROM users u JOIN ruspet_active_staff a USING(id) LEFT JOIN bitrix_work_profiles p ON p.user_id=u.id AND p.in_staff_roster ORDER BY u.name`)).rows
  .filter(u=>globalAccess(user)||branchCovers(user.branch_id,u.branch_id)||u.id===user.id||people.has(u.id)||
  canApproveBranch(u)&&tasks.some(task=>branchCovers(u.branch_id,task.branch_id)));
 const teamIds=await teamMemberIds(user,db);
 const pendingAssignmentIds=includePrivate?await pendingAssignmentTasks(user,ids,db):[];
 const pendingAssignments=pendingAssignmentIds.length;
 // The list needs the current review and latest decision for each task. The
 // complete submission history, including interim results, stays in task detail.
 const submissions=(await db.query(compactWorkspace?
  `SELECT * FROM (
    SELECT DISTINCT ON (task_id) * FROM task_submissions
    WHERE task_id=ANY($1) AND withdrawn_at IS NULL AND state<>'recorded'
    ORDER BY task_id,round DESC
   ) latest ORDER BY submitted_at DESC`:
  'SELECT * FROM task_submissions WHERE withdrawn_at IS NULL AND task_id=ANY($1) ORDER BY submitted_at DESC',[ids])).rows;
 if(light)return {creatorTaskViews,branchApprovalLeads:branchLeads,pendingAssignments,pendingAssignmentIds,approvalScope:scope,user,users,tasks,teamIds,salesTeams,approvals,editRequests,delegationClarifications,controls,submissions,rules:cfg.config,rulesVersion:cfg.version,serverTime:new Date().toISOString(),metrics:metrics(tasks,approvals,controls),source:null,findings:[],events:[],notifications:[],reports:[]};
 const departmentTree=(await db.query<{departments_snapshot:BitrixWorkDepartment[]|null}>(
  'SELECT departments_snapshot FROM bitrix_staff_sync_settings WHERE id=1')).rows[0]?.departments_snapshot;
 const paths=departmentPaths(departmentTree??[]);
 const visibleDepartments=new Set(users.flatMap(person=>(person.bitrix_departments??[])
  .flatMap(department=>(paths.get(department.id)??[]).map(node=>node.id))));
 const bitrixDepartments=departmentTree?.filter(node=>visibleDepartments.has(node.id)).map(({headId,...node})=>node);
 const latestResults=Object.fromEntries((await db.query<{task_id:string;result:string}>(`SELECT DISTINCT ON (task_id) task_id,left(result,600) AS result FROM (
  SELECT s.task_id,s.submitted_at AS at,coalesce(nullif(s.result,''),'Прикреплён файл') AS result,s.round AS priority
  FROM task_submissions s WHERE s.task_id=ANY($1) AND s.withdrawn_at IS NULL AND s.state<>'withdrawn'
   AND (s.result<>'' OR EXISTS(SELECT 1 FROM task_result_files f WHERE f.submission_id=s.id))
  UNION ALL SELECT b.task_id,b.occurred_at,coalesce(nullif(b.body,''),'Прикреплён файл'),0
  FROM bitrix_task_results b WHERE b.task_id=ANY($1) AND (b.body<>'' OR b.files<>'[]'::jsonb)
 ) results ORDER BY task_id,at DESC NULLS LAST,priority DESC`,[ids])).rows.map(row=>[row.task_id,row.result]));
 const workDays=Object.fromEntries((await db.query<{id:string;day:string}>(`SELECT t.id,
  to_char(coalesce(t.fixed_start,p.planned_at) AT TIME ZONE 'Europe/Moscow','YYYY-MM-DD') AS day
  FROM tasks t LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
  WHERE t.id=ANY($1) AND t.status='active' AND coalesce(t.fixed_start,p.planned_at) IS NOT NULL`,[ids])).rows
  .map(({id,day})=>[id,day]));
 const available=scopeRows.filter(t=>canAccess(user,t)||taskIndex.has(t.id));
 const selection={total:available.length,included:tasks.length,checklist:0,unfinishedAnalysis:0};
 for(const task of available){
  const reason=exclusionReason(task);
  if(reason==='checklist')selection.checklist++;
  if(reason==='unfinished_analysis')selection.unfinishedAnalysis++;
 }
 const lastTaskChange=(await db.query("SELECT max(created_at) AS at FROM task_events WHERE task_id=ANY($1) AND (kind=ANY($2) OR (data ? 'before' AND data ? 'after'))",[ids,['client_deal_changed','created','task_edited','task_completed','deadline_changed','review_submitted','review_returned','action_undone','task_delegated','delegation_clarification_requested','delegation_clarification_answered','fixed_time_changed','task_reviewers_changed']])).rows[0].at;
 const deadlineHistory=await loadDeadlineHistories(db,[...new Set(approvals.map(a=>a.task_id))]);
 const now=new Date();
 const pet=includePrivate?await ownerPetProgress(db,user,tasks,now):undefined;
 return {quickReviewUntil:includePrivate?await quickReviewDates(db,user.id,ids):{},creatorTaskViews,branchApprovalLeads:branchLeads,analyticsAccess:includePrivate?await analyticsAccess(user,db):null,workDays,pendingAssignments,pendingAssignmentIds,pet,
 deadlineApproverId:hierarchy?.sales_head_id??null,deadlineHistory,approvalScope:scope,lastTaskChange,selection,user,users,bitrixDepartments,latestResults,
 tasks:compactWorkspace?tasks.map(({source_fields,...task})=>({...task,price:task.price??taskPrice({price:task.price,source_fields})})):tasks,
 teamIds,salesTeams,approvals,editRequests,delegationClarifications,controls,approvalComments:(await db.query('SELECT * FROM comments WHERE task_id=ANY($1) AND approval_id IS NOT NULL AND withdrawn_at IS NULL ORDER BY created_at',[ids])).rows,submissions,rules:cfg.config,rulesVersion:cfg.version,serverTime:now.toISOString(),metrics:metrics(tasks,approvals,controls),source:(await db.query('SELECT file_name,sheet_name,row_count,imported_at,assumptions FROM import_batches ORDER BY imported_at DESC LIMIT 1')).rows[0]||null,
 findings:(await db.query("SELECT * FROM findings WHERE task_id=ANY($1) AND status='open'",[ids])).rows.filter(f=>!paused.has(f.task_id)&&(cfg.config.showPlanning||!planningFindings.has(f.rule))),
 events:compactWorkspace?[]:(await db.query('SELECT * FROM task_events WHERE task_id=ANY($1) OR (task_id IS NULL AND $2) ORDER BY created_at DESC LIMIT 250',[ids,globalAccess(user)])).rows,
 notifications:await taskNotifications(user.id,ids,db,{includePersonal:includePrivate,now}),
 reports:(await db.query('SELECT id,day,scope,metrics,rules_version,created_at,kind,activity,slot,formula_version,parameters,summary FROM reports WHERE scope=ANY($1) AND ($2::boolean OR kind<>\'nextday\') ORDER BY created_at DESC LIMIT 100',[reportScopes(user),!!cfg.config.showPlanning])).rows};
 });
}
export async function queueApprovalHistories(user:User){
 return transaction(async db=>{
  const ids=(await visibleTasks(user,db)).map(task=>task.id);
  const {rows}=await db.query<{task_id:string}>(`SELECT DISTINCT a.task_id FROM approvals a JOIN tasks t ON t.id=a.task_id
   WHERE a.task_id=ANY($1) AND a.state='pending' AND a.canceled_at IS NULL AND a.task_version=t.version`,[ids]);
  await queueDeadlineHistories(db,rows.map(row=>row.task_id));
  return {ok:true};
 });
}

export async function detail(user:User,id:string,db:Db=pool,includeDeadlineHistory=false,includePrivate=true) {
 id=await resolveTaskNumber(id,db);
 const [task]=await withTaskClients(await withTaskApprovalWatches(db,[await workspaceTaskForRead(db,id,user)]),db);
 const approvals=(await db.query<Approval>('SELECT * FROM approvals WHERE task_id=$1 ORDER BY created_at DESC',[id])).rows;
 const current=task.status==='completed'?undefined:approvals.find(a=>a.state==='pending'&&!a.canceled_at&&a.task_version===task.version&&a.route[a.current_step]);
 let approvalProgress:TaskApprovalProgress|null=null;
 if(current){
  const step=current.route[current.current_step];
  const waiting=!!current.clarification_requested_at&&!current.clarification_answered_at;
  const people=(await db.query<Pick<User,'id'|'name'>>('SELECT id,name FROM users WHERE id=ANY($1)',[
   waiting?[step.userId,current.requester_id]:[step.userId]
  ])).rows;
  approvalProgress={
   type:current.type,step:current.current_step+1,total:current.route.length,
   label:step.label==='Руководитель филиала'?'Руководитель подразделения':step.label,
   approver:people.find(person=>person.id===step.userId)?.name??null,
   clarificationBy:waiting?people.find(person=>person.id===current.requester_id)?.name??'Автор запроса':null,
   deferredUntil:current.deferred_until,
  };
 }
 const imported=(await db.query<{count:number;resultCount:number;files:unknown;linked:boolean;bitrixId:string|null;exchangeState:string|null;portal:string|null;bitrixUserId:string|null}>(`SELECT
  (SELECT count(*)::int FROM bitrix_task_activity WHERE task_id=$1 AND kind='comment') AS count,
  (SELECT count(*)::int FROM bitrix_task_results WHERE task_id=$1) AS "resultCount",
  (SELECT coalesce(s.raw->'UF_TASK_WEBDAV_FILES',s.raw->'ufTaskWebdavFiles',s.raw->'uf_task_webdav_files')
   FROM bitrix_task_links l JOIN bitrix_task_snapshots s USING(external_id) WHERE l.task_id=$1) AS files,
  EXISTS(SELECT 1 FROM bitrix_task_links WHERE task_id=$1) AS linked,
  (SELECT external_id::text FROM bitrix_task_links WHERE task_id=$1) AS "bitrixId",
  (SELECT COALESCE($3,c.portal,g.portal) FROM bitrix_event_capture c JOIN bitrix_rest_gate g ON g.id=c.id WHERE c.id=1) AS portal,
  COALESCE((SELECT external_id::text FROM bitrix_user_links WHERE user_id=$2),
   (SELECT s.snapshot->>'responsibleId' FROM bitrix_task_links l JOIN bitrix_task_snapshots s USING(external_id) WHERE l.task_id=$1)) AS "bitrixUserId",
  (SELECT state FROM bitrix_operations WHERE task_id=$1 AND state NOT IN ('sent','canceled') ORDER BY sequence LIMIT 1) AS "exchangeState"`,[id,task.assignee_id,process.env.BITRIX_PORTAL??null])).rows[0];
 const hierarchy=await approvalHierarchy(db);
 const deadlineHistory=includeDeadlineHistory&&approvals.length?(await loadDeadlineHistories(db,[id]))[id]??[]:[];
 const personalPlan=includePrivate?await taskPersonalPlan(user,task,db,true):null;
 const assignment=await taskAssignmentSummary(task,personalPlan,db);
 const portal=imported.portal;
 const bitrixTaskUrl=imported.bitrixId&&/^[1-9]\d*$/.test(imported.bitrixUserId??'')&&portal&&/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+bitrix24\.[a-z]{2,6}$/i.test(portal)?
  'https://'+portal+'/company/personal/user/'+imported.bitrixUserId+'/tasks/task/view/'+imported.bitrixId+'/':null;
 const creatorHandoff=(await db.query<{creatorId:string;previousId:string|null;acceptedAt:string|null;name:string;previousName:string|null}>(`SELECT
  h.creator_id AS "creatorId",h.previous_creator_id AS "previousId",h.accepted_at AS "acceptedAt",u.name,p.name AS "previousName"
  FROM task_creator_handoffs h JOIN users u ON u.id=h.creator_id LEFT JOIN users p ON p.id=h.previous_creator_id
  WHERE h.task_id=$1 AND (h.accepted_at IS NOT NULL AND h.creator_id=$2 OR h.accepted_at IS NULL AND coalesce(h.previous_creator_id,h.creator_id)=$2)`,
 [id,task.creator_id])).rows[0]??null;
 const creatorHandoffPending=task.status==='active'&&!!creatorHandoff&&!creatorHandoff.acceptedAt&&isWorkingUser(user,creatorHandoff.creatorId);
 const assigneeChange=task.status==='active'?(await db.query<{revision:string;personId:string;name:string;reason:string}>(`SELECT
  r.revision,r.proposed_id AS "personId",u.name,r.reason FROM task_assignee_requests r JOIN users u ON u.id=r.proposed_id
  WHERE r.task_id=$1 AND r.assignee_id=$2 AND r.creator_id=$3 AND r.decision IS NULL`,[id,task.assignee_id,task.creator_id])).rows[0]??null:null;
 return {creatorHandoffPending,creatorHandoff,assigneeChange,
  participants:(await db.query<Pick<User,'id'|'name'>>('SELECT id,name FROM users WHERE id=ANY($1)',
    [[task.assignee_id,task.creator_id,task.completion_reviewer_id,current?.requester_id,...(current?.route.map(step=>step.userId)??[])].filter(Boolean)])).rows,
  branchApprovalLeads:await branchApprovalLeads(db),task:{...task,bitrix_id:imported.bitrixId},personalPlan,...assignment,deadlineHistory,deadlineApproverId:hierarchy?.sales_head_id??null,approvalScope:approvalScope(hierarchy),approvalProgress,
  approvalObservers:(await db.query<Pick<User,'id'|'name'>>('SELECT u.id,u.name FROM task_approval_observers o JOIN users u ON u.id=o.user_id WHERE o.task_id=$1 ORDER BY u.name',[id])).rows,
  editAccess:task.workspace_read_only?{canEdit:false,canRequest:false,canDecide:false,request:null}:await taskEditAccess(user,task,db),
  reviewerSettings:includePrivate&&!task.workspace_read_only?await taskReviewerSettings(db,user,task):null,
  clientDeal:includePrivate&&!task.workspace_read_only?await taskClientDeal(user,task,db):null,
  canDelegate:includePrivate&&!task.workspace_read_only&&user.role!=='employee'&&!!await actingManager(user,task,db),
  checklist:await taskChecklist(db,user,task,!includePrivate||!!task.workspace_read_only),
  approvalWatch:task.workspace_read_only?null:await approvalWatch(user,task,db),
  delegationClarification:(await db.query<{reason:string;requestedAt:string}>(`SELECT reason,requested_at AS "requestedAt"
   FROM task_delegation_clarifications WHERE task_id=$1 AND resolved_at IS NULL`,[id])).rows[0]??null,
  submissions:(await db.query(`SELECT s.*,coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'name',f.name) ORDER BY f.created_at)
   FROM task_result_files f WHERE f.submission_id=s.id),'[]') AS files
   FROM task_submissions s WHERE withdrawn_at IS NULL AND task_id=$1 ORDER BY round DESC`,[id])).rows,
  comments:(await db.query('SELECT * FROM comments WHERE withdrawn_at IS NULL AND task_id=$1 ORDER BY created_at',[id])).rows,
  bitrixCommentCount:imported.count,bitrixFileCount:Array.isArray(imported.files)?imported.files.length:null,
  bitrixResultCount:imported.resultCount,bitrixLinked:imported.linked,bitrixTaskUrl,bitrixExchangeState:imported.exchangeState,
  events:(await db.query('SELECT * FROM task_events WHERE task_id=$1 ORDER BY created_at DESC',[id])).rows,
  approvals,
  decisions:(await db.query('SELECT d.*,EXISTS(SELECT 1 FROM decision_retractions r WHERE r.decision_id=d.id) retracted FROM decisions d JOIN approvals a ON a.id=d.approval_id WHERE a.task_id=$1 ORDER BY d.created_at',[id])).rows,
  controls:(await db.query('SELECT * FROM control_requests WHERE task_id=$1 ORDER BY created_at DESC',[id])).rows
 };
}
export async function taskBitrixResults(user:User,id:string,allowQueue=true){
 const task=await workspaceTaskForRead(pool,id,user);
 return loadBitrixResults(id,allowQueue&&(!task.workspace_read_only||!!task.approval_access));
}
// A hover never queues a Bitrix refresh or marks anything read.
export async function lastDiscussionText(user:User,id:string){
 await workspaceTaskForRead(pool,id,user);
 const result=await pool.query(`SELECT left(body,400) AS body FROM (
  (SELECT body,created_at AS at FROM comments WHERE task_id=$1 AND withdrawn_at IS NULL AND trim(body)<>''
   ORDER BY created_at DESC LIMIT 1)
  UNION ALL
  (SELECT body,occurred_at FROM bitrix_task_activity a WHERE task_id=$1 AND kind='comment' AND trim(body)<>''
   AND NOT EXISTS(SELECT 1 FROM bitrix_comment_links m WHERE m.task_id=a.task_id AND m.external_id=a.external_id
    AND m.chat_id IS NOT DISTINCT FROM a.chat_id)
   AND NOT EXISTS(SELECT 1 FROM bitrix_operations o WHERE o.task_id=a.task_id AND o.payload->>'kind'='comment'
    AND position('[ruspet:'||o.event_id::text||']' IN a.body)>0)
   ORDER BY occurred_at DESC LIMIT 1)
 ) latest ORDER BY at DESC NULLS LAST LIMIT 1`,[id]);
 return {comment:result.rows[0]?.body??''};
}
export async function taskBitrixDiscussion(user:User,id:string,allowQueue=true,focus?:string):Promise<BitrixDiscussion>{
 const task=await workspaceTaskForRead(pool,id,user);
 allowQueue=allowQueue&&!task.workspace_read_only;
 const portal=process.env.BITRIX_PORTAL;
 const origin=portal&&/^[a-z0-9.-]+$/i.test(portal)?'https://'+portal:null;
 const [stored,links,results]=await Promise.all([
  pool.query<BitrixDiscussion['messages'][number]>(`SELECT external_id,occurred_at,author,body,files FROM bitrix_task_activity a
   WHERE task_id=$1 AND kind='comment' AND NOT EXISTS(
    SELECT 1 FROM bitrix_comment_links m WHERE m.task_id=a.task_id AND m.external_id=a.external_id AND m.chat_id IS NOT DISTINCT FROM a.chat_id)
   AND NOT EXISTS(
    SELECT 1 FROM bitrix_operations o WHERE o.task_id=a.task_id AND o.payload->>'kind'='comment'
    AND position('[ruspet:'||o.event_id::text||']' IN a.body)>0)
   ORDER BY (external_id::text=$2) DESC NULLS LAST,occurred_at DESC,external_id DESC LIMIT 100`,[id,focus??null]),
  pool.query<{external_id:string;state:string|null;stale:boolean|null}>(`SELECT l.external_id::text,q.state,q.updated_at<now()-interval '5 minutes' as stale FROM bitrix_task_links l
   LEFT JOIN bitrix_refresh_queue q ON q.portal=$2 AND q.resource='task_inbound_comments' AND q.external_id=l.external_id::text
   WHERE l.task_id=$1 AND NOT l.live_enabled`,[id,portal??null]),
  loadBitrixResults(id,allowQueue)
 ]);
 const link=links.rows[0];
 let state:BitrixDiscussion['state']='ready';
 if(link?.state==='pending'||link?.state==='failed'||link?.state==='processing')state='pending';
 else if(link?.state==='blocked')state='unavailable';
 else if(link&&(!link.state||link.state==='done'&&link.stale)&&allowQueue&&portal&&process.env.BITRIX_INBOUND_TASKS==='true'){
  await pool.query(`INSERT INTO bitrix_refresh_queue(portal,resource,external_id)
   VALUES($1,'task_inbound_comments',$2)
   ON CONFLICT(portal,resource,external_id) DO UPDATE SET generation=bitrix_refresh_queue.generation+1,
    state='pending',retry_at=NULL,error=NULL,updated_at=now()
   WHERE bitrix_refresh_queue.state='done' AND bitrix_refresh_queue.updated_at<now()-interval '5 minutes'`,[portal,link.external_id]);
  state='pending';
 }
 return {state,origin,messages:stored.rows.map(row=>({...row,files:row.files?.map(file=>publicBitrixFile(file))})),results};
}
async function addCommentCore(user:User,id:string,body:string,approvalId?:string) {
 return transaction(async db=>{
  const task=await taskFor(db,id,user,true,!!approvalId);
  const approval=approvalId?(await db.query('SELECT * FROM approvals WHERE id=$1 AND task_id=$2',[approvalId,id])).rows[0]:null;
  assert(!approvalId||approval,404,'Согласование не найдено для этой задачи.');
  assert(canSee(user,task)||approval&&activeTaskApproval(task,approval)&&approval.route.some((step:Step)=>isWorkingUser(user,step.userId)),
   403,'Обсуждение доступно участникам текущего согласования.');
  const commentId=randomUUID();
  await db.query('INSERT INTO comments(id,task_id,author_id,body,approval_id) VALUES($1,$2,$3,$4,$5)',[commentId,id,user.id,body,approvalId||null]);
  await event(db,id,user.id,'comment',approval?'Сообщение в обсуждении согласования':'Добавлен комментарий',{body,approvalId:approvalId||null,commentId});
  const recipients=approval?[approval.requester_id,approval.route[approval.current_step]?.userId]:[task.assignee_id,task.creator_id];
  const key=commentId;for(const recipient of new Set(recipients.filter(Boolean)))if(!isWorkingUser(user,recipient))await notify(db,id,recipient,`${user.name} · #${id}${approval?' · обсуждение согласования':''}: ${body}`,`comment:${key}:${recipient}`);
  return {commentId};
 });
}
export async function changeOwnComment(actor:User,taskId:string,commentId:string,revision:number,body:string|null){
 return transaction(async db=>{
  const task=await taskFor(db,taskId,actor,true);
  const {rows:[current]}=await db.query<Comment&{revision:number;withdrawn_at:string|null}>(`SELECT * FROM comments
   WHERE id=$1 AND task_id=$2 FOR UPDATE`,[commentId,taskId]);
  assert(current&&canSee(actor,task)&&isWorkingUser(actor,current.author_id),404,'Сообщение недоступно.');
  assert(!current.withdrawn_at&&current.revision===revision,409,'Сообщение изменилось. Обновите обсуждение.');
  if(current.body===body)return {ok:true};
  const {rows:origins}=await db.query<{event_id:string}>(`SELECT o.event_id FROM bitrix_operations o
   JOIN task_events e ON e.id=o.event_id JOIN comments c ON c.id=$2
   WHERE o.task_id=$1 AND o.payload->>'kind'='comment'
   AND (o.payload#>>'{data,commentId}'=c.id::text OR o.payload#>>'{data,commentId}' IS NULL AND e.created_at=c.created_at
    AND e.actor_id=c.author_id AND e.data->>'body'=c.body)
   AND o.state<>'canceled' LIMIT 2`,[taskId,commentId]);
  const eventIds=(await db.query(`SELECT coalesce(
   (SELECT origin_event_id::text FROM bitrix_comment_links WHERE comment_id=$1),
   (SELECT data->>'originEventId' FROM task_events WHERE task_id=$2 AND data->>'commentId'=$1::text
    AND kind IN ('comment_edited','comment_deleted') AND data ? 'originEventId' ORDER BY created_at DESC LIMIT 1)) origin_event_id`,
  [commentId,taskId])).rows[0];
  const originEventId=eventIds?.origin_event_id??(origins.length===1?origins[0].event_id:undefined);
  await db.query(`UPDATE comments SET body=coalesce($2,body),edited_at=now(),
   withdrawn_at=CASE WHEN $2 IS NULL THEN now() END,revision=revision+1 WHERE id=$1`,[commentId,body]);
  // Legacy notification keys were random. Match by transaction time and original text.
  await db.query(`UPDATE outbox o SET withdrawn_at=now() FROM comments c
   WHERE c.id=$1 AND o.task_id=c.task_id AND o.withdrawn_at IS NULL AND
    (o.dedupe_key='comment:'||c.id::text||':'||o.recipient_id OR
     (o.dedupe_key LIKE 'comment:%' AND o.created_at=c.created_at
      AND right(o.body,length($2::text)+2)=': '||$2::text))`,[commentId,current.body]);
  await event(db,taskId,actor.id,body===null?'comment_deleted':'comment_edited',body===null?'Удалён комментарий':'Изменён комментарий',
   {commentId,originEventId,beforeBody:current.body,nextBody:body,fromApproval:!!current.approval_id});
  return {ok:true};
 });
}
export async function refreshTaskFindings(db:Db,task:Task,user:User){
 const scope=await staffWorkIds(db);
 const controlled=controlsTask(task,scope);
 const findings=controlled?evaluate(task,(await config(db)).config,new Date(),await visibleTasks(user,db)):[];
 await db.query("UPDATE findings SET status='resolved' WHERE task_id=$1 AND NOT(rule=ANY($2))",[task.id,findings.map(f=>f.rule)]);
 for(const f of findings)await db.query("INSERT INTO findings(id,task_id,rule,severity,message,status) VALUES($1,$2,$3,$4,$5,'open') ON CONFLICT(task_id,rule) DO UPDATE SET status='open',last_seen=now(),message=excluded.message,severity=excluded.severity",[randomUUID(),task.id,f.rule,f.severity,f.message]);
 if(!controlled)await db.query(`UPDATE outbox o SET withdrawn_at=now() FROM control_requests c
  WHERE c.task_id=$1 AND o.withdrawn_at IS NULL AND (o.dedupe_key='control:'||c.id OR o.dedupe_key LIKE 'remind:'||c.id||':%')`,[task.id]);
 if(!findings.some(f=>f.severity!=='info'))await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[task.id]);
 return findings;
}
export async function runChecks(user:User,now=new Date()) {
 assert(canManage(user),403,'Запуск проверки доступен руководителю.');
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(431002)');
  const cfg=await config(db),scope=await staffWorkIds(db); let found=0;
  const allTasks=await visibleTasks(user,db);
  for(const visible of allTasks.filter(task=>controlsTask(task,scope))) {
   const task=await taskFor(db,visible.id,user,true);
   if(!controlsTask(task,scope)||(await pendingTaskWorkIds(db,[task.id])).has(task.id))continue;
   const findings=evaluate(task,cfg.config,now,allTasks); found+=findings.length;
   await db.query("UPDATE findings SET status='resolved' WHERE task_id=$1 AND NOT(rule=ANY($2))",[task.id,findings.map(f=>f.rule)]);
   for(const f of findings) await db.query("INSERT INTO findings(id,task_id,rule,severity,message,status) VALUES($1,$2,$3,$4,$5,'open') ON CONFLICT(task_id,rule) DO UPDATE SET status='open',last_seen=now(),message=excluded.message,severity=excluded.severity",[randomUUID(),task.id,f.rule,f.severity,f.message]);
   if(findings.some(f=>f.severity!=='info')) {
    const id=randomUUID();
    const inserted=await db.query("INSERT INTO control_requests(id,task_id,assignee_id,state,due_at) VALUES($1,$2,$3,'waiting',$4) ON CONFLICT DO NOTHING",[id,task.id,task.assignee_id,new Date(now.getTime()+cfg.config.reminderMinutes*60000)]);
    if(inserted.rowCount) { await notify(db,task.id,task.assignee_id,`По задаче #${task.id}: ${findings.map(f=>f.message).join('; ')}. Укажите причину, что сделано и дальнейший план.`,`control:${id}`); await event(db,task.id,user.id,'check','Запрошено объяснение по результатам проверки',{rulesVersion:cfg.version,rules:findings.map(f=>f.rule)}); }
   } else await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[task.id]);
  }
  await event(db,null,user.id,'checks_run',`Проверка завершена: найдено нарушений — ${found}`,{rulesVersion:cfg.version});
  await adapters.telegram.dispatch(db); return {found};
 });
}
async function answerControlCore(user:User,id:string,input:{reason:string;progress:string;plan:string}) {
 return transaction(async db=>{
  const control=(await db.query('SELECT * FROM control_requests WHERE id=$1 FOR UPDATE',[id])).rows[0] as ControlRequest;
  assert(control,404,'Запрос не найден.'); const task=await taskFor(db,control.task_id,user);
  assert(user.id===control.assignee_id || user.role==='admin',403,'Ответ даёт исполнитель задачи.');
  assert(['waiting','escalated'].includes(control.state),409,'На этот запрос уже ответили.');
  const cfg=await config(db);
  for(const text of Object.values(input)) assert(text.trim().length>=cfg.config.responseMinLength,400,`Заполните каждое поле: минимум ${cfg.config.responseMinLength} символов.`);
  await db.query("UPDATE control_requests SET state='answered',reason=$2,progress=$3,plan=$4 WHERE id=$1",[id,input.reason,input.progress,input.plan]);
  await db.query("INSERT INTO comments(id,task_id,author_id,body,kind) VALUES($1,$2,$3,$4,'explanation')",[randomUUID(),task.id,user.id,`Причина: ${input.reason}\nСделано: ${input.progress}\nПлан: ${input.plan}`]);
  await event(db,task.id,user.id,'explanation','Получено структурированное объяснение',{controlId:id,...input});await notify(db,task.id,task.creator_id,'Получен ответ по задаче #'+task.id+'. Причина, результат и план сохранены.', 'answer:'+id);
 });
}
async function routeFor(db:Db,task:Task,selectors:Rules['routes']['deadline'],lowBudgetApprovalLimit?:number):Promise<Step[]> {
 const users=(await db.query('SELECT * FROM users ORDER BY id')).rows as User[];
 const labels={branchManager:'Руководитель филиала',salesHead:'Руководитель продаж',director:'Директор',creator:'Постановщик'};
 const bindings=selectors.includes('branchManager')?await branchApprovalLeads(db):[];
 const assigned=bindings.some(item=>branchCovers(item.branchId,task.branch_id))?await resolveBranchApprovalLead(db,task):null;
 const route=selectors.map(selector=>{
  const scoped=selector==='branchManager'?(assigned??branchApprover(users,task)):undefined;
  const matches=selector==='branchManager'?(scoped?[scoped]:[]):users.filter(u=>selector==='creator'?u.id===task.creator_id:u.role===(selector==='salesHead'?'sales_head':'director'));
  assert(matches.length===1,422,matches.length?`Неоднозначный маршрут: несколько согласующих «${labels[selector]}». Настройте реальные роли и филиалы.`:`Не назначен согласующий: ${labels[selector]}`);return {userId:matches[0].id,label:labels[selector]};
 });
 return route.filter((step,index)=>selectors[index]!=='salesHead'||
  !selectors.some((selector,position)=>selector==='branchManager'&&route[position].userId===step.userId));
}
export async function legacyDeadlineSteps(db:Db,task:Task,requester:string,selectors:Rules['routes']['deadline'],lowBudgetApprovalLimit?:number):Promise<Step[]>{
 const hierarchy=await approvalHierarchy(db,true);
 const lowRoute=lowBudgetDeadlineRoute(task,requester,lowBudgetApprovalLimit);
 const creatorRoute=lowRoute!==undefined?lowRoute:hierarchy?.creator_first?await creatorFirstRoute(db,hierarchy,task,requester,undefined,lowBudgetApprovalLimit):undefined;
 const direct=creatorRoute===null||creatorRoute===undefined&&!requiresDeadlineApproval(hierarchy,task,requester,lowBudgetApprovalLimit);
 if(direct)return [];
 const route=creatorRoute??(hierarchy?await hierarchyRoute(db,hierarchy,task,requester,lowBudgetApprovalLimit):await routeFor(db,task,selectors));
 assert(route.length>0,422,'Маршрут не настроен.');
 return route;
}

async function deadlineApprovalRoute(db:Db,task:Task,user:User,rules:Rules,selected:string[],preview=false){
 const requester=[task.creator_id,task.assignee_id].find(id=>isWorkingUser(user,id))??user.id;
 const [watched]=await withTaskApprovalWatches(db,[task]);
 const {letter,sales}=taskApprovalPolicy(watched);
 const base=await policyApprovalSteps(db,task,requester,()=>legacyDeadlineSteps(db,task,requester,rules.routes.deadline,rules.lowBudgetApprovalLimit));
 const reason=letter==='В'?'Код «В» отправляет запрос руководителю продаж.':letter==='П'?
  'Код «П» направляет запрос постановщику.'+(sales?' Важную задачу также согласует руководитель продаж.':''):
  sales?(task.important?'Важную задачу согласует руководитель продаж.':'Руководитель продаж взял задачу на контроль.'):letter==='З'?'По коду «З» исполнитель меняет срок сам.':
  base.length?'Основные этапы определены по участникам задачи и настройкам согласования.':'Для этой задачи основной этап согласования не требуется.';
 const built=await buildTaskReviewerRoute(db,task,user,base,task.deadline_reviewers??[],selected,'deadline',preview);
 assert(!built.route.some(step=>isWorkingUser(user,step.userId)),422,'Согласовать собственный запрос нельзя.');
 return {...built,reason};
}

type DeadlineImportPreview={task:Task;deadline:string;reason:string};
export async function previewDeadlineApproval(user:User,id:string,selected:string|string[]=[],change?:DeadlineImportPreview):Promise<DeadlineRoutePreview>{
 return transaction(async db=>{
  const current=await taskFor(db,id,user);
  const task=change?.task??current;
  if(change)assert(current.version===task.version&&current.id===task.id&&canRequest(user,current),409,'Проверьте права на перенос и актуальность задачи.');
  assert(canRequest(user,task),403,'У вас нет права запрашивать изменение.');
  assert(task.status==='active'||task.status==='review',409,'Задача уже завершена.');
  assert(!task.fixed_start,409,'У задачи фиксированное время. Сначала снимите фиксацию.');
  const rules=(await config(db)).config;
  if(change){
   assert(!(await db.query("SELECT 1 FROM approvals WHERE task_id=$1 AND state='pending' LIMIT 1",[id])).rowCount,409,'У задачи уже есть активное согласование.');
   const required=requiresDeadlineReason(task);
   assert(!required||change.reason.trim().length>=rules.responseMinLength,400,'Заполните «Обоснование срока», минимум '+rules.responseMinLength+' символов.');
   assert(Date.parse(change.deadline)>Date.now(),400,'Новый срок должен быть в будущем.');
   validateDeadlinePolicy(change.deadline,change.reason,required);
   await assertDelegationDeadline(db,task,change.deadline);
  }
  const {route,reason,candidates,remaining}=await deadlineApprovalRoute(db,task,user,rules,
   typeof selected==='string'?[selected]:selected,true);
  const people=route.length?(await db.query<Pick<User,'id'|'name'>>('SELECT id,name FROM users WHERE id=ANY($1)',[route.map(step=>step.userId)])).rows:[];
  return {route:route.map(step=>({...step,name:people.find(person=>person.id===step.userId)?.name??step.userId})),reason,candidates,remaining};
 });
}
export async function previewCompletionApproval(user:User,id:string,selected:string[]=[]){
 return transaction(async db=>{
  const task=await taskFor(db,id,user);
  assert(canRequest(user,task)&&task.status==='active',403,'Согласующих можно выбрать при сдаче открытой задачи.');
  const requester=[task.creator_id,task.assignee_id].find(id=>isWorkingUser(user,id))??user.id;
  const base=await completionPolicySteps(db,task,requester);
  const {route,candidates,remaining}=await buildTaskReviewerRoute(db,task,user,
   base.filter(step=>!selected.length||step.userId!==requester),task.completion_reviewers??[],selected,'completion',true);
  const names=route.length?(await db.query<Pick<User,'id'|'name'>>('SELECT id,name FROM users WHERE id=ANY($1)',[route.map(s=>s.userId)])).rows:[];
  return {candidates,remaining,route:route.map(step=>({...step,name:names.find(person=>person.id===step.userId)?.name??step.label}))};
 });
}

type LinkedDeadlines={source:string;tasks:{id:string;version:number}[]};
async function linkedDeadlineTasks(db:Db,task:Task){
 assert(task.parent_id&&task.deadline,409,'Для совместного переноса у подзадачи должны быть основной крайний срок и родительская задача.');
 const {rows}=await db.query<Task>(`SELECT * FROM ruspet_work_tasks WHERE id<>$1 AND
  (id=$2 OR parent_id=$2 AND status IN ('active','review')) ORDER BY id FOR UPDATE`,[task.id,task.parent_id]);
 assert(rows.some(row=>row.id===task.parent_id),409,'Основная задача недоступна.');
 return rows;
}
async function shiftedDeadlines(db:Db,tasks:Task[],source:string,deadline:string,reason:string){
 const shift=Date.parse(deadline)-Date.parse(source);
 const pending=(await db.query('SELECT 1 FROM approvals WHERE task_id=ANY($1) AND state=\'pending\' AND canceled_at IS NULL LIMIT 1',[tasks.map(task=>task.id)])).rowCount;
 assert(!pending,409,'У одной из связанных задач уже есть согласование.');
 return tasks.map(task=>{
  assert(task.status==='active'&&task.deadline&&!task.fixed_start,409,'Для совместного переноса связанные задачи должны быть в работе и иметь крайний срок без фиксации времени.');
  const next=new Date(Date.parse(task.deadline)+shift);
  assert(+next>Date.now(),409,'После сдвига один из связанных сроков окажется в прошлом.');
  validateDeadlinePolicy(next.toISOString(),reason);
  return {task,deadline:next.toISOString()};
 });
}
async function applyLinkedDeadlines(db:Db,user:User,source:Task,updates:Awaited<ReturnType<typeof shiftedDeadlines>>,reason:string){
 for(const {task,deadline} of updates){
  const {rows:[after]}=await db.query<Task>('UPDATE tasks SET deadline=$2,transfer_count=transfer_count+1,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[task.id,deadline]);
  await adapters.tasks.applyApprovedChange(db,after,task.version);
  await event(db,task.id,user.id,'deadline_changed','Срок сдвинут вместе с задачей #'+source.id,{before:task,after,reason,linkedTaskId:source.id});
  await refreshTaskFindings(db,after,user);
 }
 for(const {task,deadline} of updates)await assertDelegationDeadline(db,task,deadline);
 await assertDelegationDeadline(db,source,source.deadline);
 await event(db,source.id,user.id,'linked_deadlines_changed','Сдвинуты сроки связанных задач',{taskIds:updates.map(item=>item.task.id)});
}
async function requestApprovalCore(user:User,id:string,input:{type:'deadline'|'completion';reason:string;plan?:string;proposedDeadline?:string;plannedDay?:string;expectedVersion:number;additionalReviewerId?:string;additionalReviewerIds?:string[];expectedRoute?:string[];moveLinked?:boolean}) {
 return transaction(async db=>{
  const task=await taskFor(db,id,user,true); assert(canRequest(user,task),403,'У вас нет права запрашивать изменение.');
  if(input.type==='completion'){
   await requireTaskAcceptance(user,task,db);
   assert(!bitrixAllowsDirectCompletion(task),409,'Приёмка отключена в Битрикс24. Выберите «Завершить задачу».');
  }
  assert(task.version===input.expectedVersion,409,'Задача изменилась. Обновите карточку.');
  assert((task.status==='active'||task.status==='review'),409,'Задача уже завершена.');
  const pending=(await db.query<Approval>("SELECT * FROM approvals WHERE task_id=$1 AND state='pending' FOR UPDATE",[id])).rows[0];
  assert(!pending||input.type==='completion'&&pending.type==='deadline',409,'У задачи уже есть активное согласование.');
  const cfg=await config(db),min=cfg.config.responseMinLength;
  const plan=input.type==='completion'?input.plan?.trim()??'':'';
  const reasonRequired=input.type!=='deadline'||requiresDeadlineReason(task);
  assert(!reasonRequired||input.reason.trim().length>=min,400,`Причина запроса: минимум ${min} символов.`);
  if(input.type==='completion'&&taskRequiresResult(task))assert(plan.length>=min,400,`Результат: минимум ${min} символов.`);
  if(input.type==='deadline') { assert(!task.fixed_start,409,'У задачи фиксированное время. Сначала снимите фиксацию.'); validateDeadlinePolicy(input.proposedDeadline,input.reason,reasonRequired); assert(input.proposedDeadline&&new Date(input.proposedDeadline)>new Date(),400,'Новый срок должен быть в будущем.'); assert(new Date(input.proposedDeadline).getTime()!==new Date(task.deadline||0).getTime(),400,'Новый срок совпадает с текущим.'); }
  const linked=input.type==='deadline'&&input.moveLinked?await linkedDeadlineTasks(db,task):[];
  assert(linked.every(item=>canSee(user,item)&&canRequest(user,item)),403,'Для совместного переноса нужен доступ к каждой связанной задаче.');
  const linkedChanges=linked.length?await shiftedDeadlines(db,linked,task.deadline!,input.proposedDeadline!,input.reason):[];
  if(input.type==='deadline'&&!linked.length)await assertDelegationDeadline(db,task,input.proposedDeadline!);
  const planningIntent=input.type==='deadline'&&input.plannedDay?
   await capturePlanningIntent(db,user,task,input.plannedDay,input.proposedDeadline!):null;
  const selected=input.additionalReviewerIds??(input.additionalReviewerId?[input.additionalReviewerId]:[]);
  const deadlineRoute=input.type==='deadline'?await deadlineApprovalRoute(db,task,user,cfg.config,selected):null;
  const requester=[task.creator_id,task.assignee_id].find(id=>isWorkingUser(user,id))??user.id;
  const {route,additional}=deadlineRoute??await buildTaskReviewerRoute(db,task,user,await completionPolicySteps(db,task,requester),
   task.completion_reviewers??[],selected,'completion');
  if(input.expectedRoute)assert(input.expectedRoute.length===route.length&&route.every((step,i)=>step.userId===input.expectedRoute![i]),
   409,'Маршрут согласования изменился. Проверьте согласующих и отправьте запрос заново.');
  if(deadlineRoute&&!route.length){
   assert(linked.every(item=>isWorkingUser(user,item.creator_id)&&isWorkingUser(user,item.assignee_id)),409,'Для совместного переноса выберите согласующего.');
   await event(db,id,user.id,'approval_requested','Запрошен перенос срока',{
    oldDeadline:task.deadline,newDeadline:input.proposedDeadline,reason:input.reason,direct:true});
   const next=(await db.query<Task>('UPDATE tasks SET deadline=$2,transfer_count=transfer_count+1,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[id,input.proposedDeadline])).rows[0];
   await adapters.tasks.applyApprovedChange(db,next,task.version);
   await event(db,id,user.id,'deadline_changed','Изменён крайний срок',{before:task,after:next,reason:input.reason});
   await applyPlanningIntent(db,next,planningIntent,user.id);
   if(linkedChanges.length)await applyLinkedDeadlines(db,user,next,linkedChanges,input.reason);
   await refreshTaskFindings(db,next,user);
   return {id,applied:true};
  }
  assert(route.length>0,422,'Завершите свою задачу напрямую.');
  if(pending)await cancelTaskApproval(db,pending,user.id,'Запрос на перенос снят при сдаче результата');
  const review=input.type==='completion'&&task.status==='active';
  const after=review?(await db.query<Task>("UPDATE tasks SET status='review',version=version+1,updated_at=now() WHERE id=$1 RETURNING *",[id])).rows[0]:task;
  if(review){
   await adapters.tasks.applyApprovedChange(db,after,task.version);
   await db.query(`INSERT INTO task_submissions(id,task_id,round,result,author_id,state)
    SELECT $1,$2,coalesce(max(round),0)+1,$3,$4,'review' FROM task_submissions WHERE task_id=$2`,[randomUUID(),id,plan,user.id]);
   await event(db,id,user.id,'review_submitted','Запрошено закрытие задачи',{before:task,after,comment:plan,waitingForApproval:true,
    localReview:route.length>1||route[0].userId!==after.creator_id||additional.length>0||
     route.some(step=>step.requiredByPolicy==='sales')});
   await refreshTaskFindings(db,after,user);
  }
  const approvalId=randomUUID();
  const portalDeadline=input.type==='deadline'?(await db.query<{deadline:string|null}>(`SELECT s.snapshot->>'deadline' AS deadline
   FROM bitrix_task_links l JOIN bitrix_task_snapshots s USING(external_id)
   WHERE l.task_id=$1 AND s.snapshot ? 'deadline'`,[id])).rows[0]:undefined;
  await db.query("INSERT INTO approvals(id,task_id,requester_id,type,reason,plan,proposed_deadline,task_version,state,route,route_version,additional_reviewers) VALUES($1,$2,$3,$4,$5,$6,$7,$8,'pending',$9,$10,$11)",[approvalId,id,user.id,input.type,input.reason,plan,input.proposedDeadline||null,after.version,JSON.stringify(route),cfg.version,additional]);
  if(planningIntent)await db.query('UPDATE approvals SET planning_intent=$2 WHERE id=$1',[approvalId,JSON.stringify(planningIntent)]);
  if(linked.length)await db.query('UPDATE approvals SET linked_deadlines=$2 WHERE id=$1',[approvalId,
   JSON.stringify({source:task.deadline,tasks:linked.map(({id,version})=>({id,version}))} satisfies {source:string|null;tasks:LinkedDeadlines['tasks']})]);
  await db.query("UPDATE outbox SET withdrawn_at=now() WHERE task_id=$1 AND read_at IS NULL AND withdrawn_at IS NULL AND (dedupe_key LIKE 'control:%' OR dedupe_key LIKE 'remind:%')",[id]);
  await event(db,id,user.id,'approval_requested',input.type==='deadline'?'Запрошен перенос срока':'Запрошено закрытие задачи',{approvalId,oldDeadline:task.deadline,newDeadline:input.proposedDeadline,
   ...(portalDeadline?{portalDeadlineAtRequest:portalDeadline.deadline}:{}),version:after.version,reason:input.reason,...(plan?{plan}:{}),route});
  await queueDeadlineHistories(db,[id]);
  if(route[0].userId!==user.id)
   await notify(db,id,route[0].userId,`Требуется решение по задаче #${id}: ${input.reason}`,`approval:${approvalId}:0`);
  await adapters.telegram.dispatch(db);
  return {id:approvalId};
 });
}
export async function decideCore(user:User,id:string,input:{decision:'approve'|'reject'|'later'|'clarify';comment:string;expectedStep?:number;expectedRevision?:number;approvedDeadline?:string;remindMinutes?:number;forwardToBranch?:boolean}) {
 return transaction(async db=>{
  const first=(await db.query('SELECT task_id FROM approvals WHERE id=$1',[id])).rows[0]; assert(first,404,'Согласование не найдено.');
  const task=await taskFor(db,first.task_id,user,true,true);
  const a=(await db.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE',[id])).rows[0] as Approval;
  assert(input.expectedRevision===undefined?a.action_revision===1:input.expectedRevision===a.action_revision,409,'Версия согласования изменилась. Откройте актуальную задачу, чтобы проверить этап и решение.');
  assert(input.expectedStep===undefined||input.expectedStep===a.current_step,409,'Этот этап уже завершён. Откройте актуальное решение.');
  assert(a.state==='pending',409,a.state==='stale'?'Запрос устарел из-за изменения задачи. В актуальной карточке можно посмотреть текущий статус и срок.':'Этот запрос уже обработан. Откройте актуальную задачу, чтобы посмотреть решение.');
  assert(!a.task_change?.routeIssue,409,'Нужен другой согласующий. Проверьте участников и маршрут задачи.');
  const hierarchy=await approvalHierarchy(db);
  if(a.type==='completion'&&!a.cancel_task&&a.route[a.current_step]?.label!==additionalReviewerLabel&&!a.route[a.current_step]?.substituteFor&&
   !a.route[a.current_step]?.requiredByPolicy)assert(canReview(user,task),403,'Результат принимает постановщик задачи.');
  else assert(!isWorkingUser(user,a.requester_id),403,'Нельзя согласовать собственный запрос.');
  const approverId=a.route[a.current_step]?.userId;
  assert(approverId&&isWorkingUser(user,approverId),403,'Сейчас решение принимает другой согласующий.');
  assert(!a.clarification_requested_at||a.clarification_answered_at,409,'Сначала дождитесь ответа на уточнение.');
  if(a.task_version!==task.version) {
   await db.query("UPDATE approvals SET state='stale' WHERE id=$1",[id]); await event(db,task.id,user.id,'approval_stale','Согласование остановлено: задача изменилась',{approvalId:id});
   return {state:'stale'};
  }
  if(a.branch_review_user_id&&approverId===a.branch_review_user_id){
   const lead=await resolveBranchApprovalLead(db,task);
   assert(lead.id===a.branch_review_user_id,409,'Руководитель филиала изменился. Откройте актуальный маршрут.');
  }
  const decisionRules=input.forwardToBranch||input.approvedDeadline!==undefined?(await config(db)).config:undefined;
  if(input.forwardToBranch){
   assert(input.decision==='approve'&&canForwardDeadlineToBranch(approverId,a,task,decisionRules?.lowBudgetApprovalLimit),403,'Передать низкобюджетный перенос руководителю филиала может постановщик на своём этапе.');
   const lead=await resolveBranchApprovalLead(db,task);
   assert(!isWorkingUser(user,lead.id)&&lead.id!==a.requester_id,422,'Руководитель филиала не может повторно согласовать свой запрос или собственный этап.');
   const previousRoute=a.route;
   a.route=[...a.route.slice(0,a.current_step+1),{userId:lead.id,label:'Руководитель филиала'},
    ...a.route.slice(a.current_step+1).filter(step=>step.userId!==lead.id)];
   a.branch_review_user_id=lead.id;
   await db.query('UPDATE approvals SET route=$2,branch_review_user_id=$3,action_revision=action_revision+1 WHERE id=$1',[id,JSON.stringify(a.route),lead.id]);
   await event(db,task.id,user.id,'approval_branch_requested','Постановщик передал перенос руководителю филиала',{approvalId:id,previousRoute,route:a.route,branch:task.branch_id,approverId:lead.id});
  }
  if(input.approvedDeadline!==undefined){
   assert(input.decision==='approve'&&canSetApprovedDeadline(approverId,a,task,{
    deadlineApproverId:hierarchy?.sales_head_id,creatorApproverId:hierarchy?.creator_approver_id,lowBudgetApprovalLimit:decisionRules?.lowBudgetApprovalLimit
   }),403,'Для этого запроса итоговый крайний срок изменить нельзя.');
   assert(Date.parse(input.approvedDeadline)>Date.now(),400,'Итоговый крайний срок должен быть в будущем.');
  }
  const deadlineOverride=input.approvedDeadline&&Date.parse(input.approvedDeadline)!==Date.parse(a.approved_deadline??a.proposed_deadline??'')?
   new Date(input.approvedDeadline).toISOString():null;
  let deadlineComment=deadlineOverride?input.comment.trim():'';
  if(deadlineOverride)validateDeadlinePolicy(deadlineOverride,deadlineComment,requiresDeadlineReason(task));
  if(input.decision==='reject'||input.decision==='clarify')
   assert(input.comment.trim().length>=5,400,'Комментарий к решению обязателен, минимум 5 символов.');
  await db.query(`UPDATE outbox SET read_at=now() WHERE recipient_id=$1 AND task_id=$2 AND read_at IS NULL
   AND split_part(dedupe_key,':',1) IN ('approval','clarification-answer','defer')
   AND split_part(dedupe_key,':',2)=$3`,[approverId,task.id,id]);
  if(input.decision==='clarify') {
   await db.query(`UPDATE approvals SET clarification_question=$2,clarification_answer=NULL,clarification_requested_at=now(),
    clarification_answered_at=NULL,deferred_until=NULL,action_revision=action_revision+1 WHERE id=$1`,[id,input.comment]);
   await db.query("INSERT INTO comments(id,task_id,author_id,body,kind,approval_id) VALUES($1,$2,$3,$4,'clarification',$5)",[randomUUID(),task.id,user.id,`Уточнение по согласованию: ${input.comment}`,id]);
   await event(db,task.id,user.id,'approval_clarification_requested','Согласующий запросил уточнение',{approvalId:id,step:a.current_step,question:input.comment});
   await notify(db,task.id,a.requester_id,`По задаче #${task.id} нужен ответ: ${input.comment}`,`clarify:${id}:${a.action_revision+1}`);
   await adapters.telegram.dispatch(db);return {state:'pending',clarification:'requested'};
  }
  await db.query('INSERT INTO decisions(id,approval_id,actor_id,step_index,decision,comment) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),id,user.id,a.current_step,input.decision,input.comment]);
  if(deadlineOverride&&deadlineComment)
   await db.query("INSERT INTO comments(id,task_id,author_id,body,kind,approval_id) VALUES($1,$2,$3,$4,'deadline_override',$5)",
    [randomUUID(),task.id,user.id,'Комментарий к сроку '+moscowDeadline(deadlineOverride)+' МСК: '+deadlineComment,id]);
  if(a.type==='completion'&&input.comment.trim()&&(input.decision==='approve'||input.decision==='reject'))
   await db.query("INSERT INTO comments(id,task_id,author_id,body,kind,approval_id) VALUES($1,$2,$3,$4,'review',$5)",[randomUUID(),task.id,user.id,input.comment,id]);
  if(input.decision==='later') {
   const cfg=await config(db); await db.query("UPDATE approvals SET deferred_until=now()+($2 * interval '1 minute') WHERE id=$1",[id,input.remindMinutes||approvalReminderMinutes(cfg.config)]);
   await event(db,task.id,user.id,'approval_later','Согласующий вернётся к решению позже',{approvalId:id,comment:input.comment}); return {state:'pending'};
  }
  if(input.decision==='reject') {
   await db.query("UPDATE approvals SET state='rejected',deferred_until=NULL WHERE id=$1",[id]);
   if(a.type==='completion'&&task.status==='review'){
    const returned=(await db.query<Task>("UPDATE tasks SET status='active',version=version+1,updated_at=now() WHERE id=$1 RETURNING *",[task.id])).rows[0];
    await adapters.tasks.applyApprovedChange(db,returned,task.version);
    await db.query("UPDATE task_submissions SET state='returned',reviewer_id=$2,remark=$3,decided_at=now() WHERE task_id=$1 AND state='review' AND withdrawn_at IS NULL",[task.id,user.id,input.comment]);
    await event(db,task.id,user.id,'review_returned','Результат возвращён в работу',{approvalId:id,before:task,after:returned,comment:input.comment});
    await refreshTaskFindings(db,returned,user);
    if(task.assignee_id!==a.requester_id&&!isWorkingUser(user,task.assignee_id))await notify(db,task.id,task.assignee_id,'Результат по задаче #'+task.id+' возвращён. '+input.comment,'review-return:'+id);
   }
   await event(db,task.id,user.id,'approval_rejected','В изменении отказано',{approvalId:id,comment:input.comment});
   if(!isWorkingUser(user,a.requester_id))await notify(db,task.id,a.requester_id,`По задаче #${task.id} отказано. ${input.comment}`,`rejected:${id}`);
  } else if(a.current_step<a.route.length-1) {
   await db.query(`UPDATE approvals SET current_step=current_step+1,deferred_until=NULL,approved_deadline=COALESCE($2,approved_deadline),
    clarification_question=NULL,clarification_answer=NULL,clarification_requested_at=NULL,clarification_answered_at=NULL WHERE id=$1`,[id,input.approvedDeadline??null]);
   await event(db,task.id,user.id,'step_approved',`Этап согласован: ${a.route[a.current_step].label}`,{approvalId:id,comment:input.comment,approvedDeadline:input.approvedDeadline??a.approved_deadline,deadlineOverride});
   const next=a.route[a.current_step+1];
   await notify(db,task.id,next.userId,`Требуется ваше решение по задаче #${task.id}`,`approval:${id}:${a.current_step+1}`);
  } else {
   const approvedDeadline=a.type==='deadline'?(input.approvedDeadline??a.approved_deadline??a.proposed_deadline):null;
   const deadlineAlreadySet=!!approvedDeadline&&Date.parse(approvedDeadline)===Date.parse(task.deadline??'');
   if(a.type==='deadline'&&!deadlineAlreadySet)assert(approvedDeadline&&Date.parse(approvedDeadline)>Date.now(),409,'Предложенный срок уже прошёл. Выберите актуальный срок или отклоните запрос.');
   const linked=a.type==='deadline'?a.linked_deadlines:null;
   let linkedChanges:Awaited<ReturnType<typeof shiftedDeadlines>>=[];
   if(linked&&approvedDeadline){
    const tasks=await linkedDeadlineTasks(db,task);
    assert(linked.source===task.deadline&&tasks.length===linked.tasks.length&&tasks.every((item,i)=>item.id===linked.tasks[i].id&&item.version===linked.tasks[i].version),
     409,'Связанные задачи изменились. Нужен новый запрос на совместный перенос.');
    linkedChanges=await shiftedDeadlines(db,tasks,linked.source,approvedDeadline,input.comment||a.reason);
   }else if(a.type==='deadline'&&!deadlineAlreadySet)await assertDelegationDeadline(db,task,approvedDeadline);
   const deadlineChangedByApprover=!!approvedDeadline&&Date.parse(approvedDeadline)!==Date.parse(a.proposed_deadline??'');
   const next=deadlineAlreadySet?task:a.type==='deadline'?
    (await db.query('UPDATE tasks SET deadline=$2,transfer_count=transfer_count+1,version=version+1,updated_at=now() WHERE id=$1 RETURNING *',[task.id,approvedDeadline])).rows[0]:
    (await db.query("UPDATE tasks SET status=$2,completed_at=CASE WHEN $2='completed' THEN now() END,version=version+1,updated_at=now() WHERE id=$1 RETURNING *",[task.id,a.cancel_task?'canceled':'completed'])).rows[0];
   if(!deadlineAlreadySet)await adapters.tasks.applyApprovedChange(db,next,task.version);
   if(linkedChanges.length)await applyLinkedDeadlines(db,user,next,linkedChanges,input.comment||a.reason);
   if(a.type==='completion')await db.query("UPDATE task_submissions SET state=$4,reviewer_id=$2,remark=$3,decided_at=now() WHERE task_id=$1 AND state='review' AND withdrawn_at IS NULL",[task.id,user.id,input.comment||null,a.cancel_task?'withdrawn':'accepted']);
   if(a.cancel_task){
    await db.query('UPDATE task_reminders SET enabled=false WHERE task_id=$1',[task.id]);
    await db.query('UPDATE task_alerts SET canceled_at=now() WHERE task_id=$1 AND canceled_at IS NULL',[task.id]);
    await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[task.id]);
   }
   await db.query("UPDATE approvals SET state='approved',approved_deadline=$2,deferred_until=NULL WHERE id=$1",[id,approvedDeadline]);
   await event(db,task.id,user.id,deadlineAlreadySet?'deadline_confirmed':a.type==='deadline'?'deadline_changed':a.cancel_task?'task_canceled':'task_completed',deadlineAlreadySet?'Перенос согласован. Предложенный крайний срок уже установлен.':a.type==='deadline'?'Перенос согласован, крайний срок изменён':a.cancel_task?'Отмена согласована, задача отменена':'Закрытие согласовано, задача завершена',{approvalId:id,before:task,after:next,comment:input.comment,reason:a.reason,...(a.type==='deadline'?{proposedDeadline:a.proposed_deadline,approvedDeadline}:{plan:a.plan})});
   if(approvedDeadline)await applyPlanningIntent(db,next,(a as Approval&{planning_intent?:PlanningIntent}).planning_intent,user.id);
   if(a.type==='completion'&&task.assignee_id!==a.requester_id&&!isWorkingUser(user,task.assignee_id))await notify(db,task.id,task.assignee_id,(a.cancel_task?'Задача #'+task.id+' отменена.':'Результат по задаче #'+task.id+' принят.'),'review-accepted:'+id);
   // Re-evaluate the affected task in the same transaction; no stale violations in the UI.
   const cfg=await config(db), remaining=evaluate(next,cfg.config,new Date(),await visibleTasks(user,db));
   await db.query("UPDATE findings SET status='resolved' WHERE task_id=$1 AND NOT(rule=ANY($2))",[task.id,remaining.map(f=>f.rule)]);
   if(!remaining.length) await db.query("UPDATE control_requests SET state='resolved' WHERE task_id=$1 AND state<>'resolved'",[task.id]);
   if(approvedDeadline){
    if(deadlineChangedByApprover&&!deadlineOverride&&a.approved_deadline){
     const prior=(await db.query<{comment:string}>(`SELECT e.data->>'comment' AS comment FROM task_events e
      WHERE e.task_id=$1 AND e.kind='step_approved' AND e.data->>'approvalId'=$2 AND e.data->>'deadlineOverride'=$3
      AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
      ORDER BY e.created_at DESC,e.id DESC LIMIT 1`,[task.id,id,new Date(approvedDeadline).toISOString()])).rows[0];
     deadlineComment=prior?.comment.trim()??'';
    }
    const original=a.proposed_deadline?moscowDeadline(a.proposed_deadline):null;
    const text=`${user.name} · Перенос задачи #${task.id} согласован. ${deadlineAlreadySet?'Крайний срок уже установлен':'Крайний срок изменён'} на ${moscowDeadline(approvedDeadline)} МСК.`
     +(deadlineChangedByApprover&&original?` В запросе был указан ${original} МСК.`:'')
     +(deadlineComment?`\nКомментарий: ${deadlineComment}`:'');
    if(!isWorkingUser(user,a.requester_id))await notify(db,task.id,a.requester_id,text,`approved:${id}`);
    if(deadlineChangedByApprover&&task.assignee_id!==a.requester_id&&!isWorkingUser(user,task.assignee_id))
     await notify(db,task.id,task.assignee_id,text,`approved-assignee:${id}`);
   }
  }
  await adapters.telegram.dispatch(db); return {state:input.decision==='reject'?'rejected':a.current_step===a.route.length-1?'approved':'pending'};
 });
}
const deadlineClock=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'});
function moscowDeadline(value:string){return deadlineClock.format(new Date(value));}
async function answerClarificationCore(user:User,id:string,answer:string,expectedRevision?:number){
 return transaction(async db=>{
  const found=(await db.query('SELECT task_id FROM approvals WHERE id=$1',[id])).rows[0];assert(found,404,'Согласование не найдено.');
  const task=await taskFor(db,found.task_id,user,true);
  const a=(await db.query('SELECT * FROM approvals WHERE id=$1 FOR UPDATE',[id])).rows[0] as Approval;
  assert(isWorkingUser(user,a.requester_id),403,'Ответить может автор запроса.');
  assert(a.state==='pending'&&!a.canceled_at&&a.task_version===task.version&&!a.task_change?.routeIssue&&
   a.clarification_requested_at&&!a.clarification_answered_at,409,'Здесь не ожидается уточнение.');
  assert(expectedRevision===undefined||expectedRevision===a.action_revision,409,'Вопрос обновился. Откройте согласование и ответьте на актуальный вопрос.');
  await db.query('UPDATE approvals SET clarification_answer=$2,clarification_answered_at=now(),action_revision=action_revision+1 WHERE id=$1',[id,answer]);
  await db.query("INSERT INTO comments(id,task_id,author_id,body,kind,approval_id) VALUES($1,$2,$3,$4,'clarification',$5)",[randomUUID(),a.task_id,user.id,`Ответ на уточнение: ${answer}`,id]);
  await event(db,a.task_id,user.id,'approval_clarification_answered','Автор запроса ответил на уточнение',{approvalId:id,step:a.current_step,answer});
  await db.query("UPDATE outbox SET withdrawn_at=now() WHERE recipient_id=$1 AND dedupe_key LIKE $2 AND read_at IS NULL AND withdrawn_at IS NULL",
   [user.id,'clarify:'+id+':%']);
  await notify(db,a.task_id,a.route[a.current_step].userId,`Получен ответ на уточнение по задаче #${a.task_id}. Этап ${a.current_step+1} из ${a.route.length} ждёт вашего решения.\n${answer}`,
   `clarification-answer:${id}:${a.action_revision+1}`);
  await adapters.telegram.dispatch(db);return {state:'pending',clarification:'answered'};
 });
}
export async function remind(user:User,now=new Date()) {
 assert(canManage(user),403,'Недостаточно прав.');
 return transaction(async db=>{
  await db.query('SELECT pg_advisory_xact_lock(431002)'); const cfg=await config(db), ids=(await visibleTasks(user,db)).map(t=>t.id); let count=0;
  const hierarchy=await approvalHierarchy(db),scope=await staffWorkIds(db);
  const controls=(await db.query("SELECT * FROM control_requests WHERE task_id=ANY($1) AND state='waiting' AND due_at<=$2",[ids,now])).rows as ControlRequest[];
  for(const candidate of controls) {
   const task=await taskFor(db,candidate.task_id,user,true);
   if(!controlsTask(task,scope)||task.status!=='active'||(await pendingTaskWorkIds(db,[task.id])).has(task.id))continue;
   const c=(await db.query("SELECT * FROM control_requests WHERE id=$1 AND state='waiting' AND due_at<=$2 FOR UPDATE",[candidate.id,now])).rows[0] as ControlRequest|undefined;if(!c)continue; const escalated=c.reminders>=cfg.config.maxReminders;
   const recipient=escalated?(hierarchy?.direct_assignee_ids?hierarchy.sales_head_id:(await routeFor(db,task,['branchManager']))[0].userId):c.assignee_id;
   await notify(db,c.task_id,recipient,`${escalated?'Эскалация руководителю':'Напоминание'}: нет объяснения по задаче #${c.task_id}`,`remind:${c.id}:${c.reminders}`);
   await db.query("UPDATE control_requests SET state=$2,reminders=reminders+1,due_at=$3 WHERE id=$1",[c.id,escalated?'escalated':'waiting',new Date(now.getTime()+cfg.config.reminderMinutes*60000)]);
   await event(db,c.task_id,user.id,escalated?'escalated':'reminder',escalated?'Отсутствие ответа передано руководителю':'Отправлено тестовое напоминание');count++;
  }
  const postponed=(await db.query("SELECT * FROM approvals WHERE task_id=ANY($1) AND state='pending' AND deferred_until<=$2",[ids,now])).rows as Approval[];
  for(const candidate of postponed){await taskFor(db,candidate.task_id,user,true);const a=(await db.query("SELECT * FROM approvals WHERE id=$1 AND state='pending' AND deferred_until<=$2 FOR UPDATE",[candidate.id,now])).rows[0] as Approval|undefined;if(!a)continue;await notify(db,a.task_id,a.route[a.current_step].userId,`Вы отложили решение по задаче #${a.task_id}. Вернитесь к согласованию.`,`defer:${a.id}:${a.deferred_until}`);await db.query('UPDATE approvals SET deferred_until=NULL WHERE id=$1',[a.id]);count++;}
  await adapters.telegram.dispatch(db);return {count};
 });
}
export async function makeReport(user:User,kind='snapshot',slot='manual',capturedAt=new Date(),parameters:ReportParameters={},controlledOnly=false) {
 return generateReport(user,kind,slot,capturedAt,parameters,controlledOnly);
}
export async function listReports(user:User,input:{kind?:string;from?:string;to?:string;view?:ReportView;page:number}){
 return transaction(async db=>{
  await db.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const args=[reportScopes(user,input.view),input.kind||null,input.from||null,input.to||null,!!(await config(db)).config.showPlanning];
  const condition="scope=ANY($1) AND ($2::text IS NULL OR kind=$2) AND ($3::date IS NULL OR day>=$3) AND ($4::date IS NULL OR day<=$4) AND ($5::boolean OR kind<>'nextday' OR scope LIKE 'user:%')";
  const total=Number((await db.query('SELECT count(*) n FROM reports WHERE '+condition,args)).rows[0].n);
  const items=(await db.query('SELECT id,day,scope,metrics,rules_version,created_at,kind,activity,slot,formula_version,parameters,summary FROM reports WHERE '+condition+' ORDER BY created_at DESC,id DESC LIMIT 20 OFFSET $6',[...args,input.page*20])).rows;
  return {items,total,page:input.page,pageSize:20};
 });
}
export async function getReport(user:User,id:string){const report=(await pool.query('SELECT * FROM reports WHERE id=$1 AND scope=ANY($2)',[id,reportScopes(user)])).rows[0];assert(report,404,'Отчёт не найден или недоступен.');return report;}
export async function saveRules(user:User,rules:Rules,expectedVersion:number) {
 assert(user.role==='admin',403,'Настройки меняет администратор.');
 for(const rule of rules.writtenRules||[])assert(parseWrittenRule(rule.text),400,'Неизвестная формулировка письменного правила: выберите поддерживаемый шаблон.');
 return transaction(async db=>{await db.query('SELECT pg_advisory_xact_lock(431003)');const current=await config(db);assert(current.version===expectedVersion,409,'Настройки уже изменены. Обновите страницу.');const result=await db.query('INSERT INTO rule_versions(config,author_id) VALUES($1,$2) RETURNING version',[JSON.stringify(rules),user.id]);await event(db,null,user.id,'rules_changed','Обновлены правила контроля',{before:current.config,after:rules,version:result.rows[0].version});return result.rows[0];});
}
export async function simulateExternalChange(user:User,id:string,expectedVersion:number) {
 assert(user.role==='admin',403,'Только администратор может изменять тестовый источник.');
 return transaction(async db=>{const before=await taskFor(db,id,user,true);assert(before.version===expectedVersion,409,'Задача изменилась.');const after=(await db.query("UPDATE tasks SET description=description || E'\nУточнение из тестового источника.',version=version+1,updated_at=now() WHERE id=$1 RETURNING *",[id])).rows[0];await adapters.tasks.applyApprovedChange(db,after,before.version);await keepTaskApprovals(db,before,after,['description'],'ruspet',user.id);await event(db,id,user.id,'external_change','Изменение из mock-источника',{before,after});});
}

export async function addComment(...args:Parameters<typeof addCommentCore>){const taskId=args[1];return recordTaskAction(args[0],taskId,'Комментарий',()=>addCommentCore(...args),!!args[3]);}

export async function answerControl(...args:Parameters<typeof answerControlCore>){const taskId=(await pool.query('SELECT task_id FROM control_requests WHERE id=$1',[args[1]])).rows[0]?.task_id;if(!taskId)return answerControlCore(...args);return recordTaskAction(args[0],taskId,'Ответ на запрос контроля',()=>answerControlCore(...args));}

export async function requestApproval(...args:Parameters<typeof requestApprovalCore>){const taskId=args[1];return recordTaskAction(args[0],taskId,'Запрос согласования',()=>requestApprovalCore(...args));}

export async function decide(...args:Parameters<typeof decideCore>){
 return transaction(async db=>{
  const taskId=(await db.query('SELECT task_id FROM approvals WHERE id=$1',[args[1]])).rows[0]?.task_id;
  if(!taskId)return decideCore(...args);
  return recordTaskAction(args[0],taskId,args[2].decision==='clarify'?'Запрос уточнения':'Решение по согласованию',()=>decideCore(...args),true);
 });
}

export async function answerClarification(...args:Parameters<typeof answerClarificationCore>){
 return transaction(async db=>{
  const taskId=(await db.query('SELECT task_id FROM approvals WHERE id=$1',[args[1]])).rows[0]?.task_id;
  if(!taskId)return answerClarificationCore(...args);
  return recordTaskAction(args[0],taskId,'Ответ на уточнение',()=>answerClarificationCore(...args));
 });
}
