ALTER TABLE app.staff_sign_ins FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.staff_sign_ins FROM PUBLIC, app_runtime;
--> statement-breakpoint
GRANT SELECT ON app.staff_sign_ins TO backup_reader;
--> statement-breakpoint
CREATE POLICY staff_sign_ins_owner_read ON app.staff_sign_ins
  FOR SELECT TO CURRENT_USER USING (true);
--> statement-breakpoint
CREATE POLICY staff_sign_ins_owner_append ON app.staff_sign_ins
  FOR INSERT TO CURRENT_USER WITH CHECK (true);
--> statement-breakpoint
-- The caller's own sign-in, once per Auth session. Only for active staff: an
-- account without access to any site leaves nothing behind.
CREATE FUNCTION app.record_staff_sign_in(p_session uuid) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $function$
  INSERT INTO app.staff_sign_ins (session_id, actor_id)
  SELECT p_session, m.user_id FROM app.memberships m
  WHERE m.user_id = nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid
    AND m.membership_type = 'staff' AND m.status = 'active'
  LIMIT 1
  ON CONFLICT (session_id) DO NOTHING;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.record_staff_sign_in(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.record_staff_sign_in(uuid) TO app_runtime;
--> statement-breakpoint
-- Sign-ins of the people on the sites the caller owns, newest first, after the
-- given row. Empty without a live central grant. `micros` is the row's time in
-- epoch microseconds, as the activity log's cursor has it. Never the session id.
CREATE FUNCTION app.central_staff_sign_ins(p_subject uuid, p_micros bigint, p_id uuid, p_limit integer)
RETURNS TABLE (id uuid, micros bigint, actor_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
  WITH people AS (
    SELECT m.user_id, min(m.display_name) AS display_name
    FROM app.memberships me
    JOIN app.membership_roles mr ON mr.workspace_id = me.workspace_id AND mr.membership_id = me.id
    JOIN app.roles r ON r.workspace_id = mr.workspace_id AND r.id = mr.role_id AND r.name = 'owner'
    JOIN app.memberships m ON m.workspace_id = me.workspace_id AND m.membership_type = 'staff'
      AND m.user_id IS NOT NULL
    WHERE app.central_admin_grant_status() = 'active'
      AND me.user_id = nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid
      AND me.membership_type = 'staff' AND me.status = 'active'
      AND (p_subject IS NULL OR m.user_id = p_subject)
    GROUP BY m.user_id
  )
  SELECT s.id, (extract(epoch FROM s.created_at) * 1000000)::bigint, p.display_name
  FROM app.staff_sign_ins s JOIN people p ON p.user_id = s.actor_id
  WHERE p_micros IS NULL OR (s.created_at, s.id)
    < (timestamptz 'epoch' + p_micros * interval '1 microsecond', p_id)
  ORDER BY s.created_at DESC, s.id DESC
  LIMIT least(greatest(p_limit, 1), 200);
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.central_staff_sign_ins(uuid, bigint, uuid, integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.central_staff_sign_ins(uuid, bigint, uuid, integer) TO app_runtime;
--> statement-breakpoint
-- BACKFILL, once: the sign-ins Supabase Auth still knows (it forgets a session
-- when the person signs out). Skipped where there is no Auth schema.
DO $$
BEGIN
  IF to_regclass('auth.sessions') IS NOT NULL THEN
    INSERT INTO app.staff_sign_ins (session_id, actor_id, created_at)
    SELECT s.id, s.user_id, s.created_at FROM auth.sessions s
    WHERE s.created_at IS NOT NULL AND EXISTS (
      SELECT 1 FROM app.memberships m
      WHERE m.user_id = s.user_id AND m.membership_type = 'staff'
    )
    ON CONFLICT (session_id) DO NOTHING;
  END IF;
END;
$$;
