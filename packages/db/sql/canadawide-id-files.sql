-- Copies the ID photos that exist only in CanadaWide's old admin onto their
-- leads in the CRM (docs/RUNBOOKS/legacy-import.md, "ID photos"). It queues one
-- `legacy_document_import` job per photo: the backend copies the object out of
-- the `mobility-ids` bucket, verifies it and shows it under Documents. The
-- original object and its row stay as they are. SINs are not touched.
--
-- The customer's consent to a credit check moves with the photo, as a note by
-- "Old admin" dated when it was given.
--
-- Safe to run again: a photo is queued once, a note written once, and a lead
-- that already has an ID in the CRM is left out.
begin;

create temporary table cw_id_photos on commit drop as
select
  l.workspace_id, l.id as lead_id, u.id as upload_id, u.consented_at,
  case u.id_type
    when 'drivers-licence' then 'drivers_licence'
    when 'provincial-id' then 'provincial_id'
    when 'passport' then 'passport'
  end as document_type,
  u.id_file_path as source_key,
  coalesce(o.updated_at, o.created_at, u.created_at) as uploaded_at
from public.mobility_id_uploads as u
join app.leads as l on l.id = u.lead_id and l.customer_data_restricted_at is null
join app.workspaces as w on w.id = l.workspace_id and w.slug = 'canadawide'
join storage.objects as o on o.bucket_id = 'mobility-ids' and o.name = u.id_file_path
where u.id_type in ('drivers-licence', 'provincial-id', 'passport')
  and not exists (
    select 1 from app.files as f
    where f.workspace_id = l.workspace_id and f.record_type = 'lead' and f.record_id = l.id
      and f.document_type in ('drivers_licence', 'provincial_id', 'passport')
  );

insert into app.outbox_jobs (workspace_id, job_type, dedupe_key, payload)
select
  workspace_id, 'legacy_document_import', 'cw-id-photo:' || upload_id,
  jsonb_build_object(
    'leadId', lead_id,
    'documentType', document_type,
    'sourceKey', source_key,
    'sourceBucket', 'mobility-ids',
    'uploadedAt', to_char(uploaded_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
from cw_id_photos
on conflict (workspace_id, job_type, dedupe_key) do nothing;

-- The id is derived from the upload's, shaped as a version-4 UUID, as in
-- canadawide-legacy-import.sql: a second run finds the note it wrote.
insert into app.lead_activities (id, workspace_id, lead_id, actor_id, kind, body, created_at)
select
  overlay(overlay(md5('cw-id-consent:' || upload_id) placing '4' from 13) placing '8' from 17)::uuid,
  workspace_id, lead_id, '00000000-0000-4000-8000-00000000a001', 'note',
  'Agreed to a credit check when sending the ID photo (old admin).', consented_at
from cw_id_photos
on conflict (id) do nothing;

commit;

-- queued: still to copy. failed: look at last_error_code. copied: on the lead.
-- skipped: the lead or the photo was gone. missing: photos with no ID in the CRM.
select
  count(*) filter (where j.status in ('pending', 'processing')) as queued,
  count(*) filter (where j.status in ('failed', 'uncertain')) as failed,
  count(*) filter (where j.status = 'completed' and j.provider_id like 'file:%') as copied,
  count(*) filter (where j.status = 'completed' and j.provider_id like 'skipped:%') as skipped,
  (
    select count(*) from public.mobility_id_uploads as u
    where u.id_type <> 'sin' and not exists (
      select 1 from app.files as f
      where f.record_type = 'lead' and f.record_id = u.lead_id and f.status = 'available'
        and f.document_type in ('drivers_licence', 'provincial_id', 'passport')
    )
  ) as missing
from app.outbox_jobs as j
where j.job_type = 'legacy_document_import' and j.dedupe_key like 'cw-id-photo:%';
