import {canLogStaffWork} from '../shared/personal-calendar.js';
import {accountUserId} from '../shared/work-user.js';
import {businessDay} from '../shared/queues.js';
import {exclusionReason} from '../shared/task-selection.js';
import type {OwnerPetProgress,PetDailyGoal} from '../shared/owner-pet.js';
import type {Task,User} from '../shared/types.js';
import {transaction,type Db} from './db.js';

type Target={id:string;epoch:number};
type HoursSource='owner'|'staff'|'none';
type Day={day:string;cutoff_at:string;planned:Target[];overdue:Target[];hours_source:HoursSource};
export const petHoursSource=(user:User):HoursSource=>user.root_access?'owner':canLogStaffWork(user)?'staff':'none';
type Outcome={task_id:string;epoch:number;at:string;done:boolean};

const shiftDay=(day:string,offset:number)=>new Date(Date.parse(day+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
const weekday=(day:string)=>new Date(day+'T12:00:00Z').getUTCDay();
const nextWeekday=(day:string)=>{
  let next=shiftDay(day,1);
  while(weekday(next)===0||weekday(next)===6) next=shiftDay(next,1);
  return next;
};
const targetOf=(task:Task):Target=>({id:task.id,epoch:task.assignment_epoch??1});

export async function capturePetDays(people:User[],now:Date,evening:string){
  const day=businessDay(now);
  return transaction(async db=>{
    const existing=(await db.query<{user_id:string}>('SELECT user_id FROM owner_pet_days WHERE day=$1 AND user_id=ANY($2)',
      [day,people.map(user=>user.id)])).rows;
    const captured=new Set(existing.map(row=>row.user_id));
    const remaining=people.filter(user=>!captured.has(user.id));
    if(!remaining.length)return;
    const identities=[...new Set(remaining.flatMap(user=>[user.id,accountUserId(user)]))];
    const {rows}=await db.query<Task&{pet_planned_at:string|null}>(`SELECT t.id,t.title,t.assignee_id,t.assignment_epoch,
      t.deadline,t.fixed_start,t.planned_end,p.planned_at AS pet_planned_at FROM tasks t
      LEFT JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
      WHERE t.assignee_id=ANY($1) AND t.status='active'`,[identities]);
    const plans=new Map<string,Target[]>(),overdue=new Map<string,Target[]>();
    for(const task of rows){
      if(exclusionReason(task))continue;
      const at=task.fixed_start??task.pet_planned_at??task.planned_end;
      if(at&&businessDay(at)===day){
        const list=plans.get(task.assignee_id)??[];
        list.push(targetOf(task));
        plans.set(task.assignee_id,list);
      }
      if(task.deadline&&Date.parse(task.deadline)<=+now){
        const list=overdue.get(task.assignee_id)??[];
        list.push(targetOf(task));
        overdue.set(task.assignee_id,list);
      }
    }
    const cutoff=new Date(day+'T'+evening.slice(0,5)+':00+03:00').toISOString();
    const entries=remaining.map(user=>{
      const ids=[...new Set([user.id,accountUserId(user)])];
      return {id:user.id,planned:ids.flatMap(id=>plans.get(id)??[]),overdue:ids.flatMap(id=>overdue.get(id)??[]),
        hours_source:petHoursSource(user)};
    });
    await db.query(`INSERT INTO owner_pet_days(user_id,day,captured_at,cutoff_at,planned,overdue,hours_source)
      SELECT r.id,$1,$2,$3,r.planned,r.overdue,r.hours_source
      FROM jsonb_to_recordset($4::jsonb) AS r(id text,planned jsonb,overdue jsonb,hours_source text)
      ON CONFLICT(user_id,day) DO NOTHING`,[day,now.toISOString(),cutoff,JSON.stringify(entries)]);
  });
}

export async function ownerPetDaily(db:Db,user:User,now:Date){
  const userId=user.id;
  const day=businessDay(now);
  const {rows:days}=await db.query<Day>('SELECT day,cutoff_at,planned,overdue,hours_source FROM owner_pet_days WHERE user_id=$1 AND day<=$2 ORDER BY day',[userId,day]);
  const ids=[...new Set(days.flatMap(row=>[...row.planned,...row.overdue].map(task=>task.id)))];
  const outcomes=ids.length?(await db.query<Outcome>(`SELECT e.task_id,e.created_at AS at,
    coalesce(nullif(e.data#>>'{before,assignment_epoch}','')::int,1) AS epoch,
    CASE WHEN e.data#>>'{after,status}' IN ('review','completed') THEN true ELSE false END AS done
    FROM task_events e WHERE e.task_id=ANY($1) AND e.created_at BETWEEN $2 AND $3
      AND e.data#>>'{before,status}' IS DISTINCT FROM e.data#>>'{after,status}'
      AND e.data#>>'{after,status}' IN ('active','review','completed','canceled')
      AND NOT EXISTS(SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
    ORDER BY e.created_at,coalesce((e.data#>>'{after,version}')::int,0),e.id`,[ids,days[0].day+'T00:00:00+03:00',now.toISOString()])).rows:[];
  const hours=new Set((await db.query<{work_date:string;source:HoursSource}>(`SELECT work_date,'owner' AS source
    FROM owner_time_days WHERE user_id=$1 AND worked_minutes IS NOT NULL AND work_date<=$2
    UNION ALL SELECT work_date,'staff' AS source FROM staff_work_days
    WHERE user_id=$1 AND worked_minutes IS NOT NULL AND work_date<=$2`,[userId,day])).rows.map(row=>row.source+':'+row.work_date));
  const hoursSource=petHoursSource(user);
  const hoursLogged=hours.has(hoursSource+':'+day);
  const history=new Map<string,Outcome[]>();
  for(const outcome of outcomes){
    const key=outcome.task_id+':'+outcome.epoch;
    const list=history.get(key)??[];
    list.push(outcome);history.set(key,list);
  }
  const streakDates={full:new Map<number,string>(),overdue:new Map<number,string>()};
  let score=0,scoreToday=0,fullStreak=0,overdueStreak=0,bestFull=0,bestOverdue=0,previousDay:string|undefined;
  let goals:PetDailyGoal[]=hoursSource==='none'?[]:[{id:'hours',count:Number(hoursLogged),target:1,state:hoursLogged?'done':'open'}];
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
    const dayHoursSource=row.day===day?hoursSource:row.hours_source;
    const logged=hours.has(dayHoursSource+':'+row.day);
    const hoursGoal:PetDailyGoal={id:'hours',count:Number(logged),target:1,state:logged?'done':row.day===day?'open':'missed'};
    const dayGoals=dayHoursSource==='none'?[plan,overdue]:[plan,overdue,hoursGoal];
    const applicable=dayGoals.filter(goal=>goal.state!=='skipped');
    const full=(plan.target>0||overdue.target>0)&&applicable.every(goal=>goal.state==='done');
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
    if(row.day===day){goals=dayGoals;scoreToday=points;cutoff=row.cutoff_at;}
  }
  if(!cutoff&&previousDay&&day>nextWeekday(previousDay)){fullStreak=0;overdueStreak=0;}
  const daily:OwnerPetProgress['daily']={goals,cutoff,score,scoreToday,fullStreak,overdueStreak,bestFull,bestOverdue};
  const streakBadge=(kind:'full'|'overdue',target:number)=>({
    count:Math.min(target,kind==='full'?bestFull:bestOverdue),earnedAt:streakDates[kind].get(target)??null,
  });
  const pointBadge=(target:number)=>({count:Math.min(target,score),earnedAt:pointDays.find(entry=>entry.score>=target)?.at??null});
  return {daily,streakBadge,pointBadge,hoursLogged,hoursSource};
}
