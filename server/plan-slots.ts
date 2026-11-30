import {businessDay} from '../shared/queues.js';
import type {Db} from './db.js';
import type {PlanStep} from '../shared/personal-calendar.js';

export const minute=60000;
const day=86400000,grid=5*minute;
type Slot={start:number;end:number};

export function firstWorkSlot(now:number,minutes:number,deadline:string|null,busy:Slot[]){
 const length=minutes*minute;
 const limit=deadline?Date.parse(deadline):now+60*day;
 const ordered=[...busy].sort((a,b)=>a.start-b.start);
 for(let dayStart=Date.parse(businessDay(new Date(now))+'T00:00:00+03:00');dayStart<limit;dayStart+=day){
  const weekday=new Date(dayStart+3*3600000).getUTCDay();
  if(!weekday||weekday===6)continue;
  let start=Math.max(dayStart+9*3600000,Math.ceil(now/grid)*grid);
  const end=Math.min(dayStart+18*3600000,limit);
  for(const blocked of ordered){
   if(blocked.end<=start)continue;
   if(blocked.start>=start+length)break;
   start=Math.ceil(blocked.end/grid)*grid;
   if(start+length>end)break;
  }
  if(start+length<=end)return new Date(start).toISOString();
 }
 return null;
}

export async function occupiedPlanSlots(db:Db,userId:string,excludeId:string,now:number){
 const {rows}=await db.query<{planned_at:string|null;duration_minutes:number|null;steps:PlanStep[]|null;planned_start:string|null;planned_end:string|null}>(`
  SELECT p.planned_at,p.duration_minutes,p.steps,t.planned_start,t.planned_end
  FROM tasks t LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
  WHERE t.assignee_id=$1 AND t.id<>$2 AND t.status='active' AND (p.planned_at IS NOT NULL OR t.planned_end>$3)`,
  [userId,excludeId,new Date(now)]);
 const busy:Slot[]=[];
 for(const row of rows){
  if(row.planned_start&&row.planned_end)busy.push({start:Date.parse(row.planned_start),end:Date.parse(row.planned_end)});
  const steps=row.steps??[];
  if(steps.length){
   for(const step of steps){
    const start=Date.parse(step.plannedAt);
    busy.push({start,end:start+step.durationMinutes*minute});
   }
  }else if(row.planned_at){
   const start=Date.parse(row.planned_at);
   busy.push({start,end:start+(row.duration_minutes??30)*minute});
  }
 }
 return busy.filter(slot=>slot.end>now&&slot.end>slot.start);
}
