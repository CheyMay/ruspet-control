ALTER TABLE tasks ADD COLUMN fixed_start timestamptz, ADD COLUMN fixed_end timestamptz,
 ADD COLUMN fixed_revision integer NOT NULL DEFAULT 0,
 ADD CONSTRAINT task_fixed_interval CHECK ((fixed_start IS NULL AND fixed_end IS NULL) OR
  (fixed_start IS NOT NULL AND fixed_end IS NOT NULL AND fixed_end > fixed_start));
CREATE INDEX tasks_fixed_time_idx ON tasks(assignee_id,fixed_start,fixed_end) WHERE fixed_start IS NOT NULL AND status='active';

CREATE FUNCTION validate_task_fixed_time() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.fixed_start IS NULL AND NEW.fixed_start IS NULL THEN RETURN NEW; END IF;
  IF OLD.fixed_start IS NOT NULL AND NEW.fixed_start IS NOT NULL AND NEW.deadline IS DISTINCT FROM OLD.deadline THEN
   RAISE EXCEPTION 'У задачи фиксированное время. Сначала снимите фиксацию.' USING ERRCODE='P0001',CONSTRAINT='task_fixed_deadline';
  END IF;
  IF ROW(NEW.fixed_start,NEW.fixed_end,NEW.assignee_id,NEW.status) IS NOT DISTINCT FROM ROW(OLD.fixed_start,OLD.fixed_end,OLD.assignee_id,OLD.status) THEN
   RETURN NEW;
  END IF;
  NEW.fixed_revision := OLD.fixed_revision + 1;
 END IF;
 IF NEW.fixed_start IS NULL THEN RETURN NEW; END IF;
 IF NEW.deadline IS NOT NULL AND NEW.fixed_end>NEW.deadline THEN
  RAISE EXCEPTION 'Интервал должен закончиться к крайнему сроку задачи.' USING ERRCODE='P0001',CONSTRAINT='task_fixed_deadline';
 END IF;
 IF NEW.status='active' THEN
  PERFORM pg_advisory_xact_lock(hashtextextended('fixed-task:'||NEW.assignee_id,0));
  IF EXISTS(SELECT 1 FROM tasks t WHERE t.id<>NEW.id AND t.assignee_id=NEW.assignee_id AND t.status='active'
   AND t.fixed_start<NEW.fixed_end AND NEW.fixed_start<t.fixed_end) THEN
   RAISE EXCEPTION 'Время пересекается с другой фиксированной задачей исполнителя.' USING ERRCODE='P0001',CONSTRAINT='task_fixed_overlap';
  END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER validate_task_fixed_time BEFORE INSERT OR UPDATE OF fixed_start,fixed_end,assignee_id,status,deadline
 ON tasks FOR EACH ROW EXECUTE FUNCTION validate_task_fixed_time();

CREATE FUNCTION cancel_old_fixed_alerts() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.fixed_revision<>OLD.fixed_revision THEN
  UPDATE task_alerts SET canceled_at=now() WHERE task_id=NEW.id AND dedupe_key LIKE 'fixed-task:%' AND canceled_at IS NULL;
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER cancel_old_fixed_alerts AFTER UPDATE OF fixed_start,fixed_end,assignee_id,status ON tasks
 FOR EACH ROW EXECUTE FUNCTION cancel_old_fixed_alerts();
