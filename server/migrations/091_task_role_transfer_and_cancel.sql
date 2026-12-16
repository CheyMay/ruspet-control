ALTER TABLE approvals ADD COLUMN cancel_task boolean NOT NULL DEFAULT false;
CREATE TABLE task_creator_handoffs (
 task_id text PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
 creator_id text NOT NULL REFERENCES users(id),
 accepted_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now()
);
