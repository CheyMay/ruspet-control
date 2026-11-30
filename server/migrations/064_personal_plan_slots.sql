ALTER TABLE personal_task_plans
 ADD COLUMN duration_minutes integer CHECK (duration_minutes BETWEEN 5 AND 10800),
 ADD COLUMN steps jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(steps)='array');

UPDATE outbox SET body=replace(body,'Подтвердите ознакомление. Личное планирование необязательно.',
 'Подтвердите ознакомление и укажите длительность работы.')
WHERE task_assignment AND read_at IS NULL AND withdrawn_at IS NULL
 AND body LIKE '%Подтвердите ознакомление. Личное планирование необязательно.%';
