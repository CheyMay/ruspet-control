-- The data repair runs in scripts/migrate.ts using the same routing rule as a new submission.
-- Lock in task order before reviewing the pending approvals. Closed requests stay untouched.
SELECT t.id FROM tasks t JOIN approvals a ON a.task_id=t.id
 WHERE a.type='completion' AND NOT a.cancel_task AND a.state='pending' AND a.canceled_at IS NULL
 AND t.status='review' AND a.task_version=t.version
 ORDER BY t.id FOR UPDATE OF t,a;
