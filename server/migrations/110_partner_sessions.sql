ALTER TABLE sessions DROP CONSTRAINT sessions_auth_method_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_auth_method_check
 CHECK (auth_method IN ('password','telegram','demo','partner'));
ALTER TABLE sessions ADD COLUMN partner_session bytea,
 ADD COLUMN partner_checked_at timestamptz,
 ADD CONSTRAINT partner_session_required CHECK ((auth_method='partner')=(partner_session IS NOT NULL));
