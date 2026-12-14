CREATE TABLE client_deals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL,
 name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
 note text NOT NULL DEFAULT '',
 created_by text NOT NULL REFERENCES users(id),
 archived_at timestamptz,
 revision integer NOT NULL DEFAULT 1
);
CREATE INDEX client_deals_by_company ON client_deals(company_id,archived_at,name,id);
ALTER TABLE tasks ADD COLUMN client_deal_id uuid REFERENCES client_deals(id);
CREATE INDEX tasks_client_deal ON tasks(client_deal_id) WHERE client_deal_id IS NOT NULL;
