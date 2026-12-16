ALTER TABLE task_submissions DROP CONSTRAINT task_submissions_state_check;
ALTER TABLE task_submissions ADD CONSTRAINT task_submissions_state_check
 CHECK (state IN ('review','returned','accepted','withdrawn','recorded'));
