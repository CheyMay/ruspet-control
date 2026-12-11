ALTER TABLE bitrix_operations ADD COLUMN verification_requested_at timestamptz;
CREATE INDEX bitrix_operations_verification_requested ON bitrix_operations(verification_requested_at)
 WHERE verification_requested_at IS NOT NULL AND state='uncertain';
