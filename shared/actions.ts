import type {Approval,ApprovalScope,Bootstrap,Step,Task,User} from './types.js';
import {isLowBudgetApproval} from './pricing.js';
import {isWorkingUser} from './work-user.js';
import {approvalLetter,taskApprovalPolicy} from './approval-policy.js';
export type ActionItem={key:string;kind:'answer'|'decision'|'review'|'rework'|'clarification'|'edit_permission'|'delegation_clarification';taskId:string;title:string;label:string;ownerId:string;since:string|null;due:string|null;mine:boolean;targetId:string};
export const isSelfTask=(task:Task)=>task.assignee_id===task.creator_id;
export const taskAcceptanceSetting=(task:Task)=>task.acceptance_required??task.bitrix_task_control??null;
export const requiresTaskReview=(task:Task)=>{
 const {letter,sales}=taskApprovalPolicy(task);
 return !!task.completion_reviewers?.length||sales||letter==='П'||
  !letter&&(!!task.completion_reviewer_id||task.acceptance_required===true||!isSelfTask(task)&&(!!task.delegated_from_id||taskAcceptanceSetting(task)===true));
};
export const bitrixAllowsDirectCompletion=(task:Task)=>
 !approvalLetter(task)&&!requiresTaskReview(task)&&taskAcceptanceSetting(task)===false&&!isSelfTask(task);
export const usesCreatorApproval=(task:Task,scope?:ApprovalScope|null)=>
 scope?.creatorApproverId===task.creator_id&&!(scope.onlySelfDirect&&isSelfTask(task));
export const additionalReviewerLabel='Дополнительный согласующий';
export const completionApprovalRoute=(task:Task):Step[]=>task.completion_reviewer_id?
 [{userId:task.completion_reviewer_id,label:'Назначенный принимающий',substituteFor:task.creator_id}]:
 isSelfTask(task)?[]:[{userId:task.creator_id,label:'Постановщик'}];
export const canReview=(u:User,t:Task,_scope?:ApprovalScope|null)=>{
 const {letter,sales}=taskApprovalPolicy(t);
 if(sales||letter==='З')return false;
 if(letter==='П')return isWorkingUser(u,t.creator_id)&&!isSelfTask(t);
 return isWorkingUser(u,t.completion_reviewer_id??t.creator_id)&&(!isSelfTask(t)||!!t.completion_reviewer_id);
};
export function canComplete(u:User,t:Task,scope?:ApprovalScope|null){
 if(t.status==='completed'||t.status==='canceled'||requiresTaskReview(t))return false;
 if(approvalLetter(t)==='З')return isWorkingUser(u,t.assignee_id);
 if(t.status==='active'&&bitrixAllowsDirectCompletion(t))return isWorkingUser(u,t.assignee_id)||isWorkingUser(u,t.creator_id);
 return isWorkingUser(u,t.creator_id)&&(isSelfTask(t)||
  !scope?.onlySelfDirect&&!usesCreatorApproval(t,scope)&&!scope?.assigneeIds.includes(t.assignee_id));
}
export function completionBlockedByAcceptance(task:Pick<Task,'deadline'>,pending:boolean|undefined,now=new Date()){
 return !!pending&&!(task.deadline&&Date.parse(task.deadline)<=+now);
}
export function activeTaskApproval(task:Task,approval:Approval){
 return (task.status==='active'||task.status==='review')&&approval.task_id===task.id&&approval.state==='pending'&&!approval.canceled_at&&approval.task_version===task.version;
}
export function approvalTurn(approval:Approval){
 const clarification=!!approval.clarification_requested_at&&!approval.clarification_answered_at;
 return {clarification,userId:clarification?approval.requester_id:approval.route[approval.current_step]?.userId};
}
export function canAcceptCurrentResult(user:User,task:Task,approval?:Approval){
 if(task.status!=='review')return false;
 if(!approval)return !task.workspace_read_only&&canReview(user,task);
 const turn=approvalTurn(approval);
 return approval.type==='completion'&&!approval.cancel_task&&activeTaskApproval(task,approval)&&!approval.task_change?.routeIssue&&
  !turn.clarification&&isWorkingUser(user,turn.userId);
}
export function canSetApprovedDeadline(userId:string,a:Approval,task:Task|undefined,policy:{
 deadlineApproverId?:string|null;creatorApproverId?:string|null;lowBudgetApprovalLimit?:number;
}){
 if(a.type!=='deadline'||a.route[a.current_step]?.userId!==userId)return false;
 const assigned=a.route[a.current_step].substituteFor??userId;
 const finalRegularStep=a.route.slice(a.current_step+1).every(step=>step.label===additionalReviewerLabel);
 if(assigned===policy.deadlineApproverId&&finalRegularStep||a.route[a.current_step]?.requiredByPolicy==='sales')return true;
 return a.branch_review_user_id===assigned&&finalRegularStep||
  !!task&&task.creator_id===assigned&&isLowBudgetApproval(task,policy.lowBudgetApprovalLimit);
}
export function canForwardDeadlineToBranch(userId:string,a:Approval,task:Task|undefined,lowBudgetApprovalLimit?:number){
 return !!task&&!approvalLetter(task)&&!task.important&&isLowBudgetApproval(task,lowBudgetApprovalLimit)&&a.type==='deadline'&&activeTaskApproval(task,a)&&
  task.creator_id===userId&&a.requester_id!==userId&&a.route[a.current_step]?.userId===userId&&
  a.route.slice(a.current_step+1).every(step=>step.label===additionalReviewerLabel)&&!a.branch_review_user_id&&!a.task_change?.routeIssue&&
  (!a.clarification_requested_at||!!a.clarification_answered_at);
}
export function taskNextAction(task:Task,approval?:Approval,_scope?:ApprovalScope|null){
 if(approval&&activeTaskApproval(task,approval)){
  const {clarification,userId}=approvalTurn(approval);
  return {userId,label:clarification?'Ответить на уточнение':approval.type==='deadline'?'Решить вопрос о переносе':approval.cancel_task?'Рассмотреть отмену':'Принять результат'};
 }
 if(task.status==='review')return {userId:task.completion_reviewer_id??task.creator_id,label:'Принять результат'};
 if(task.status==='active')return {userId:task.assignee_id,label:task.assignment_pending?'Ознакомиться и запланировать шаг':'Выполнить задачу'};
 return null;
}
export function actionItems(data:Bootstrap):ActionItem[]{
 const result:ActionItem[]=[],tasks=new Map(data.tasks.map(t=>[t.id,t]));
 const activeApprovals=data.approvals.filter(approval=>{
  const task=tasks.get(approval.task_id);
  return task&&activeTaskApproval(task,approval);
 });
 const pending=new Set(activeApprovals.map(approval=>approval.task_id));
 const latest=new Map<string,Bootstrap['submissions'][number]>(),review=new Map<string,Bootstrap['submissions'][number]>();
 for(const submission of data.submissions??[]){
  if(submission.state==='recorded')continue;
  if(submission.round>(latest.get(submission.task_id)?.round??0))latest.set(submission.task_id,submission);
  if(submission.state==='review')review.set(submission.task_id,submission);
 }
 for(const clarification of data.delegationClarifications??[]){
  const task=tasks.get(clarification.task_id);
  if(task&&!task.workspace_read_only)result.push({key:'delegation-clarification:'+task.id,kind:'delegation_clarification',taskId:task.id,
   title:task.title,label:'Уточнить постановку для делегирования',ownerId:task.creator_id,since:clarification.created_at,
   due:task.deadline,mine:isWorkingUser(data.user,task.creator_id),targetId:task.id});
 }
 for(const p of data.editRequests??[]){
  const task=tasks.get(p.task_id);
  if(task)result.push({key:'edit-permission:'+p.id,kind:'edit_permission',taskId:task.id,title:task.title,label:'Решить запрос на редактирование',ownerId:p.creator_id,since:p.created_at,due:null,mine:isWorkingUser(data.user,p.creator_id),targetId:p.id});
 }
 for(const c of data.controls){const t=tasks.get(c.task_id);if(!t||pending.has(t.id)||t.status!=='active'||t.assignee_id!==c.assignee_id||!['waiting','escalated'].includes(c.state))continue;result.push({key:'answer:'+c.id,kind:'answer',taskId:t.id,title:t.title,label:'Дать объяснение',ownerId:c.assignee_id,since:c.created_at,due:c.due_at,mine:isWorkingUser(data.user,c.assignee_id),targetId:c.id})}
 for(const a of activeApprovals){const t=tasks.get(a.task_id)!;const clarification=!!a.clarification_requested_at&&!a.clarification_answered_at;const ownerId=clarification?a.requester_id:a.route[a.current_step]?.userId;if(!ownerId)continue;result.push({key:'decision:'+a.id,kind:clarification?'clarification':'decision',taskId:t.id,title:t.title,label:clarification?'Ответить на уточнение':a.type==='deadline'?'Решить перенос срока':a.cancel_task?'Рассмотреть отмену':'Проверить закрытие',ownerId,since:clarification?a.clarification_requested_at:a.clarification_answered_at||a.created_at,due:a.deferred_until,mine:isWorkingUser(data.user,ownerId),targetId:a.id})}
 for(const t of data.tasks){if(t.status==='review'&&!pending.has(t.id)){
  const sub=review.get(t.id),ownerId=t.completion_reviewer_id??t.creator_id;
  result.push({key:'review:'+t.id,kind:'review',taskId:t.id,title:t.title,label:'Принять результат',ownerId,since:sub?.submitted_at||null,due:null,mine:isWorkingUser(data.user,ownerId),targetId:t.id});}
 if(t.status==='active'){const last=latest.get(t.id);if(last?.state==='returned')result.push({key:'rework:'+t.id,kind:'rework',taskId:t.id,title:t.title,label:'Исправить замечания',ownerId:t.assignee_id,since:last.decided_at,due:t.deadline,mine:isWorkingUser(data.user,t.assignee_id),targetId:t.id})}}
 return result.sort((a,b)=>Number(b.mine)-Number(a.mine)||(a.since||'9999').localeCompare(b.since||'9999'));
}
