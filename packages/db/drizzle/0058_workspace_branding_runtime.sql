-- Site branding (17 Dec 2026): the runtime saves a site's accent colour and
-- logo through its tenant policy, and reads every one of the actor's sites'
-- branding at once (the site switcher shows each site's mark) through
-- app.list_staff_workspace_branding(), which returns rows only for the sites
-- where the actor has an active staff membership, as app.list_staff_workspaces()
-- does. No delete grant: Reset saves nulls. Safe to run twice.
ALTER TABLE "app"."workspace_branding" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON TABLE "app"."workspace_branding" TO app_runtime;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "app"."list_staff_workspace_branding"()
RETURNS TABLE (
  workspace_id uuid,
  accent_color text,
  logo_data text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT branding.workspace_id, branding.accent_color, branding.logo_data
  FROM app.workspace_branding AS branding
  JOIN app.memberships AS membership ON membership.workspace_id = branding.workspace_id
  WHERE membership.membership_type = 'staff'
    AND membership.status = 'active'
    AND membership.user_id =
      nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid
  ORDER BY branding.workspace_id;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION "app"."list_staff_workspace_branding"() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "app"."list_staff_workspace_branding"() TO app_runtime;
