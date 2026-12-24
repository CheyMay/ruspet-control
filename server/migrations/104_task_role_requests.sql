ALTER TABLE task_creator_handoffs ADD COLUMN previous_creator_id text REFERENCES users(id);
CREATE INDEX task_creator_handoff_inbox ON task_creator_handoffs(creator_id,task_id) WHERE accepted_at IS NULL;

CREATE TABLE task_assignee_requests (
 task_id text PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
 assignee_id text NOT NULL REFERENCES users(id),
 creator_id text NOT NULL REFERENCES users(id),
 proposed_id text NOT NULL REFERENCES users(id),
 reason text NOT NULL,
 revision uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 decision text CHECK(decision IN ('approve','reject'))
);
