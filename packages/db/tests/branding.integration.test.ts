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

const SITE_A = '00000000-0000-4000-8000-000000005701';
const SITE_B = '00000000-0000-4000-8000-000000005702';
const MEMBER_OF_A = '00000000-0000-4000-8000-000000005711';
const REVOKED_IN_B = '00000000-0000-4000-8000-000000005712';

const PNG = 'data:image/png;base64,iVBORw0KGgo=';
const CHECK_VIOLATION = '23514';

databaseTest('site branding (migrations 0057 and 0058)', () => {
  let admin: ReturnType<typeof postgres>;
  let runtimeSql: ReturnType<typeof postgres>;

  function asRuntime<T>(
    workspaceId: string,
    actorId: string,
    body: (tx: postgres.TransactionSql) => Promise<T>,
  ) {
    return runtimeSql.begin(async (tx) => {
      await tx`
        select set_config('app.workspace_id', ${workspaceId}, true),
               set_config('app.actor_id', ${actorId}, true)
      `;
      return body(tx);
    });
  }

  async function cleanUp(): Promise<void> {
    await admin`delete from app.workspaces where id in (${SITE_A}, ${SITE_B})`;
  }

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await setTestRuntimePassword(admin);
    await cleanUp();
    await admin`
      insert into app.workspaces (id, slug, name)
      values (${SITE_A}, 'ci-branding-a', 'CI Branding A'), (${SITE_B}, 'ci-branding-b', 'CI Branding B')
    `;
    await admin`
      insert into app.memberships (workspace_id, user_id, membership_type, status)
      values (${SITE_A}, ${MEMBER_OF_A}, 'staff', 'active'),
             (${SITE_B}, ${REVOKED_IN_B}, 'staff', 'revoked')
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

  it('has row security forced, with a tenant and a backup read policy', async () => {
    const [table] = await admin<{ rowSecurity: boolean; forced: boolean }[]>`
      select c.relrowsecurity as "rowSecurity", c.relforcerowsecurity as forced
      from pg_class c where c.oid = 'app.workspace_branding'::regclass
    `;
    expect(table).toEqual({ rowSecurity: true, forced: true });
    const policies = await admin<{ policy: string }[]>`
      select policyname::text as policy from pg_policies
      where schemaname = 'app' and tablename = 'workspace_branding' order by policyname
    `;
    expect(policies.map((row) => row.policy)).toEqual([
      'workspace_branding_backup_reader_read',
      'workspace_branding_tenant_policy',
    ]);
  });

  it("lets the runtime save a site's branding and hides it from another site", async () => {
    await asRuntime(
      SITE_A,
      MEMBER_OF_A,
      (tx) => tx`
        insert into app.workspace_branding (workspace_id, accent_color, logo_data, updated_by)
        values (${SITE_A}, '#0f766e', ${PNG}, ${MEMBER_OF_A})
        on conflict (workspace_id) do update set accent_color = excluded.accent_color
      `,
    );
    const seenFromB = await asRuntime(
      SITE_B,
      MEMBER_OF_A,
      (tx) => tx`select workspace_id from app.workspace_branding`,
    );
    expect(seenFromB).toHaveLength(0);
    const seenFromA = await asRuntime(
      SITE_A,
      MEMBER_OF_A,
      (tx) => tx`select accent_color as "accentColor" from app.workspace_branding`,
    );
    expect(seenFromA).toEqual([{ accentColor: '#0f766e' }]);
  });

  it("lists branding only for the actor's active staff memberships", async () => {
    await admin`
      insert into app.workspace_branding (workspace_id, accent_color, updated_by)
      values (${SITE_B}, '#e11d48', ${REVOKED_IN_B})
      on conflict (workspace_id) do update set accent_color = excluded.accent_color
    `;
    // No site context at all: the function reads by actor only, as the
    // workspace list does at sign-in.
    const listFor = (actorId: string) =>
      runtimeSql.begin(async (tx) => {
        await tx`select set_config('app.actor_id', ${actorId}, true)`;
        return tx<{ workspaceId: string; accentColor: string | null; logoData: string | null }[]>`
          select workspace_id as "workspaceId", accent_color as "accentColor", logo_data as "logoData"
          from app.list_staff_workspace_branding()
        `;
      });
    expect(await listFor(MEMBER_OF_A)).toEqual([
      { workspaceId: SITE_A, accentColor: '#0f766e', logoData: PNG },
    ]);
    expect(await listFor(REVOKED_IN_B)).toEqual([]);
  });

  it('refuses a colour that is not lower-case hex and a logo that is not a small raster data URL', async () => {
    const attempt = (accent: string | null, logo: string | null) =>
      admin`
        insert into app.workspace_branding (workspace_id, accent_color, logo_data, updated_by)
        values (${SITE_B}, ${accent}, ${logo}, ${REVOKED_IN_B})
        on conflict (workspace_id) do update
          set accent_color = excluded.accent_color, logo_data = excluded.logo_data
      `;
    await expect(attempt('#AABBCC', null)).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(attempt('red', null)).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(attempt(null, 'data:image/svg+xml;base64,PHN2Zz4=')).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    await expect(attempt(null, 'https://example.com/logo.png')).rejects.toMatchObject({
      code: CHECK_VIOLATION,
    });
    const tooLong = `data:image/png;base64,${'A'.repeat(100_001 - 'data:image/png;base64,'.length)}`;
    await expect(attempt(null, tooLong)).rejects.toMatchObject({ code: CHECK_VIOLATION });
    await expect(attempt(null, null)).resolves.toBeDefined();
  });
});
