CREATE INDEX approvals_active_route_members ON approvals USING gin (route jsonb_path_ops)
 WHERE state='pending' AND canceled_at IS NULL;
