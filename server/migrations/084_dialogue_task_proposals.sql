CREATE TABLE client_dialogue_task_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL,
 dialogue_id uuid NOT NULL,
 evidence_key text NOT NULL,
 evidence jsonb NOT NULL,
 assignee_id text,
 deadline timestamptz,
 task_id text REFERENCES tasks(id) ON DELETE SET NULL,
 created_at timestamptz,
 UNIQUE(dialogue_id,evidence_key)
);
CREATE INDEX client_dialogue_task_proposals_company ON client_dialogue_task_proposals(company_id,dialogue_id);
