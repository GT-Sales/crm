ALTER TABLE app.lead_import_batches FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.lead_import_rows FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT ON app.lead_import_batches, app.lead_import_rows TO app_runtime;
--> statement-breakpoint
GRANT UPDATE (duplicate_existing, unique_count, imported, processed)
  ON app.lead_import_batches TO app_runtime;
--> statement-breakpoint
GRANT UPDATE (status, messages, pending_lead) ON app.lead_import_rows TO app_runtime;
--> statement-breakpoint
GRANT SELECT ON app.lead_import_batches, app.lead_import_rows TO backup_reader;
--> statement-breakpoint
CREATE FUNCTION app.lead_import_phone_key(phone text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE
    WHEN digits ~ '^1[0-9]{10}$' THEN substr(digits, 2)
    ELSE digits
  END
  FROM (SELECT regexp_replace(regexp_replace(phone, '[^0-9]', '', 'g'), '^00', '') AS digits) parsed
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.lead_import_phone_key(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.lead_import_phone_key(text) TO app_runtime, backup_reader;
--> statement-breakpoint
CREATE INDEX leads_workspace_import_phone_idx
  ON app.leads (workspace_id, app.lead_import_phone_key(phone));
--> statement-breakpoint
CREATE INDEX leads_workspace_import_batch_idx
  ON app.leads (workspace_id, (attribution ->> 'importBatchId'))
  WHERE attribution ? 'importBatchId';
