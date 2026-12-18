ALTER TABLE comments ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE comments ADD COLUMN edited_at timestamptz;
ALTER TABLE bitrix_task_activity ADD COLUMN chat_id bigint;

CREATE TABLE bitrix_comment_links (
 comment_id uuid PRIMARY KEY REFERENCES comments(id) ON DELETE CASCADE,
 task_id text NOT NULL REFERENCES bitrix_task_links(task_id) ON DELETE CASCADE,
 origin_event_id uuid NOT NULL,
 external_id bigint NOT NULL CHECK(external_id>0),
 chat_id bigint,
 UNIQUE(task_id,external_id)
);
