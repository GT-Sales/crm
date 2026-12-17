import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { getDisposableTestDatabaseUrl, TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

import { DatabaseBrandingStore } from '../src/branding/store.js';
import { DatabaseStaffStore } from '../src/staff/store.js';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

// Distinct id range for the branding store tests.
const SITE = '1d000000-0000-4000-8000-000000005801';
const PLAIN_SITE = '1d000000-0000-4000-8000-000000005802';
const ACTOR = '2d000000-0000-4000-8000-000000005801';
const REQUEST = '3d000000-0000-4000-8000-000000005801';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

const write = { workspaceId: SITE, actorId: ACTOR, requestId: REQUEST };

databaseTest('branding store', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let store: DatabaseBrandingStore;

  const audits = () =>
    admin<{ action: string; entity: string; before: unknown; after: unknown }[]>`
      select action, entity, before, after from app.audit_events
      where workspace_id = ${SITE} and action = 'workspace.branding_updated'
      order by created_at, id
    `;

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    await admin`delete from app.audit_events where workspace_id in (${SITE}, ${PLAIN_SITE})`;
    // Deleting a site removes its branding and memberships.
    await admin`delete from app.workspaces where id in (${SITE}, ${PLAIN_SITE})`;
    await admin`
      insert into app.workspaces (id, slug, name)
      values (${SITE}, 'branding-5801', 'Branding Site'), (${PLAIN_SITE}, 'branding-5802', 'Plain Site')
    `;
    await admin`
      insert into app.memberships (workspace_id, user_id, membership_type, status)
      values (${SITE}, ${ACTOR}, 'staff', 'active'), (${PLAIN_SITE}, ${ACTOR}, 'staff', 'active')
    `;
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      ssl: false,
      maxConnections: 2,
    });
    store = new DatabaseBrandingStore(database);
  });

  afterAll(async () => {
    if (admin) {
      await admin`delete from app.audit_events where workspace_id in (${SITE}, ${PLAIN_SITE})`;
      await admin`delete from app.workspaces where id in (${SITE}, ${PLAIN_SITE})`;
      await admin.end();
    }
    await database?.close();
  });

  it('saves the branding and audits the names of what changed, never the values', async () => {
    expect(await store.save(write, { accentColor: '#0f766e', logo: PNG })).toEqual({
      accentColor: '#0f766e',
      logo: PNG,
    });
    expect(await store.save(write, { accentColor: '#e11d48', logo: PNG })).toEqual({
      accentColor: '#e11d48',
      logo: PNG,
    });
    expect(await audits()).toEqual([
      {
        action: 'workspace.branding_updated',
        entity: 'workspace_branding',
        before: null,
        after: { fields: ['accentColor', 'logo'] },
      },
      {
        action: 'workspace.branding_updated',
        entity: 'workspace_branding',
        before: null,
        after: { fields: ['accentColor'] },
      },
    ]);
  });

  it("lists each of the actor's sites with its branding, or none", async () => {
    await store.save(write, { accentColor: '#7c3aed', logo: null });
    const workspaces = await new DatabaseStaffStore(database).bootstrapStaff({
      actorId: ACTOR,
      verifiedEmail: 'branding-5801@example.test',
      requestId: REQUEST,
    });
    const bySlug = new Map(workspaces.map((site) => [site.slug, site.branding]));
    expect(bySlug.get('branding-5801')).toEqual({ accentColor: '#7c3aed', logo: null });
    expect(bySlug.get('branding-5802')).toBeNull();
  });
});
