CREATE TABLE task_creator_views (
 viewer_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 creator_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 granted_by text REFERENCES users(id) ON DELETE SET NULL,
 granted_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(viewer_id,creator_id),
 CHECK(viewer_id<>creator_id)
);

WITH directory AS (
 SELECT id,regexp_replace(translate(btrim(name),
  'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя'),'\s+',' ','g') AS name
 FROM users WHERE NOT root_access
), viewer AS (
 SELECT min(id) AS id FROM directory
 WHERE name IN ('елизавета небольсина','небольсина елизавета') HAVING count(*)=1
), creator AS (
 SELECT min(id) AS id FROM directory
 WHERE name IN ('сергей степанов','степанов сергей') HAVING count(*)=1
)
INSERT INTO task_creator_views(viewer_id,creator_id)
SELECT viewer.id,creator.id FROM viewer CROSS JOIN creator;
