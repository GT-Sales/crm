import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { LeadImportStore } from '../src/leads/import/store.js';
import postgres from 'postgres';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { getDisposableTestDatabaseUrl, TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;
const SITE = '16000000-0000-4000-8000-00000000e983';
const ELSEWHERE = '16000000-0000-4000-8000-00000000e984';
const AGENT = '26000000-0000-4000-8000-00000000e983';
const OWNER = '26000000-0000-4000-8000-00000000e984';
const LEAD = '36000000-0000-4000-8000-00000000e983';
const OTHER_LEAD = '36000000-0000-4000-8000-00000000e984';
const REQUEST = '56000000-0000-4000-8000-00000000e983';
const scope = { requestId: REQUEST, workspaceId: SITE, actorId: OWNER };

databaseTest('lead imports on Postgres', () => {
  let db: DatabaseClient;
  let admin: ReturnType<typeof postgres>;
  let store: LeadImportStore;

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    for (const [id, slug] of [
      [SITE, 'lead-import-e983'],
      [ELSEWHERE, 'lead-import-e984'],
    ] as const) {
      // These two sites are dedicated to this suite, so a reused test DB starts clean.
      await admin`delete from app.workspaces where id = ${id}`;
      await admin`insert into app.workspaces (id, slug, name) values (${id}, ${slug}, ${slug})`;
      for (const [userId, name, role] of [
        [AGENT, 'Agent Example', 'leads'],
        [OWNER, 'Owner Example', 'owner'],
      ] as const) {
        await admin`
          insert into app.roles (workspace_id, name) values (${id}, ${role})
          on conflict (workspace_id, name) do nothing
        `;
        await admin`
          insert into app.memberships (workspace_id, user_id, membership_type, status, display_name)
          values (${id}, ${userId}, 'staff', 'active', ${name})
        `;
        await admin`
          insert into app.membership_roles (workspace_id, membership_id, role_id)
            select ${id}, m.id, r.id from app.memberships m
              join app.roles r on r.workspace_id = m.workspace_id and r.name = ${role}
              where m.workspace_id = ${id} and m.user_id = ${userId}
          on conflict (workspace_id, membership_id, role_id) do nothing
        `;
      }
    }
    for (const [id, workspaceId] of [
      [LEAD, SITE],
      [OTHER_LEAD, ELSEWHERE],
    ] as const) {
      await admin`
        insert into app.leads (id, workspace_id, lead_type, status, stage, consent_version)
        values (${id}, ${workspaceId}, 'internet', 'submitted', 'new', 'test')
      `;
    }
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    db = createDatabaseClient({ connectionString: runtimeUrl.toString(), ssl: false });
    store = new LeadImportStore(db);
  });

  afterAll(async () => {
    await db?.close();
    await admin?.end();
  });

  const name = { firstName: 'Example', lastName: 'Customer' };
  it('previews without writing and skips archived, repeated and invalid rows on confirmation', async () => {
    await admin`update app.leads set deleted_at=now(),phone='+1 (403) 555-0123',email='Existing@Example.test' where id=${LEAD}`;
    await admin`update app.leads set phone='4035550124' where id=${OTHER_LEAD}`;
    const rows = [
      { ...name, rowNumber: 2, email: 'existing@example.test' },
      { ...name, rowNumber: 3, phone: 4035550123 },
      { ...name, rowNumber: 4, phone: 4035550124, email: 'Unique@example.test', price: 0 },
      { ...name, rowNumber: 5, email: 'unique@EXAMPLE.test' },
      { ...name, rowNumber: 6, phone: '+1 403-555-0124' },
      { ...name, rowNumber: 7, phone: 4035550125, price: -1 },
      { ...name, rowNumber: 8 },
    ];
    const counts = { total: 7, duplicateExisting: 2, duplicateInFile: 2, invalid: 2, unique: 1 };
    expect((await store.preview(scope, rows)).counts).toEqual(counts);
    expect(await store.list(scope)).toEqual([]);
    const batchId = randomUUID();
    const input = {
      batchId,
      fileName: 'sample.xlsx',
      rows,
      assignedActorId: AGENT,
      tags: ['Test'],
    };
    const batch = await store.start(scope, input);
    expect(batch).toMatchObject({ counts, processed: 6, imported: 0 });
    expect(await store.start(scope, input)).toEqual(batch);
    expect(await admin`select id from app.leads where workspace_id=${SITE}`).toHaveLength(1);
    const completed = await store.process({ ...scope, batchId });
    expect(completed).toMatchObject({ counts, processed: 7, imported: 1, status: 'completed' });
    expect(await store.process({ ...scope, batchId })).toEqual(completed);
    expect(await store.list({ ...scope, workspaceId: ELSEWHERE })).toEqual([]);
    expect((await store.detail({ ...scope, batchId })).rows).toHaveLength(7);
    expect(
      await admin`select stage,assigned_actor_id,payload->'payload'->'currentPrice' as price from app.leads where workspace_id=${SITE} and deleted_at is null`,
    ).toEqual([{ stage: 'new', assigned_actor_id: AGENT, price: 0 }]);
    expect(
      await admin`select row_number from app.lead_import_rows where batch_id=${batchId} and pending_lead is not null`,
    ).toHaveLength(0);
  });
  it('rechecks concurrent batches under the workspace lock', async () => {
    const rows = [{ ...name, rowNumber: 2, phone: '4035550199' }];
    const batches = await Promise.all(
      [randomUUID(), randomUUID()].map((batchId) =>
        store.start(scope, { batchId, fileName: 'race.xlsx', rows }),
      ),
    );
    const done = await Promise.all(
      batches.map(({ id }) => store.process({ ...scope, batchId: id })),
    );
    expect(done.map((b) => b.imported).sort()).toEqual([0, 1]);
    expect(done.map((b) => b.counts.duplicateExisting).sort()).toEqual([0, 1]);
  });
});
