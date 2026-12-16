ALTER TABLE notification_preferences ADD COLUMN fixed_lead_minutes integer NOT NULL DEFAULT 30
 CHECK (fixed_lead_minutes IN (5,10,15,30,60,120));
