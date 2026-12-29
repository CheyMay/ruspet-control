import {ownerPetDaily} from './owner-pet-days.js';
import { businessDay } from '../shared/queues.js';
import { petAchievements, petHoliday, type OwnerPetProgress, type PetReminder } from '../shared/owner-pet.js';
import {accountUserId} from '../shared/work-user.js';
import type {Task,User} from '../shared/types.js';
import type { Db } from './db.js';

type Activity = {
  task_id: string;
  kind: 'review_submitted' | 'task_completed' | 'review_returned';
  created_at: string;
  status: Task['status'];
  assignee_id: string;
  creator_id: string;
  deadline: string | null;
  assignment_epoch: string | null;
};

export async function grantedPetSkins(db:Db,userId:string){
  const {rows}=await db.query<{skin_id:string}>('SELECT skin_id FROM pet_skin_grants WHERE user_id=$1 ORDER BY skin_id',[userId]);
  return rows.map(row=>row.skin_id);
}

export async function petWorkHistory(db: Db, user:User, now:Date){
  const identities = [user.id, accountUserId(user)];
  const { rows: activity } = await db.query<Activity>(`
    SELECT e.task_id, e.kind, e.created_at, b.state->>'status' AS status,
      b.state->>'assignee_id' AS assignee_id, b.state->>'creator_id' AS creator_id,
      b.state->>'deadline' AS deadline, b.state->>'assignment_epoch' AS assignment_epoch
    FROM task_events e
    CROSS JOIN LATERAL (SELECT e.data->'before' AS state) b
    WHERE e.actor_id=ANY($1) AND e.task_id IS NOT NULL AND e.created_at<=$2
      AND e.kind IN ('review_submitted', 'task_completed', 'review_returned')
      AND NOT EXISTS (SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
    ORDER BY e.created_at, e.id`, [identities,now.toISOString()]);

  const day = businessDay(now);
  const completed = new Map<string, string>();
  const inTime = new Map<string, string>();
  const reviewed = new Map<string, string>();
  const doneToday = new Set<string>();
  const lateCompletedToday=new Set<string>();
  const delivered=new Set<string>();
  const deliveredOnTime=new Set<string>();
  let holiday=0;

  for (const action of activity) {
    if (identities.includes(action.assignee_id) && action.status === 'active' && action.kind !== 'review_returned') {
      // Only work assigned by someone else earns outfits. Repeat submissions count once.
      if (action.creator_id && !identities.includes(action.creator_id) && !delivered.has(action.task_id)) {
        delivered.add(action.task_id);
        if (!holiday && petHoliday(businessDay(action.created_at))) holiday=1;
        if (action.deadline && Date.parse(action.created_at) <= Date.parse(action.deadline)) {
          deliveredOnTime.add(action.task_id);
        }
      }
      if (!completed.has(action.task_id)) completed.set(action.task_id, action.created_at);
      if (action.deadline && Date.parse(action.created_at) <= Date.parse(action.deadline) && !inTime.has(action.task_id)) {
        inTime.set(action.task_id, action.created_at);
      }
      if (businessDay(action.created_at) === day) {
        doneToday.add(JSON.stringify([action.task_id, Number(action.assignment_epoch ?? 1)]));
        if(action.deadline&&Date.parse(action.created_at)>Date.parse(action.deadline))lateCompletedToday.add(action.task_id);
      }
    } else if (identities.includes(action.creator_id) && !identities.includes(action.assignee_id) && action.status === 'review'
      && action.kind !== 'review_submitted' && !reviewed.has(action.task_id)) {
      reviewed.set(action.task_id, action.created_at);
    }
  }

  const workStats={delivered:delivered.size,onTime:deliveredOnTime.size,reviewed:reviewed.size,holiday};
  return {identities,day,completed,inTime,reviewed,doneToday,lateCompletedToday,workStats};
}

export async function ownerPetProgress(db: Db, user:User, tasks:Task[], now:Date): Promise<OwnerPetProgress> {
  const {identities,day,completed,inTime,reviewed,doneToday,lateCompletedToday,workStats}=await petWorkHistory(db,user,now);
  const ownTasks = tasks.filter(task => identities.includes(task.assignee_id) && !task.workspace_read_only);
  const { rows: personalPlans } = await db.query<{task_id:string;planned_at:string|null;deferred:boolean}>(`
    SELECT p.task_id, p.planned_at,
      (p.review_on>$3::date AND NOT (p.requires_acceptance AND p.accepted_at IS NULL)) AS deferred
    FROM personal_task_plans p
    JOIN tasks t ON t.id=p.task_id AND t.assignment_epoch=p.assignment_epoch AND t.assignee_id=p.user_id
    WHERE p.user_id=ANY($1) AND p.task_id=ANY($2)`,
    [identities, ownTasks.map(task => task.id),day]);
  const plans = new Map(personalPlans.map(plan => [plan.task_id, plan]));
  const unplannedIds:string[]=[];
  const plan: OwnerPetProgress['plan'] = [];
  for (const task of ownTasks.sort((a,b)=>(a.deadline??'9999').localeCompare(b.deadline??'9999')||a.id.localeCompare(b.id))) {
    const personal=plans.get(task.id);
    if (task.status==='active' && !task.fixed_start && !personal?.planned_at && !personal?.deferred) {
      unplannedIds.push(task.id);
    }
    const at = task.fixed_start ?? personal?.planned_at ?? task.planned_end;
    if (!at || businessDay(at) !== day) continue;

    const done = (task.status==='review'||task.status==='completed') && doneToday.has(JSON.stringify([task.id, task.assignment_epoch ?? 1]));
    if (task.status === 'active' || done) plan.push({ id: task.id, title: task.title, done });
  }

  const grantedSkins=await grantedPetSkins(db,user.id);
  const {daily,streakBadge,pointBadge,hoursSource,hoursLogged}=await ownerPetDaily(db,user,now);
  const {rows:alerts}=await db.query<{id:string;body:string;task_id:string|null}>(`SELECT a.id,a.body,a.task_id
      FROM task_alerts a LEFT JOIN tasks t ON t.id=a.task_id
      WHERE a.recipient_id=ANY($1) AND a.kind='task' AND a.personal_plan_epoch IS NULL
       AND a.canceled_at IS NULL AND a.acknowledged_at IS NULL AND a.due_at<=$2 AND a.expires_at>$2
       AND (a.task_id IS NULL OR a.task_id=ANY($3) AND t.status IN ('active','review'))
      ORDER BY a.due_at DESC,a.id LIMIT 6`,[identities,now.toISOString(),tasks.filter(task=>!task.workspace_read_only).map(task=>task.id)]);
  const reminders:PetReminder[]=alerts.map(alert=>({id:'reminder:'+alert.id,text:alert.body,taskId:alert.task_id??undefined,kind:'reminder'}));
  const hoursDestination=hoursSource==='none'?undefined:hoursSource==='owner'?'time':'calendar';
  if(hoursDestination&&!hoursLogged&&new Date(+now+3*3600000).getUTCHours()>=21){
    const preferences=user.root_access?(await db.query<{reminders:boolean}>(
      'SELECT reminders FROM owner_time_preferences WHERE user_id=$1',[user.id])).rows[0]:undefined;
    if(preferences?.reminders!==false)
      reminders.push({id:'hours:'+day,text:'Запиши, сколько времени отработал сегодня.',to:hoursDestination,kind:'clock'});
  }
  const progress = (actions: Map<string, string>, target: number) => ({
    count: Math.min(actions.size, target),
    earnedAt: [...actions.values()][target - 1] ?? null,
  });
  return {
    day, plan, daily, reminders, hoursDestination, lateCompletedToday:lateCompletedToday.size,
    unplannedIds, workStats, grantedSkins,
    achievements: {
      firstTask: progress(completed, petAchievements.firstTask.target),
      onTime: progress(inTime, petAchievements.onTime.target),
      reviewer: progress(reviewed, petAchievements.reviewer.target),
      tenTasks: progress(completed, petAchievements.tenTasks.target),
      fiftyTasks: progress(completed, petAchievements.fiftyTasks.target),
      twentyOnTime: progress(inTime, petAchievements.twentyOnTime.target),
      tenReviews: progress(reviewed, petAchievements.tenReviews.target),
      overdueStreak3: streakBadge('overdue',3),
      overdueStreak7: streakBadge('overdue',7),
      dailyStreak3: streakBadge('full',3),
      dailyStreak7: streakBadge('full',7),
      dailyStreak14: streakBadge('full',14),
      points100: pointBadge(100),
      points500: pointBadge(500),
    },
  };
}
