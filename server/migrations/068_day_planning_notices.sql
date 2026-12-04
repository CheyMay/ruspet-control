UPDATE outbox
SET body=replace(replace(body,
  'Подтвердите ознакомление и укажите длительность работы.',
  'Подтвердите ознакомление и выберите день работы.'),
  'Примите задачу и укажите плановое время.',
  'Примите задачу и выберите день работы.')
WHERE task_assignment AND read_at IS NULL AND withdrawn_at IS NULL
  AND (body LIKE '%укажите длительность работы.%' OR body LIKE '%укажите плановое время.%');

WITH plans AS (
  SELECT a.id, a.body, date_trunc('day',p.planned_at AT TIME ZONE 'Europe/Moscow') AS local_day,
    t.deadline
  FROM task_alerts a
  JOIN tasks t ON t.id=a.task_id AND t.assignee_id=a.recipient_id AND t.assignment_epoch=a.personal_plan_epoch
  JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
  WHERE a.expires_at>now() AND a.acknowledged_at IS NULL AND a.canceled_at IS NULL
    AND t.status='active' AND p.planned_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.personal_plan_alert_id=a.id)
    AND NOT EXISTS (SELECT 1 FROM task_alert_deliveries d WHERE d.alert_id=a.id)
), timing AS (
  SELECT *, LEAST((local_day+interval '1 day') AT TIME ZONE 'Europe/Moscow',deadline) AS expires
  FROM plans
)
UPDATE task_alerts a
SET body='Ваш план на '||to_char(t.local_day,'DD.MM.YYYY')||E'\n'||split_part(t.body,E'\n',2),
    due_at=GREATEST(t.local_day AT TIME ZONE 'Europe/Moscow',
      LEAST((t.local_day+interval '9 hours') AT TIME ZONE 'Europe/Moscow',t.expires-interval '30 minutes')),
    expires_at=t.expires
FROM timing t
WHERE a.id=t.id AND t.expires>now();

UPDATE task_alerts a
SET canceled_at=now()
FROM tasks t
JOIN personal_task_plans p ON p.task_id=t.id AND p.assignment_epoch=t.assignment_epoch AND p.user_id=t.assignee_id
WHERE a.task_id=t.id AND a.recipient_id=t.assignee_id AND a.personal_plan_epoch=t.assignment_epoch
  AND a.expires_at>now() AND a.acknowledged_at IS NULL AND a.canceled_at IS NULL AND p.planned_at IS NOT NULL
  AND ((p.planned_at AT TIME ZONE 'Europe/Moscow')::date < (now() AT TIME ZONE 'Europe/Moscow')::date OR t.deadline<=now())
  AND NOT EXISTS (SELECT 1 FROM outbox o WHERE o.personal_plan_alert_id=a.id)
  AND NOT EXISTS (SELECT 1 FROM task_alert_deliveries d WHERE d.alert_id=a.id);
