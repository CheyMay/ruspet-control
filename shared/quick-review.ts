import {businessDay,taskCode} from './queues.js';
import {activeTaskApproval,approvalTurn} from './actions.js';
import {planningQueueLabels,type PlanningQueues} from './personal-calendar.js';
import type {Bootstrap,Task} from './types.js';
import {quickWorkActions} from './work-actions.js';
import {isWorkingUser} from './work-user.js';
import {workBuckets,type WorkQueue,type WorkTask} from './work-queue.js';

export const quickReviewLabels={
 assignment:'Новые задачи',deadlines:'Просрочки',dueToday:'Сроки сегодня',review:'Приёмка',
 decision:'Переносы',cancel:'Отмена задачи',rework:'Доработка',unplanned:planningQueueLabels.unplanned,
 replan:planningQueueLabels.overdue,planned:planningQueueLabels.today,
} as const;
export type QuickReviewKind=keyof typeof quickReviewLabels;
export type QuickReviewItem={key:string;kind:QuickReviewKind;task:Task;approvalId?:string;reviewOn?:string;row?:WorkTask};

export function reviewIsDue(item:QuickReviewItem,dates:Record<string,string>|undefined,today:string){
 const until=dates?.[item.key];
 return !!item.reviewOn&&item.reviewOn<=today||!!until&&(until<=today||!!item.task.deadline&&businessDay(item.task.deadline)<=today);
}

export function reviewIsDeferred(item:QuickReviewItem,dates:Record<string,string>|undefined,today:string){
 return !!dates?.[item.key]&&!reviewIsDue(item,dates,today);
}

export function quickReviewItems(data:Bootstrap,queue:WorkQueue,planning?:PlanningQueues,selected?:keyof PlanningQueues):QuickReviewItem[]{
 const items:QuickReviewItem[]=[];
 const approvals=new Map(data.approvals.filter(a=>a.state==='pending'&&!a.canceled_at).map(a=>[a.task_id,a]));
 const pendingApproval=(task:Task)=>{
  const approval=approvals.get(task.id);
  return approval&&activeTaskApproval(task,approval)?approval:undefined;
 };
 const addPlanning=(buckets:(keyof PlanningQueues)[],dedicated:boolean)=>{
  if(!planning)return;
  const tasks=new Map(data.tasks.map(task=>[task.id,task]));
  const kinds={unplanned:'unplanned',overdue:'replan',today:'planned'} as const;
  const ownRows=dedicated?new Map(workBuckets.flatMap(bucket=>queue[bucket]
   .map(row=>[row.task.id,row] as const))):null;
  for(const bucket of buckets)for(const {id,plan} of planning[bucket]){
   const task=tasks.get(id);
   if(!task||task.workspace_read_only||task.status!=='active'||task.fixed_start||
      !isWorkingUser(data.user,task.assignee_id)||pendingApproval(task)||plan.needsAcceptance&&!dedicated)continue;
   const kind=plan.needsAcceptance?'assignment':kinds[bucket];
   items.push({key:kind+':'+id,kind,task,reviewOn:plan.reviewOn??undefined,row:ownRows?.get(id)});
  }
 };
 if(selected){addPlanning([selected],true);return items;}
 const today=businessDay(data.serverTime);
 const recurringToday=new Set(planning?.today.filter(task=>/^П[ВПЗ][БМ]\*$/.test(taskCode(task.title).code)).map(task=>task.id));
 for(const bucket of workBuckets){
  for(const row of queue[bucket]){
   const task=row.task;
   if(task.workspace_read_only&&!task.approval_access||!isWorkingUser(data.user,row.ownerId))continue;
   const approval=pendingApproval(task);
   if(approval){
    const turn=approvalTurn(approval);
    if(isWorkingUser(data.user,turn.userId)&&!approval.task_change?.routeIssue&&
       (!approval.deferred_until||Date.parse(approval.deferred_until)<=Date.parse(data.serverTime))){
     items.push({key:approval.id,kind:turn.clarification?'rework':approval.type==='deadline'?'decision':approval.cancel_task?'cancel':'review',task,approvalId:approval.id,row});
    }
    continue;
   }
   if(recurringToday.has(task.id)&&(!task.deadline||businessDay(task.deadline)>=today))continue;
   const action=quickWorkActions(data,row);
   const kind:QuickReviewKind|null=row.needsAcceptance?'assignment':action.accept?'review':
    row.action?.kind==='rework'&&action.finish?'rework':(action.finish||action.deadline)?bucket==='today'?'dueToday':bucket==='overdue'?'deadlines':null:null;
   if(kind)items.push({key:kind+':'+task.id,kind,task,row});
  }
 }
 // One turn per task in the combined queue. The calendar still exposes every planning bucket.
 const seen=new Set<string>();
 addPlanning(['overdue','unplanned'],false);
 return items.filter(({task})=>{
  if(seen.has(task.id))return false;
  seen.add(task.id);
  return true;
 });
}
