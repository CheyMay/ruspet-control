CREATE TABLE task_checklist_items (
 id uuid PRIMARY KEY,
 task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
 due_day date,
 done boolean NOT NULL DEFAULT false,
 revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX task_checklist_items_task_order ON task_checklist_items(task_id,created_at,id);

ALTER TABLE bitrix_operations ADD COLUMN result_receipt jsonb;
