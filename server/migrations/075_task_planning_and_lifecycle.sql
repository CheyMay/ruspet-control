ALTER TABLE personal_task_plans
 ADD COLUMN proposed_day date,
 ADD COLUMN plan_reason text,
 ADD COLUMN review_on date;

ALTER TABLE tasks ADD COLUMN acceptance_required boolean;
ALTER TABLE tasks DROP CONSTRAINT tasks_status_check;
ALTER TABLE tasks ADD CONSTRAINT tasks_status_check CHECK (status IN ('active','review','completed','canceled'));

CREATE FUNCTION invalidate_plan_after_deadline() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status='active' AND NEW.deadline IS NOT NULL AND NEW.deadline IS DISTINCT FROM OLD.deadline THEN
  UPDATE personal_task_plans
   SET planned_at=NULL,proposed_day=NULL,revision=revision+1,
    plan_reason='День работы был позже нового крайнего срока.',
    review_on=(now() AT TIME ZONE 'Europe/Moscow')::date
   WHERE task_id=NEW.id AND assignment_epoch=NEW.assignment_epoch
    AND (planned_at AT TIME ZONE 'Europe/Moscow')::date>(NEW.deadline AT TIME ZONE 'Europe/Moscow')::date;
  IF FOUND THEN
   UPDATE task_alerts SET canceled_at=now() WHERE task_id=NEW.id AND personal_plan_epoch=NEW.assignment_epoch AND canceled_at IS NULL;
   UPDATE outbox SET withdrawn_at=now() WHERE task_id=NEW.id AND personal_plan_alert_id IS NOT NULL AND withdrawn_at IS NULL;
   INSERT INTO outbox(id,task_id,recipient_id,body,dedupe_key)
    VALUES(gen_random_uuid(),NEW.id,NEW.assignee_id,'Выберите новый день работы: прежний план позже нового крайнего срока.',
     'personal-replan:'||NEW.id||':'||NEW.version) ON CONFLICT(dedupe_key) DO NOTHING;
  END IF;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER invalidate_plan_after_deadline AFTER UPDATE OF deadline ON tasks
 FOR EACH ROW EXECUTE FUNCTION invalidate_plan_after_deadline();

CREATE FUNCTION check_delegation_deadline(task_id text,parent_id text,deadline_at timestamptz) RETURNS text LANGUAGE sql STABLE AS $$
 SELECT CASE
  WHEN EXISTS(SELECT 1 FROM tasks parent WHERE parent.id=$2 AND parent.deadline IS NOT NULL AND ($3 IS NULL OR $3>parent.deadline))
   THEN 'Срок поручения должен быть в пределах срока исходной задачи.'
  WHEN $3 IS NOT NULL AND EXISTS(
   SELECT 1 FROM tasks child WHERE child.delegated_from_id=$1 AND child.status IN ('active','review')
    AND (child.deadline IS NULL OR child.deadline>$3)
  ) THEN 'Сначала согласуйте сроки открытых поручений в пределах нового срока основной задачи.'
 END
$$;

CREATE FUNCTION enforce_delegation_deadline() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE issue text;
BEGIN
 IF NEW.status='canceled' OR (TG_OP='UPDATE' AND NEW.deadline IS NOT DISTINCT FROM OLD.deadline
  AND NOT(NEW.status='active' AND OLD.status IN ('completed','canceled'))) THEN RETURN NEW; END IF;
 issue := check_delegation_deadline(NEW.id,NEW.delegated_from_id,NEW.deadline);
 IF issue IS NOT NULL THEN
  RAISE EXCEPTION '%',issue USING ERRCODE='P0001',CONSTRAINT='task_delegation_deadline';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER enforce_delegation_deadline BEFORE INSERT OR UPDATE OF deadline,status ON tasks
 FOR EACH ROW EXECUTE FUNCTION enforce_delegation_deadline();

ALTER TABLE task_submissions DROP CONSTRAINT task_submissions_state_check;
ALTER TABLE task_submissions ADD CONSTRAINT task_submissions_state_check CHECK (state IN ('review','returned','accepted','withdrawn'));
