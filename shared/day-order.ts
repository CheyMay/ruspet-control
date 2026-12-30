import type {Task} from './types.js';
import {businessDay} from './queues.js';

// Keep appointments separate. A task's deadline is never its duration.
export function dayOrder(tasks:Task[],days:Record<string,string>,now:Date){
 const today=businessDay(now);
 const fixed=tasks.filter(t=>t.fixed_start&&businessDay(t.fixed_start)===today)
  .sort((a,b)=>Date.parse(a.fixed_start!)-Date.parse(b.fixed_start!));
 const next=fixed.find(t=>Date.parse(t.fixed_end??t.fixed_start!)>+now);
 const queue=tasks.filter(t=>!t.fixed_start).flatMap(task=>{
  const plan=days[task.id],due=task.deadline&&businessDay(task.deadline);
  const late=!!task.deadline&&Date.parse(task.deadline)<+now;
  const urgent=late||due===today;
  if(plan&&plan>today&&!urgent)return [];
  const priority=task.critical?2:task.priority==='high'?1:0;
  const reason=late?'Крайний срок прошёл':urgent?'Крайний срок сегодня':plan&&plan<today?'План просрочен':
   plan?'В плане на сегодня':'День работы не выбран';
  const rank=late?0:urgent?1:plan&&plan<today?2:plan?3:4;
  return [{task,plan,priority,rank,reason,time:task.deadline?Date.parse(task.deadline):Infinity}];
 }).sort((a,b)=>a.rank-b.rank||b.priority-a.priority||a.time-b.time||a.task.id.localeCompare(b.task.id));
 const until=next?.fixed_start?Math.ceil((Date.parse(next.fixed_start)-+now)/60000):null;
 const conflict=next?.fixed_end?queue.find(({time})=>time>=+now&&time<=Date.parse(next.fixed_end!)):undefined;
 const planned=queue.filter(x=>x.plan===today).length;
 return {queue,next,until,conflict,planned,fixed:fixed.length,extra:queue.filter(x=>x.plan!==today&&x.rank<3).length};
}
