import {taskApprovalPolicy,salesApprovalLabel} from '../shared/approval-policy.js';
import {completionApprovalRoute} from '../shared/actions.js';
import type {Step,Task,User} from '../shared/types.js';
import {approvalHierarchy,withTaskApprovalWatches} from './approval-hierarchy.js';
import {assert,canSee} from './domain.js';
import type {Db} from './db.js';

export async function policyApprovalSteps(db:Db,task:Task,requesterId:string,fallback:()=>Promise<Step[]>,completion=false){
 const [watched]=await withTaskApprovalWatches(db,[task]);
 const {letter,sales}=taskApprovalPolicy(watched);
 const hierarchy=await approvalHierarchy(db,true);
 let steps:Step[];
 if(letter==='П'||completion&&sales&&letter&&task.creator_id!==task.assignee_id)steps=[{userId:task.creator_id,label:'Постановщик',requiredByPolicy:'creator'}];
 else steps=letter?[]:await fallback();
 if(hierarchy&&!letter){
  const regular=steps.filter(step=>step.userId!==hierarchy.sales_head_id||step.label==='Постановщик'||!!step.substituteFor);
  if(steps.length&&!regular.length&&task.creator_id!==requesterId)
   regular.push({userId:task.creator_id,label:'Постановщик',requiredByPolicy:'creator'});
  steps=regular;
 }
 if(sales){
  steps=steps.map(step=>step.label==='Постановщик'?{...step,requiredByPolicy:'creator'}:step);
  const head=(await db.query<User>(hierarchy?
   'SELECT * FROM users WHERE id=$1 AND NOT root_access':
   "SELECT * FROM users WHERE role='sales_head' AND NOT root_access ORDER BY id LIMIT 2",hierarchy?[hierarchy.sales_head_id]:[])).rows;
  assert(head.length===1&&canSee(head[0],task),422,'Назначьте руководителя продаж с доступом к задаче в настройках согласований.');
  const entry:Step={userId:head[0].id,label:salesApprovalLabel,requiredByPolicy:'sales'};
  const existing=steps.findIndex(step=>step.userId===entry.userId);
  if(existing<0)steps.push(entry);
  else steps[existing]={...steps[existing],requiredByPolicy:'sales'};
 }
 return steps.filter(step=>step.userId!==requesterId||!letter&&!sales);
}

// Manual additions and existing requests may have no policy step (e.g. code З).
// The sales head is a second check, except when explicitly replacing the creator.
// Do not insert before a completed step or ask the submitter to approve their own work.
export async function withCompletionCreator(db:Db,task:Task,requester:string,route:Step[],current=0){
 const creator=task.creator_id;
 if(creator===requester||creator===task.assignee_id||route.some(step=>step.substituteFor===creator))return route;
 const existing=route.findIndex(step=>step.userId===creator);
 if(existing>=0&&existing<=current)return route;
 let sales=route.findIndex(step=>step.requiredByPolicy==='sales');
 if(sales<0){
  if(route.length<=current)return route;
  const hierarchy=await approvalHierarchy(db);
  const heads=hierarchy?[hierarchy.sales_head_id]:(await db.query<{id:string}>(
   "SELECT id FROM users WHERE role='sales_head' AND NOT root_access ORDER BY id LIMIT 2")).rows.map(row=>row.id);
  if(heads.length!==1)return route;
  sales=route.findIndex(step=>step.userId===heads[0]);
 }
 if(sales<current||existing>=0&&existing<=sales)return route;
 const result=route.filter(step=>step.userId!==creator);
 result.splice(sales,0,{userId:creator,label:'Постановщик',requiredByPolicy:'creator'});
 return result;
}

export async function completionPolicySteps(db:Db,task:Task,requesterId:string,cancelTask=false){
 return policyApprovalSteps(db,task,requesterId,async()=>completionApprovalRoute(task),!cancelTask);
}
