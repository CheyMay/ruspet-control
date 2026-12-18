CREATE TABLE shared_task_drafts (
 id uuid PRIMARY KEY,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 data jsonb NOT NULL,
 task_id text REFERENCES tasks(id) ON DELETE CASCADE,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX shared_task_drafts_owner_active ON shared_task_drafts(owner_id,updated_at DESC)
 WHERE task_id IS NULL;
