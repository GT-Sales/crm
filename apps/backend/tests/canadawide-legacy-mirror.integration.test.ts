import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { STAFF_SEED_IDS } from '@gt-sales/db/seed';

import { LeadImportStore } from '../src/leads/import/store.js';
import { DatabaseLeadStore } from '../src/leads/store.js';
import { claimLegacyTables, releaseLegacyTables } from './support/legacy-canadawide.js';
import { getDisposableTestDatabaseUrl, TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

// A distinct id range from every other integration test file sharing this database.
// The synthetic seed's CanadaWide (same id, slug, name and domain), so the db
// suite's seed finds its own workspace after this suite made it.
const CANADAWIDE_CANDIDATE = STAFF_SEED_IDS.canadaWideWorkspace;
const OTHER_WORKSPACE = '12000000-0000-4000-8000-000000000c02';
const ACTOR = '22000000-0000-4000-8000-000000000c01';
const REQUEST_ID = '32000000-0000-4000-8000-000000000c01';

const contact = {
  fullName: 'Avery Example',
  email: 'avery.mirror@example.test',
  phone: '403 555 0101',
  countryCode: 'CA',
};

const internetPayload = {
  planId: 'ab-1gbps',
  planLabel: '1Gbps',
  landingCity: 'calgary',
  dateOfBirth: '1990-04-12',
  streetAddress: '12 Example Street',
  city: 'Calgary',
  postalCode: 'T2P 1J9',
  currentProvider: 'Shaw',
  consent: true,
  consentedAt: '2026-10-26T10:00:00.000Z',
};

const mobilityPayload = {
  planId: 'cw-100gb',
  planLabel: '100 GB $40',
  lineCount: 2,
  firstName: 'Avery',
  lastName: 'Example',
  keepNumber: true,
  simType: 'esim',
  currentProvider: 'Rogers',
  streetAddress: '12 Example Street',
  aptUnit: '4B',
  city: 'Calgary',
  postalCode: 'T2P 1J9',
};

databaseTest('CanadaWide legacy mirror (migration 0002)', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let store: DatabaseLeadStore;
  let canadawide: string;

  const lead = (workspaceId: string, leadType: string, payload: Record<string, unknown>) =>
    store.createLead({
      workspaceId,
      actorId: ACTOR,
      requestId: REQUEST_ID,
      leadType,
      contact,
      form: { schemaVersion: 1, payload },
      consentVersion: 'cw-internet-v1',
      submit: true,
    });

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    await claimLegacyTables(admin);
    // `canadawide` may already exist in a reused database; the mirror keys on the slug.
    await admin`
      insert into app.workspaces (id, slug, name, domain)
      values (${CANADAWIDE_CANDIDATE}, 'canadawide', 'CanadaWide', 'canadawideinternet.com'),
             (${OTHER_WORKSPACE}, 'ci-mirror-other', 'CI Mirror Other', null)
      on conflict do nothing
    `;
    const [row] = await admin<{ id: string }[]>`
      select id from app.workspaces where slug = 'canadawide'
    `;
    if (!row) throw new Error('expected the canadawide workspace');
    canadawide = row.id;

    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      maxConnections: 1,
      ssl: false,
    });
    store = new DatabaseLeadStore(database);
  }, 120_000); // long enough to wait for the import suite to release the legacy tables

  afterAll(async () => {
    await database.close();
    await releaseLegacyTables(admin);
    await admin.end();
  });

  test('copies a CanadaWide internet lead into internet_leads under the same id', async () => {
    const created = await lead(canadawide, 'internet', internetPayload);
    const [row] = await admin`
      select plan, plan_id, landing_city, full_name, date_of_birth::text as dob, email, phone,
             street_address, apt_unit, city, postal_code, current_provider, consent,
             consented_at, status, created_at = (select created_at from app.leads where id = ${created.lead.id}) as same_time
      from public.internet_leads where id = ${created.lead.id}
    `;
    expect(row).toMatchObject({
      plan: '1Gbps',
      plan_id: 'ab-1gbps',
      landing_city: 'calgary',
      full_name: 'Avery Example',
      dob: '1990-04-12',
      email: 'avery.mirror@example.test',
      phone: '403 555 0101',
      street_address: '12 Example Street',
      apt_unit: null,
      city: 'Calgary',
      postal_code: 'T2P 1J9',
      current_provider: 'Shaw',
      consent: true,
      status: 'new',
      same_time: true,
    });
    expect(new Date(String(row?.consented_at)).toISOString()).toBe('2026-10-26T10:00:00.000Z');
  });

  test.each([
    [{ rogersFidoCustomer: true }, true],
    [{ rogersFidoCustomer: false }, false],
    [{}, null],
  ])('copies the Rogers/Fido answer %j as %s', async (answer, stored) => {
    const created = await lead(canadawide, 'internet', { ...internetPayload, ...answer });
    const [row] = await admin`
      select rogers_fido_customer from public.internet_leads where id = ${created.lead.id}
    `;
    expect(row).toEqual({ rogers_fido_customer: stored });
  });

  test('copies a CanadaWide mobility lead into mobility_leads, plan label included', async () => {
    const created = await lead(canadawide, 'mobility', mobilityPayload);
    const [row] = await admin`
      select plan_id, line_count, full_name, first_name, last_name, keep_number, sim_type,
             current_provider, street_address, apt_unit, city, postal_code, status
      from public.mobility_leads where id = ${created.lead.id}
    `;
    expect(row).toEqual({
      plan_id: '100 GB $40',
      line_count: 2,
      full_name: 'Avery Example',
      first_name: 'Avery',
      last_name: 'Example',
      keep_number: true,
      sim_type: 'esim',
      current_provider: 'Rogers',
      street_address: '12 Example Street',
      apt_unit: '4B',
      city: 'Calgary',
      postal_code: 'T2P 1J9',
      status: 'new',
    });
  });

  test('leaves other sites and other lead types alone', async () => {
    const otherSite = await lead(OTHER_WORKSPACE, 'internet', internetPayload);
    const otherType = await store.createLead({
      workspaceId: canadawide,
      actorId: ACTOR,
      requestId: REQUEST_ID,
      leadType: 'sim_order',
      consentVersion: 'terms-2026-09',
    });
    const rows = await admin`
      select id from public.internet_leads where id in (${otherSite.lead.id}, ${otherType.lead.id})
      union all
      select id from public.mobility_leads where id in (${otherSite.lead.id}, ${otherType.lead.id})
    `;
    expect(rows).toHaveLength(0);
  });

  test('lets a historical legacy row be imported under its own id without a duplicate', async () => {
    const [legacy] = await admin<{ id: string }[]>`
      insert into public.internet_leads (plan, date_of_birth, email, phone, street_address, city, full_name, status)
      values ('Legacy plan', '1985-01-02', 'legacy@example.test', '403 555 0199', '1 Old Road', 'Edmonton', 'Legacy Customer', 'contacted')
      returning id
    `;
    if (!legacy) throw new Error('expected a legacy row');
    await admin`
      insert into app.leads (id, workspace_id, lead_type, status, full_name, email, phone, payload, consent_version)
      values (${legacy.id}, ${canadawide}, 'internet', 'submitted', 'Legacy Customer',
              'legacy@example.test', '403 555 0199',
              ${admin.json({ schemaVersion: 1, payload: { ...internetPayload, planLabel: 'Imported' } })},
              'legacy-import')
    `;
    const rows = await admin<{ plan: string; status: string }[]>`
      select plan, status from public.internet_leads where id = ${legacy.id}
    `;
    expect(rows).toEqual([{ plan: 'Legacy plan', status: 'contacted' }]);
  });

  test('imports an Excel lead without copying it to the old admin, which could not hold it', async () => {
    const imports = new LeadImportStore(database);
    const scope = { workspaceId: canadawide, actorId: ACTOR, requestId: REQUEST_ID };
    const batchId = randomUUID();
    // No date of birth, city or plan: internet_leads requires all three.
    await imports.start(scope, {
      batchId,
      fileName: 'leads.xlsx',
      rows: [
        {
          rowNumber: 2,
          firstName: 'Imported',
          lastName: 'Example',
          email: `import.${batchId}@example.test`,
        },
      ],
    });
    await expect(imports.process({ ...scope, batchId })).resolves.toMatchObject({
      imported: 1,
      status: 'completed',
    });
    const [copied] = await admin`
      select count(*)::int as count from public.internet_leads
      where id in (select id from app.leads where attribution ->> 'importBatchId' = ${batchId})
    `;
    expect(copied).toEqual({ count: 0 });
  });

  test('is a no-op where the legacy tables do not exist', async () => {
    await admin`drop table if exists public.mobility_id_uploads, public.internet_leads, public.mobility_leads`;
    await expect(lead(canadawide, 'internet', internetPayload)).resolves.toMatchObject({
      lead: { status: 'submitted' },
    });
    await expect(lead(canadawide, 'mobility', mobilityPayload)).resolves.toMatchObject({
      lead: { status: 'submitted' },
    });
  });
});
