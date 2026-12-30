-- Directory for task routing only. Login grants are configured independently.
CREATE TABLE partner_staff (
 source text NOT NULL,
 external_id text NOT NULL,
 external_name text NOT NULL,
 department text NOT NULL DEFAULT '',
 local_id text REFERENCES users(id),
 method text NOT NULL CHECK(method IN ('name','telegram','manual','hold','none')),
 issue text NOT NULL,
 checked_at timestamptz NOT NULL,
 edited_at timestamptz,
 PRIMARY KEY (source,external_id),
 UNIQUE(source, local_id),
 CHECK (local_id IS NOT NULL OR issue<>'')
);
CREATE TABLE partner_staff_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 source text NOT NULL, external_id text NOT NULL,
 old_local text, new_local text, method text NOT NULL,
 actor_id text NOT NULL REFERENCES users(id), changed_at timestamptz NOT NULL DEFAULT now()
);
