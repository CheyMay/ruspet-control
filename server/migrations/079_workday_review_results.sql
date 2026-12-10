ALTER TABLE approvals ADD COLUMN planning_intent jsonb;
ALTER TABLE bitrix_operations ADD COLUMN result_external_id bigint;
ALTER TABLE tasks ADD COLUMN completion_reviewer_id text REFERENCES users(id),
 ADD COLUMN result_requirement_override boolean;

CREATE TABLE task_result_files (
 id uuid PRIMARY KEY,
 task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 owner_id text NOT NULL REFERENCES users(id),
 submission_id uuid REFERENCES task_submissions(id) ON DELETE CASCADE,
 name text NOT NULL,
 content bytea NOT NULL CHECK(octet_length(content) BETWEEN 1 AND 5242880),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX task_result_files_submission ON task_result_files(submission_id);
CREATE INDEX task_result_files_drafts ON task_result_files(owner_id,created_at) WHERE submission_id IS NULL;

CREATE TABLE task_approval_observers (
 task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 PRIMARY KEY(task_id,user_id)
);
