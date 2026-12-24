CREATE TABLE task_import_receipts (
 actor_id text NOT NULL REFERENCES users(id),
 row_key uuid NOT NULL,
 task_id text NOT NULL REFERENCES tasks(id),
 fingerprint text NOT NULL,
 PRIMARY KEY(actor_id,row_key)
);
