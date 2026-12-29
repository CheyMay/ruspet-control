CREATE TABLE pet_skin_grants (
  user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  skin_id text NOT NULL,
  granted_at timestamptz NOT NULL DEFAULT now(),
  granted_by text REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (user_id, skin_id)
);
