-- The tags already on leads join the list, so each stays after it is taken off
-- its last lead. Before FORCE RLS, so the owner of the new table can write it.
INSERT INTO app.lead_tags (workspace_id, key, name)
SELECT l.workspace_id, lower(tag), mode() WITHIN GROUP (ORDER BY tag)
FROM app.leads l CROSS JOIN unnest(l.tags) AS tag
WHERE l.customer_data_restricted_at IS NULL AND char_length(tag) BETWEEN 1 AND 40
GROUP BY l.workspace_id, lower(tag)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
ALTER TABLE app.lead_tags FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.lead_tags FROM PUBLIC, app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON app.lead_tags TO app_runtime;
--> statement-breakpoint
GRANT SELECT ON app.lead_tags TO backup_reader;
