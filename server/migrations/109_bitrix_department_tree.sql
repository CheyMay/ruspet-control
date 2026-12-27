ALTER TABLE bitrix_staff_sync_settings
 ADD COLUMN departments_snapshot jsonb,
 ADD COLUMN departments_synced_at timestamptz,
 ADD COLUMN departments_error text;

ALTER TABLE bitrix_work_profiles
 ADD COLUMN in_staff_roster boolean NOT NULL DEFAULT true;
