-- Apply after the version of canadawide-intake-fallback.sql that completes
-- receipt claims. Keep the legacy fallback callable for older storefronts.
create or replace function public.canadawide_receipt_fallback(
  p_key text, p_lead_type text, p_lead jsonb, p_fingerprint text
)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $receipt$
declare
  v_secret_hash text;
  v_workspace uuid;
  v_lead uuid;
  v_key_hash text;
  v_existing_fingerprint text;
begin
  select value into v_secret_hash from public.canadawide_fallback_config
  where name = 'fallback_key_sha256';
  -- The Railway storefront holds its own key; canadawide_fallback_lead accepts
  -- both. Checking only the first refused every lead of an outage (42501).
  if p_key is null
    or (encode(sha256(convert_to(p_key, 'UTF8')), 'hex') is distinct from v_secret_hash
      and not exists (
        select 1 from public.canadawide_railway_fallback_key k
        where k.singleton
          and k.key_sha256 = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
      )) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_lead_type is null or p_lead_type not in ('internet', 'mobility')
    or p_fingerprint is null or p_fingerprint !~ '^sha256:[0-9a-f]{64}$'
    or jsonb_typeof(p_lead) is distinct from 'object' or p_lead ->> 'id' is null then
    raise exception 'invalid receipt' using errcode = '22023';
  end if;

  v_lead := (p_lead ->> 'id')::uuid;
  v_key_hash := encode(sha256(convert_to('cw-receipt:' || v_lead::text, 'UTF8')), 'hex');
  select id into strict v_workspace from app.workspaces where slug = 'canadawide';

  -- The direct API and this fallback claim the same unique key before writing.
  -- A conflicting claim waits until the first transaction has committed.
  insert into app.idempotency_keys (workspace_id, scope, key_hash, request_fingerprint)
  values (v_workspace, 'lead_submission', v_key_hash, p_fingerprint)
  on conflict (workspace_id, scope, key_hash) do nothing;
  if not found then
    select request_fingerprint into strict v_existing_fingerprint
    from app.idempotency_keys where workspace_id = v_workspace
      and scope = 'lead_submission' and key_hash = v_key_hash;
    return case when v_existing_fingerprint = p_fingerprint then 'accepted' else 'conflict' end;
  end if;

  -- Another intake protocol may already hold the ID. An exception rolls back
  -- the new claim, so an unrelated legacy row cannot acquire a receipt.
  if exists (select 1 from app.leads where id = v_lead)
    or exists (select 1 from public.internet_leads where id = v_lead)
    or exists (select 1 from public.mobility_leads where id = v_lead) then
    raise exception 'receipt id already in use' using errcode = '23505';
  end if;
  perform public.canadawide_fallback_lead(p_key, p_lead_type, p_lead);
  return 'accepted';
end
$receipt$;

revoke all on function public.canadawide_receipt_fallback(text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.canadawide_receipt_fallback(text, text, jsonb, text) to anon;
