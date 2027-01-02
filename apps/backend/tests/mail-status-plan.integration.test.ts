import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { contextWorkspaceId, createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { getDisposableTestDatabaseUrl, TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';
import { sql } from 'drizzle-orm';

import { MAIL_STATUS } from '../src/leads/lead-work-queries.js';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

// Only a query plan is read: no rows are written, so any ids serve.
const SCOPE = {
  workspaceId: '15000000-0000-4000-8000-000000000e01',
  actorId: '25000000-0000-4000-8000-000000000e01',
};

databaseTest('the send status of a timeline mail', () => {
  let database: DatabaseClient;

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    const admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    await admin.end();
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      maxConnections: 1,
      ssl: false,
    });
  });

  afterAll(async () => {
    await database?.close();
  });

  // Row-level security keeps some conditions out of index keys, and only for
  // `app_runtime`: a plan read as the owner looks fine either way.
  test('finds its outbox job by id, not by reading every job of the site', async () => {
    const rows = await database.withTenantTx(SCOPE, async (tx) => {
      await tx.execute(sql`select set_config('enable_seqscan', 'off', true)`);
      return tx.execute<{ 'QUERY PLAN': string }>(sql`
        explain (costs off)
        select ${MAIL_STATUS} from app.lead_activities a
        where a.workspace_id = ${contextWorkspaceId}
      `);
    });
    const plan = [...rows].map((row) => row['QUERY PLAN']);
    const jobs = plan.findIndex((line) => / on outbox_jobs j\b/.test(line));
    expect(jobs).toBeGreaterThanOrEqual(0);
    expect(plan[jobs + 1]).toMatch(/Index Cond: .*\bid = /);
  });
});
