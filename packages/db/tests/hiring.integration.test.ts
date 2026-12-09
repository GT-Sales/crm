import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { applyMigrations } from '../src/migrations.js';
import {
  getDisposableTestDatabaseUrl,
  setTestRuntimePassword,
  TEST_RUNTIME_PASSWORD,
} from '../src/test-helpers.js';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const WORKSPACE_1 = '00000000-0000-4000-8000-000000005301';
const WORKSPACE_2 = '00000000-0000-4000-8000-000000005302';
const ACTOR_A = '00000000-0000-4000-8000-000000005311';

const INSUFFICIENT_PRIVILEGE = '42501';
const TABLES = ['job_application_notes', 'job_applications', 'job_postings'] as const;

databaseTest('hiring tables (migrations 0052 and 0053)', () => {
  let admin: ReturnType<typeof postgres>;
  let runtimeSql: ReturnType<typeof postgres>;

  function asRuntime<T>(workspaceId: string, body: (tx: postgres.TransactionSql) => Promise<T>) {
    return runtimeSql.begin(async (tx) => {
      await tx`
        select set_config('app.workspace_id', ${workspaceId}, true),
               set_config('app.actor_id', ${ACTOR_A}, true)
      `;
      return body(tx);
    });
  }

  async function cleanUp(): Promise<void> {
    await admin`delete from app.job_postings where workspace_id in (${WORKSPACE_1}, ${WORKSPACE_2})`;
    await admin`delete from app.workspaces where id in (${WORKSPACE_1}, ${WORKSPACE_2})`;
  }

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await setTestRuntimePassword(admin);
    await cleanUp();
    await admin`
      insert into app.workspaces (id, slug, name)
      values (${WORKSPACE_1}, 'ci-hiring-1', 'CI Hiring 1'), (${WORKSPACE_2}, 'ci-hiring-2', 'CI Hiring 2')
    `;
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    runtimeSql = postgres(runtimeUrl.toString(), { max: 1, prepare: false, ssl: false });
  });

  afterAll(async () => {
    await runtimeSql?.end();
    if (admin) {
      await cleanUp();
      await admin.end();
    }
  });

  it('has RLS enabled and forced on all three, with a tenant and a backup read policy each', async () => {
    const tables = await admin<{ table: string; rowSecurity: boolean; forced: boolean }[]>`
      select c.relname::text as table, c.relrowsecurity as "rowSecurity", c.relforcerowsecurity as forced
      from pg_class c
      where c.relnamespace = 'app'::regnamespace and c.relname in ${admin(TABLES)}
      order by c.relname
    `;
    expect(tables).toEqual(TABLES.map((table) => ({ table, rowSecurity: true, forced: true })));

    const policies = await admin<{ policy: string }[]>`
      select policyname::text as policy from pg_policies
      where schemaname = 'app' and tablename in ${admin(TABLES)}
      order by policyname
    `;
    expect(policies.map((row) => row.policy)).toEqual(
      TABLES.flatMap((table) => [`${table}_backup_reader_read`, `${table}_tenant_policy`]),
    );
  });

  it('gives the runtime no DELETE on posts or notes, and DELETE on applications only', async () => {
    const rows = await admin<{ table: string; delete: boolean; update: boolean }[]>`
      select t::text as table,
        has_table_privilege('app_runtime', 'app.' || t, 'DELETE') as delete,
        has_table_privilege('app_runtime', 'app.' || t, 'UPDATE') as update
      from unnest(${admin.array([...TABLES])}::text[]) t
      order by t
    `;
    expect(rows).toEqual([
      { table: 'job_application_notes', delete: false, update: false },
      { table: 'job_applications', delete: true, update: true },
      { table: 'job_postings', delete: false, update: true },
    ]);

    const refused = await asRuntime(WORKSPACE_1, (tx) => tx`delete from app.job_postings`).catch(
      (error: { code?: string }) => error.code,
    );
    expect(refused).toBe(INSUFFICIENT_PRIVILEGE);
  });

  it('shows a site only its own job posts', async () => {
    await asRuntime(
      WORKSPACE_1,
      (tx) => tx`
        insert into app.job_postings (workspace_id, slug, title, employment_type, work_mode, locality, country)
        values (${WORKSPACE_1}, 'cold-caller', 'Cold Caller', 'full_time', 'on_site', 'Dhaka', 'BD')
      `,
    );
    const own = await asRuntime(WORKSPACE_1, (tx) => tx`select slug from app.job_postings`);
    const other = await asRuntime(WORKSPACE_2, (tx) => tx`select slug from app.job_postings`);
    expect(own.map((row) => row['slug'])).toEqual(['cold-caller']);
    expect(other).toHaveLength(0);

    const crossInsert = await asRuntime(
      WORKSPACE_2,
      (tx) => tx`
        insert into app.job_postings (workspace_id, slug, title, employment_type, work_mode, locality, country)
        values (${WORKSPACE_1}, 'sneaky', 'Sneaky', 'full_time', 'on_site', 'Dhaka', 'BD')
      `,
    ).catch((error: { code?: string }) => error.code);
    expect(crossInsert).toBe(INSUFFICIENT_PRIVILEGE);
  });
});
