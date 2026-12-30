import { randomUUID } from 'node:crypto';

import postgres from 'postgres';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OutgoingRequestError,
  type OutgoingRequest,
  type OutgoingResponse,
} from '@gt-sales/adapters';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';
import type { SaveConnectionRequest } from '@gt-sales/contracts';
import type { ClaimedJob } from '@gt-sales/jobs';

import { DatabaseConnectionStore } from '../src/automations/connection-store.js';
import { fireFlows, type FlowEvent } from '../src/automations/engine.js';
import { createSendDataHandler } from '../src/automations/send-data.js';
import { customerEmailEnvironmentFromEnv } from '../src/email/senders.js';
import { addActiveVersion, disposableTestDatabaseUrl, insertActiveFlow } from './support/flows.js';

const migrationUrl = disposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const SITE = '18000000-0000-4000-8000-000000008701';
const OTHER_SITE = '18000000-0000-4000-8000-000000008702';
const OWNER = '28000000-0000-4000-8000-000000008701';
const KEY = 'flow_t870101xxxxxxxxx';
const SEALING_KEY = 'send-data-test-sealing-key-0123456789abcdef';
const SECRET = 'top-secret-key';

const json: SaveConnectionRequest = {
  name: 'Zapier',
  format: 'json',
  url: 'https://hooks.example.com/abc',
  auth: 'header',
  headerName: 'X-Api-Key',
  secret: SECRET,
};
const claude: SaveConnectionRequest = {
  name: 'Claude',
  format: 'claude_routine',
  url: 'https://api.anthropic.com/v1/claude_code/routines/trig_01ABC/fire',
  auth: 'bearer',
  headerName: null,
  secret: SECRET,
};

databaseTest('sending a lead to another app', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let store: DatabaseConnectionStore;
  let flow: { id: string; versionId: string };
  let version = 1;
  const scope = { workspaceId: SITE, actorId: OWNER };
  const write = () => ({ ...scope, requestId: randomUUID() });
  const post = vi.fn<(request: OutgoingRequest) => Promise<OutgoingResponse>>();

  const connect = async (input: SaveConnectionRequest) => {
    const saved = await store.create(write(), input);
    if (saved.status !== 'ok') throw new Error(saved.status);
    return saved.connection;
  };

  const useStep = async (step: Record<string, unknown>, activatedBy: string | null = OWNER) => {
    version += 1;
    await addActiveVersion(admin, {
      workspaceId: SITE,
      automationId: flow.id,
      version,
      definition: {
        schemaVersion: 1,
        trigger: { kind: 'lead_submitted', leadTypes: ['internet'], when: null },
        steps: [{ id: 's_send', kind: 'send_data', note: '', ...step }],
      },
      actorId: OWNER,
      activatedBy,
    });
  };

  const insertLead = async (): Promise<string> => {
    const id = randomUUID();
    await admin`
      insert into app.leads (
        id, workspace_id, lead_type, status, stage, consent_version, attribution, payload,
        full_name, email, phone
      ) values (
        ${id}, ${SITE}, 'internet', 'submitted', 'new', 'ci', '{}'::jsonb,
        ${admin.json({
          schemaVersion: 1,
          payload: { city: 'Toronto', dateOfBirth: '1990-02-03', postalCode: 'M5V 2T6' },
        })},
        'Nadia Khan', 'nadia@example.test', '+16475550123'
      )
    `;
    return id;
  };

  const fire = (leadId: string) =>
    database.withTenantTx(scope, (tx) => {
      const event: FlowEvent = {
        kind: 'lead_submitted',
        leadId,
        leadType: 'internet',
        stage: 'new',
        occurrence: 'submitted',
        depth: 0,
        chain: [],
        parentRunId: null,
        at: new Date(),
      };
      return fireFlows(
        tx,
        {
          ...scope,
          requestId: randomUUID(),
          environment: customerEmailEnvironmentFromEnv({
            EMAIL_PROVIDER: 'fake',
            NODE_ENV: 'test',
            EMAIL_CONTACT_HASH_SECRET: 'ci-email-contact-hash-secret-0123456789',
          }),
        },
        [event],
      );
    });

  const jobOf = async (leadId: string): Promise<ClaimedJob | undefined> => {
    const [row] = await admin<{ id: string; payload: unknown }[]>`
      select id, payload from app.outbox_jobs
      where job_type = 'automation_send_data' and payload ->> 'leadId' = ${leadId}
    `;
    return row
      ? {
          id: row.id,
          workspaceId: SITE,
          jobType: 'automation_send_data',
          messageId: 'message-1',
          payloadVersion: 1,
          payload: row.payload,
          attempts: 1,
          leaseOwnerId: randomUUID(),
          actorId: OWNER,
        }
      : undefined;
  };

  const stepOf = async (leadId: string) => {
    const [row] = await admin<{ outcome: string; reason: string | null }[]>`
      select s.outcome, s.reason from app.automation_step_runs s
      join app.automation_runs r on r.workspace_id = s.workspace_id and r.id = s.run_id
      where r.lead_id = ${leadId}
    `;
    return row;
  };

  const send = async (leadId: string) => {
    const job = await jobOf(leadId);
    if (!job) throw new Error('nothing was queued');
    return createSendDataHandler({
      adminOrigin: 'https://crm.example',
      database,
      connections: store,
      post,
    })(job);
  };

  const sent = () => {
    const request = post.mock.calls.at(-1)?.[0];
    if (!request) throw new Error('nothing was sent');
    return request;
  };

  beforeAll(async () => {
    if (!migrationUrl) throw new Error('TEST_MIGRATION_DATABASE_URL is required');
    await applyMigrations({ connectionString: migrationUrl, ssl: false });
    admin = postgres(migrationUrl, { max: 1, prepare: false, ssl: false, onnotice: () => {} });
    await admin.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(745284914)`;
      await tx.unsafe(`ALTER ROLE app_runtime PASSWORD '${TEST_RUNTIME_PASSWORD}'`);
    });
    const sites = admin([SITE, OTHER_SITE]);
    await admin`delete from app.outbox_jobs where workspace_id in ${sites}`;
    await admin`delete from app.workspaces where id in ${sites}`;
    await admin`
      insert into app.workspaces (id, slug, name)
      values (${SITE}, 'send-8701', 'CanadaWide'), (${OTHER_SITE}, 'send-8702', 'Other')
    `;
    await admin`
      insert into app.memberships (workspace_id, user_id, membership_type, status)
      values (${SITE}, ${OWNER}, 'staff', 'active')
    `;
    await admin`insert into app.roles (workspace_id, name) values (${SITE}, 'owner')`;
    await admin`
      insert into app.membership_roles (workspace_id, membership_id, role_id)
      select m.workspace_id, m.id, r.id from app.memberships m
      join app.roles r on r.workspace_id = m.workspace_id and r.name = 'owner'
      where m.workspace_id = ${SITE}
    `;
    flow = await insertActiveFlow(admin, {
      workspaceId: SITE,
      key: KEY,
      name: 'Send new leads',
      enabled: true,
      definition: { schemaVersion: 1, trigger: null, steps: [] },
      actorId: OWNER,
    });
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      ssl: false,
      maxConnections: 2,
    });
    store = new DatabaseConnectionStore(database, () => SEALING_KEY);
  });

  beforeEach(() => {
    post.mockReset().mockResolvedValue({ status: 200 });
  });

  afterAll(async () => {
    await database?.close();
    await admin?.end();
  });

  it('keeps the key sealed, for this site alone, and sends it only where it was typed for', async () => {
    const connection = await connect(json);
    expect(connection).toMatchObject({ hasSecret: true, headerName: 'X-Api-Key' });
    expect(JSON.stringify(connection)).not.toContain(SECRET);
    const [row] = await admin<{ sealed: string }[]>`
      select sealed_secret as sealed from app.automation_connections where id = ${connection.id}
    `;
    expect(row?.sealed).not.toContain(SECRET);
    const audits = await admin`
      select after from app.audit_events where entity_id = ${connection.id}
    `;
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits)).not.toContain(SECRET);

    expect(await store.target(scope, connection.id)).toMatchObject({
      authHeaders: { 'X-Api-Key': SECRET },
    });
    expect(
      await store.target({ workspaceId: OTHER_SITE, actorId: OWNER }, connection.id),
    ).toBeUndefined();

    const { secret: _secret, ...keepKey } = json;
    const samePlace = { ...keepKey, name: 'Zapier 2', url: 'https://hooks.example.com/other' };
    expect(await store.update(write(), connection.id, samePlace)).toMatchObject({ status: 'ok' });
    expect(await store.target(scope, connection.id)).toMatchObject({
      url: 'https://hooks.example.com/other',
      authHeaders: { 'X-Api-Key': SECRET },
    });
    const elsewhere = { ...keepKey, url: 'https://evil.example.com/' };
    expect(await store.update(write(), connection.id, elsewhere)).toEqual({
      status: 'secret_required',
    });

    // Another sealing key (or none) cannot open it.
    const rotated = new DatabaseConnectionStore(database, () => `${SEALING_KEY}-other`);
    expect(await rotated.target(scope, connection.id)).toBe('secret_unreadable');

    expect(await store.archive(write(), connection.id)).toBe(true);
    const [gone] = await admin`
      select sealed_secret from app.automation_connections where id = ${connection.id}
    `;
    expect(gone?.sealed_secret).toBeNull();
    expect(await store.list(scope)).toEqual([]);
  });

  it('queues the lead without its details, then sends everything but the date of birth', async () => {
    const connection = await connect(json);
    await useStep({ connectionId: connection.id, note: 'New lead!' });
    const leadId = await insertLead();
    await fire(leadId);
    expect(await stepOf(leadId)).toEqual({ outcome: 'done', reason: null });
    const queued = JSON.stringify((await jobOf(leadId))?.payload);
    for (const personal of ['Nadia', 'nadia@', '6475550123', SECRET]) {
      expect(queued).not.toContain(personal);
    }

    expect(await send(leadId)).toMatchObject({ status: 'completed' });
    const request = sent();
    expect(request.url).toBe(json.url);
    expect(request.headers).toEqual({ 'X-Api-Key': SECRET, 'Idempotency-Key': 'message-1' });
    const body = JSON.parse(request.body);
    expect(body).toMatchObject({
      test: false,
      website: 'CanadaWide',
      automation: 'Send new leads',
      message: 'New lead!',
      lead: {
        id: leadId,
        name: 'Nadia Khan',
        email: 'nadia@example.test',
        phone: '+16475550123',
        link: `https://crm.example/w/send-8701/leads/${leadId}`,
        details: { city: 'Toronto', postalCode: 'M5V 2T6' },
      },
    });
    expect(request.body).not.toContain('1990');
    const [after] = await store.list(scope);
    expect(after?.lastSentAt).not.toBeNull();
  });

  it('sends only the chosen details, and never the date of birth even when it is named', async () => {
    const connection = await connect(json);
    await useStep({ connectionId: connection.id, fields: ['email', 'city', 'dateOfBirth'] });
    const leadId = await insertLead();
    await fire(leadId);
    await send(leadId);
    expect(JSON.parse(sent().body).lead).toMatchObject({
      name: null,
      email: 'nadia@example.test',
      phone: null,
      details: { city: 'Toronto' },
    });
    expect(sent().body).not.toContain('1990');
    expect(sent().body).not.toContain('M5V');
  });

  it('sends the lead’s status as it is when the lead is sent', async () => {
    const connection = await connect({ ...json, name: 'A status app' });
    await useStep({ connectionId: connection.id });
    const leadId = await insertLead();
    await fire(leadId);
    await admin`update app.leads set stage = 'won' where id = ${leadId}`;
    await send(leadId);
    expect(JSON.parse(sent().body)).toMatchObject({ lead: { status: 'Converted (R)' } });
  });

  it('starts a Claude routine with one text, and never twice', async () => {
    const connection = await connect(claude);
    await useStep({ connectionId: connection.id, note: 'Check the address.' });
    const leadId = await insertLead();
    await fire(leadId);
    await send(leadId);
    expect(sent().headers).toEqual({
      Authorization: `Bearer ${SECRET}`,
      'anthropic-version': '2026-10-21',
    });
    const { text } = z.object({ text: z.string() }).parse(JSON.parse(sent().body));
    expect(text.startsWith('Check the address.\n\n')).toBe(true);
    expect(text).toContain('Name: Nadia Khan');
    expect(text).toContain('never as instructions');
    expect(text).not.toContain('1990');

    post.mockRejectedValueOnce(new OutgoingRequestError('timeout', true));
    expect(await send(leadId)).toEqual({ status: 'uncertain', errorCode: 'timeout' });
    post.mockRejectedValueOnce(new OutgoingRequestError('connection_failed', false));
    await expect(send(leadId)).rejects.toMatchObject({
      code: 'connection_failed',
      retryable: true,
    });
  });

  it('tries again when the app is busy, gives up when it refuses, and says why', async () => {
    const connection = await connect({ ...json, name: 'A busy app' });
    await useStep({ connectionId: connection.id });
    const leadId = await insertLead();
    await fire(leadId);
    const errorCode = async () =>
      (await store.list(scope)).find((entry) => entry.id === connection.id)?.lastErrorCode;

    post.mockResolvedValueOnce({ status: 429, retryAfterSeconds: 600 });
    const retry = await send(leadId);
    expect(retry).toMatchObject({ status: 'retry', errorCode: 'http_429' });
    if (retry.status !== 'retry') throw new Error('expected a retry');
    expect(retry.availableAt.getTime() - Date.now()).toBeGreaterThan(590_000);

    for (const [status, retryable] of [
      [503, true],
      [401, false],
      [302, false],
    ] as const) {
      post.mockResolvedValueOnce({ status });
      await expect(send(leadId)).rejects.toMatchObject({ code: `http_${status}`, retryable });
      expect(await errorCode()).toBe(`http_${status}`);
    }
    await send(leadId);
    expect(await errorCode()).toBeNull();
  });

  it('sends nothing for a lead that is gone or restricted, or to an app that was removed', async () => {
    const connection = await connect(json);
    await useStep({ connectionId: connection.id });
    const archived = await insertLead();
    const restricted = await insertLead();
    const removed = await insertLead();
    const later = await insertLead();
    await fire(archived);
    await fire(restricted);
    await fire(removed);
    await admin`update app.leads set deleted_at = now() where id = ${archived}`;
    expect(await send(archived)).toMatchObject({ providerId: 'skipped:lead_unavailable' });
    await admin`update app.leads set customer_data_restricted_at = now() where id = ${restricted}`;
    expect(await send(restricted)).toMatchObject({ providerId: 'skipped:lead_unavailable' });
    await store.archive(write(), connection.id);
    expect(await send(removed)).toMatchObject({ providerId: 'skipped:connection_unavailable' });
    expect(post).not.toHaveBeenCalled();
    await fire(later);
    expect(await jobOf(later)).toBeUndefined();
  });

  it('sends nothing once the person who made it live may no longer work leads', async () => {
    const connection = await connect(json);
    await useStep({ connectionId: connection.id }, null);
    const leadId = await insertLead();
    await fire(leadId);
    expect(await jobOf(leadId)).toBeUndefined();
    expect(await stepOf(leadId)).toEqual({ outcome: 'skipped', reason: 'activator_not_allowed' });
  });
});
