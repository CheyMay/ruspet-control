CREATE TABLE notification_locks (
 channel text NOT NULL CHECK(channel IN ('telegram','push')),
 topic text NOT NULL, changed_by text NOT NULL, changed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(channel,topic)
);

-- Keep personal preferences intact. A muted channel still delivers only its mandatory topics.
CREATE FUNCTION delivery_topics(enabled boolean, prefs jsonb, locks jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
 SELECT CASE WHEN enabled THEN jsonb_build_object(
   'acceptance',coalesce(prefs->'approvals','true'),
   'changes',coalesce(prefs->'approvals','true'),
   'fixed',coalesce(prefs->'reminders','true'),
   'digests',coalesce(prefs->'reminders','true'),
   'morning',coalesce(prefs->'digests',prefs->'reminders','true')
 ) || prefs ELSE '{"assignments":false,"deadlines":false,"approvals":false,"acceptance":false,"changes":false,"reminders":false,"fixed":false,"digests":false,"morning":false,"updates":false}'::jsonb END || coalesce(locks,'{}')
$$;

-- Changes from an outdated or modified form must not overwrite a locked personal choice.
CREATE FUNCTION personal_topics(ch text, previous jsonb, requested jsonb) RETURNS jsonb
LANGUAGE sql STABLE AS $$
 SELECT requested || coalesce(jsonb_object_agg(topic,
    coalesce(delivery_topics(true,previous,NULL)->topic,'true'::jsonb)), '{}'::jsonb)
 FROM notification_locks WHERE channel=ch
$$;

CREATE VIEW delivery_preferences AS
 SELECT p.user_id,p.telegram_digest OR t IS NOT NULL AS telegram_digest,
 p.push_enabled OR w IS NOT NULL AS push_enabled,
 delivery_topics(p.telegram_digest,p.telegram_topics,t) AS telegram_topics,
 delivery_topics(p.push_enabled,p.push_topics,w) AS push_topics
 FROM notification_preferences p CROSS JOIN (
 SELECT jsonb_object_agg(topic,true) FILTER (WHERE channel='telegram') t,
 jsonb_object_agg(topic,true) FILTER (WHERE channel='push') w FROM notification_locks
 ) l;
