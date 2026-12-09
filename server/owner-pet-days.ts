import {businessDay} from '../shared/queues.js';
import {exclusionReason} from '../shared/task-selection.js';
import type {OwnerPetProgress,PetDailyGoal} from '../shared/owner-pet.js';
import type {Task} from '../shared/types.js';
import {transaction,type Db} from './db.js';

type Target={id:string;epoch:number};
type Day={day:string;cutoff_at:string;planned:Target[];overdue:Target[]};
type Outcome={task_id:string;epoch:number;at:string;done:boolean};

const shiftDay=(day:string,offset:number)=>new Date(Date.parse(day+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
const weekday=(day:string)=>new Date(day+'T12:00:00Z').getUTCDay();
const nextWeekday=(day:string)=>{
  let next=shiftDay(day,1);
  while(weekday(next)===0||weekday(next)===6) next=shiftDay(next,1);
  return next;
};
const targetOf=(task:Task):Target=>({id:task.id,epoch:task.assignment_epoch??1});

export async function captureOwnerPetDay(userId:string,accountId:string,now:Date,evening:string){
  const day=businessDay(now);
  return transaction(async db=>{
    const found=(await db.query('SELECT 1 FROM owner_pet_days WHERE user_id=$1 AND day=$2',[userId,day])).rowCount;
    if(found)return;
    const {rows}=await db.query<Task&{pet_planned_at:string|null}>(`SELECT t.*,p.planned_at AS pet_planned_at FROM tasks t
      LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
      WHERE t.assignee_id=ANY($1) AND t.status='active'`,[[userId,accountId]]);
    const tasks=rows.filter(task=>!exclusionReason(task));
    const planned=tasks.filter(task=>{
      const at=task.fixed_start??task.pet_planned_at??task.planned_end;
      return at&&businessDay(at)===day;
    }).map(targetOf);
    const overdue=tasks.filter(task=>task.deadline&&Date.parse(task.deadline)<=+now).map(targetOf);
    await db.query(`INSERT INTO owner_pet_days(user_id,day,captured_at,cutoff_at,planned,overdue)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(user_id,day) DO NOTHING`,
    [userId,day,now.toISOString(),new Date(day+'T'+evening.slice(0,5)+':00+03:00').toISOString(),JSON.stringify(planned),JSON.stringify(overdue)]);
  });
}

export async function ownerPetDaily(db:Db,userId:string,now:Date,hoursToday:boolean){
  const day=businessDay(now);
  const {rows:days}=await db.query<Day>('SELECT day,cutoff_at,planned,overdue FROM owner_pet_days WHERE user_id=$1 AND day<=$2 ORDER BY day',[userId,day]);
  const ids=[...new Set(days.flatMap(row=>[...row.planned,...row.overdue].map(task=>task.id)))];
  const outcomes=ids.length?(await db.query<Outcome>(`SELECT e.task_id,e.created_at AS at,
    coalesce(nullif(e.data#>>'{before,assignment_epoch}','')::int,1) AS epoch,
    CASE WHEN e.data#>>'{after,status}' IN ('review','completed') THEN true ELSE false END AS done
    FROM task_events e WHERE e.task_id=ANY($1) AND e.created_at BETWEEN $2 AND $3
      AND e.data#>>'{before,status}' IS DISTINCT FROM e.data#>>'{after,status}'
      AND e.data#>>'{after,status}' IN ('active','review','completed','canceled')
      AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
    ORDER BY e.created_at,coalesce((e.data#>>'{after,version}')::int,0),e.id`,[ids,days[0].day+'T00:00:00+03:00',now.toISOString()])).rows:[];
  const hours=new Set((await db.query<{work_date:string}>(
    'SELECT work_date FROM owner_time_days WHERE user_id=$1 AND worked_minutes IS NOT NULL AND work_date<=$2',[userId,day])).rows.map(row=>row.work_date));
  const history=new Map<string,Outcome[]>();
  for(const outcome of outcomes){
    const key=outcome.task_id+':'+outcome.epoch;
    const list=history.get(key)??[];
    list.push(outcome);history.set(key,list);
  }
  const streakDates={full:new Map<number,string>(),overdue:new Map<number,string>()};
  let score=0,scoreToday=0,fullStreak=0,overdueStreak=0,bestFull=0,bestOverdue=0,previousDay:string|undefined;
  let goals:PetDailyGoal[]=[{id:'hours',count:Number(hoursToday),target:1,state:hoursToday?'done':'open'}];
  let cutoff:string|null=null;
  const pointDays:{at:string;score:number}[]=[];
  for(const row of days){
    if(previousDay&&row.day!==nextWeekday(previousDay)){fullStreak=0;overdueStreak=0;}
    previousDay=row.day;
    const start=Date.parse(row.day+'T00:00:00+03:00');
    const limit=Math.min(+now,Date.parse(row.cutoff_at));
    const elapsed=+now>=Date.parse(row.cutoff_at);
    const taskGoal=(id:'plan'|'overdue',targets:Target[]):PetDailyGoal=>{
      const count=targets.filter(target=>{
        const events=history.get(target.id+':'+target.epoch)??[];
        for(let index=events.length-1;index>=0;index--){
          const time=Date.parse(events[index].at);
          if(time<=limit)return time>=start&&events[index].done;
        }
        return false;
      }).length;
      return {id,count,target:targets.length,state:!targets.length?'skipped':count===targets.length?'done':elapsed?'missed':'open'};
    };
    const plan=taskGoal('plan',row.planned),overdue=taskGoal('overdue',row.overdue);
    const logged=hours.has(row.day);
    const hoursGoal:PetDailyGoal={id:'hours',count:Number(logged),target:1,state:logged?'done':row.day===day?'open':'missed'};
    const applicable=[plan,overdue,hoursGoal].filter(goal=>goal.state!=='skipped');
    const full=applicable.length>1&&applicable.every(goal=>goal.state==='done');
    const points=applicable.filter(goal=>goal.state==='done').length*10+(full?20:0);
    score+=points;
    if(points)pointDays.push({at:row.cutoff_at,score});
    if(full){
      fullStreak++;
      if(fullStreak>bestFull){bestFull=fullStreak;streakDates.full.set(fullStreak,row.cutoff_at);}
    }else if(row.day!==day||applicable.some(goal=>goal.state==='missed'))fullStreak=0;
    if(overdue.state==='done'){
      overdueStreak++;
      if(overdueStreak>bestOverdue){bestOverdue=overdueStreak;streakDates.overdue.set(overdueStreak,row.cutoff_at);}
    }else if(overdue.state==='missed')overdueStreak=0;
    if(row.day===day){goals=[plan,overdue,hoursGoal];scoreToday=points;cutoff=row.cutoff_at;}
  }
  if(!cutoff&&previousDay&&day>nextWeekday(previousDay)){fullStreak=0;overdueStreak=0;}
  const daily:OwnerPetProgress['daily']={goals,cutoff,score,scoreToday,fullStreak,overdueStreak,bestFull,bestOverdue};
  const streakBadge=(kind:'full'|'overdue',target:number)=>({
    count:Math.min(target,kind==='full'?bestFull:bestOverdue),earnedAt:streakDates[kind].get(target)??null,
  });
  const pointBadge=(target:number)=>({count:Math.min(target,score),earnedAt:pointDays.find(entry=>entry.score>=target)?.at??null});
  return {daily,streakBadge,pointBadge};
}
