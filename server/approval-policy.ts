import {taskApprovalPolicy,salesApprovalLabel} from '../shared/approval-policy.js';
import {completionApprovalRoute} from '../shared/actions.js';
import type {Step,Task,User} from '../shared/types.js';
import {approvalHierarchy} from './approval-hierarchy.js';
import {assert,canSee} from './domain.js';
import type {Db} from './db.js';

export async function policyApprovalSteps(db:Db,task:Task,requesterId:string,fallback:()=>Promise<Step[]>){
 const {letter,sales}=taskApprovalPolicy(task);
 let steps:Step[];
 if(letter==='П')steps=[{userId:task.creator_id,label:'Постановщик',requiredByPolicy:'creator'}];
 else steps=letter?[]:await fallback();
 if(sales){
  const hierarchy=await approvalHierarchy(db,true);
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

export const completionPolicySteps=(db:Db,task:Task,requesterId:string)=>
 policyApprovalSteps(db,task,requesterId,async()=>completionApprovalRoute(task));
