CREATE TABLE IF NOT EXISTS companies (
 id uuid PRIMARY KEY,
 name text NOT NULL,
 tax_id text UNIQUE,
 status text NOT NULL CHECK(status IN ('prospect','active','former')),
 contact text NOT NULL,
 notes text NOT NULL,
 version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE IF NOT EXISTS company_status_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 event_id uuid UNIQUE NOT NULL,
 company_id uuid NOT NULL REFERENCES companies,
 snapshot jsonb NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

ALTER TABLE companies ADD COLUMN IF NOT EXISTS created_at timestamptz;
UPDATE companies c SET created_at=COALESCE((SELECT min(e.occurred_at) FROM company_status_events e WHERE e.company_id=c.id),c.updated_at)
 WHERE c.created_at IS NULL;
ALTER TABLE companies ALTER COLUMN created_at SET DEFAULT clock_timestamp(),ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS last_contact_at timestamptz;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS xlsx_source jsonb;
CREATE TABLE IF NOT EXISTS company_contacts (
 id uuid PRIMARY KEY,
 company_id uuid NOT NULL REFERENCES companies,
 author_id text NOT NULL,
 note text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS company_contacts_recent ON company_contacts(company_id,occurred_at DESC);
CREATE TABLE IF NOT EXISTS client_dialogues (
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 author_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('call','message','email')),
 title text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 agenda text NOT NULL DEFAULT '',
 transcript text,
 segments jsonb NOT NULL DEFAULT '[]',
 analysis jsonb,
 state text NOT NULL CHECK(state IN ('awaiting_audio','transcribing','transcription_failed','ready','analyzing','analyzed','analysis_failed')),
 attempt_id uuid,
 error text,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(company_id,id),
 CHECK ((transcript IS NULL) = (state IN ('awaiting_audio','transcribing','transcription_failed'))),
 CHECK ((analysis IS NOT NULL) = (state='analyzed')),
 CHECK ((attempt_id IS NOT NULL) = (state IN ('transcribing','analyzing')))
);
CREATE INDEX IF NOT EXISTS client_dialogues_recent ON client_dialogues(company_id,occurred_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS company_quiet_since ON companies ((coalesce(last_contact_at,created_at))) WHERE status='active';

ALTER TABLE companies ADD COLUMN IF NOT EXISTS manager_id text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS manager_source text CHECK(manager_source IN ('manual','bitrix'));
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bitrix_portal text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bitrix_id bigint;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bitrix_manager_id bigint;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bitrix_snapshot jsonb;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bitrix_synced_at timestamptz;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS bitrix_deleted_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS company_bitrix_identity ON companies(bitrix_portal,bitrix_id) WHERE bitrix_id IS NOT NULL;
ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_status_check;
ALTER TABLE companies ADD CONSTRAINT companies_status_check CHECK(status IN ('prospect','active','former','unclassified'));
ALTER TABLE companies ADD COLUMN IF NOT EXISTS kpp text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS ogrn text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS legal_address text;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS registry_status text;

CREATE TABLE IF NOT EXISTS company_people (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company_id uuid NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
 name text NOT NULL,
 position text NOT NULL DEFAULT '',
 phone text NOT NULL DEFAULT '',
 email text NOT NULL DEFAULT '',
 notes text NOT NULL DEFAULT '',
 archived_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS company_people_by_company ON company_people(company_id,name) WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION okb_dialogue_phone(raw text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
 WITH phone AS (SELECT regexp_replace(raw,'[^0-9]','','g') AS digits)
 SELECT CASE
  WHEN btrim(raw) !~ '^\+?[0-9 .()-]+$' THEN NULL
  WHEN left(btrim(raw),1)='+' AND digits ~ '^[1-9][0-9]{7,14}$' AND (left(digits,1)<>'7' OR length(digits)=11) THEN digits
  WHEN digits ~ '^[78][0-9]{10}$' AND left(btrim(raw),1)<>'+' THEN '7'||right(digits,10)
  WHEN digits ~ '^[3489][0-9]{9}$' AND left(btrim(raw),1)<>'+' THEN '7'||digits
 END FROM phone;
$$;
CREATE INDEX IF NOT EXISTS company_people_dialogue_phone ON company_people(okb_dialogue_phone(phone)) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS companies_dialogue_phone ON companies(okb_dialogue_phone(contact)) WHERE bitrix_deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS client_dialogue_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 source text NOT NULL,
 external_id text NOT NULL,
 fingerprint text NOT NULL,
 phone text NOT NULL,
 event jsonb NOT NULL,
 operator_id text,
 company_id uuid REFERENCES companies(id) ON DELETE CASCADE,
 review_reason text CHECK (review_reason IN ('no_match','ambiguous')),
 attempts integer NOT NULL DEFAULT 0,
 retry_at timestamptz,
 lease_id uuid,
 leased_until timestamptz,
 finished_at timestamptz,
 error text,
 received_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(source,external_id),
 CHECK ((lease_id IS NULL) = (leased_until IS NULL))
);
CREATE INDEX IF NOT EXISTS client_dialogue_imports_queue ON client_dialogue_imports(retry_at) WHERE finished_at IS NULL AND retry_at IS NOT NULL;

-- Only source identifiers are hashed here. Audio and temporary links are never persisted.
CREATE TABLE IF NOT EXISTS client_telephony_items (
 external_key text PRIMARY KEY,
 company_id uuid NOT NULL,
 dialogue_id uuid NOT NULL,
 imported_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(company_id,dialogue_id) REFERENCES client_dialogues(company_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS client_telephony_dialogue ON client_telephony_items(company_id,dialogue_id);

CREATE TABLE IF NOT EXISTS product_catalog (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sku text NOT NULL UNIQUE,
 name text NOT NULL,
 category text NOT NULL CHECK(category IN ('preform','cap','other')),
 specs text NOT NULL DEFAULT '',
 active boolean NOT NULL DEFAULT true,
 version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS company_responsibility_events (
 id uuid PRIMARY KEY,company_id uuid NOT NULL REFERENCES companies,actor_id text,
 source text NOT NULL CHECK(source IN ('manual','bitrix')),before_value jsonb,after_value jsonb,
 occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
