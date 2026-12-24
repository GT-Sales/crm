import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { STAFF_SEED_IDS } from '@gt-sales/db/seed';
import { getDisposableTestDatabaseUrl } from '@gt-sales/db/test-helpers';
import {
  LEGACY_IMPORT_ACTOR_ID,
  customFlowKeySchema,
  flowDefinitionSchema,
} from '@gt-sales/contracts';

import { isLeadSourceKey } from '../src/documents/import-job.js';
import { claimLegacyTables, releaseLegacyTables } from './support/legacy-canadawide.js';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const script = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../packages/db/sql/${name}`, import.meta.url)), 'utf8');
const ID_FILES_SQL = script('canadawide-id-files.sql');
const ALERTS_SQL = script('canadawide-lead-alerts.sql');

const LICENCE = '14000000-0000-4000-8000-00000000fa01';
const PROVINCIAL = '14000000-0000-4000-8000-00000000fa02';
const ALREADY = '14000000-0000-4000-8000-00000000fa03';
const SIN_ONLY = '14000000-0000-4000-8000-00000000fa04';
const FROM_CRM = '14000000-0000-4000-8000-00000000fa05';
const FROM_FALLBACK = '14000000-0000-4000-8000-00000000fa06';
const LEADS = [LICENCE, PROVINCIAL, ALREADY, SIN_ONLY, FROM_CRM, FROM_FALLBACK];
const OWNER = '24000000-0000-4000-8000-00000000fa01';
const USA_WIDE = '10000000-0000-4000-8000-00000000fa01';
const SOURCE_KEY = 'flow_248014434eb17458';
const ALERT_KEY = 'flow_cwnewleadalert01';
const upload = (lead: string) => lead.replace(/^14/, '34');
const photo = (lead: string) => `${lead}/${upload(lead)}.jpg`;

const DEFINITION = {
  schemaVersion: 1,
  trigger: { kind: 'lead_submitted', when: null, leadTypes: ['internet', 'mobility'] },
  steps: [
    {
      id: 'notify_team',
      kind: 'notify_staff',
      note: '',
      emails: ['team@example.test'],
      actorIds: [OWNER],
      toAssignee: false,
      includeDetails: true,
    },
  ],
};

databaseTest('CanadaWide leaves the old admin', () => {
  let admin: ReturnType<typeof postgres>;
  let site: string;

  async function clear() {
    await admin`delete from app.outbox_jobs where dedupe_key like 'cw-id-photo:34000000-0000-4000-8000-00000000fa%'`;
    await admin`delete from app.files where record_id in ${admin(LEADS)}`;
    await admin`delete from app.leads where id in ${admin(LEADS)}`;
    await admin`delete from storage.objects where bucket_id = 'mobility-ids'`;
    await admin`delete from app.automations where key in (${SOURCE_KEY}, ${ALERT_KEY})`;
    await admin`drop schema if exists lead_notifications cascade`;
  }

  beforeAll(async () => {
    admin = postgres(migrationUrl!, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await claimLegacyTables(admin);
    await admin.unsafe(`
      create schema if not exists storage;
      create table if not exists storage.objects (
        id uuid primary key default gen_random_uuid(), bucket_id text, name text, version text,
        created_at timestamptz default now(), updated_at timestamptz default now()
      );
    `);
    await admin`
      insert into app.workspaces (id, slug, name, domain) values
        (${STAFF_SEED_IDS.canadaWideWorkspace}, 'canadawide', 'CanadaWide', 'canadawideinternet.com'),
        (${USA_WIDE}, 't-mobile', 'USA Wide', 'usa-wide.example.test')
      on conflict do nothing
    `;
    const [row] = await admin<{ id: string }[]>`
      select id from app.workspaces where slug = 'canadawide'
    `;
    site = row!.id;
    await clear();
    await admin.unsafe(`
      create schema lead_notifications;
      create table lead_notifications.email_outbox (
        lead_table text not null, lead_id uuid not null, primary key (lead_table, lead_id)
      );
      create function lead_notifications.enqueue_email() returns trigger language plpgsql
        as 'begin return new; end';
      create trigger queue_email_alert_after_insert after insert on public.mobility_leads
        for each row execute function lead_notifications.enqueue_email();
    `);
  });

  afterAll(async () => {
    await clear();
    await releaseLegacyTables(admin);
    await admin.end();
  });

  async function crmLead(id: string) {
    await admin`
      insert into app.leads
        (id, workspace_id, lead_type, status, stage, full_name, email, phone, country_code,
         payload, attribution, consent_version)
      values
        (${id}, ${site}, 'mobility', 'submitted', 'new', 'Casey Test', 'casey@example.test',
         '403 555 0100', 'CA',
         ${admin.json({
           schemaVersion: 1,
           payload: {
             planLabel: '100 GB',
             lineCount: 1,
             firstName: 'Casey',
             lastName: 'Test',
             keepNumber: false,
             simType: 'esim',
             streetAddress: '1 Test Way',
             city: 'Calgary',
             postalCode: 'T2P 1J9',
           },
         })}, '{}'::jsonb, 'test')
    `;
  }

  async function legacyLead(id: string) {
    await admin`
      insert into public.mobility_leads
        (id, full_name, email, phone, keep_number, sim_type, street_address, city, postal_code)
      values (${id}, 'Casey Test', 'casey@example.test', '403 555 0100', false, 'esim',
              '1 Test Way', 'Calgary', 'T2P 1J9')
      on conflict (id) do nothing
    `;
  }

  test('queues only the ID photos the CRM lacks, once, with the consent', async () => {
    for (const id of [LICENCE, PROVINCIAL, ALREADY, SIN_ONLY]) {
      await crmLead(id);
      await legacyLead(id);
    }
    for (const [lead, idType] of [
      [LICENCE, 'drivers-licence'],
      [PROVINCIAL, 'provincial-id'],
      [ALREADY, 'drivers-licence'],
    ] as const) {
      await admin`
        insert into public.mobility_id_uploads
          (id, lead_id, id_type, id_file_path, credit_check_consent, consented_at)
        values (${upload(lead)}, ${lead}, ${idType}, ${photo(lead)}, true, '2026-11-01T10:00:00Z')
      `;
      await admin`
        insert into storage.objects (bucket_id, name, created_at, updated_at)
        values ('mobility-ids', ${photo(lead)}, '2026-11-01T10:00:01Z', '2026-11-01T10:00:01Z')
      `;
    }
    await admin`
      insert into public.mobility_id_uploads
        (id, lead_id, id_type, credit_check_consent, consented_at, sin, date_of_birth)
      values (${upload(SIN_ONLY)}, ${SIN_ONLY}, 'sin', true, now(), '000000000', '1990-01-01')
    `;
    await admin`
      insert into app.files
        (workspace_id, record_type, record_id, document_type, bucket, staging_key, candidate_key,
         object_key, declared_content_type, detected_mime, declared_size_bytes, size_bytes,
         checksum_sha256, status, revision, uploaded_by, expires_at, finalized_at)
      values
        (${site}, 'lead', ${ALREADY}, 'drivers_licence', 'documents', 'k', 'k', 'k', 'image/jpeg',
         'image/jpeg', 1, 1, ${'a'.repeat(64)}, 'available', 1, ${OWNER}, now(), now())
    `;

    await admin.unsafe(ID_FILES_SQL);
    await admin.unsafe(ID_FILES_SQL);

    const jobs = await admin<{ payload: Record<string, string> }[]>`
      select payload from app.outbox_jobs
      where workspace_id = ${site} and job_type = 'legacy_document_import'
        and dedupe_key like 'cw-id-photo:%'
      order by payload ->> 'leadId'
    `;
    expect(jobs.map((job) => job.payload)).toEqual([
      {
        leadId: LICENCE,
        documentType: 'drivers_licence',
        sourceKey: photo(LICENCE),
        sourceBucket: 'mobility-ids',
        uploadedAt: '2026-11-01T10:00:01.000Z',
      },
      {
        leadId: PROVINCIAL,
        documentType: 'provincial_id',
        sourceKey: photo(PROVINCIAL),
        sourceBucket: 'mobility-ids',
        uploadedAt: '2026-11-01T10:00:01.000Z',
      },
    ]);
    expect(isLeadSourceKey(LICENCE, photo(LICENCE), 'mobility-ids')).toBe(true);

    const notes = await admin<{ lead_id: string; actor_id: string; created_at: Date }[]>`
      select lead_id, actor_id, created_at from app.lead_activities
      where lead_id in ${admin(LEADS)} and kind = 'note' order by lead_id
    `;
    expect(notes).toEqual(
      [LICENCE, PROVINCIAL].map((lead) => ({
        lead_id: lead,
        actor_id: LEGACY_IMPORT_ACTOR_ID,
        created_at: new Date('2026-11-01T10:00:00Z'),
      })),
    );
  });

  test('moves the alert to the CRM and keeps the old one for leads the CRM missed', async () => {
    const [source] = await admin<{ id: string }[]>`
      insert into app.automations (workspace_id, key, enabled, origin, name, created_by, updated_by)
      select id, ${SOURCE_KEY}, false, 'custom', 'New order: email the team', ${OWNER}, ${OWNER}
      from app.workspaces where slug = 't-mobile'
      returning id
    `;
    const [version] = await admin<{ id: string }[]>`
      insert into app.automation_versions
        (workspace_id, automation_id, version, status, schema_version, definition, created_by,
         activated_by, activated_at)
      select workspace_id, id, 1, 'active', 1, ${admin.json(DEFINITION)}, ${OWNER}, ${OWNER}, now()
      from app.automations where id = ${source!.id}
      returning id
    `;
    await admin`
      update app.automations set active_version_id = ${version!.id}, enabled = true
      where id = ${source!.id}
    `;

    await admin.unsafe(ALERTS_SQL);
    await admin.unsafe(ALERTS_SQL);

    const flows = await admin<{ key: string; enabled: boolean; definition: unknown }[]>`
      select a.key, a.enabled, v.definition from app.automations a
      join app.automation_versions v on v.id = a.active_version_id
      where a.workspace_id = ${site} and a.key = ${ALERT_KEY}
    `;
    expect(flows).toEqual([{ key: ALERT_KEY, enabled: true, definition: DEFINITION }]);
    expect(customFlowKeySchema.safeParse(ALERT_KEY).success).toBe(true);
    expect(flowDefinitionSchema.safeParse(flows[0]!.definition).success).toBe(true);

    // The CRM's lead reaches the old table through the 0002 mirror, in the same statement.
    await crmLead(FROM_CRM);
    await legacyLead(FROM_FALLBACK);
    const mirrored = await admin`select 1 from public.mobility_leads where id = ${FROM_CRM}`;
    expect(mirrored).toHaveLength(1);
    const queued = await admin<{ lead_id: string }[]>`
      select lead_id from lead_notifications.email_outbox
    `;
    expect(queued.map((row) => row.lead_id)).toEqual([FROM_FALLBACK]);
  });
});
