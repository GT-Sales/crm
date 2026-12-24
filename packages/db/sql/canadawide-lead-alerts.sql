-- Moves CanadaWide's "new lead" email to the CRM (docs/RUNBOOKS/legacy-import.md,
-- "New-lead emails"). One transaction, so no lead is emailed twice or not at all:
--
-- 1. a CRM automation emails the same two inboxes on every new internet or
--    mobility lead, with everything the customer submitted;
-- 2. the old database alert (`lead_notifications`, sent through n8n) skips a
--    lead the CRM holds. It still covers a lead the website had to save in the
--    old tables because the CRM was down: no automation runs for those.
--
-- The recipients are copied from USA Wide's automation, which sends the same
-- mail, so no address is written here. Safe to run again.
begin;

do $alerts$
declare
  v_workspace uuid := (select id from app.workspaces where slug = 'canadawide');
  v_source record;
  v_automation uuid;
  v_version uuid;
begin
  if exists (
    select 1 from app.automations
    where workspace_id = v_workspace and key = 'flow_cwnewleadalert01'
  ) then
    return;
  end if;
  select a.created_by, v.definition into v_source
  from app.automations as a
  join app.workspaces as w on w.id = a.workspace_id and w.slug = 't-mobile'
  join app.automation_versions as v on v.id = a.active_version_id
  where a.key = 'flow_248014434eb17458' and a.enabled;
  if v_workspace is null or v_source.definition is null then
    raise exception 'the CanadaWide site or the USA Wide alert to copy is missing';
  end if;

  insert into app.automations
    (workspace_id, key, enabled, origin, name, description, revision, created_by, updated_by)
  values
    (v_workspace, 'flow_cwnewleadalert01', false, 'custom', 'New lead: email the team',
     'Emails the team every detail of each new lead from the website.', 1,
     v_source.created_by, v_source.created_by)
  returning id into v_automation;
  insert into app.automation_versions
    (workspace_id, automation_id, version, status, schema_version, definition,
     created_by, activated_by, activated_at)
  values
    (v_workspace, v_automation, 1, 'active', 1, v_source.definition,
     v_source.created_by, v_source.created_by, now())
  returning id into v_version;
  update app.automations
  set active_version_id = v_version, enabled = true
  where id = v_automation;
end
$alerts$;

create or replace function lead_notifications.enqueue_email()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
begin
  -- The CRM writes its lead before the copy in this table, and emails the team itself.
  if exists (select 1 from app.leads as l where l.id = new.id) then
    return new;
  end if;
  insert into lead_notifications.email_outbox (lead_table, lead_id)
  values (tg_table_name, new.id)
  on conflict (lead_table, lead_id) do nothing;
  return new;
end;
$function$;

commit;

select a.enabled, v.status, v.definition -> 'trigger' as trigger,
  jsonb_array_length(v.definition -> 'steps') as steps
from app.automations as a
join app.workspaces as w on w.id = a.workspace_id and w.slug = 'canadawide'
join app.automation_versions as v on v.id = a.active_version_id
where a.key = 'flow_cwnewleadalert01';
