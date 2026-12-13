import { randomUUID } from 'node:crypto';

import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';

import { DatabaseStaffStore } from '../src/staff/store.js';
import { disposableTestDatabaseUrl } from './support/flows.js';
import { TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

/**
 * Migration 0055: the /join page asks whether an address has a claimable
 * invitation before a one-time code is sent, and the invitation email asks
 * whether the address already signs in. Both run as app_runtime with no
 * tenant context.
 */

const migrationUrl = disposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const SITE = '18000000-0000-4000-8000-000000008701';
const OWNER = '28000000-0000-4000-8000-000000008701';

databaseTest('staff invitation lookup', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let store: DatabaseStaffStore;

  const invite = (email: string) =>
    store.inviteStaff({
      actorId: OWNER,
      workspaceId: SITE,
      normalizedEmail: email,
      roleNames: ['viewer'],
      requestId: randomUUID(),
    });

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    await admin`delete from app.workspaces where id = ${SITE}`;
    await admin`insert into app.workspaces (id, slug, name) values (${SITE}, 'lookup-8701', 'Lookup')`;
    await admin`insert into app.roles (workspace_id, name) values (${SITE}, 'viewer')`;
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      ssl: false,
      maxConnections: 2,
    });
    store = new DatabaseStaffStore(database);
  });

  afterAll(async () => {
    if (admin) await admin`delete from app.workspaces where id = ${SITE}`;
    await database?.close();
    await admin?.end();
  });

  it('finds a live pending invitation whatever the case and spaces', async () => {
    await invite('ana.lookup@example.test');
    expect(await database.hasPendingStaffInvitation('  ANA.Lookup@example.test ')).toBe(true);
  });

  it('ignores an invitation older than 14 days', async () => {
    const id = await invite('old.lookup@example.test');
    await admin`update app.memberships set created_at = now() - interval '15 days' where id = ${id}`;
    expect(await database.hasPendingStaffInvitation('old.lookup@example.test')).toBe(false);
  });

  it('ignores a revoked invitation', async () => {
    const id = await invite('gone.lookup@example.test');
    await admin`update app.memberships set status = 'revoked', revoked_at = now() where id = ${id}`;
    expect(await database.hasPendingStaffInvitation('gone.lookup@example.test')).toBe(false);
  });

  it('answers false for an address nobody invited', async () => {
    expect(await database.hasPendingStaffInvitation('nobody.lookup@example.test')).toBe(false);
  });

  it('reports whether the address already signs in as staff', async () => {
    expect(await database.staffHasAccount('nobody.lookup@example.test')).toBe(false);
    const userId = randomUUID();
    await admin`
      insert into app.memberships (workspace_id, user_id, membership_type, status, notification_email)
      values (${SITE}, ${userId}, 'staff', 'active', 'member.lookup@example.test')
    `;
    expect(await database.staffHasAccount(' Member.Lookup@example.test')).toBe(true);
  });
});
