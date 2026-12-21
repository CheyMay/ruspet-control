-- Rotate delivery attempts separately from the revision and the acknowledgement.
ALTER TABLE partner_tasks ADD COLUMN offered_at timestamptz;
CREATE INDEX partner_delivery_order ON partner_tasks(source,(greatest(changed_at,offered_at)),task_id)
 WHERE change_id IS NOT NULL;

-- Keep the first postponement date even when a reason is edited.
ALTER TABLE personal_task_plans ADD COLUMN deferred_from date;
UPDATE personal_task_plans p SET deferred_from=(now() AT TIME ZONE 'Europe/Moscow')::date,
 review_on=least(p.review_on,(now() AT TIME ZONE 'Europe/Moscow')::date+2,
                 (t.deadline AT TIME ZONE 'Europe/Moscow')::date)
 FROM tasks t WHERE t.id=p.task_id AND t.assignment_epoch=p.assignment_epoch AND t.status='active'
 AND p.review_on IS NOT NULL AND p.planned_at IS NULL;

CREATE FUNCTION clamp_deferred_plan() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE personal_task_plans SET review_on=(NEW.deadline AT TIME ZONE 'Europe/Moscow')::date,revision=revision+1
 WHERE task_id=NEW.id AND assignment_epoch=NEW.assignment_epoch AND planned_at IS NULL
 AND review_on>(NEW.deadline AT TIME ZONE 'Europe/Moscow')::date;
 RETURN NULL;
END $$;
CREATE TRIGGER clamp_deferred_plan AFTER UPDATE OF deadline ON tasks
 FOR EACH ROW WHEN (NEW.deadline IS NOT NULL AND NEW.deadline IS DISTINCT FROM OLD.deadline)
 EXECUTE FUNCTION clamp_deferred_plan();

-- Previously imported uncoded partner tasks have no implicit Bitrix policy.
UPDATE tasks t SET acceptance_required=false
 FROM partner_tasks p WHERE p.task_id=t.id AND t.status='active'
 AND t.acceptance_required IS NULL AND t.bitrix_task_control IS NULL
 AND NOT EXISTS (SELECT 1 FROM approvals a WHERE a.task_id=t.id AND a.state='pending' AND a.canceled_at IS NULL)
 AND upper(trim(t.title)) !~ '^[РЕП]?[ВПЗ][БМ]?[*#]';

-- Private per-user triage. No changes to the task, acceptance or deadline.
CREATE TABLE quick_review_deferrals(
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 task_id text NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
 item_key text NOT NULL,
 task_version integer NOT NULL,
 approval_revision integer,
 review_on date NOT NULL,
 PRIMARY KEY(user_id,item_key)
);
