-- The CanadaWide legacy mirror (0002) also copies the order form's Rogers/Fido
-- answer, so the old admin shows who asked for the $10 discount. Null when the
-- page did not ask. The rest of the function is 0002's, unchanged.
--
-- The column belongs to the old admin (Get Canada Sim migration 0047) and must
-- exist first: without it every CanadaWide internet lead would fail to save, so
-- this refuses to apply. Drop it with the 0002 trigger at the staff cutover.
do $$
begin
  if to_regclass('public.internet_leads') is not null and not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'internet_leads'
      and column_name = 'rogers_fido_customer'
  ) then
    raise exception 'apply Get Canada Sim migration 0047 first: public.internet_leads.rogers_fido_customer is missing';
  end if;
end;
$$;
--> statement-breakpoint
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
