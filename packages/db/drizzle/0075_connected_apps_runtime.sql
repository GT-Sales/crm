-- Connected apps (25 Dec 2026): the runtime reads and saves what each app is
-- told and the site's keys through their tenant policies. No delete grant: a
-- key is revoked, so what it did still names a row that exists. backup_reader
-- needs no grant here: 0007's default privileges make every new app table
-- readable, and its read policies are in 0074. Safe to run twice.
ALTER TABLE "app"."app_subscriptions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "app"."app_keys" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "app"."app_subscriptions" TO app_runtime;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "app"."app_keys" TO app_runtime;
--> statement-breakpoint

-- A key names its own site before any tenant context exists, as
-- app.resolve_website_credential does for a website's: one row by the exact
-- hash of the whole secret, never a list. `use_due` tells the caller its last
-- use is worth noting, so a busy key does not write a row on every call.
CREATE OR REPLACE FUNCTION "app"."resolve_app_key"(
  p_secret_hash text
)
RETURNS TABLE (
  id uuid,
  workspace_id uuid,
  name text,
  permissions text[],
  revoked boolean,
  use_due boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT
    k.id,
    k.workspace_id,
    k.name,
    k.permissions,
    k.revoked_at IS NOT NULL,
    k.last_used_at IS NULL OR k.last_used_at < pg_catalog.now() - interval '5 minutes'
  FROM app.app_keys AS k
  WHERE k.secret_hash = p_secret_hash
  LIMIT 1;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."resolve_app_key"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."resolve_app_key"(text) TO app_runtime;
