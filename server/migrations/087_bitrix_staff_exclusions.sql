CREATE TABLE bitrix_staff_exclusions (
 external_id bigint PRIMARY KEY CHECK (external_id>0),
 excluded_at timestamptz NOT NULL DEFAULT now()
);

CREATE VIEW bitrix_excluded_profiles AS
 SELECT l.user_id FROM bitrix_user_links l JOIN bitrix_staff_exclusions x USING(external_id);

CREATE VIEW ruspet_active_staff AS
 SELECT u.id FROM users u WHERE NOT EXISTS (SELECT 1 FROM bitrix_excluded_profiles x WHERE x.user_id=u.id);

CREATE VIEW ruspet_active_staff_directory AS
 SELECT s.id FROM staff_directory s WHERE s.enabled
 AND NOT EXISTS(SELECT 1 FROM bitrix_staff_exclusions x WHERE x.external_id::text=s.bitrix_id)
 AND NOT EXISTS(SELECT 1 FROM bitrix_excluded_profiles x WHERE x.user_id=s.user_id);
