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
--> statement-breakpoint
-- The CanadaWide legacy mirror (0002, 0064) skips Excel imports. The rest of
-- the function is 0064's, unchanged.
create or replace function app.mirror_canadawide_legacy_lead() returns trigger
  language plpgsql
  security definer
  set search_path = ''
as $$
declare
  lead_form jsonb := new.payload -> 'payload';
begin
  if new.lead_type not in ('internet', 'mobility') then
    return new;
  end if;
  -- An Excel import is not a website order: it has no date of birth, city or
  -- plan, which the old tables require, so copying it would fail the import.
  if new.attribution ? 'importBatchId' then
    return new;
  end if;
  if not exists (
    select 1 from app.workspaces w where w.id = new.workspace_id and w.slug = 'canadawide'
  ) then
    return new;
  end if;

  if new.lead_type = 'internet' then
    if to_regclass('public.internet_leads') is null then
      return new;
    end if;
    insert into public.internet_leads (
      id, created_at, plan, plan_id, landing_city, full_name, date_of_birth, email, phone,
      street_address, apt_unit, city, postal_code, current_provider,
      preferred_installation_time, consent, consented_at, rogers_fido_customer
    ) values (
      new.id,
      new.created_at,
      lead_form ->> 'planLabel',
      lead_form ->> 'planId',
      lead_form ->> 'landingCity',
      new.full_name,
      (lead_form ->> 'dateOfBirth')::date,
      new.email,
      new.phone,
      lead_form ->> 'streetAddress',
      lead_form ->> 'aptUnit',
      lead_form ->> 'city',
      lead_form ->> 'postalCode',
      lead_form ->> 'currentProvider',
      lead_form ->> 'preferredInstallationTime',
      (lead_form ->> 'consent')::boolean,
      (lead_form ->> 'consentedAt')::timestamptz,
      (lead_form ->> 'rogersFidoCustomer')::boolean
    )
    on conflict (id) do nothing;
  else
    if to_regclass('public.mobility_leads') is null then
      return new;
    end if;
    -- The legacy plan_id column holds the plan as staff read it ("100 GB $40").
    insert into public.mobility_leads (
      id, created_at, plan_id, line_count, full_name, first_name, last_name, email, phone,
      current_provider, keep_number, sim_type, street_address, apt_unit, city, postal_code
    ) values (
      new.id,
      new.created_at,
      lead_form ->> 'planLabel',
      (lead_form ->> 'lineCount')::smallint,
      new.full_name,
      lead_form ->> 'firstName',
      lead_form ->> 'lastName',
      new.email,
      new.phone,
      lead_form ->> 'currentProvider',
      (lead_form ->> 'keepNumber')::boolean,
      lead_form ->> 'simType',
      lead_form ->> 'streetAddress',
      lead_form ->> 'aptUnit',
      lead_form ->> 'city',
      lead_form ->> 'postalCode'
    )
    on conflict (id) do nothing;
  end if;
  return new;
end;
$$;
