INSERT INTO bitrix_refresh_queue(portal,resource,external_id)
SELECT c.portal,'task_inbound',l.external_id::text
FROM bitrix_task_links l
JOIN tasks t ON t.id=l.task_id
JOIN bitrix_task_snapshots s USING(external_id)
JOIN bitrix_event_capture c ON c.id=1 AND c.portal IS NOT NULL
WHERE NOT l.live_enabled AND t.status IN ('active','review') AND s.snapshot->>'status'='5'
ON CONFLICT(portal,resource,external_id) DO UPDATE SET
 generation=bitrix_refresh_queue.generation+1,state='pending',retry_at=NULL,error=NULL,updated_at=now();
