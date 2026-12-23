-- Fill in missing plans for live tasks created today with a same-day deadline.
WITH today AS (
 SELECT date_trunc('day',now() AT TIME ZONE 'Europe/Moscow') AS starts
), eligible AS (
 SELECT t.id,t.assignment_epoch,t.assignee_id,
  today.starts AT TIME ZONE 'Europe/Moscow' AS planned_at
 FROM tasks t CROSS JOIN today
 LEFT JOIN personal_task_plans p
  ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch
 WHERE t.status='active' AND t.fixed_start IS NULL
  AND t.created_at >= today.starts AT TIME ZONE 'Europe/Moscow'
  AND t.created_at < (today.starts+interval '1 day') AT TIME ZONE 'Europe/Moscow'
  AND (t.deadline AT TIME ZONE 'Europe/Moscow')::date=today.starts::date
  AND (t.original_deadline AT TIME ZONE 'Europe/Moscow')::date=today.starts::date
  AND p.planned_at IS NULL AND p.plan_reason IS NULL
 ORDER BY t.id FOR UPDATE OF t
), saved AS (
 INSERT INTO personal_task_plans AS p(task_id,assignment_epoch,user_id,planned_at,revision)
 SELECT id,assignment_epoch,assignee_id,planned_at,1 FROM eligible
 ON CONFLICT(task_id,assignment_epoch) DO UPDATE SET
  planned_at=EXCLUDED.planned_at,revision=p.revision+1,requires_acceptance=false
 WHERE p.user_id=EXCLUDED.user_id AND p.planned_at IS NULL AND p.plan_reason IS NULL
 RETURNING task_id,user_id,planned_at
)
INSERT INTO task_events(id,task_id,kind,message,data)
SELECT gen_random_uuid(),task_id,'personal_plan_changed','Задача запланирована на день постановки',
 jsonb_build_object('after',jsonb_build_object('plannedDay',(planned_at AT TIME ZONE 'Europe/Moscow')::date),
                    'assigneeId',user_id,'automatic',true)
FROM saved;
