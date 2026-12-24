ALTER TABLE owner_meetings ADD COLUMN task_id text REFERENCES tasks(id) ON DELETE SET NULL;
CREATE INDEX owner_meetings_task ON owner_meetings(task_id,created_at DESC) WHERE task_id IS NOT NULL;
