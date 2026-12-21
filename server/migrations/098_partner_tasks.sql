-- A pending change points to the latest complete state. Old receipts cannot clear newer edits.
CREATE TABLE partner_tasks (
 source text NOT NULL,
 external_id text NOT NULL,
 task_id text NOT NULL UNIQUE REFERENCES tasks(id),
 revision bigint NOT NULL DEFAULT 1,
 change_id uuid UNIQUE DEFAULT gen_random_uuid(),
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(source,external_id)
);
CREATE INDEX partner_tasks_pending ON partner_tasks(source,changed_at) WHERE change_id IS NOT NULL;

CREATE TABLE partner_task_receipts (
 source text NOT NULL,
 event_id text NOT NULL,
 external_id text NOT NULL,
 fingerprint text NOT NULL,
 receipt jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(source,event_id),
 FOREIGN KEY(source,external_id) REFERENCES partner_tasks(source,external_id)
);

CREATE FUNCTION mark_partner_task_changed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 target text;
BEGIN
 IF TG_TABLE_NAME='tasks' THEN
  target:=NEW.id;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
   UPDATE partner_tasks SET revision=revision+1,change_id=gen_random_uuid(),changed_at=clock_timestamp()
    WHERE task_id IN (SELECT task_id FROM task_checklist_items WHERE action_task_id=target);
  END IF;
 ELSIF TG_TABLE_NAME='decisions' THEN
  SELECT task_id INTO target FROM approvals WHERE id=NEW.approval_id;
 ELSIF TG_OP='DELETE' THEN
  target:=OLD.task_id;
 ELSE
  target:=NEW.task_id;
 END IF;
 UPDATE partner_tasks SET revision=revision+1,change_id=gen_random_uuid(),changed_at=clock_timestamp()
 WHERE task_id=target;
 RETURN NULL;
END $$;

CREATE TRIGGER partner_task_updated AFTER UPDATE ON tasks
 FOR EACH ROW WHEN (OLD.* IS DISTINCT FROM NEW.*) EXECUTE FUNCTION mark_partner_task_changed();
CREATE TRIGGER partner_chat_changed AFTER INSERT OR UPDATE OR DELETE ON comments
 FOR EACH ROW EXECUTE FUNCTION mark_partner_task_changed();
CREATE TRIGGER partner_result_changed AFTER INSERT OR UPDATE ON task_submissions
 FOR EACH ROW EXECUTE FUNCTION mark_partner_task_changed();
CREATE TRIGGER partner_approval_changed AFTER INSERT OR UPDATE ON approvals
 FOR EACH ROW EXECUTE FUNCTION mark_partner_task_changed();
CREATE TRIGGER partner_decision_added AFTER INSERT ON decisions
 FOR EACH ROW EXECUTE FUNCTION mark_partner_task_changed();
CREATE TRIGGER partner_checklist_changed AFTER INSERT OR UPDATE OR DELETE ON task_checklist_items
 FOR EACH ROW EXECUTE FUNCTION mark_partner_task_changed();
CREATE TRIGGER partner_plan_changed AFTER INSERT OR UPDATE OR DELETE ON personal_task_plans
 FOR EACH ROW EXECUTE FUNCTION mark_partner_task_changed();
CREATE TRIGGER partner_creator_changed AFTER INSERT OR UPDATE OR DELETE ON task_creator_handoffs
 FOR EACH ROW EXECUTE FUNCTION mark_partner_task_changed();
CREATE TRIGGER partner_watch_changed AFTER INSERT OR UPDATE OR DELETE ON task_approval_watch
 FOR EACH ROW EXECUTE FUNCTION mark_partner_task_changed();
CREATE INDEX partner_checklist_child ON task_checklist_items(action_task_id) WHERE action_task_id IS NOT NULL;
