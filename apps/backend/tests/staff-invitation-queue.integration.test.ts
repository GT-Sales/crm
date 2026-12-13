import { randomUUID } from 'node:crypto';

import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { STAFF_INVITATION_JOB_TYPE } from '@gt-sales/contracts';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';

import { DatabaseOutboxStore } from '../src/jobs/store.js';
import { DatabaseStaffStore } from '../src/staff/store.js';
import { disposableTestDatabaseUrl } from './support/flows.js';

/**
 * An invitation queues its email in the same transaction; a resend queues
 * another without moving the expiry; the address is gone once the job ends.
 */

const migrationUrl = disposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const SITE = '18000000-0000-4000-8000-000000008901';
const OWNER = '28000000-0000-4000-8000-000000008901';
const RUNNER = '28000000-0000-4000-8000-000000008999';

interface JobRow {
  id: string;
  status: string;
  payload: Record<string, unknown>;
}

databaseTest('staff invitation email queue', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let store: DatabaseStaffStore;

  const invite = (email: string) =>
    store.inviteStaff({
      actorId: OWNER,
      workspaceId: SITE,
      normalizedEmail: email,
      roleNames: ['leads'],
      requestId: randomUUID(),
    });
  const jobsFor = (membershipId: string) =>
    admin<JobRow[]>`
      select id, status, payload from app.outbox_jobs
      where workspace_id = ${SITE} and job_type = ${STAFF_INVITATION_JOB_TYPE}
        and payload->>'membershipId' = ${membershipId}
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
    await admin`delete from app.workspaces where id = ${SITE}`;
    await admin`insert into app.workspaces (id, slug, name) values (${SITE}, 'queue-8901', 'Get Canada Sim')`;
    await admin`insert into app.roles (workspace_id, name) values (${SITE}, 'leads'), (${SITE}, 'owner')`;
    await admin`
      insert into app.memberships (workspace_id, user_id, membership_type, status, display_name)
      values (${SITE}, ${OWNER}, 'staff', 'active', 'Takib')
    `;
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

  it('queues one invitation email with the invite', async () => {
    const membershipId = await invite('ana.queue@example.test');
    const jobs = await jobsFor(membershipId);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.payload).toMatchObject({
      payloadVersion: 1,
      membershipId,
      toAddress: 'ana.queue@example.test',
      siteName: 'Get Canada Sim',
      roles: ['leads'],
      inviterName: 'Takib',
      hasAccount: false,
    });
  });

  it('invites to the Hiring role on a site set up before the role existed', async () => {
    // The site's role rows (beforeAll) predate Hiring: the invite creates it.
    const membershipId = await store.inviteStaff({
      actorId: OWNER,
      workspaceId: SITE,
      normalizedEmail: 'hiring.queue@example.test',
      roleNames: ['hiring'],
      requestId: randomUUID(),
    });
    const [row] = await admin<{ roles: string[] }[]>`
      select array_agg(r.name::text) as roles
      from app.membership_roles mr
      join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
      where mr.membership_id = ${membershipId}
    `;
    expect(row?.roles).toEqual(['hiring']);
    const [count] = await admin<{ n: number }[]>`
      select count(*)::int as n from app.roles where workspace_id = ${SITE} and name = 'hiring'
    `;
    expect(count?.n).toBe(1);
  });

  it("changes an active member's roles, audited, but never the owner's own", async () => {
    const MEMBER_USER = '28000000-0000-4000-8000-000000008902';
    await admin`delete from app.memberships where workspace_id = ${SITE} and user_id = ${MEMBER_USER}`;
    const [member] = await admin<{ id: string }[]>`
      insert into app.memberships (workspace_id, user_id, membership_type, status)
      values (${SITE}, ${MEMBER_USER}, 'staff', 'active')
      returning id
    `;
    if (!member) throw new Error('member insert failed');
    await admin`
      insert into app.membership_roles (workspace_id, membership_id, role_id)
      select ${SITE}, ${member.id}, id from app.roles where workspace_id = ${SITE} and name = 'leads'
    `;
    const [ownerRow] = await admin<{ id: string }[]>`
      select id from app.memberships where workspace_id = ${SITE} and user_id = ${OWNER}
    `;
    await admin`
      insert into app.membership_roles (workspace_id, membership_id, role_id)
      select ${SITE}, ${ownerRow?.id ?? ''}, id from app.roles where workspace_id = ${SITE} and name = 'owner'
      on conflict do nothing
    `;
    const change = (membershipId: string, roleNames: ('leads' | 'hiring' | 'viewer')[]) =>
      store.setMemberRoles({
        actorId: OWNER,
        workspaceId: SITE,
        membershipId,
        roleNames,
        requestId: randomUUID(),
      });

    expect(await change(member.id, ['leads', 'hiring'])).toBe('updated');
    const rolesOf = async (membershipId: string) =>
      (
        await admin<{ name: string }[]>`
          select r.name::text as name from app.membership_roles mr
          join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
          where mr.membership_id = ${membershipId} order by r.name
        `
      ).map((row) => row.name);
    expect(await rolesOf(member.id)).toEqual(['leads', 'hiring']);

    expect(await change(member.id, ['viewer'])).toBe('updated');
    expect(await rolesOf(member.id)).toEqual(['viewer']);
    const [audit] = await admin<{ before: unknown; after: unknown }[]>`
      select before, after from app.audit_events
      where workspace_id = ${SITE} and action = 'membership.roles_changed' and entity_id = ${member.id}
      order by created_at desc limit 1
    `;
    expect(audit).toEqual({ before: { roles: ['leads', 'hiring'] }, after: { roles: ['viewer'] } });

    expect(await change(ownerRow?.id ?? '', ['viewer'])).toBe('self');
    expect(await change(randomUUID(), ['viewer'])).toBe('not_found');
  });

  it('lists the pending invitation with its expiry 14 days on', async () => {
    const membershipId = await invite('list.queue@example.test');
    const invitations = await store.listInvitations({ actorId: OWNER, workspaceId: SITE });
    const row = invitations.find((entry) => entry.membershipId === membershipId);
    expect(row).toMatchObject({ email: 'list.queue@example.test', roles: ['leads'] });
    if (!row) throw new Error('missing invitation');
    expect(new Date(row.expiresAt).getTime() - new Date(row.invitedAt).getTime()).toBe(
      14 * 24 * 60 * 60 * 1000,
    );
  });

  it('queues a fresh email on each resend without moving the expiry', async () => {
    const membershipId = await invite('again.queue@example.test');
    const resend = () =>
      store.resendInvitation({
        actorId: OWNER,
        workspaceId: SITE,
        membershipId,
        requestId: randomUUID(),
      });
    expect(await resend()).toBe('queued');
    expect(await resend()).toBe('queued');
    const jobs = await jobsFor(membershipId);
    expect(jobs).toHaveLength(3);
    expect(new Set(jobs.map((job) => job.payload['expiresAt'])).size).toBe(1);
  });

  it('refuses a resend for a revoked or expired invitation', async () => {
    const revoked = await invite('revoked.queue@example.test');
    await admin`update app.memberships set status = 'revoked', revoked_at = now() where id = ${revoked}`;
    const expired = await invite('expired.queue@example.test');
    await admin`update app.memberships set created_at = now() - interval '15 days' where id = ${expired}`;
    for (const membershipId of [revoked, expired]) {
      expect(
        await store.resendInvitation({
          actorId: OWNER,
          workspaceId: SITE,
          membershipId,
          requestId: randomUUID(),
        }),
      ).toBe('not_found');
    }
  });

  it('drops the address when the job ends', async () => {
    const membershipId = await invite('ended.queue@example.test');
    await admin`
      update app.outbox_jobs set available_at = now() - interval '1 minute'
      where workspace_id = ${SITE}
    `;
    const outbox = new DatabaseOutboxStore(database);
    const leaseOwnerId = randomUUID();
    const now = new Date();
    const claimed = await outbox.claim({
      workspaceId: SITE,
      actorId: RUNNER,
      leaseOwnerId,
      limit: 50,
      now,
      leaseExpiresAt: new Date(now.getTime() + 60_000),
      maxAttempts: 8,
    });
    const mine = claimed.find(
      (job) =>
        z.object({ membershipId: z.string() }).safeParse(job.payload).data?.membershipId ===
        membershipId,
    );
    if (!mine) throw new Error('invitation job not claimed');
    expect(
      await outbox.recordOutcome({
        workspaceId: SITE,
        actorId: RUNNER,
        jobId: mine.id,
        leaseOwnerId,
        outcome: { status: 'completed', providerId: 'fake' },
        now: new Date(),
      }),
    ).toBe('recorded');
    const [ended] = await jobsFor(membershipId);
    expect(ended?.status).toBe('completed');
    expect(ended?.payload).not.toHaveProperty('toAddress');
    expect(ended?.payload).toMatchObject({ membershipId, siteName: 'Get Canada Sim' });
  });
});
