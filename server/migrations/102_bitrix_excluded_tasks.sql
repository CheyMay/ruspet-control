-- Retain historical data and apply the existing exclusion list at read time.
-- Old synthetic profiles may no longer have an entry in bitrix_user_links.
CREATE OR REPLACE VIEW bitrix_excluded_profiles AS
 SELECT l.user_id FROM bitrix_user_links l JOIN bitrix_staff_exclusions x USING(external_id)
 UNION
 SELECT u.id FROM bitrix_staff_exclusions x JOIN users u ON u.id='bitrix-'||x.external_id::text;

CREATE VIEW ruspet_excluded_tasks AS
 SELECT t.id FROM tasks t
 WHERE t.assignee_id IN (SELECT user_id FROM bitrix_excluded_profiles)
    OR t.creator_id IN (SELECT user_id FROM bitrix_excluded_profiles)
 UNION ALL
 SELECT COALESCE(l.task_id,s.external_id::text)
 FROM bitrix_task_snapshots s LEFT JOIN bitrix_task_links l USING(external_id)
 WHERE COALESCE(s.snapshot->>'responsibleId',s.raw->>'RESPONSIBLE_ID',s.raw->>'responsibleId',s.raw->>'responsible_id')
       IN (SELECT external_id::text FROM bitrix_staff_exclusions)
    OR COALESCE(s.snapshot->>'createdBy',s.raw->>'CREATED_BY',s.raw->>'createdBy',s.raw->>'created_by')
       IN (SELECT external_id::text FROM bitrix_staff_exclusions)
 UNION ALL
 SELECT COALESCE(l.task_id,q.external_id)
 FROM bitrix_refresh_queue q LEFT JOIN bitrix_task_links l ON l.external_id::text=q.external_id
 WHERE q.resource IN ('task_inbound','task_inbound_new') AND q.state='ignored'
  AND q.error='Участник задачи относится к подразделению, исключённому из обмена.';

CREATE VIEW ruspet_work_tasks AS
 SELECT t.* FROM tasks t WHERE NOT EXISTS(SELECT 1 FROM ruspet_excluded_tasks e WHERE e.id=t.id);
