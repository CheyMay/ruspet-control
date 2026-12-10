ALTER TABLE bitrix_task_activity ADD COLUMN files jsonb NOT NULL DEFAULT '[]';
ALTER TABLE tasks ADD COLUMN bitrix_result_required boolean;

CREATE TABLE bitrix_task_checklists (
 task_id text PRIMARY KEY REFERENCES bitrix_task_links(task_id) ON DELETE CASCADE,
 external_id bigint NOT NULL,
 items jsonb NOT NULL
);
CREATE TABLE bitrix_task_preferences (
 task_id text PRIMARY KEY REFERENCES bitrix_task_links(task_id) ON DELETE CASCADE,
 external_id bigint NOT NULL,
 data jsonb NOT NULL
);

CREATE TABLE bitrix_task_downloads (
 id text PRIMARY KEY,
 task_id text NOT NULL REFERENCES bitrix_task_links(task_id) ON DELETE CASCADE,
 sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
 name text NOT NULL,
 expires_at timestamptz NOT NULL
);
