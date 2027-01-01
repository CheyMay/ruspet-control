ALTER TABLE partner_task_receipts ADD COLUMN event_type text;
ALTER TABLE partner_tasks ADD COLUMN acknowledged_at timestamptz;

CREATE INDEX partner_receipts_recent ON partner_task_receipts(source,created_at DESC);
CREATE INDEX partner_receipts_by_task ON partner_task_receipts(source,external_id,created_at DESC);

CREATE TABLE partner_task_failures (
 source text NOT NULL,
 external_id text NOT NULL,
 event_id text NOT NULL,
 event_type text,
 status smallint NOT NULL,
 code text,
 error text NOT NULL,
 attempts integer NOT NULL DEFAULT 1,
 last_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(source,external_id,event_id)
);
CREATE INDEX partner_failures_recent ON partner_task_failures(source,last_at DESC);
