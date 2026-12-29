CREATE TABLE workspace_preferences (
 user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 field text NOT NULL, value text NOT NULL, revision integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,field)
);
CREATE TABLE department_presets (
 id uuid PRIMARY KEY, author_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 audience text NOT NULL, scope text NOT NULL CHECK(scope IN ('task','approvals')),
 name text NOT NULL, filters jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(author_id,audience,scope,name)
);
