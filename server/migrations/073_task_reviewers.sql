ALTER TABLE tasks ADD COLUMN deadline_reviewers text[] NOT NULL DEFAULT '{}',
 ADD COLUMN completion_reviewers text[] NOT NULL DEFAULT '{}',
 ADD COLUMN reviewer_revision integer NOT NULL DEFAULT 0;
ALTER TABLE approvals ADD COLUMN additional_reviewers text[] NOT NULL DEFAULT '{}';
