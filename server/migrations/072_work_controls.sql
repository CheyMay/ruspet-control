CREATE TABLE task_delegation_clarifications (
 task_id text PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
 requested_by text NOT NULL REFERENCES users(id),
 reason text NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now(),
 resolved_at timestamptz,
 resolved_event_id uuid REFERENCES task_events(id)
);

CREATE TABLE client_request_checks (
 user_id text NOT NULL REFERENCES users(id),
 day date NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT now(),
 answered_at timestamptz,
 has_requests boolean,
 task_ids text[] NOT NULL DEFAULT '{}',
 PRIMARY KEY (user_id,day),
 CHECK ((answered_at IS NULL) = (has_requests IS NULL)),
 CHECK (has_requests IS DISTINCT FROM false OR cardinality(task_ids)=0)
);
CREATE INDEX client_request_checks_day_idx ON client_request_checks(day,user_id);
