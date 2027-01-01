-- Uncommitted and rolled-back changes never notify the panel.
CREATE FUNCTION notify_workspace_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 channel CONSTANT text := 'ruspet_workspace_change';
BEGIN
 IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NULL; END IF;
 IF TG_ARGV[0]='notices' THEN
  IF TG_OP='DELETE' THEN
   PERFORM pg_notify(channel,'notice:'||OLD.recipient_id);
  ELSE
   PERFORM pg_notify(channel,'notice:'||NEW.recipient_id);
   IF TG_OP='UPDATE' AND OLD.recipient_id<>NEW.recipient_id THEN
    PERFORM pg_notify(channel,'notice:'||OLD.recipient_id);
   END IF;
  END IF;
 ELSE
  PERFORM pg_notify(channel,TG_ARGV[0]);
 END IF;
 RETURN NULL;
END;
$$;

DO $$
DECLARE
 relation text;
BEGIN
 FOREACH relation IN ARRAY ARRAY[
  'tasks','approvals','comments','task_submissions','task_approval_watch','task_approval_observers',
  'task_creator_handoffs','task_creator_views','task_edit_permissions','task_delegation_clarifications',
  'control_requests','task_events','task_result_files','task_alerts','personal_task_plans','quick_review_deferrals',
  'users','staff_directory','staff_work_days','staff_rollout','org_reporting','org_substitutions',
  'approval_hierarchy','approval_branch_leads','rule_versions','reports','findings','import_batches',
  'bitrix_task_links','bitrix_task_results','bitrix_staff_sync_settings','bitrix_work_profiles','bitrix_user_links',
  'bitrix_staff_exclusions','bitrix_deadline_history','bitrix_event_capture','bitrix_rest_gate',
  'owner_pet_days','pet_skin_grants','owner_time_days','owner_time_preferences'
 ] LOOP
  EXECUTE format('CREATE TRIGGER workspace_change AFTER INSERT OR UPDATE OR DELETE ON %I
   FOR EACH ROW EXECUTE FUNCTION notify_workspace_change(%L)',relation,'workspace');
 END LOOP;

 FOREACH relation IN ARRAY ARRAY[
  'decisions','decision_retractions','task_assignee_requests','task_checklist_items','client_notes','client_deals',
  'bitrix_operations','bitrix_task_activity','bitrix_task_checklists','bitrix_comment_links','bitrix_task_preferences'
 ] LOOP
  EXECUTE format('CREATE TRIGGER workspace_change AFTER INSERT OR UPDATE OR DELETE ON %I
   FOR EACH ROW EXECUTE FUNCTION notify_workspace_change(%L)',relation,'detail');
 END LOOP;
END;
$$;

CREATE TRIGGER workspace_change AFTER INSERT OR UPDATE OR DELETE ON outbox
 FOR EACH ROW EXECUTE FUNCTION notify_workspace_change('notices');

CREATE TRIGGER workspace_snapshot_change AFTER INSERT OR DELETE ON bitrix_task_snapshots
 FOR EACH ROW EXECUTE FUNCTION notify_workspace_change('workspace');
CREATE TRIGGER workspace_snapshot_update AFTER UPDATE ON bitrix_task_snapshots
 FOR EACH ROW WHEN(OLD.raw IS DISTINCT FROM NEW.raw OR OLD.snapshot IS DISTINCT FROM NEW.snapshot)
 EXECUTE FUNCTION notify_workspace_change('workspace');
