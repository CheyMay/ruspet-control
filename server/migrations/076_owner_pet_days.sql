CREATE TABLE owner_pet_days (
 user_id text NOT NULL REFERENCES users(id),
 day date NOT NULL,
 captured_at timestamptz NOT NULL,
 cutoff_at timestamptz NOT NULL,
 planned jsonb NOT NULL,
 overdue jsonb NOT NULL,
 PRIMARY KEY (user_id,day)
);
