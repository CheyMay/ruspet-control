import {z} from 'zod';
import {batchRow,pool} from './db.js';
import {AppError,assert,canSee} from './domain.js';
import {addComment,requestApproval} from './service.js';
import {activeTaskApproval,canAcceptCurrentResult,canComplete} from '../shared/actions.js';
import {reviewTask,transferTaskRole} from './workflow.js';
import {approvalHierarchy,approvalScope} from './approval-hierarchy.js';
import {changeTaskLifecycle} from './task-lifecycle.js';
import {saveTaskPlan,taskPersonalPlan} from './personal-calendar.js';
import type {Approval,Task,User} from '../shared/types.js';

const taskVersion=z.object({id:z.string().min(1).max(100),version:z.number().int().positive()});
const reason=z.string().trim().max(2000).default('');
export const taskBatchInput=z.object({
 tasks:z.array(taskVersion).min(1).max(30).refine(rows=>new Set(rows.map(row=>row.id)).size===rows.length),
 action:z.discriminatedUnion('type',[
  z.object({type:z.literal('deadline'),deadline:z.iso.datetime({offset:true}),reason}),
  z.object({type:z.literal('complete'),reason}),
  z.object({type:z.literal('comment'),reason:z.string().trim().min(1).max(2000)}),
  z.object({type:z.literal('plan'),plannedDay:z.iso.date()}),
  z.object({type:z.literal('cancel'),reason:z.string().trim().min(5).max(2000)}),
  z.object({type:z.literal('transfer'),role:z.enum(['creator','assignee']),userId:z.string().min(1).max(100)})
 ])
});

export async function applyTaskBatch(actor:User,{tasks,action}:z.infer<typeof taskBatchInput>){
 const current=(await pool.query<Task>('SELECT * FROM ruspet_work_tasks WHERE id=ANY($1)',[tasks.map(task=>task.id)])).rows;
 const byId=new Map(current.map(task=>[task.id,task]));
 const scope=action.type==='complete'?approvalScope(await approvalHierarchy(pool)):undefined;
 const results:{id:string;state?:string;error?:string}[]=[];
 for(const {id,version} of tasks){
  try{
   const state=await batchRow(async()=>{
    const task=byId.get(id);
    assert(task&&canSee(actor,task),404,'Задача недоступна.');
    assert(task.version===version,409,'Задача изменилась. Обновите список.');
    if(action.type==='plan'){
     const plan=await taskPersonalPlan(actor,task);
     assert(plan&&task.status==='active'&&!task.fixed_start,403,'Запланировать можно свою активную задачу без фиксированного времени.');
     assert(!plan.needsAcceptance,409,'Сначала подтвердите ознакомление с задачей.');
     await saveTaskPlan(actor,id,{epoch:plan.epoch,revision:plan.revision,accept:false,plannedDay:action.plannedDay});
     return 'planned';
    }
    if(action.type==='comment'){
     await addComment(actor,id,action.reason);
     return 'commented';
    }
    if(action.type==='transfer'){
     const saved=await transferTaskRole(actor,id,action.role,action.userId,version);
     return saved.pending?'pending':'updated';
    }
    if(action.type==='deadline'){
     const saved=await requestApproval(actor,id,{type:'deadline',proposedDeadline:action.deadline,reason:action.reason,expectedVersion:version});
     return 'applied' in saved&&saved.applied?'updated':'pending';
    }
    if(action.type==='cancel'){
     const saved=await changeTaskLifecycle(actor,id,{action:'cancel',version,reason:action.reason});
     return saved.state;
    }
    const approval=task.status==='review'?(await pool.query<Approval>(`SELECT * FROM approvals
     WHERE task_id=$1 AND state='pending' AND canceled_at IS NULL AND task_version=$2`,[id,version])).rows.find(item=>activeTaskApproval(task,item)):undefined;
    if(task.status==='review')assert(canAcceptCurrentResult(actor,task,approval),403,'Приёмку выполняет текущий согласующий.');
    const kind=task.status==='review'?'accept':canComplete(actor,task,scope)?'complete':'submit';
    const saved=await reviewTask(actor,id,kind,action.reason,version,[],[],task.status==='review'?
     approval?{id:approval.id,step:approval.current_step,revision:approval.action_revision??1}:null:undefined);
    return saved.state;
   });
   results.push({id,state});
  }catch(error){
   if(!(error instanceof AppError))throw error;
   results.push({id,error:error.message});
  }
 }
 return {results};
}
