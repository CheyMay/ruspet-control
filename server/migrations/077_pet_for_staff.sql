ALTER TABLE owner_pet_days ADD COLUMN hours_source text NOT NULL DEFAULT 'owner'
 CHECK (hours_source IN ('owner','staff','none'));

CREATE INDEX task_events_pet_actor_time ON task_events(actor_id,created_at,id)
 WHERE kind IN ('review_submitted','task_completed','review_returned');
