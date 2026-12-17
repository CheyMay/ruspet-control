import {additionalReviewerLabel,activeTaskApproval,approvalTurn,canComplete,canForwardDeadlineToBranch,canReview,completionBlockedByAcceptance} from './actions.js';
import {branchApprovalLead,branchCovers} from './branches.js';
import type {WorkTask} from './work-queue.js';
import type {Bootstrap} from './types.js';
import {isWorkingUser} from './work-user.js';

export function quickWorkActions(data:Bootstrap,item:WorkTask){
 const task=item.task,user=data.user;
 const approval=data.approvals.find(a=>activeTaskApproval(task,a));
 const blocked=!!task.workspace_read_only;
 const own=isWorkingUser(user,task.assignee_id);
 const manage=['admin','director','sales_head'].includes(user.role)||user.role==='branch_manager'&&
  (!!user.company_branch_access||branchCovers(user.branch_id,task.branch_id));
 const request=own||isWorkingUser(user,task.creator_id)||manage;
 const pendingAcceptance=item.needsAcceptance||task.assignment_pending||data.pendingAssignmentIds?.includes(task.id);
 const finish=!blocked&&task.status==='active'&&!completionBlockedByAcceptance(task,pendingAcceptance,new Date(data.serverTime))&&
  approval?.type!=='completion'&&(own||canComplete(user,task,data.approvalScope))?
  canComplete(user,task,data.approvalScope)?'complete' as const:'submit' as const:null;
 const turn=approval&&approvalTurn(approval);
 const proposed=approval?.approved_deadline??approval?.proposed_deadline;
 const validDeadline=approval?.type!=='deadline'||!!proposed&&
  (Date.parse(proposed)>Date.parse(data.serverTime)||proposed===task.deadline);
 const step=approval?.route[approval.current_step];
 const decide=(!blocked||task.approval_access)&&!!approval&&!!turn?.userId&&isWorkingUser(user,turn.userId)&&!turn.clarification&&
  !approval.task_change?.routeIssue&&validDeadline&&(approval.type==='completion'&&step?.label!==additionalReviewerLabel&&
   !step?.requiredByPolicy&&!step?.substituteFor?canReview(user,task):!isWorkingUser(user,approval.requester_id));
 const forward=decide&&canForwardDeadlineToBranch(turn.userId,approval,task,data.rules.lowBudgetApprovalLimit);
 const branchLead=forward?branchApprovalLead(task.branch_id,data.users,data.branchApprovalLeads):null;
 return {finish,deadline:!blocked&&!task.fixed_start&&task.status==='active'&&request&&!approval,
  accept:!blocked&&task.status==='review'&&!approval&&canReview(user,task,data.approvalScope),
  approval:decide?approval:null,forward,branchLead:branchLead&&!isWorkingUser(user,branchLead.id)&&branchLead.id!==approval?.requester_id?branchLead:null};
}
