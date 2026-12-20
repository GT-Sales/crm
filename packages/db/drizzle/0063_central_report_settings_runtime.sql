ALTER TABLE app.central_report_settings FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.central_report_settings FROM PUBLIC, app_runtime;
--> statement-breakpoint
GRANT SELECT ON app.central_report_settings TO backup_reader;
--> statement-breakpoint
CREATE POLICY central_report_settings_owner_read ON app.central_report_settings
  FOR SELECT TO CURRENT_USER USING (true);
--> statement-breakpoint
CREATE POLICY central_report_settings_owner_append ON app.central_report_settings
  FOR INSERT TO CURRENT_USER WITH CHECK (true);
--> statement-breakpoint
-- Each committed revision is its own immutable change record. No tenant values
-- or free text are accepted. Stale edits cannot overwrite a newer revision.
CREATE FUNCTION app.central_report_defaults(p_request uuid, p_expected integer, p_days integer, p_status text)
RETURNS TABLE (revision integer, days integer, status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  actor uuid := nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid;
  latest integer;
BEGIN
  PERFORM 1 FROM app.central_admin_grants g
    WHERE g.actor_id = actor AND g.revoked_at IS NULL FOR SHARE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_expected IS NOT NULL THEN
    PERFORM pg_catalog.pg_advisory_xact_lock(745284939);
    SELECT coalesce(max(s.revision), 0) INTO latest FROM app.central_report_settings s;
    IF latest <> p_expected THEN
      RETURN QUERY SELECT -1, 30, 'all'::text;
      RETURN;
    END IF;
    INSERT INTO app.central_report_settings(revision, actor_id, request_id, days, status)
      VALUES(latest + 1, actor, p_request, p_days, p_status);
  END IF;
  RETURN QUERY SELECT s.revision, s.days, s.status FROM app.central_report_settings s
    ORDER BY s.revision DESC LIMIT 1;
  IF NOT FOUND THEN RETURN QUERY SELECT 0, 30, 'all'::text; END IF;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.central_report_defaults(uuid, integer, integer, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.central_report_defaults(uuid, integer, integer, text) TO app_runtime;
