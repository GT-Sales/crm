-- Staff invitation lookups for the public /join page and the invitation email
-- (docs/superpowers/specs/2026-12-13-staff-invitation-design.md).
--
-- The join page asks whether an address has a live invitation before Supabase
-- sends a one-time code, so a code only goes to someone an owner invited. That
-- check runs with no signed-in actor and no workspace, where the tenant policy
-- on memberships sees no row, hence SECURITY DEFINER. Both functions answer a
-- yes/no only: no workspace, role or other detail leaves the database.
--
-- "Live" matches app.accept_staff_invitations (0031): a pending staff
-- invitation sent in the last 14 days. Safe to run twice.

CREATE OR REPLACE FUNCTION app.has_pending_staff_invitation(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM app.memberships
    WHERE membership_type = 'staff' AND status = 'pending'
      AND pg_catalog.lower(invited_email) = pg_catalog.lower(pg_catalog.btrim(p_email))
      AND created_at > pg_catalog.clock_timestamp() - interval '14 days'
  );
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.has_pending_staff_invitation(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.has_pending_staff_invitation(text) TO app_runtime;
--> statement-breakpoint

-- Whether the address already signs in as staff somewhere: an active staff
-- membership carries the verified sign-in address in notification_email
-- (0020, written on every sign-in). The invitation email then says "sign in to
-- accept" instead of "create your account".
CREATE OR REPLACE FUNCTION app.staff_has_account(p_email text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM app.memberships
    WHERE membership_type = 'staff' AND status = 'active'
      AND notification_email = pg_catalog.lower(pg_catalog.btrim(p_email))
  );
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.staff_has_account(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.staff_has_account(text) TO app_runtime;
