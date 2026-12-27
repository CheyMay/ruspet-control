import type {ReportAnalysis} from './reporting.js';
export type Role = 'admin' | 'director' | 'branch_manager' | 'sales_head' | 'employee';
export type PersonalTaskScope = 'mine' | 'created';
export interface User { id: string; name: string; role: Role; branch_id: string; position: string; bitrix_departments?:import('./bitrix-staff.js').BitrixWorkDepartment[]|null; root_access?: boolean; owner_work_profile_id?: string|null; owner_account_id?:string; account_manage_access?:boolean; company_branch_access?:boolean; approval_branch_lead?:boolean; staff_undo_access?:boolean; sales_analytics_access?:boolean; company_analytics_access?:boolean; version?: number }
export type Status = 'active' | 'review' | 'completed' | 'canceled';
export interface Task { inactive_actor?:boolean; price_required?:boolean|null; client_deal_id?:string|null; approval_watch_required?:boolean; bitrix_result_required?:boolean|null; approval_access?:boolean; completion_reviewer_id?:string|null; result_requirement_override?:boolean|null; approval_observed?:boolean; acceptance_required?:boolean|null; fixed_start?:string|null; fixed_end?:string|null; fixed_revision?:number; deadline_reviewers?:string[]; completion_reviewers?:string[]; reviewer_revision?:number; workspace_read_only?:boolean; bitrix_id?:string|null; local_number?:string|null; result_required?:boolean; bitrix_task_control?:boolean|null; critical?:boolean; assignment_pending?:boolean; assignment_epoch?:number; delegation_part?:string|null; delegated_from_id?:string|null; company_id?:string|null; client_names?:string[]; client_refs?:{id:string;name:string}[]; custom_fields?:{label:string;value:string}[]; price?:number|string|null; planned_start?:string|null; parent_id?:string|null; source_fields?: Record<string,unknown>; source_status?: string; id: string; title: string; description: string; branch_id: string; assignee_id: string; creator_id: string; deadline: string | null; original_deadline: string | null; planned_end: string | null; status: Status; priority: 'normal' | 'high'; code: string; important: boolean | null; customer_risk: boolean | null; version: number; transfer_count: number; created_at: string; updated_at: string; completed_at: string | null }
export interface Finding { id: string; task_id: string; rule: string; severity: string; message: string; status: 'open' | 'resolved'; first_seen: string }
export interface Event { id: string; task_id: string | null; actor_id: string | null; kind: string; message: string; data: Record<string, unknown>; created_at: string }
export interface Comment { approval_id?:string|null; id: string; task_id: string; author_id: string; body: string; kind: string; created_at: string; revision?:number; edited_at?:string|null }
export interface BitrixDiscussion {
 state:'ready'|'pending'|'unavailable';
 origin:string|null;
 messages:{external_id:string;occurred_at:string;author:string;body:string;files?:import('./bitrix-task-details.js').BitrixFile[]}[];
 results:BitrixResults;
}
export interface BitrixResult {
 external_id:string; comment_id:string|null; occurred_at:string|null; author:string; body:string;
 files:import('./bitrix-task-details.js').BitrixFile[];
}
export interface BitrixResults {
 state:BitrixDiscussion['state']; origin:string|null; items:BitrixResult[];
}
export interface Step { userId: string; label: string; substituteFor?:string; requiredByPolicy?:'creator'|'sales' }
export interface DeadlineRoutePreview {
 route: (Step & {name:string})[];
 candidates: {id:string;name:string}[];
 reason: string;
 remaining?:number;
}
export interface TaskChecklistItem {id:string;title:string;dueDay:string|null;done:boolean;revision:number;linked?:boolean;action?:{id:string;number:string;status:Task['status']}|null}
export interface TaskChecklist {items:TaskChecklistItem[];editable:boolean}
export interface ApprovalTaskChange {
 source:'bitrix'|'ruspet'; at:string;
 fields:{field:string;before:string|number|boolean|null;after:string|number|boolean|null}[];
 routeChanged:boolean; routeIssue?:boolean;
}
export interface DeadlineTransferComment {id:string; occurredAt:string; author:string; text:string; source:'comment'|'result'}
export interface DeadlineTransfer {
 id:string; occurredAt:string; from:string|null; to:string|null; author:string; source:'ruspet'|'bitrix'; reason:string|null; comments?:DeadlineTransferComment[];
}
export interface Approval { linked_deadlines?:{source:string;tasks:{id:string;version:number}[]}|null; cancel_task?:boolean; additional_reviewers?:string[]; branch_review_user_id?:string|null; approved_deadline?:string|null; task_change?:ApprovalTaskChange|null; action_revision:number; canceled_at?:string|null; id: string; task_id: string; requester_id: string; type: 'deadline' | 'completion'; reason: string; plan: string; proposed_deadline: string | null; task_version: number; state: 'pending' | 'approved' | 'rejected' | 'stale'; current_step: number; route: Step[]; route_version: number; created_at: string; deferred_until: string | null; clarification_question: string | null; clarification_answer: string | null; clarification_requested_at: string | null; clarification_answered_at: string | null }
export interface TaskApprovalProgress {
 type:Approval['type']; step:number; total:number; label:string;
 approver:string|null; clarificationBy:string|null; deferredUntil:string|null;
}
export interface Decision { retracted?:boolean; id: string; approval_id: string; actor_id: string; step_index: number; decision: string; comment: string; created_at: string }
export interface Rules { defaultDeadlineTime?:string; approvalReminderMinutes?:number; lowBudgetApprovalLimit?:number; requiredPrice?:boolean; showPlanning?:boolean; writtenRules?:import('./written-rules.js').WrittenRule[]; planning?:boolean; overdue: boolean; missingDeadline: boolean; plannedOverdue: boolean; requiredFields: boolean; code: boolean; responseMinLength: number; reminderMinutes: number; maxReminders: number; routes: { deadline: ('branchManager' | 'salesHead' | 'director' | 'creator')[]; completion: ('branchManager' | 'salesHead' | 'director' | 'creator')[] } }
export interface ControlRequest { id: string; task_id: string; assignee_id: string; state: 'waiting' | 'answered' | 'escalated' | 'resolved'; reason: string | null; progress: string | null; plan: string | null; due_at: string; reminders: number; created_at: string }
export type ManagementNotice={kind:'director-approvals';batchId:string}|{kind:'inactivity'}|{kind:'morning-report';reportId:string}
 |{kind:'client-requests';day:string}|{kind:'plan-review';day:string}|{kind:'work-plan';day:string;needsApproval?:boolean}|{kind:'approval-batch-ready'}|{kind:'weekly-deadline-watch';week:string}|{kind:'workday';workPlanDay?:string;needsApproval?:boolean;planReportId?:string;creatorReportId?:string}|{kind:'calendar-reminder';day:string};
export interface Notification { id: string; task_id: string | null; recipient_id: string; body: string; state: string; created_at: string; read_at?: string | null; staff_review?:boolean; important?:boolean; push_invitation?:boolean; task_number?:string|null; task_assignment?:boolean; task_notice?:{taskIds:string[];hasDeadlines:boolean;hasAssignments:boolean}|null;management_notice?:ManagementNotice|null }
export interface Metrics { total: number; active: number; overdue: number; today: number; review: number; completed: number; pending: number; waiting: number; transfers: number }
export interface Report { parameters?:import('./report-parameters.js').ReportParameters; summary?:import('./report-summary.js').ReportSummary|null; analysis?:ReportAnalysis|null; formula_version?:string; slot?:string; kind?:string; activity?:Record<string,number>; id: string; day: string; scope: string; metrics: Metrics; rows: Task[]; rules_version: number; created_at: string }
export interface SourceInfo { file_name:string; sheet_name:string; row_count:number; imported_at:string; assumptions:Record<string,unknown> }
export interface Submission {files?:{id:string;name:string}[];automatic?:boolean;based_on_tasks?:string[];restored_from?:string|null;id:string;task_id:string;round:number;result:string;author_id:string;state:'review'|'returned'|'accepted'|'withdrawn'|'recorded';reviewer_id:string|null;remark:string|null;submitted_at:string;decided_at:string|null}
export interface ApprovalScope {assigneeIds:string[];approverId:string;creatorApproverId?:string|null;legacyRouting?:boolean;onlySelfDirect?:boolean}
export interface Bootstrap { bitrixDepartments?:import('./bitrix-staff.js').BitrixWorkDepartment[]; latestResults?:Record<string,string>; quickReviewUntil?:Record<string,string>; workDays?:Record<string,string>; delegationClarifications?:{task_id:string;created_at:string}[]; pet?:import('./owner-pet.js').OwnerPetProgress; creatorTaskViews?:import('./task-creator-views.js').CreatorView[]; branchApprovalLeads?:import('./branches.js').BranchApprovalLead[]; analyticsAccess?:import('./team-analytics.js').AnalyticsAccess|null; pendingAssignments?:number; pendingAssignmentIds?:string[]; deadlineApproverId?:string|null; deadlineHistory?:Record<string,DeadlineTransfer[]>; approvalScope?:ApprovalScope|null; teamIds?:string[]; salesTeams?:import('./team-scopes.js').TeamTaskIds; managerPreview?:boolean; lastTaskChange?:string|null; approvalComments?:Comment[]; editRequests?:{id:string;task_id:string;creator_id:string;created_at:string}[]; selection?:{total:number;included:number;checklist:number;unfinishedAnalysis:number}; submissions:Submission[]; user: User; users: User[]; tasks: Task[]; findings: Finding[]; approvals: Approval[]; events: Event[]; controls: ControlRequest[]; notifications: Notification[]; reports: Report[]; rules: Rules; rulesVersion: number; serverTime: string; metrics: Metrics; source:SourceInfo|null }
export interface TaskDetail { creatorHandoffPending?:boolean; creatorHandoff?:{creatorId:string;previousId:string|null;acceptedAt:string|null;name:string;previousName:string|null}|null; assigneeChange?:{revision:string;personId:string;name:string;reason:string}|null; clientDeal?:import('./client-deals.js').ClientDealRef|null; canDelegate?:boolean; checklist?:TaskChecklist; approvalObservers?:Pick<User,'id'|'name'>[]; reviewerSettings?:{deadline:string[];completion:string[];revision:number;editable:boolean;canReplace?:boolean;completionReviewerId?:string|null;people:{id:string;name:string;available:boolean}[]}|null; delegationClarification?:{reason:string;requestedAt:string}|null; participants?:Pick<User,'id'|'name'>[]; branchApprovalLeads?:import('./branches.js').BranchApprovalLead[]; assignmentReceipt?:{state:'pending'|'accepted';acceptedAt:string|null}|null; personalPlan?:import('./personal-calendar.js').TaskPersonalPlan|null; deadlineApproverId?:string|null; deadlineHistory?:DeadlineTransfer[]; approvalScope?:ApprovalScope|null; approvalWatch:{manual:boolean;byCode:boolean;canChange:boolean}|null; approvalProgress:TaskApprovalProgress|null; editAccess:import('./task-edit.js').TaskEditAccess; submissions:Submission[]; task: Task; comments: Comment[]; bitrixCommentCount:number; bitrixFileCount?:number|null; bitrixResultCount?:number; bitrixLinked:boolean;bitrixTaskUrl?:string|null;workDay?:string|null;bitrixExchangeState?:string|null; events: Event[]; approvals: Approval[]; decisions: Decision[]; controls: ControlRequest[] }
