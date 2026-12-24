import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import {
  getDisposableTestDatabaseUrl,
  setTestRuntimePassword,
  TEST_RUNTIME_PASSWORD,
} from '@gt-sales/db/test-helpers';
import postgres from 'postgres';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  CENTRAL_ACTIVITY_PAGE,
  listStaffPhotosResponseSchema,
  STAFF_PHOTO_MAX_CHARS,
  STAFF_SIGNED_IN,
  staffWorkspacesResponseSchema,
  centralActivityResponseSchema,
  centralOverviewResponseSchema,
  centralPeopleResponseSchema,
  centralSalesResponseSchema,
} from '@gt-sales/contracts';
import { DatabaseAiModelSettingsStore } from '../src/ai/model-settings-store.js';
import { DatabaseAnalyticsStore } from '../src/analytics/store.js';
import { createApp } from '../src/app.js';
import { createCentralAuthorize } from '../src/central-admin/authorization.js';
import { DatabaseCentralAdminStore } from '../src/central-admin/store.js';
import { DatabaseLeadStore } from '../src/leads/store.js';
import { DatabaseStaffProfileStore } from '../src/staff/profile-store.js';
import { DatabaseStaffStore } from '../src/staff/store.js';
import { DatabaseWebsiteCredentialStore } from '../src/website/store.js';

const migrationUrl = getDisposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

databaseTest('central admin authorization with the runtime database role', () => {
  const ownerSite = randomUUID();
  const viewerSite = randomUUID();
  const foreignSite = randomUUID();
  const operator = randomUUID();
  const staffViewer = randomUUID();
  const provisioner = randomUUID();
  const actorIds = [operator, staffViewer, provisioner];
  const siteIds = [ownerSite, viewerSite, foreignSite];

  let admin: ReturnType<typeof postgres>;
  let runtime: ReturnType<typeof postgres>;
  let db: DatabaseClient;
  let grants: DatabaseCentralAdminStore;
  let staff: DatabaseStaffStore;
  let server: Server;
  let baseUrl: string;
  let afterAllow: (() => Promise<void>) | undefined;
  let failAt: 'lookup' | 'audit' | undefined;

  function request(path: string, token?: string) {
    return fetch(`${baseUrl}/api/v1/staff${path}`, {
      headers: {
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        'x-actor-id': operator,
        'x-request-id': 'client-supplied-id',
      },
    });
  }

  function setGrant(grant: boolean, requestId = randomUUID()) {
    return admin<{ changed: boolean }[]>`
      select app.set_central_admin_grant(${operator}, ${provisioner}, ${requestId}, ${grant}) as changed
    `;
  }

  function audit(requestId: string) {
    return admin`
      select actor_id, action, outcome, workspace_id, subject_actor_id
      from app.central_admin_audit_events where request_id = ${requestId}
    `;
  }

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false });
    await setTestRuntimePassword(admin);
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    runtime = postgres(runtimeUrl.toString(), { max: 1, prepare: false, ssl: false });
    db = createDatabaseClient({ connectionString: runtimeUrl.toString(), ssl: false });
    staff = new DatabaseStaffStore(db);
    grants = new DatabaseCentralAdminStore(db.withActorTx);

    for (const workspaceId of siteIds) {
      await admin`
        insert into app.workspaces (id, slug, name)
        values (${workspaceId}, ${`central-${workspaceId}`}, 'Central integration fixture')
      `;
    }
    await admin`
      insert into app.roles (workspace_id, name)
      values (${ownerSite}, 'owner'), (${viewerSite}, 'viewer'), (${foreignSite}, 'viewer')
    `;
    await admin`
      insert into app.memberships (workspace_id, user_id, membership_type, status, accepted_at)
      values
        (${ownerSite}, ${operator}, 'staff', 'active', now()),
        (${viewerSite}, ${operator}, 'staff', 'active', now()),
        (${foreignSite}, ${staffViewer}, 'staff', 'active', now())
    `;
    await admin`
      insert into app.membership_roles (workspace_id, membership_id, role_id)
      select m.workspace_id, m.id, r.id
      from app.memberships m join app.roles r on r.workspace_id = m.workspace_id
      where m.user_id in ${admin(actorIds)} and m.workspace_id in ${admin(siteIds)}
    `;

    // Replace only the external session verifier. The request headers and
    // query string play no part in grant lookup or the audit actor.
    server = createApp({
      staff: {
        sessionVerifier: {
          verify: async (token) => {
            // `operator:<uuid>` is the operator signed in with that Auth session.
            const [name, sessionId] = token.split(':');
            const actorId = name === 'operator' ? operator : name === 'viewer' ? staffViewer : null;
            return actorId
              ? {
                  actorId,
                  verifiedEmail: 'shared-fixture@example.test',
                  ...(sessionId ? { sessionId } : {}),
                }
              : undefined;
          },
        },
        store: staff,
        profileStore: new DatabaseStaffProfileStore(db.withActorTx),
        centralAdminStore: {
          confirmReport: (...args) => grants.confirmReport(...args),
          listSites: (actorId) => grants.listSites(actorId),
          loadGrant: async (actorId) => {
            if (failAt === 'lookup') throw new Error('fixture grant lookup failure');
            return grants.loadGrant(actorId);
          },
          recordDecision: async (event) => {
            if (failAt === 'audit') throw new Error('fixture audit writer failure');
            const decision = await grants.recordDecision(event);
            if (decision === 'allowed' && event.action === 'export.bulk') await afterAllow?.();
            return decision;
          },
        },
        credentialStore: new DatabaseWebsiteCredentialStore(db),
        leadStore: new DatabaseLeadStore(db),
      },
    }).listen(0, '127.0.0.1');
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('expected TCP test server');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (db) await db.close();
    if (runtime) await runtime.end();
    if (admin) {
      try {
        await admin`delete from app.central_admin_audit_events where actor_id in ${admin(actorIds)}`;
        await admin`delete from app.central_admin_grants where actor_id = ${operator}`;
        await admin`delete from app.staff_sign_ins where actor_id in ${admin(actorIds)}`;
        await admin`delete from app.staff_photos where actor_id in ${admin(actorIds)}`;
        await admin`delete from app.workspaces where id in ${admin(siteIds)}`;
      } finally {
        await admin.end();
      }
    }
  });

  test('requires a verified session and an explicit live grant, independently of site access', async () => {
    const path = '/central/session';
    expect((await request(path)).status).toBe(401);
    expect((await request(path, 'invalid')).status).toBe(401);
    for (const [token, actorId] of [
      ['operator', operator],
      ['viewer', staffViewer],
    ] as const) {
      const denied = await request(`${path}?actorId=${operator}&centralAccess=true`, token);
      expect(denied.status).toBe(403);
      const { error } = await denied.json();
      expect(error.code).toBe('permission_denied');
      expect(error.requestId).toBe(denied.headers.get('x-request-id'));
      expect(await audit(error.requestId)).toEqual([
        {
          actor_id: actorId,
          action: 'central.session',
          outcome: 'grant_missing',
          workspace_id: null,
          subject_actor_id: null,
        },
      ]);
    }

    const provisionRequest = randomUUID();
    expect(await setGrant(true, provisionRequest)).toEqual([{ changed: true }]);
    expect(await setGrant(true, provisionRequest)).toEqual([{ changed: false }]);
    expect(await audit(provisionRequest)).toEqual([
      {
        actor_id: provisioner,
        action: 'grant.provision',
        outcome: 'applied',
        workspace_id: null,
        subject_actor_id: operator,
      },
    ]);
    const allowed = await request(path, 'operator');
    expect(allowed.status).toBe(200);
    expect(allowed.headers.get('cache-control')).toContain('no-store');
    const body = await allowed.json();
    expect(body).toEqual({
      capabilities: { centralAccess: true },
      requestId: allowed.headers.get('x-request-id'),
    });
    expect(await audit(body.requestId)).toMatchObject([
      { actor_id: operator, outcome: 'allowed', workspace_id: null },
    ]);
    expect((await request(`${path}?actorId=${operator}`, 'viewer')).status).toBe(403);

    const revokeRequest = randomUUID();
    expect(await setGrant(false, revokeRequest)).toEqual([{ changed: true }]);
    expect(await setGrant(false, revokeRequest)).toEqual([{ changed: false }]);
    expect(await audit(revokeRequest)).toMatchObject([
      {
        actor_id: provisioner,
        action: 'grant.revoke',
        outcome: 'applied',
        subject_actor_id: operator,
      },
    ]);
    const revoked = await request(path, 'operator');
    expect(revoked.status).toBe(403);
    expect(await audit((await revoked.json()).error.requestId)).toMatchObject([
      { actor_id: operator, outcome: 'grant_revoked', workspace_id: null },
    ]);
    expect((await request(`/workspaces/${ownerSite}/access`, 'operator')).status).toBe(200);
  });

  test('limits the directory and model settings to centrally granted site owners', async () => {
    for (const suffix of ['members', 'ai/model-settings']) {
      const path = (id: string) => '/central/workspaces/' + id + '/' + suffix;
      expect((await request(path(ownerSite), 'operator')).status).toBe(403);
      await setGrant(true);
      try {
        for (const id of [foreignSite, viewerSite])
          expect((await request(path(id), 'operator')).status).toBe(403);
        const result = await request(path(ownerSite), 'operator');
        expect(result.status).toBe(200);
        if (suffix === 'members') {
          const body = await result.json();
          expect(body.members).toContainEqual(
            expect.objectContaining({ actorId: operator, isSelf: true }),
          );
          expect(JSON.stringify(body)).not.toContain('@');
        }
      } finally {
        await setGrant(false);
      }
    }
  });
  test('rechecks central model writes inside the site transaction and audits only successful updates', async () => {
    const store = new DatabaseAiModelSettingsStore(db);
    const save = (workspaceId: string, id: string) =>
      store.save(
        { workspaceId, actorId: operator, requestId: randomUUID(), central: true },
        { allowedModels: [{ id, label: 'Synthetic' }], defaultModel: id },
      );
    await setGrant(true);
    try {
      expect(await save(viewerSite, 'test/denied')).toEqual({ status: 'forbidden' });
      expect(await save(ownerSite, 'test/initial')).toMatchObject({ status: 'saved' });
      await setGrant(false);
      expect(await save(ownerSite, 'test/revoked')).toEqual({ status: 'forbidden' });
      expect(await store.get({ workspaceId: ownerSite, actorId: operator })).toMatchObject({
        defaultModel: 'test/initial',
      });
      expect(
        await admin`select id from app.audit_events where workspace_id=${ownerSite} and action='ai.models_updated'`,
      ).toHaveLength(1);
    } finally {
      await setGrant(false);
      await admin`delete from app.ai_model_settings where workspace_id in ${admin(siteIds)}`;
      await admin`delete from app.audit_events where workspace_id=${ownerSite} and action='ai.models_updated'`;
    }
  });

  test('returns only active assigned sites without changing tenant data', async () => {
    expect((await request('/central/sites', 'operator')).status).toBe(403);
    await setGrant(true);
    try {
      const notifications = () =>
        admin`select notification_email from app.memberships where user_id=${operator} order by id`;
      const prior = await notifications();
      const response = await request('/central/sites?workspaceId=' + foreignSite, 'operator');
      expect(response.status).toBe(200);
      const { workspaces, requestId } = await response.json();
      expect(workspaces).toHaveLength(2);
      expect(workspaces).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: ownerSite, roles: ['owner'] }),
          expect.objectContaining({ id: viewerSite, roles: ['viewer'] }),
        ]),
      );
      expect(await audit(requestId)).toMatchObject([
        { action: 'central.sites', outcome: 'allowed' },
      ]);
      expect((await request('/central/sites', 'viewer')).status).toBe(403);
      expect(await notifications()).toEqual(prior);
    } finally {
      await setGrant(false);
    }
  });

  test('counts each assigned site for the overview and hides what the site role does not allow', async () => {
    const denied = await request('/central/overview', 'operator');
    expect(denied.status).toBe(403);
    expect(await audit((await denied.json()).error.requestId)).toMatchObject([
      { action: 'central.overview', outcome: 'grant_revoked', workspace_id: null },
    ]);
    await setGrant(true);
    try {
      await admin`
        insert into app.memberships
          (workspace_id, invited_email, membership_type, status, created_at)
        values
          (${ownerSite}, 'waiting@example.test', 'staff', 'pending', now()),
          (${ownerSite}, 'late@example.test', 'staff', 'pending', now() - interval '20 days'),
          (${viewerSite}, 'waiting@example.test', 'staff', 'pending', now())
      `;
      await admin`
        insert into app.plans (workspace_id, lead_type, name, price_minor, active, created_by, updated_by)
        values (${ownerSite}, 'sim_order', 'Free', 0, true, ${operator}, ${operator}),
          (${ownerSite}, 'sim_order', 'Retired', 0, false, ${operator}, ${operator}),
          (${ownerSite}, 'sim_order', 'Priced', 1000, true, ${operator}, ${operator})
      `;
      await admin`
        insert into app.outbox_jobs
          (workspace_id, job_type, dedupe_key, payload_version, payload, status, last_error_code)
        values (${ownerSite}, 'fixture', 'open', 1, '{}', 'failed', 'provider_rejected'),
          (${ownerSite}, 'fixture', 'settled', 1, '{}', 'failed', 'staff_confirmed_not_delivered'),
          (${ownerSite}, 'fixture', 'done', 1, '{}', 'completed', null)
      `;
      const response = await request('/central/overview', 'operator');
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).not.toContain('@');
      const { sites, days } = centralOverviewResponseSchema.parse(JSON.parse(text));
      expect(days).toBe(30);
      expect(sites).toHaveLength(2);
      expect(sites).toEqual(
        expect.arrayContaining([
          {
            workspaceId: ownerSite,
            leads: 0,
            staff: 1,
            pendingInvites: 1,
            expiredInvites: 1,
            jobProblems: 1,
            unpricedPlans: 1,
            ownModels: false,
          },
          {
            workspaceId: viewerSite,
            leads: 0,
            staff: 1,
            pendingInvites: null,
            expiredInvites: null,
            jobProblems: 0,
            unpricedPlans: 0,
            ownModels: null,
          },
        ]),
      );
    } finally {
      await setGrant(false);
      await admin`delete from app.outbox_jobs where workspace_id = ${ownerSite} and job_type = 'fixture'`;
      await admin`delete from app.plans where workspace_id = ${ownerSite}`;
      await admin`delete from app.memberships where workspace_id in ${admin(siteIds)} and status = 'pending'`;
    }
  });

  test('lists people and invitations only where the caller may invite staff', async () => {
    const denied = await request('/central/people', 'operator');
    expect(denied.status).toBe(403);
    expect(await audit((await denied.json()).error.requestId)).toMatchObject([
      { action: 'central.people', outcome: 'grant_revoked', workspace_id: null },
    ]);
    await setGrant(true);
    try {
      await admin`
        insert into app.memberships
          (workspace_id, invited_email, membership_type, status, created_at)
        values
          (${ownerSite}, 'waiting@example.test', 'staff', 'pending', now()),
          (${ownerSite}, 'late@example.test', 'staff', 'pending', now() - interval '20 days'),
          (${viewerSite}, 'hidden@example.test', 'staff', 'pending', now())
      `;
      await admin`
        update app.memberships set notification_email = 'private@example.test'
        where workspace_id = ${ownerSite} and user_id = ${operator}
      `;
      const response = await request('/central/people', 'operator');
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).not.toContain('private@example.test');
      expect(text).not.toContain('hidden@example.test');
      const { sites } = centralPeopleResponseSchema.parse(JSON.parse(text));
      expect(sites).toHaveLength(1);
      expect(sites[0]).toMatchObject({
        workspaceId: ownerSite,
        members: [{ actorId: operator, roles: ['owner'], isSelf: true }],
        invitations: [
          { email: 'late@example.test', roles: [], expired: true },
          { email: 'waiting@example.test', roles: [], expired: false },
        ],
      });
    } finally {
      await setGrant(false);
      await admin`
        update app.memberships set notification_email = null
        where workspace_id = ${ownerSite} and user_id = ${operator}
      `;
      await admin`delete from app.memberships where workspace_id in ${admin(siteIds)} and status = 'pending'`;
    }
  });

  test('lists the audit log of owned sites a page at a time, without recorded values', async () => {
    const denied = await request('/central/activity', 'operator');
    expect(denied.status).toBe(403);
    await setGrant(true);
    const entity = randomUUID();
    const lead = randomUUID();
    const read = async (query: string) => {
      const response = await request(`/central/activity?${query}`, 'operator');
      expect(response.status).toBe(200);
      const text = await response.text();
      expect(text).not.toContain('secret@example.test');
      return centralActivityResponseSchema.parse(JSON.parse(text));
    };
    const add = (
      site: string,
      actor: string,
      action: string,
      on: string,
      id: string,
      ago: number,
    ) =>
      admin`
        insert into app.audit_events
          (workspace_id, actor_id, actor_label, action, entity, entity_id, after, request_id, created_at)
        values (${site}, ${actor}, 'test', ${action}, ${on}, ${id},
          ${admin.json({ email: 'secret@example.test' })}, ${randomUUID()},
          timestamptz '2030-01-01' - ${ago} * interval '1 minute')
      `;
    try {
      await add(ownerSite, operator, 'lead.updated', 'lead', lead, 1);
      await add(ownerSite, randomUUID(), 'lead.created', 'lead', lead, 0);
      await add(viewerSite, operator, 'plan.updated', 'plan', entity, 0);
      await add(foreignSite, operator, 'plan.updated', 'plan', entity, 0);
      // The same instant throughout, so only the id orders them.
      for (let i = 0; i < CENTRAL_ACTIVITY_PAGE + 5; i += 1)
        await add(ownerSite, operator, 'plan.updated', 'plan', entity, 5);

      const first = await read('');
      expect(first.entries).toHaveLength(CENTRAL_ACTIVITY_PAGE);
      expect(first.entries.every((entry) => entry.workspaceId === ownerSite)).toBe(true);
      expect(first.entries[0]).toMatchObject({
        action: 'plan.updated',
        leadId: null,
        switchedOn: null,
      });
      const second = await read(`cursor=${first.nextCursor ?? ''}`);
      const ids = [...first.entries, ...second.entries]
        .filter((entry) => entry.at === '2029-12-31T23:55:00.000Z')
        .map((entry) => entry.id);
      expect(new Set(ids).size).toBe(CENTRAL_ACTIVITY_PAGE + 5);
      expect(ids).toHaveLength(CENTRAL_ACTIVITY_PAGE + 5);

      // What the website did is left out; what a member did links to the lead.
      const records = await read('kind=records');
      expect(records.entries.filter((entry) => entry.leadId === lead)).toMatchObject([
        { action: 'lead.updated' },
      ]);
      expect((await read(`workspaceId=${viewerSite}`)).entries).toEqual([]);
      expect((await read(`workspaceId=${foreignSite}`)).entries).toEqual([]);
      for (const bad of ['kind=other', 'cursor=1', "cursor=1_' or true", 'extra=1'])
        expect((await request(`/central/activity?${bad}`, 'operator')).status).toBe(400);
    } finally {
      await setGrant(false);
      await admin`delete from app.audit_events where actor_label = 'test' and workspace_id in ${admin(siteIds)}`;
    }
  });

  test('keeps a name and photo for every site, shown only to colleagues', async () => {
    const photo = `data:image/jpeg;base64,${'A'.repeat(8)}`;
    const patch = (body: unknown, token = 'operator') =>
      fetch(`${baseUrl}/api/v1/staff/profile`, {
        method: 'PATCH',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const profile = async () =>
      staffWorkspacesResponseSchema.parse(await (await request('/workspaces', 'operator')).json())
        .profile;
    const photos = async (token: string) =>
      listStaffPhotosResponseSchema.parse(await (await request('/photos', token)).json()).photos;

    expect(await profile()).toEqual({ displayName: null, hasPhoto: false });
    for (const body of [
      {},
      { photo: 'https://example.test/a.png' },
      { photo: `data:image/svg+xml;base64,AAAA` },
      { photo: `data:image/png;base64,${'A'.repeat(STAFF_PHOTO_MAX_CHARS)}` },
    ])
      expect((await patch(body)).status).toBe(400);
    try {
      expect((await patch({ displayName: 'Operator', photo })).status).toBe(200);
      expect(await profile()).toEqual({ displayName: 'Operator', hasPhoto: true });
      expect(await photos('operator')).toEqual([{ actorId: operator, photo, isSelf: true }]);
      // The other person shares no site with the operator.
      expect(await photos('viewer')).toEqual([]);
      const noted = await admin`
        select workspace_id, after from app.audit_events
        where actor_id = ${operator} and action = 'membership.photo_set'
      `;
      expect(noted.map((row) => row['workspace_id']).sort()).toEqual(
        [ownerSite, viewerSite].sort(),
      );
      expect(JSON.stringify(noted)).not.toContain('base64');

      // A site joined later has no name yet: the next sign-in fills it in.
      await admin`
        update app.memberships set display_name = null
        where user_id = ${operator} and workspace_id = ${viewerSite}
      `;
      expect(await profile()).toEqual({ displayName: 'Operator', hasPhoto: true });
      const names = await admin`
        select display_name from app.memberships where user_id = ${operator}
      `;
      expect(names.map((row) => row['display_name'])).toEqual(['Operator', 'Operator']);

      await expect(runtime`select * from app.staff_photos`).rejects.toThrow(/permission denied/);
      const outsider = await db.withActorTx(randomUUID(), async (tx) => [
        ...(await tx.execute(
          sql`select app.set_staff_photo(${photo}, ${randomUUID()}::uuid) as saved`,
        )),
      ]);
      expect(outsider).toEqual([{ saved: false }]);
    } finally {
      await admin`update app.memberships set display_name = null where user_id = ${operator}`;
    }
  });

  test('lists each sign-in once, beside what that person changed', async () => {
    const session = randomUUID();
    const signIns = () =>
      admin<{ id: string; actor_id: string }[]>`
        select id, actor_id from app.staff_sign_ins where session_id = ${session}
      `;
    for (let i = 0; i < 2; i += 1)
      expect((await request('/workspaces', `operator:${session}`)).status).toBe(200);
    await vi.waitFor(async () => expect(await signIns()).toHaveLength(1));
    const [mine] = await signIns();
    expect(mine?.actor_id).toBe(operator);

    // Recorded once however many processes see the session, and only for staff.
    const record = (actor: string, id: string) =>
      db.withActorTx(actor, (tx) =>
        tx.execute(sql`select app.record_staff_sign_in(${id}::uuid)`).then(() => undefined),
      );
    await record(operator, session);
    expect(await signIns()).toHaveLength(1);
    const outsider = randomUUID();
    await record(outsider, randomUUID());
    await record(staffViewer, randomUUID());
    expect(await admin`select 1 from app.staff_sign_ins where actor_id = ${outsider}`).toHaveLength(
      0,
    );
    await expect(runtime`select * from app.staff_sign_ins`).rejects.toThrow(/permission denied/);

    // Without a live grant the function itself answers nothing.
    const direct = () =>
      db.withActorTx(operator, async (tx) => [
        ...(await tx.execute(sql`select * from app.central_staff_sign_ins(null, null, null, 9)`)),
      ]);
    expect(await direct()).toEqual([]);

    await setGrant(true);
    const lead = randomUUID();
    try {
      for (const [action, after] of [
        ['lead.updated', { stage: 'won', email: 'secret@example.test' }],
        ['file.download_issued', {}],
        ['lead.identity_revealed', {}],
        ['lead.exported', {}],
      ] as const)
        await admin`
          insert into app.audit_events
            (workspace_id, actor_id, actor_label, action, entity, entity_id, after, request_id)
          values (${ownerSite}, ${operator}, 'test', ${action}, 'lead', ${lead},
            ${admin.json(after)}, ${randomUUID()})
        `;
      const read = async (query: string) => {
        const response = await request(`/central/activity?${query}`, 'operator');
        expect(response.status).toBe(200);
        const text = await response.text();
        expect(text).not.toContain('secret@example.test');
        expect(text).not.toContain(session);
        return centralActivityResponseSchema.parse(JSON.parse(text)).entries;
      };
      const all = await read(`kind=staff&actorId=${operator}`);
      expect(all.filter((entry) => entry.leadId === lead)).toMatchObject([
        { action: 'lead.updated', stage: 'won', workspaceId: ownerSite },
      ]);
      expect(all.filter((entry) => entry.action === STAFF_SIGNED_IN).at(-1)).toMatchObject({
        id: mine?.id,
        action: STAFF_SIGNED_IN,
        workspaceId: null,
      });
      const only = await read('kind=sign_ins');
      expect(only.map((entry) => entry.id)).toEqual([mine?.id]);
      const at = Date.parse(only[0]?.at ?? '') * 1000;
      expect(await read(`kind=sign_ins&cursor=${at - 1}_${mine?.id ?? ''}`)).toEqual([]);
      // Someone on a site the caller does not own stays unseen.
      expect(await read(`kind=staff&actorId=${staffViewer}`)).toEqual([]);
      expect(await read(`kind=sign_ins&workspaceId=${ownerSite}`)).toEqual([]);
    } finally {
      await setGrant(false);
      await admin`delete from app.audit_events where actor_label = 'test' and workspace_id in ${admin(siteIds)}`;
    }
  });

  test('checks the actual site action and records only authorized scope', async () => {
    await setGrant(true);
    try {
      const authorize = createCentralAuthorize(grants, staff);
      for (const [workspaceId, action, allowed] of [
        [ownerSite, 'staff.invite', true],
        [viewerSite, 'workspace.read', true],
        [viewerSite, 'staff.invite', false],
        [viewerSite, 'revenue.view', false],
        [foreignSite, 'workspace.read', false],
        [randomUUID(), 'workspace.read', false],
        ['invalid-site', 'workspace.read', false],
      ] as const) {
        const requestId = randomUUID();
        expect(await authorize(operator, requestId, { workspaceId, action })).toBe(allowed);
        expect(await audit(requestId)).toEqual([
          {
            actor_id: operator,
            action,
            outcome: allowed ? 'allowed' : 'site_denied',
            workspace_id: allowed ? workspaceId : null,
            subject_actor_id: null,
          },
        ]);
      }
      // @ts-expect-error Exercise a caller that omits the required workspace ID at runtime.
      expect(await authorize(operator, randomUUID(), { action: 'staff.invite' })).toBe(false);
    } finally {
      await setGrant(false);
    }
  });

  test('fails closed when grant lookup or decision auditing fails', async () => {
    await setGrant(true);
    try {
      for (const failure of ['lookup', 'audit'] as const) {
        failAt = failure;
        // An allow is decided by the audit writer itself; only a refusal looks
        // the grant up first, to say why.
        const lookup = failure === 'lookup';
        const response = await request(
          lookup ? `/central/workspaces/${foreignSite}/members` : '/central/session',
          'operator',
        );
        expect(response.status).toBe(500);
        const { error } = await response.json();
        expect(error.code).toBe('internal_error');
        const events = await audit(error.requestId);
        expect(events).toEqual(
          failure === 'lookup'
            ? [
                {
                  actor_id: operator,
                  action: 'staff.invite',
                  outcome: 'unavailable',
                  workspace_id: null,
                  subject_actor_id: null,
                },
              ]
            : [],
        );
      }
    } finally {
      failAt = undefined;
      await setGrant(false);
    }
  });

  test('rechecks revocation before recording an allow and audits lookup failures', async () => {
    await setGrant(true);
    try {
      const unavailableId = randomUUID();
      const unavailable = createCentralAuthorize(grants, {
        loadStaffAccess: async () => {
          throw new Error('fixture lookup failure');
        },
      });
      await expect(
        unavailable(operator, unavailableId, {
          workspaceId: ownerSite,
          action: 'workspace.read',
        }),
      ).rejects.toThrow('fixture lookup failure');
      expect(await audit(unavailableId)).toMatchObject([
        { actor_id: operator, outcome: 'unavailable', workspace_id: null },
      ]);

      const authorize = createCentralAuthorize(grants, {
        loadStaffAccess: async (actorId, workspaceId) => {
          const access = await staff.loadStaffAccess(actorId, workspaceId);
          await setGrant(false);
          return access;
        },
      });
      const requestId = randomUUID();
      expect(
        await authorize(operator, requestId, {
          workspaceId: ownerSite,
          action: 'workspace.read',
        }),
      ).toBe(false);
      expect(await audit(requestId)).toMatchObject([
        { actor_id: operator, outcome: 'grant_revoked', workspace_id: null },
      ]);
    } finally {
      await setGrant(false);
    }
  });

  test('refuses a queued invitation if the requesting owner is demoted while waiting', async () => {
    await setGrant(true);
    const email = randomUUID() + '@example.test';
    let response: Promise<Response> | undefined;
    try {
      await admin.begin(async (tx) => {
        await tx`select id from app.memberships where workspace_id=${ownerSite} and user_id=${operator} for update`;
        response = fetch(baseUrl + '/api/v1/staff/central/staff', {
          method: 'POST',
          headers: { authorization: 'Bearer operator', 'content-type': 'application/json' },
          body: JSON.stringify({
            workspaceId: ownerSite,
            email,
            operation: 'invite',
            roles: ['leads'],
          }),
        });
        // Wait for this transaction to actually block the owner lock request.
        await expect
          .poll(
            async () => {
              const [row] = await tx`select exists(select from pg_locks
            where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))) as blocked`;
              return row?.['blocked'];
            },
            { timeout: 3000 },
          )
          .toBe(true);
        await tx`delete from app.membership_roles where workspace_id=${ownerSite}
          and membership_id=(select id from app.memberships where workspace_id=${ownerSite} and user_id=${operator})`;
      });
      const result = await response;
      expect(result?.status).toBe(403);
      expect(
        await admin`select id from app.memberships where workspace_id=${ownerSite} and invited_email=${email}`,
      ).toHaveLength(0);
    } finally {
      await response;
      await admin`insert into app.membership_roles(workspace_id,membership_id,role_id)
        select m.workspace_id,m.id,r.id from app.memberships m join app.roles r on r.workspace_id=m.workspace_id
        where m.workspace_id=${ownerSite} and m.user_id=${operator} and r.name='owner' on conflict do nothing`;
      await setGrant(false);
    }
  });

  test('invites to several sites with one email that opens them all', async () => {
    const second = randomUUID();
    const taken = randomUUID();
    const subject = randomUUID();
    const email = subject + '@example.test';
    const call = (workspaceIds: string[], roles = ['leads']) =>
      fetch(baseUrl + '/api/v1/staff/central/invitations', {
        method: 'POST',
        headers: { authorization: 'Bearer operator', 'content-type': 'application/json' },
        body: JSON.stringify({ email, roles, workspaceIds }),
      });
    const memberships = () =>
      admin`select workspace_id, status from app.memberships
        where invited_email=${email} or user_id=${subject}`;
    const jobs = () =>
      admin`select payload from app.outbox_jobs where payload->>'toAddress'=${email} order by created_at`;
    expect((await call([ownerSite])).status).toBe(403);
    await setGrant(true);
    try {
      for (const [id, name] of [
        [second, 'Second'],
        [taken, 'Taken'],
      ] as const) {
        await admin`insert into app.workspaces(id,slug,name) values(${id},${'test-' + id},${name})`;
        await admin`insert into app.roles(workspace_id,name) values(${id},'owner')`;
        await admin`insert into app.memberships(workspace_id,user_id,membership_type,status,accepted_at) values(${id},${operator},'staff','active',now())`;
        await admin`insert into app.membership_roles(workspace_id,membership_id,role_id)
          select m.workspace_id,m.id,r.id from app.memberships m join app.roles r on r.workspace_id=m.workspace_id where m.workspace_id=${id}`;
      }
      // One site the caller does not own stops the whole request, before anything is written.
      expect((await call([ownerSite, viewerSite])).status).toBe(403);
      expect((await call([ownerSite, foreignSite])).status).toBe(403);
      expect((await call([ownerSite, ownerSite])).status).toBe(400);
      expect((await call([])).status).toBe(400);
      expect(await memberships()).toHaveLength(0);

      // An invitation sent on its own, the way every one was sent before.
      expect((await call([taken], ['manager'])).status).toBe(200);
      const answer = await (await call([ownerSite, second, taken])).json();
      expect(new Map(answer.sites.map(Object.values))).toEqual(
        new Map([
          [ownerSite, 'invited'],
          [second, 'invited'],
          [taken, 'conflict'],
        ]),
      );
      const [alone, together, ...more] = await jobs();
      expect(more).toEqual([]);
      expect(alone?.['payload']).toMatchObject({ siteName: 'Taken' });
      expect(alone?.['payload']).not.toHaveProperty('siteNames');
      expect(together?.['payload'].siteNames).toHaveLength(2);
      expect(together?.['payload'].siteNames).toContain('Second');

      const again = await (await call([ownerSite, second])).json();
      expect(again.sites.map((site: { outcome: string }) => site.outcome)).toEqual([
        'resent',
        'resent',
      ]);
      expect(await jobs()).toHaveLength(3);
      expect(await memberships()).toHaveLength(3);

      // One sign-in accepts them all, the earlier single invitation included.
      await staff.bootstrapStaff({
        actorId: subject,
        verifiedEmail: email,
        requestId: randomUUID(),
      });
      const joined = await memberships();
      expect(joined).toHaveLength(3);
      expect(joined.every((row) => row['status'] === 'active')).toBe(true);
    } finally {
      await admin`delete from app.outbox_jobs where payload->>'toAddress'=${email}`;
      await admin`delete from app.memberships where user_id=${subject} or invited_email=${email}`;
      await admin`delete from app.workspaces where id in (${second}, ${taken})`;
      await setGrant(false);
    }
  });

  test('invites once per assigned site, updates and revokes independently', async () => {
    const second = randomUUID();
    const subject = randomUUID();
    const email = subject + '@example.test';
    const call = (workspaceId: string, changes: Record<string, unknown>) =>
      fetch(baseUrl + '/api/v1/staff/central/staff', {
        method: 'POST',
        headers: { authorization: 'Bearer operator', 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceId, email, ...changes }),
      });
    const invite = { operation: 'invite', roles: ['manager'] };
    expect((await call(ownerSite, invite)).status).toBe(403);
    await setGrant(true);
    try {
      await admin`insert into app.workspaces(id,slug,name) values(${second},${'test-' + second},'Second')`;
      await admin`insert into app.roles(workspace_id,name) values(${second},'owner')`;
      await admin`insert into app.memberships(workspace_id,user_id,membership_type,status,accepted_at) values(${second},${operator},'staff','active',now())`;
      await admin`insert into app.membership_roles(workspace_id,membership_id,role_id)
        select m.workspace_id,m.id,r.id from app.memberships m join app.roles r on r.workspace_id=m.workspace_id where m.workspace_id=${second}`;
      expect((await call(viewerSite, invite)).status).toBe(403);
      expect((await call(foreignSite, invite)).status).toBe(403);
      expect((await call(ownerSite, { ...invite, roles: ['admin'] })).status).toBe(400);
      expect((await call(ownerSite, { ...invite, roles: ['viewer'] })).status).toBe(400);
      const [first, retry] = await Promise.all([call(ownerSite, invite), call(ownerSite, invite)]);
      expect(first.status).toBe(200);
      const { membership } = await first.json();
      expect(membership.status).toBe('pending');
      expect((await retry.json()).membership).toEqual(membership);
      expect(
        await admin`select id from app.outbox_jobs where workspace_id=${ownerSite} and payload->>'membershipId'=${membership.membershipId}`,
      ).toHaveLength(1);
      expect((await call(ownerSite, { ...invite, roles: ['owner'] })).status).toBe(409);
      expect((await call(second, { ...invite, roles: ['leads'] })).status).toBe(200);
      await staff.bootstrapStaff({
        actorId: subject,
        verifiedEmail: email,
        requestId: randomUUID(),
      });
      const update = {
        operation: 'update',
        membershipId: membership.membershipId,
        roles: ['leads'],
      };
      expect((await call(second, update)).status).toBe(409);
      expect((await (await call(ownerSite, update)).json()).membership.roles).toEqual(['leads']);
      expect(
        (await call(ownerSite, { operation: 'revoke', membershipId: membership.membershipId }))
          .status,
      ).toBe(200);
      expect((await (await call(ownerSite, { operation: 'lookup' })).json()).membership).toBeNull();
      expect((await (await call(second, { operation: 'lookup' })).json()).membership.roles).toEqual(
        ['leads'],
      );
      expect(await staff.loadStaffAccess(subject, viewerSite)).toBeUndefined();
    } finally {
      await setGrant(false);
      await admin`delete from app.workspaces where id=${second}`;
    }
  });
  test('reconciles sales with site analytics and applies status, UTC and site limits', async () => {
    const input = {
      workspaceIds: [ownerSite, viewerSite],
      from: '2026-05-01',
      to: '2026-05-01',
      status: 'all',
    };
    const run = (overrides: Record<string, unknown> = {}) =>
      fetch(baseUrl + '/api/v1/staff/central/sales', {
        method: 'POST',
        headers: { authorization: 'Bearer operator', 'content-type': 'application/json' },
        body: JSON.stringify({ ...input, ...overrides }),
      });
    expect((await run()).status).toBe(403);
    await setGrant(true);
    try {
      await admin`insert into app.leads(workspace_id,lead_type,status,stage,consent_version,created_at) values
       (${ownerSite},'sim_order','submitted','activated','ci','2026-05-01 00:00Z'),
       (${ownerSite},'sim_order','submitted','pending','ci','2026-05-02 00:00Z'),
       (${viewerSite},'internet','incomplete','pending','ci','2026-05-01 23:59Z'),
       (${foreignSite},'sim_order','submitted','completed','ci','2026-05-01 12:00Z')`;
      expect((await run({ workspaceIds: [ownerSite, foreignSite] })).status).toBe(403);
      expect((await run({ workspaceIds: [ownerSite, ownerSite] })).status).toBe(400);
      expect(
        (await run({ workspaceIds: Array.from({ length: 33 }, () => randomUUID()) })).status,
      ).toBe(400);
      expect((await run({ from: '2024-01-01' })).status).toBe(400);
      const response = await run();
      expect(response.status).toBe(200);
      const report = centralSalesResponseSchema.parse(await response.json());
      expect(report.csv).toBeUndefined();
      expect((await run({ exportCsv: true })).status).toBe(403);
      const exported = centralSalesResponseSchema.parse(
        await (await run({ workspaceIds: [ownerSite], exportCsv: true })).json(),
      );
      expect(exported.csv).toContain(ownerSite + ',2026-05-01,2026-05-01,all,1,1,1,1');
      expect(exported.csv).toContain('TOTAL,2026-05-01,2026-05-01,all,1,1,1,1');
      expect(exported.csv).not.toContain(viewerSite);
      expect(await audit(exported.requestId)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            action: 'export.bulk',
            workspace_id: ownerSite,
            outcome: 'allowed',
          }),
        ]),
      );
      expect(report.totals).toEqual({ leads: 2, orders: 2, won: 1, sales: 1 });
      for (const site of report.sites) {
        const figures = await new DatabaseAnalyticsStore(db).analytics({
          workspaceId: site.workspaceId,
          actorId: operator,
          from: input.from,
          to: input.to,
          compare: 'none',
          group: 'day',
        });
        expect(site.leads).toBe(figures.kpis.newLeads.current);
        expect(site.won).toBe(figures.kpis.won.current);
      }
      expect((await (await run({ status: 'incomplete' })).json()).totals).toEqual({
        leads: 1,
        orders: 1,
        won: 0,
        sales: 0,
      });
      expect((await (await run({ workspaceIds: [ownerSite] })).json()).totals.sales).toBe(1);
    } finally {
      await setGrant(false);
      await admin`delete from app.leads where workspace_id in ${admin(siteIds)}`;
    }
  });

  test('withholds the whole CSV when access changes after the initial checks', async () => {
    const run = () =>
      fetch(baseUrl + '/api/v1/staff/central/sales', {
        method: 'POST',
        headers: { authorization: 'Bearer operator', 'content-type': 'application/json' },
        body: JSON.stringify({
          workspaceIds: [ownerSite],
          from: '2026-05-01',
          to: '2026-05-01',
          status: 'all',
          exportCsv: true,
        }),
      });
    await setGrant(true);
    try {
      afterAllow = async () => {
        await setGrant(false);
      };
      const revoked = await run();
      expect(revoked.status).toBe(403);
      expect(await revoked.json()).not.toHaveProperty('csv');
      await setGrant(true);
      afterAllow = async () => {
        await admin`insert into app.permissions(workspace_id,name) values(${ownerSite},'bulk_export')`;
        await admin`insert into app.membership_permissions(workspace_id,membership_id,permission_id,effect)
          select m.workspace_id,m.id,p.id,'deny' from app.memberships m join app.permissions p on p.workspace_id=m.workspace_id
          where m.workspace_id=${ownerSite} and m.user_id=${operator} and p.name='bulk_export'`;
      };
      expect((await run()).status).toBe(403);
      await admin`delete from app.permissions where workspace_id=${ownerSite} and name='bulk_export'`;
      afterAllow = async () => {
        await admin`update app.memberships set status='revoked',revoked_at=now()
          where workspace_id=${ownerSite} and user_id=${operator}`;
      };
      const removed = await run();
      expect(removed.status).toBe(403);
      const body = await removed.json();
      expect(body).not.toHaveProperty('sites');
      expect(await audit(body.error.requestId)).toContainEqual(
        expect.objectContaining({
          outcome: 'site_denied',
          workspace_id: null,
        }),
      );
    } finally {
      afterAllow = undefined;
      await admin`delete from app.permissions where workspace_id=${ownerSite} and name='bulk_export'`;
      await admin`update app.memberships set status='active',revoked_at=null
          where workspace_id=${ownerSite} and user_id=${operator}`;
      await setGrant(false);
    }
  });

  test('keeps the response bounded for 5,000 orders under the analytics query timeout', async () => {
    await setGrant(true);
    try {
      await admin`insert into app.leads(workspace_id,lead_type,status,stage,consent_version,created_at)
       select ${ownerSite}::uuid,'sim_order','submitted','pending','ci','2026-06-01 12:00Z'
       from generate_series(1,5000)`;
      const response = await fetch(baseUrl + '/api/v1/staff/central/sales', {
        method: 'POST',
        headers: { authorization: 'Bearer operator', 'content-type': 'application/json' },
        body: JSON.stringify({
          workspaceIds: [ownerSite],
          from: '2026-06-01',
          to: '2026-06-01',
          status: 'submitted',
        }),
      });
      const data = centralSalesResponseSchema.parse(await response.json());
      expect(data.totals.orders).toBe(5000);
      expect(JSON.stringify(data).length).toBeLessThan(512);
    } finally {
      await setGrant(false);
      await admin`delete from app.leads where workspace_id=${ownerSite}`;
    }
  }, 30000);

  test('shares only validated report defaults and retains an audited revision', async () => {
    const call = (body: unknown, token = 'operator') =>
      fetch(baseUrl + '/api/v1/staff/central/report-settings', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const read = { operation: 'read' };
    expect((await call(read)).status).toBe(403);
    await setGrant(true);
    try {
      const { revision } = await (await call(read)).json();
      const update = { operation: 'save', days: 7, status: 'submitted', revision };
      expect((await call({ ...update, revision: 2147483648 })).status).toBe(400);
      expect((await call({ ...update, days: 120 })).status).toBe(400);
      expect((await call({ ...update, workspaceId: ownerSite })).status).toBe(400);
      expect((await call(update, 'viewer')).status).toBe(403);
      const response = await call(update);
      expect(response.status).toBe(200);
      const saved = await response.json();
      expect(saved.revision).toBe(revision + 1);
      expect(
        await admin`select actor_id from app.central_report_settings where request_id=${saved.requestId}`,
      ).toMatchObject([{ actor_id: operator }]);
      expect((await call(update)).status).toBe(409);
      await admin`select app.set_central_admin_grant(${staffViewer},${provisioner},${randomUUID()},true)`;
      expect(await (await call(read, 'viewer')).json()).toMatchObject({
        days: 7,
        status: 'submitted',
        revision: revision + 1,
      });
      await expect(runtime`select * from app.central_report_settings`).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await setGrant(false);
      await admin`delete from app.central_admin_grants where actor_id=${staffViewer}`;
      await admin`delete from app.central_report_settings where actor_id=${operator}`;
    }
  });

  test('runtime cannot read or change grants and audit rows directly', async () => {
    await expect(runtime`select * from app.central_admin_grants`).rejects.toMatchObject({
      code: '42501',
    });
    await expect(runtime`select * from app.central_admin_audit_events`).rejects.toMatchObject({
      code: '42501',
    });
    await expect(runtime`delete from app.central_admin_audit_events`).rejects.toMatchObject({
      code: '42501',
    });
    await expect(runtime`
      select app.set_central_admin_grant(${operator}, ${provisioner}, ${randomUUID()}, true)
    `).rejects.toMatchObject({ code: '42501' });
    expect(await runtime`select app.central_admin_grant_status() as status`).toEqual([
      { status: 'grant_missing' },
    ]);
    expect(
      await admin`
      select relforceRowSecurity as forced
      from pg_class where oid in ('app.central_admin_grants'::regclass, 'app.central_admin_audit_events'::regclass)
    `,
    ).toEqual([{ forced: true }, { forced: true }]);
  });
});
