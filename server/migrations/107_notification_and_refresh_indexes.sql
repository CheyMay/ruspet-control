CREATE INDEX outbox_visible_feed ON outbox (recipient_id,created_at DESC,id DESC)
 WHERE withdrawn_at IS NULL;

CREATE INDEX outbox_assignment_history ON outbox (recipient_id,task_id,created_at DESC,id DESC)
 WHERE task_assignment AND withdrawn_at IS NULL;

CREATE INDEX bitrix_refresh_pending_schedule ON bitrix_refresh_queue (portal,resource,retry_at,updated_at,external_id)
 WHERE state IN ('pending','failed') AND generation>done_generation;

CREATE INDEX bitrix_refresh_excluded_tasks ON bitrix_refresh_queue (external_id)
 WHERE resource IN ('task_inbound','task_inbound_new') AND state='ignored'
 AND error='Участник задачи относится к подразделению, исключённому из обмена.';
