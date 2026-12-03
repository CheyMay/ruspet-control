import { businessDay } from '../shared/queues.js';
import { petAchievements, type OwnerPetProgress } from '../shared/owner-pet.js';
import type { PlanStep } from '../shared/personal-calendar.js';
import type { Task } from '../shared/types.js';
import type { Db } from './db.js';
import { minute } from './plan-slots.js';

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

type Plan = {
  task_id: string;
  planned_at: string;
  duration_minutes: number | null;
  steps: PlanStep[];
};

function planEnd(plan: Plan) {
  const end = (at: string, duration: number) => Date.parse(at) + duration * minute;
  const time = plan.steps.length
    ? Math.max(...plan.steps.map(step => end(step.plannedAt, step.durationMinutes)))
    : end(plan.planned_at, plan.duration_minutes ?? 30);
  return new Date(time).toISOString();
}

export async function ownerPetProgress(db: Db, userId: string, tasks: Task[], now: Date): Promise<OwnerPetProgress> {
  const { rows: activity } = await db.query<Activity>(`
    SELECT e.task_id, e.kind, e.created_at, b.state->>'status' AS status,
      b.state->>'assignee_id' AS assignee_id, b.state->>'creator_id' AS creator_id,
      b.state->>'deadline' AS deadline, b.state->>'assignment_epoch' AS assignment_epoch
    FROM task_events e
    CROSS JOIN LATERAL (SELECT e.data->'before' AS state) b
    WHERE e.actor_id=$1 AND e.task_id IS NOT NULL
      AND e.kind IN ('review_submitted', 'task_completed', 'review_returned')
      AND NOT EXISTS (SELECT 1 FROM event_retractions r WHERE r.event_id=e.id)
    ORDER BY e.created_at, e.id`, [userId]);

  const day = businessDay(now);
  const completed = new Map<string, string>();
  const inTime = new Map<string, string>();
  const reviewed = new Map<string, string>();
  const doneToday = new Set<string>();

  for (const action of activity) {
    if (action.assignee_id === userId && action.status === 'active' && action.kind !== 'review_returned') {
      if (!completed.has(action.task_id)) completed.set(action.task_id, action.created_at);
      if (action.deadline && Date.parse(action.created_at) <= Date.parse(action.deadline) && !inTime.has(action.task_id)) {
        inTime.set(action.task_id, action.created_at);
      }
      if (businessDay(action.created_at) === day) {
        doneToday.add(JSON.stringify([action.task_id, Number(action.assignment_epoch ?? 1)]));
      }
    } else if (action.creator_id === userId && action.assignee_id !== userId && action.status === 'review'
      && action.kind !== 'review_submitted' && !reviewed.has(action.task_id)) {
      reviewed.set(action.task_id, action.created_at);
    }
  }

  const ownTasks = tasks.filter(task => task.assignee_id === userId && !task.workspace_read_only);
  const { rows: personalPlans } = await db.query<Plan>(`
    SELECT p.task_id, p.planned_at, p.duration_minutes, p.steps
    FROM personal_task_plans p
    JOIN tasks t ON t.id=p.task_id AND t.assignment_epoch=p.assignment_epoch AND t.assignee_id=p.user_id
    WHERE p.user_id=$1 AND p.planned_at IS NOT NULL AND p.task_id=ANY($2)`,
  [userId, ownTasks.map(task => task.id)]);
  const plans = new Map(personalPlans.map(plan => [plan.task_id, planEnd(plan)]));
  const plan: OwnerPetProgress['plan'] = [];
  for (const task of ownTasks) {
    const at = plans.get(task.id) ?? task.planned_end;
    if (!at || businessDay(at) !== day) continue;

    const done = task.status !== 'active' && doneToday.has(JSON.stringify([task.id, task.assignment_epoch ?? 1]));
    if (task.status === 'active' || done) plan.push({ id: task.id, title: task.title, at, done });
  }
  plan.sort((a, b) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id));

  const progress = (actions: Map<string, string>, target: number) => ({
    count: Math.min(actions.size, target),
    earnedAt: [...actions.values()][target - 1] ?? null,
  });
  return {
    day, plan,
    achievements: {
      firstTask: progress(completed, petAchievements.firstTask.target),
      onTime: progress(inTime, petAchievements.onTime.target),
      reviewer: progress(reviewed, petAchievements.reviewer.target),
      tenTasks: progress(completed, petAchievements.tenTasks.target),
    },
  };
}
