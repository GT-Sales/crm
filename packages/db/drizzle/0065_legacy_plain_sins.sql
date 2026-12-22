-- Customers' SINs leave the old admin's table (owner decision, 2026-12-22).
-- 0006 copied every SIN into public.mobility_id_uploads in plain text for the
-- old Mobility Leads page. That copy stops here: licence photos are still
-- mirrored, a SIN answers false (nothing written), which the backend already
-- handles. The two functions below let the backend, which alone holds
-- SENSITIVE_FIELDS_KEY, seal the SINs only the old table has and then remove
-- each plain row (apps/backend/src/leads/legacy-sins.ts). All of it is
-- transitional: drop it with the other identity functions at the staff cutover.
CREATE OR REPLACE FUNCTION app.mirror_canadawide_legacy_identity(
  p_id uuid,
  p_lead_id uuid,
  p_id_type text,
  p_file_path text,
  p_sin text,
  p_date_of_birth date,
  p_consented_at timestamptz
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $f$
BEGIN
  IF p_id_type IS DISTINCT FROM 'drivers_licence' OR p_file_path IS NULL THEN
    RETURN false;
  END IF;
  IF NOT app.canadawide_legacy_identity_applies(p_lead_id) THEN
    RETURN false;
  END IF;
  INSERT INTO public.mobility_id_uploads (
    id, lead_id, id_type, id_file_path, sin, date_of_birth, credit_check_consent, consented_at
  ) VALUES (
    p_id, p_lead_id, 'drivers-licence', p_file_path, NULL, NULL, true, p_consented_at
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN true;
END;
$f$;
--> statement-breakpoint

-- The plain SINs still in the old table, for the caller's own site only and
-- only on leads the CRM has. Empty for every site but CanadaWide.
CREATE FUNCTION app.canadawide_legacy_sins() RETURNS TABLE (
  id uuid,
  lead_id uuid,
  sin text,
  date_of_birth date,
  consented_at timestamptz,
  created_at timestamptz
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $f$
BEGIN
  IF pg_catalog.to_regclass('public.mobility_id_uploads') IS NULL
    OR pg_catalog.to_regclass('public.mobility_leads') IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT u.id, u.lead_id, u.sin, u.date_of_birth, u.consented_at, u.created_at
  FROM public.mobility_id_uploads AS u
  WHERE u.id_type = 'sin' AND app.canadawide_legacy_identity_applies(u.lead_id)
  ORDER BY u.created_at, u.id
  LIMIT 200;
END;
$f$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.canadawide_legacy_sins() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.canadawide_legacy_sins() TO app_runtime;
--> statement-breakpoint

-- Removes one plain SIN. Refuses (false, nothing removed) unless the CRM holds
-- a sealed SIN under the same id, on the same lead, with the same last three
-- digits and date of birth. The caller has opened that sealed value first.
CREATE FUNCTION app.remove_canadawide_legacy_sin(p_id uuid) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $f$
BEGIN
  IF pg_catalog.to_regclass('public.mobility_id_uploads') IS NULL THEN
    RETURN false;
  END IF;
  DELETE FROM public.mobility_id_uploads AS u
  USING app.lead_identities AS i
  WHERE u.id = p_id
    AND u.id_type = 'sin'
    AND i.id = u.id
    AND i.lead_id = u.lead_id
    AND i.workspace_id = nullif(pg_catalog.current_setting('app.workspace_id', true), '')::uuid
    AND i.id_type = 'sin'
    AND i.sin_sealed IS NOT NULL
    AND i.sin_last3 = pg_catalog.right(u.sin, 3)
    AND i.date_of_birth = u.date_of_birth;
  RETURN FOUND;
END;
$f$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app.remove_canadawide_legacy_sin(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.remove_canadawide_legacy_sin(uuid) TO app_runtime;
