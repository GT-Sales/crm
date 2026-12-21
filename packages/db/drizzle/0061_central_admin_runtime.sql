-- The migration owner provisions grants. Runtime can check its actor's grant
-- and append decisions only through the two narrow functions below.
ALTER TABLE app.central_admin_grants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.central_admin_audit_events FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.central_admin_grants, app.central_admin_audit_events FROM PUBLIC, app_runtime;
--> statement-breakpoint
GRANT SELECT ON app.central_admin_grants, app.central_admin_audit_events TO backup_reader;
--> statement-breakpoint
-- The definer is the migration owner. Explicit policies also support a
-- migration role without BYPASSRLS.
CREATE POLICY central_admin_grants_migration_owner ON app.central_admin_grants
  TO CURRENT_USER USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY central_admin_audit_migration_owner_insert ON app.central_admin_audit_events
  FOR INSERT TO CURRENT_USER WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY central_admin_audit_migration_owner_read ON app.central_admin_audit_events
  FOR SELECT TO CURRENT_USER USING (true);
--> statement-breakpoint
CREATE FUNCTION app.central_admin_grant_status()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT coalesce((
    SELECT CASE WHEN grant_row.revoked_at IS NULL THEN 'active' ELSE 'grant_revoked' END
    FROM app.central_admin_grants AS grant_row
    WHERE grant_row.actor_id = nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid
  ), 'grant_missing');
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.central_admin_grant_status() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.central_admin_grant_status() TO app_runtime;
--> statement-breakpoint
CREATE FUNCTION app.record_central_admin_decision(
  p_request_id uuid,
  p_action text,
  p_outcome text,
  p_workspace_id uuid
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_actor_id uuid := nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid;
  v_revoked_at timestamptz;
BEGIN
  IF p_outcome IS NULL OR p_outcome NOT IN
    ('allowed', 'grant_missing', 'grant_revoked', 'site_denied', 'unavailable') THEN
    RAISE EXCEPTION 'invalid central admin decision';
  END IF;

  -- Serialize allowed decisions with revocation. A request can still be
  -- in flight after authorization; future writes must recheck in their own
  -- transaction and keep the site command's existing locks.
  IF p_outcome = 'allowed' THEN
    SELECT revoked_at INTO v_revoked_at
    FROM app.central_admin_grants
    WHERE actor_id = v_actor_id
    FOR SHARE;

    IF NOT FOUND THEN
      p_outcome := 'grant_missing';
    ELSIF v_revoked_at IS NOT NULL THEN
      p_outcome := 'grant_revoked';
    END IF;
  END IF;

  INSERT INTO app.central_admin_audit_events (actor_id, request_id, action, outcome, workspace_id)
  VALUES (
    v_actor_id,
    p_request_id,
    p_action,
    p_outcome,
    CASE WHEN p_outcome = 'allowed' THEN p_workspace_id END
  );
  RETURN p_outcome;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.record_central_admin_decision(uuid, text, text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_central_admin_decision(uuid, text, text, uuid) TO app_runtime;
--> statement-breakpoint
-- Operators use this as the database migration owner. SECURITY INVOKER keeps
-- the routine from conveying the owner's table access to any other role.
CREATE FUNCTION app.set_central_admin_grant(
  p_subject_actor_id uuid,
  p_provisioner_actor_id uuid,
  p_request_id uuid,
  p_grant boolean
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $function$
BEGIN
  IF p_subject_actor_id IS NULL OR p_provisioner_actor_id IS NULL
    OR p_request_id IS NULL OR p_grant IS NULL THEN
    RAISE EXCEPTION 'central admin grant requires subject, operator, request and decision';
  END IF;

  IF p_grant THEN
    INSERT INTO app.central_admin_grants AS grant_row (actor_id, granted_by, granted_at)
    VALUES (p_subject_actor_id, p_provisioner_actor_id, pg_catalog.clock_timestamp())
    ON CONFLICT (actor_id) DO UPDATE SET
      granted_by = excluded.granted_by,
      granted_at = pg_catalog.clock_timestamp(),
      revoked_at = null
    WHERE grant_row.revoked_at IS NOT NULL;
  ELSE
    UPDATE app.central_admin_grants
    SET revoked_at = pg_catalog.clock_timestamp()
    WHERE actor_id = p_subject_actor_id AND revoked_at IS NULL;
  END IF;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  INSERT INTO app.central_admin_audit_events (actor_id, request_id, action, outcome, subject_actor_id)
  VALUES (
    p_provisioner_actor_id,
    p_request_id,
    CASE WHEN p_grant THEN 'grant.provision' ELSE 'grant.revoke' END,
    'applied',
    p_subject_actor_id
  );
  RETURN true;
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.set_central_admin_grant(uuid, uuid, uuid, boolean) FROM PUBLIC, app_runtime, backup_reader;
