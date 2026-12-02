CREATE SEQUENCE local_task_number_seq AS bigint;
ALTER TABLE tasks ADD COLUMN local_number bigint UNIQUE;
ALTER SEQUENCE local_task_number_seq OWNED BY tasks.local_number;

WITH numbered AS (
 SELECT id, row_number() OVER (ORDER BY created_at,id) AS number
 FROM tasks WHERE id ~ '^L-[0-9a-f]{8}$'
)
UPDATE tasks t SET local_number=n.number FROM numbered n WHERE t.id=n.id;

SELECT setval('local_task_number_seq',coalesce(max(local_number),1),count(local_number)>0) FROM tasks;

CREATE FUNCTION set_local_task_number() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.id ~ '^L-[0-9a-f]{8}$' THEN
  NEW.local_number := nextval('local_task_number_seq');
 END IF;
 RETURN NEW;
END;
$$;

CREATE TRIGGER local_task_number_before_insert BEFORE INSERT ON tasks
 FOR EACH ROW EXECUTE FUNCTION set_local_task_number();
