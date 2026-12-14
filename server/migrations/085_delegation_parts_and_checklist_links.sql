ALTER TABLE tasks ADD COLUMN delegation_part text;
ALTER TABLE task_checklist_items ADD COLUMN action_task_id text REFERENCES tasks(id) ON DELETE SET NULL;
