ALTER TABLE users ADD COLUMN owner_work_profile_id text REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE users ADD CONSTRAINT users_owner_work_profile CHECK (
 owner_work_profile_id IS NULL OR (root_access AND owner_work_profile_id<>id)
);
