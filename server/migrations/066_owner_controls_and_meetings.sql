ALTER TABLE users ADD COLUMN company_analytics_access boolean NOT NULL DEFAULT false;

CREATE TABLE owner_controls (
 id integer PRIMARY KEY CHECK(id=1),
 version integer NOT NULL DEFAULT 1,
 web_voice boolean NOT NULL DEFAULT true,
 telegram_voice boolean NOT NULL DEFAULT true,
 meetings boolean NOT NULL DEFAULT true
);
INSERT INTO owner_controls(id) VALUES(1);

CREATE TABLE owner_meetings (
 id uuid PRIMARY KEY,
 owner_id text NOT NULL REFERENCES users(id),
 title text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 finished_at timestamptz,
 summary text
);
CREATE INDEX owner_meetings_owner_recent ON owner_meetings(owner_id,created_at DESC);

CREATE TABLE owner_meeting_parts (
 meeting_id uuid NOT NULL REFERENCES owner_meetings(id) ON DELETE CASCADE,
 part integer NOT NULL CHECK(part BETWEEN 0 AND 59),
 transcript text NOT NULL,
 PRIMARY KEY(meeting_id,part)
);
