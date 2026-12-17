ALTER TABLE automation_config ADD COLUMN plan_review_lead_minutes integer NOT NULL DEFAULT 30
 CHECK (plan_review_lead_minutes BETWEEN 0 AND 240);
