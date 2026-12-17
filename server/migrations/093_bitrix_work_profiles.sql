CREATE TABLE bitrix_work_profiles (
 external_id bigint PRIMARY KEY CHECK (external_id>0),
 portal text NOT NULL,
 user_id text NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
 profile jsonb NOT NULL,
 synced_at timestamptz NOT NULL DEFAULT now()
);

UPDATE bitrix_refresh_queue q SET state='ignored',done_generation=q.generation,
 error='Участник задачи относится к подразделению, исключённому из обмена.',retry_at=NULL,updated_at=now()
FROM bitrix_staff_exclusions x
WHERE q.resource IN ('task_inbound','task_inbound_new') AND q.state='blocked'
 AND q.error='Сопоставьте сотрудника Битрикс24 #'||x.external_id::text||' со справочником РУСПЭТ.';

CREATE TABLE bitrix_staff_sync_settings (
 id integer PRIMARY KEY CHECK (id=1),
 enabled boolean NOT NULL DEFAULT true,
 interval_minutes integer NOT NULL DEFAULT 60 CHECK (interval_minutes BETWEEN 10 AND 1440),
 requested_at timestamptz,
 next_at timestamptz NOT NULL DEFAULT now(),
 last_finished_at timestamptz,
 last_success_at timestamptz,
 last_error text,
 summary jsonb,
 review jsonb NOT NULL DEFAULT '[]'
);
INSERT INTO bitrix_staff_sync_settings(id,enabled)
SELECT 1,EXISTS(SELECT 1 FROM bitrix_staff_exclusions);
