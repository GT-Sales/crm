ALTER TABLE app.staff_photos FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE ALL ON app.staff_photos FROM PUBLIC, app_runtime;
--> statement-breakpoint
GRANT SELECT ON app.staff_photos TO backup_reader;
--> statement-breakpoint
CREATE POLICY staff_photos_owner_all ON app.staff_photos
  FOR ALL TO CURRENT_USER USING (true) WITH CHECK (true);
--> statement-breakpoint
-- Saves the caller's own photo, noted (without the picture) on each of their
-- sites; false when they are not active staff anywhere.
CREATE FUNCTION app.set_staff_photo(p_photo text, p_request_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = ''
AS $function$
  WITH saved AS (
    INSERT INTO app.staff_photos (actor_id, photo_data)
    SELECT m.user_id, p_photo FROM app.memberships m
    WHERE m.user_id = nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid
      AND m.membership_type = 'staff' AND m.status = 'active'
    LIMIT 1
    ON CONFLICT (actor_id) DO UPDATE
      SET photo_data = excluded.photo_data, updated_at = pg_catalog.now()
    RETURNING actor_id
  ), noted AS (
    INSERT INTO app.audit_events (workspace_id, actor_id, actor_label, action, entity, entity_id, request_id, after)
    SELECT m.workspace_id, s.actor_id, 'staff actor', 'membership.photo_set', 'membership', m.id,
      p_request_id, '{}'::jsonb
    FROM saved s JOIN app.memberships m ON m.user_id = s.actor_id
    WHERE m.membership_type = 'staff' AND m.status = 'active'
  )
  SELECT EXISTS (SELECT 1 FROM saved);
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.set_staff_photo(text, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.set_staff_photo(text, uuid) TO app_runtime;
--> statement-breakpoint
-- The photos of the caller and of the active staff on the caller's own sites.
CREATE FUNCTION app.list_staff_photos() RETURNS TABLE (actor_id uuid, photo_data text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $function$
  SELECT p.actor_id, p.photo_data FROM app.staff_photos p
  WHERE EXISTS (
    SELECT 1 FROM app.memberships me
    JOIN app.memberships m ON m.workspace_id = me.workspace_id
    WHERE me.user_id = nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid
      AND me.membership_type = 'staff' AND me.status = 'active'
      AND m.user_id = p.actor_id AND m.membership_type = 'staff' AND m.status = 'active'
  )
  ORDER BY p.actor_id;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.list_staff_photos() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.list_staff_photos() TO app_runtime;
--> statement-breakpoint
-- The caller's name and whether they have a photo, which the admin asks for
-- before it opens. A site joined later takes the name they already chose.
CREATE FUNCTION app.staff_profile() RETURNS TABLE (display_name text, has_photo boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $function$
DECLARE
  v_actor uuid := nullif(pg_catalog.current_setting('app.actor_id', true), '')::uuid;
  v_name text;
BEGIN
  SELECT m.display_name INTO v_name FROM app.memberships m
  WHERE m.user_id = v_actor AND m.membership_type = 'staff' AND m.status = 'active'
    AND m.display_name IS NOT NULL
  ORDER BY m.accepted_at, m.id LIMIT 1;
  IF v_name IS NOT NULL THEN
    UPDATE app.memberships m SET display_name = v_name
    WHERE m.user_id = v_actor AND m.membership_type = 'staff' AND m.status = 'active'
      AND m.display_name IS NULL;
  END IF;
  RETURN QUERY SELECT v_name,
    EXISTS (SELECT 1 FROM app.staff_photos p WHERE p.actor_id = v_actor);
END;
$function$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.staff_profile() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.staff_profile() TO app_runtime;
