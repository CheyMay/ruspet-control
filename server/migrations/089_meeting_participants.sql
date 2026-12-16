CREATE TABLE owner_meeting_participants (
 meeting_id uuid NOT NULL REFERENCES owner_meetings(id) ON DELETE CASCADE,
 user_id text NOT NULL REFERENCES users(id),
 PRIMARY KEY (meeting_id,user_id)
);
CREATE INDEX owner_meeting_participants_user ON owner_meeting_participants(user_id,meeting_id);
