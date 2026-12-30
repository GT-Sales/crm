import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';

import postgres from 'postgres';
import { z } from 'zod';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OutgoingRequest, OutgoingResponse } from '@gt-sales/adapters';
import { createDatabaseClient, type DatabaseClient } from '@gt-sales/db';
import { applyMigrations } from '@gt-sales/db/migrations';
import { TEST_RUNTIME_PASSWORD } from '@gt-sales/db/test-helpers';
import {
  APP_EVENTS,
  APP_PERMISSIONS,
  appLeadResponseSchema,
  customerEmailJobPayloadSchema,
  appOptionsResponseSchema,
  listAppLeadsResponseSchema,
  sendAppEmailResponseSchema,
  type AppPermission,
} from '@gt-sales/contracts';

import { createApp } from '../src/app.js';
import { createAppEventHandler } from '../src/apps/events.js';
import { resetAppsReadyForTests } from '../src/apps/emit.js';
import { DatabaseConnectedAppStore } from '../src/apps/keys.js';
import { DatabaseAppStore } from '../src/apps/store.js';
import { DatabaseConnectionStore } from '../src/automations/connection-store.js';
import { DatabaseInboundReplyStore } from '../src/email/inbound.js';
import { customerEmailEnvironmentFromEnv } from '../src/email/senders.js';
import { DatabaseEmailStore } from '../src/email/store.js';
import { unsubscribeLinkFromEnv } from '../src/email/unsubscribe.js';
import { DatabaseLeadWorkStore } from '../src/leads/work-store.js';
import { loadPropertyCatalog } from '../src/properties/catalog.js';
import { disposableTestDatabaseUrl } from './support/flows.js';

const migrationUrl = disposableTestDatabaseUrl();
const databaseTest = migrationUrl ? describe : describe.skip;

const SITE = '18000000-0000-4000-8000-000000008801';
const OTHER_SITE = '18000000-0000-4000-8000-000000008802';
const OWNER = '28000000-0000-4000-8000-000000008801';
const HASH_SECRET = 'ci-email-contact-hash-secret-0123456789';
const TEMPLATE = 'tpl_8801abcdef880100';
const emailEnv = {
  EMAIL_PROVIDER: 'fake',
  NODE_ENV: 'test',
  EMAIL_CONTACT_HASH_SECRET: HASH_SECRET,
  BACKEND_PUBLIC_URL: 'https://api.example.test',
};

databaseTest('connected apps', () => {
  let admin: ReturnType<typeof postgres>;
  let database: DatabaseClient;
  let connections: DatabaseConnectionStore;
  let apps: DatabaseConnectedAppStore;
  let server: Server;
  let baseUrl: string;
  let connectionId: string;
  let secret: string;
  let keyId: string;
  const environment = customerEmailEnvironmentFromEnv(emailEnv);
  const post = vi.fn<(request: OutgoingRequest) => Promise<OutgoingResponse>>();
  const write = (workspaceId = SITE) => ({ workspaceId, actorId: OWNER, requestId: randomUUID() });

  const newKey = async (permissions: AppPermission[], workspaceId = SITE) => {
    const made = await apps.createKey(write(workspaceId), { name: 'n8n', permissions });
    if (made.status !== 'ok') throw new Error(made.status);
    return made;
  };

  const insertLead = async (
    values: { stage?: string; email?: string | null; workspaceId?: string } = {},
  ): Promise<string> => {
    const id = randomUUID();
    const email = values.email === undefined ? `lead-${id}@example.test` : values.email;
    await admin`
      insert into app.leads (
        id, workspace_id, lead_type, status, stage, consent_version, attribution, payload,
        full_name, email, phone
      ) values (
        ${id}, ${values.workspaceId ?? SITE}, 'internet', 'submitted', ${values.stage ?? 'new'},
        'ci', '{}'::jsonb,
        ${admin.json({
          schemaVersion: 1,
          payload: { city: 'Toronto', dateOfBirth: '1990-02-03', postalCode: 'M5V 2T6' },
        })},
        'Nadia Khan', ${email}, '+16475550123'
      )
    `;
    return id;
  };

  const call = async (
    method: string,
    path: string,
    body?: unknown,
    options: { key?: string; idempotencyKey?: string } = {},
  ) => {
    const response = await fetch(`${baseUrl}/api/v1/apps${path}`, {
      method,
      headers: {
        authorization: `Bearer ${options.key ?? secret}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(options.idempotencyKey ? { 'idempotency-key': options.idempotencyKey } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    return { status: response.status, text, body: z.unknown().parse(JSON.parse(text)) };
  };

  const mail = async (leadId: string, body: object, idempotencyKey?: string) => {
    const answer = await call(
      'POST',
      `/leads/${leadId}/emails`,
      { subject: 'Your router', body: 'Hi,\n\nIs it installed yet?', ...body },
      idempotencyKey ? { idempotencyKey } : {},
    );
    if (answer.status !== 200) return answer;
    const { requestId: _requestId, ...result } = sendAppEmailResponseSchema.parse(answer.body);
    return result;
  };
  const SENT = { sent: true, stop: false, reason: null };
  const stop = (reason: string) => ({ sent: false, stop: true, reason });

  const mailJobs = (leadId: string) => admin<{ payload: Record<string, unknown> }[]>`
    select payload from app.outbox_jobs
    where job_type = 'lead_customer_email' and payload ->> 'leadId' = ${leadId}
  `;
  const eventJobs = (leadId: string) => admin<{ id: string; payload: { event: string } }[]>`
    select id, payload from app.outbox_jobs
    where job_type = 'app_event' and payload ->> 'leadId' = ${leadId}
    order by created_at, id
  `;
  const deliver = async (job: { id: string; payload: unknown }) =>
    createAppEventHandler({
      adminOrigin: 'https://crm.example',
      database,
      connections,
      post,
    })({
      id: job.id,
      workspaceId: SITE,
      jobType: 'app_event',
      messageId: 'message-1',
      payloadVersion: 1,
      payload: job.payload,
      attempts: 1,
      leaseOwnerId: randomUUID(),
      actorId: OWNER,
    });
  const told = () => z.unknown().parse(JSON.parse(post.mock.calls.at(-1)?.[0].body ?? 'null'));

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
      values (${SITE}, 'apps-8801', 'CanadaWide'), (${OTHER_SITE}, 'apps-8802', 'Other')
    `;
    await admin`
      insert into app.workspace_email_settings (
        workspace_id, from_name, from_address, brand_color, footer_text, site_url, updated_by
      ) values (
        ${SITE}, 'CanadaWide', 'hello@canadawide.example', '#123abc', 'CanadaWide, Toronto',
        'https://canadawide.example', ${OWNER}
      )
    `;
    await admin`
      insert into app.email_templates (workspace_id, key, name, subject, body, version, updated_by)
      values (${SITE}, ${TEMPLATE}, 'Router reminder', 'Your router', 'Hi, is it installed?', 1,
        ${OWNER})
    `;
    await admin`
      insert into app.properties
        (workspace_id, object, key, origin, label, kind, position, sensitive, options)
      values
        (${SITE}, 'lead', 'custom_follow_up', 'custom', 'Follow-up type', 'choice', 1, false,
          ${admin.json([{ value: 'router', label: 'Router reminder' }])}),
        (${SITE}, 'lead', 'custom_secret', 'custom', 'Secret', 'text', 2, true, '[]'::jsonb)
    `;
    const runtimeUrl = new URL(migrationUrl);
    runtimeUrl.username = 'app_runtime';
    runtimeUrl.password = TEST_RUNTIME_PASSWORD;
    database = createDatabaseClient({
      connectionString: runtimeUrl.toString(),
      ssl: false,
      maxConnections: 4,
    });
    resetAppsReadyForTests();
    connections = new DatabaseConnectionStore(
      database,
      () => 'connected-apps-test-sealing-key-0123456789',
    );
    apps = new DatabaseConnectedAppStore(database);
    const saved = await connections.create(write(), {
      name: 'n8n',
      format: 'json',
      url: 'https://hooks.example.com/abc',
      auth: 'header',
      headerName: 'X-Api-Key',
      secret: 'top-secret-key',
    });
    if (saved.status !== 'ok') throw new Error(saved.status);
    connectionId = saved.connection.id;
    const subscribed = await apps.saveSubscription(write(), connectionId, {
      events: [...APP_EVENTS],
    });
    expect(subscribed.status).toBe('ok');
    const made = await newKey([...APP_PERMISSIONS]);
    secret = made.secret;
    keyId = made.key.id;

    server = createApp({
      apps: {
        auth: {
          resolveKey: (hash) => database.resolveAppKey(hash),
          rateLimit: (input) => database.rateLimitHit(input),
        },
        store: new DatabaseAppStore(
          'https://crm.example',
          database,
          environment,
          unsubscribeLinkFromEnv(emailEnv),
        ),
        work: new DatabaseLeadWorkStore(database),
      },
    }).listen(0);
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('expected TCP server');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(() => {
    post.mockReset().mockResolvedValue({ status: 200 });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    await database?.close();
    await admin?.end();
  });

  it('lets in a working key only, and only to its own site', async () => {
    for (const key of ['nothing', `gtak_${'x'.repeat(43)}`]) {
      expect((await call('GET', '/options', undefined, { key })).status).toBe(401);
    }
    const [stored] = await admin<{ row: string }[]>`
      select to_jsonb(k)::text as row from app.app_keys k where id = ${keyId}
    `;
    expect(stored?.row).not.toContain(secret);

    const foreign = await insertLead({ workspaceId: OTHER_SITE });
    expect((await call('GET', `/leads/${foreign}`)).status).toBe(404);
    expect((await call('PATCH', `/leads/${foreign}`, { status: 'won' })).status).toBe(404);
    expect((await call('POST', `/leads/${foreign}/notes`, { text: 'x' })).status).toBe(404);
    expect((await call('POST', `/leads/${foreign}/tasks`, { title: 'x' })).status).toBe(404);
    expect(await mail(foreign, {})).toMatchObject({ status: 404 });
    expect(await apps.revokeKey(write(OTHER_SITE), keyId)).toBeUndefined();

    const revoked = await newKey(['leads:read']);
    expect((await call('GET', '/leads', undefined, { key: revoked.secret })).status).toBe(200);
    await apps.revokeKey(write(), revoked.key.id);
    expect((await call('GET', '/leads', undefined, { key: revoked.secret })).status).toBe(401);
    const listed = await apps.list(write());
    expect(listed.keys.find((key) => key.id === keyId)?.lastUsedAt).not.toBeNull();
  });

  it('needs the permission for each action', async () => {
    const leadId = await insertLead();
    const { secret: key } = await newKey(['leads:read']);
    for (const [method, path, body] of [
      ['PATCH', '', { status: 'won' }],
      ['POST', '/notes', { text: 'x' }],
      ['POST', '/tasks', { title: 'x' }],
      ['POST', '/emails', { template: 'Router reminder' }],
    ] as const) {
      expect((await call(method, `/leads/${leadId}${path}`, body, { key })).status).toBe(403);
    }
    const { secret: notes } = await newKey(['notes:write']);
    expect((await call('GET', '/leads', undefined, { key: notes })).status).toBe(403);
    expect((await call('GET', `/leads/${leadId}`, undefined, { key: notes })).status).toBe(403);
    expect((await call('GET', '/options', undefined, { key: notes })).status).toBe(200);
  });

  it('reads leads without what is sensitive, a page at a time', async () => {
    const options = appOptionsResponseSchema.parse((await call('GET', '/options')).body);
    expect(options.website).toBe('CanadaWide');
    expect(options.emails).toContainEqual({ key: TEMPLATE, name: 'Router reminder' });
    const internet = options.leadTypes.find((type) => type.key === 'internet');
    expect(internet?.fields.map((field) => field.key)).toContain('city');
    expect(JSON.stringify(options)).not.toContain('dateOfBirth');

    const ids = [
      await insertLead({ stage: 'installed' }),
      await insertLead({ stage: 'installed' }),
      await insertLead({ stage: 'installed' }),
    ];
    const one = await call('GET', `/leads/${ids[0]}`);
    const { lead } = appLeadResponseSchema.parse(one.body);
    expect(lead).toMatchObject({
      typeKey: 'internet',
      status: 'Installed',
      name: 'Nadia Khan',
      submitted: true,
      lastReplyAt: null,
      link: `https://crm.example/w/apps-8801/leads/${ids[0]}`,
      details: { city: 'Toronto' },
    });
    expect(one.text).not.toContain('1990');

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const query = new URLSearchParams({ type: 'Internet', status: 'installed', limit: '2' });
      if (cursor) query.set('cursor', cursor);
      const page = listAppLeadsResponseSchema.parse((await call('GET', `/leads?${query}`)).body);
      seen.push(...page.leads.map((entry) => entry.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toEqual(ids);
    for (const query of ['status=nope', 'type=nope', 'cursor=nope', 'limit=101', 'other=1']) {
      expect((await call('GET', `/leads?${query}`)).status).toBe(400);
    }
  });

  it('changes a status and details under the app’s name, and tells the apps', async () => {
    const leadId = await insertLead();
    const changed = await call('PATCH', `/leads/${leadId}`, {
      status: 'WON',
      details: { custom_follow_up: 'router reminder' },
    });
    expect(changed.status).toBe(200);
    expect(appLeadResponseSchema.parse(changed.body).lead).toMatchObject({
      statusKey: 'won',
      details: { city: 'Toronto', custom_follow_up: 'Router reminder' },
    });
    for (const body of [
      { status: 'nope' },
      { details: { dateOfBirth: '2000-01-01' } },
      { details: { custom_secret: 'x' } },
      { details: { city: 'Ottawa' } },
      { details: { nope: 'x' } },
      {},
    ]) {
      expect((await call('PATCH', `/leads/${leadId}`, body)).status).toBe(400);
    }
    const [entry] = await admin<{ actor: string; app: string }[]>`
      select actor_id::text as actor, data ->> 'appName' as app from app.lead_activities
      where lead_id = ${leadId} and kind = 'status_change'
    `;
    expect(entry).toEqual({ actor: keyId, app: 'n8n' });
    const [audit] = await admin<{ label: string }[]>`
      select actor_label as label from app.audit_events where entity_id = ${leadId} limit 1
    `;
    expect(audit?.label).toBe('connected app');

    const jobs = await eventJobs(leadId);
    expect(jobs.map((job) => job.payload.event).sort()).toEqual([
      'lead.status_changed',
      'lead.updated',
    ]);
    const moved = jobs.find((job) => job.payload.event === 'lead.status_changed');
    if (!moved) throw new Error('no status event');
    expect(await deliver(moved)).toMatchObject({ status: 'completed' });
    expect(post.mock.calls[0]?.[0].headers).toMatchObject({ 'X-Api-Key': 'top-secret-key' });
    expect(told()).toMatchObject({
      event: 'lead.status_changed',
      website: 'CanadaWide',
      by: { kind: 'app', name: 'n8n' },
      lead: { id: leadId, status: 'Converted (R)' },
      change: { from: 'New', fromKey: 'new', to: 'Converted (R)', toKey: 'won' },
      test: false,
    });
    const edited = jobs.find((job) => job.payload.event === 'lead.updated');
    if (!edited) throw new Error('no edit event');
    await deliver(edited);
    expect(told()).toMatchObject({
      change: {
        fields: [{ key: 'custom_follow_up', label: 'Follow-up type', value: 'Router reminder' }],
      },
    });

    // Staff changed only what no app may read: it is not even named.
    const quiet = await insertLead();
    await new DatabaseLeadWorkStore(database).updateLead({
      ...write(),
      leadId: quiet,
      catalog: await database.withTenantTx(write(), (tx) => loadPropertyCatalog(tx)),
      customValues: { custom_secret: 'S-123' },
    });
    const [secretEdit] = await eventJobs(quiet);
    if (!secretEdit) throw new Error('no edit event');
    post.mockClear();
    expect(await deliver(secretEdit)).toMatchObject({ providerId: 'skipped:nothing_to_tell' });
    expect(post).not.toHaveBeenCalled();

    await admin`update app.leads set deleted_at = now() where id = ${leadId}`;
    post.mockClear();
    expect(await deliver(moved)).toMatchObject({ providerId: 'skipped:lead_unavailable' });
    expect(post).not.toHaveBeenCalled();
  });

  it('logs what each app was told and what became of it, for its own site only', async () => {
    const leadId = await insertLead();
    await call('PATCH', `/leads/${leadId}`, {
      status: 'Won',
      details: { custom_follow_up: 'router reminder' },
    });
    const jobs = await eventJobs(leadId);
    const idOf = (event: string) => jobs.find((job) => job.payload.event === event)?.id ?? '';
    const logged = async (event: string) =>
      (await apps.messages(write())).find((message) => message.id === idOf(event));
    expect(await logged('lead.status_changed')).toMatchObject({
      app: 'n8n',
      event: 'lead.status_changed',
      leadId,
      status: 'waiting',
      errorCode: null,
      lastTriedAt: null,
    });
    await admin`
      update app.outbox_jobs set status = 'completed', completed_at = now(),
        provider_id = ${`connection:${connectionId}`} where id = ${idOf('lead.status_changed')}
    `;
    expect(await logged('lead.status_changed')).toMatchObject({ status: 'sent' });
    await admin`
      update app.outbox_jobs set provider_id = 'skipped:lead_unavailable'
      where id = ${idOf('lead.status_changed')}
    `;
    expect(await logged('lead.status_changed')).toMatchObject({ status: 'skipped' });
    await admin`
      update app.outbox_jobs set status = 'failed', attempts = 5, last_error_code = 'http_404'
      where id = ${idOf('lead.updated')}
    `;
    expect(await logged('lead.updated')).toMatchObject({
      status: 'failed',
      attempts: 5,
      errorCode: 'http_404',
    });
    // Neither a value nor the customer is in the log.
    expect(JSON.stringify(await apps.messages(write()))).not.toMatch(/Nadia|Router reminder/i);
    expect(await apps.messages(write(OTHER_SITE))).toEqual([]);
  });

  it('gives staff the same names an app reads', async () => {
    const {
      requestId: _requestId,
      permissions: _permissions,
      ...asApp
    } = appOptionsResponseSchema.parse((await call('GET', '/options')).body);
    expect(await apps.options(write())).toEqual(asApp);
  });

  it('adds a note and a task once for one Idempotency-Key', async () => {
    const leadId = await insertLead();
    const repeat = { idempotencyKey: 'run-1' };
    const note = await call('POST', `/leads/${leadId}/notes`, { text: 'Called.' }, repeat);
    expect(note.status).toBe(201);
    await call('POST', `/leads/${leadId}/notes`, { text: 'Called.' }, repeat);
    const task = { title: 'Call back', dueOn: '2027-01-05' };
    expect((await call('POST', `/leads/${leadId}/tasks`, task, repeat)).status).toBe(201);
    await call('POST', `/leads/${leadId}/tasks`, task, repeat);
    const [counts] = await admin<{ notes: number; tasks: number; due: string }[]>`
      select
        (select count(*)::int from app.lead_activities
          where lead_id = ${leadId} and kind = 'note' and data ->> 'appName' = 'n8n') as notes,
        (select count(*)::int from app.lead_tasks where lead_id = ${leadId}) as tasks,
        (select to_char(due_at at time zone 'utc', 'YYYY-MM-DD HH24:MI')
          from app.lead_tasks where lead_id = ${leadId} limit 1) as due
    `;
    expect(counts).toEqual({ notes: 1, tasks: 1, due: '2027-01-05 12:00' });
  });

  it('sends a follow-up with an unsubscribe link, once for one Idempotency-Key', async () => {
    const leadId = await insertLead({ stage: 'won' });
    const body = { subject: undefined, body: undefined, template: 'router reminder' };
    expect(await mail(leadId, body, 'day-1')).toEqual(SENT);
    expect(await mail(leadId, body, 'day-1')).toEqual(SENT);
    const jobs = await mailJobs(leadId);
    expect(jobs).toHaveLength(1);
    const payload = customerEmailJobPayloadSchema.parse(jobs[0]?.payload);
    expect(payload.template).toBe(TEMPLATE);
    expect(payload.unsubscribeUrl).toMatch(
      /^https:\/\/api\.example\.test\/api\/v1\/email\/unsubscribe\?token=/,
    );
    expect(payload.rendered.html).toContain(payload.unsubscribeUrl);
    expect(payload.rendered.text).toContain(payload.unsubscribeUrl);
    const [entry] = await admin<{ app: string }[]>`
      select data ->> 'appName' as app from app.lead_activities
      where lead_id = ${leadId} and data ->> 'event' = 'customer_emailed'
    `;
    expect(entry?.app).toBe('n8n');

    expect(await mail(leadId, { kind: 'service' })).toEqual(SENT);
    expect((await mailJobs(leadId)).filter((job) => 'unsubscribeUrl' in job.payload)).toHaveLength(
      1,
    );
    expect(await mail(leadId, { ...body, template: 'nope' })).toMatchObject({ status: 400 });
  });

  it('stops a series on a status change, a reply, an unsubscribe or a lead that is gone', async () => {
    const leadId = await insertLead({ stage: 'won' });
    const startedAt = new Date(Date.now() - 60_000).toISOString();
    const series = { onlyIfStatus: 'Won', startedAt };
    expect(await mail(leadId, series)).toEqual(SENT);
    expect(await mail(leadId, { ...series, onlyIfStatus: 'Wno' })).toMatchObject({ status: 400 });

    await call('PATCH', `/leads/${leadId}`, { status: 'Installed' });
    expect(await mail(leadId, series)).toEqual(stop('status_changed'));
    expect(await mail(leadId, { ...series, onlyIfStatus: ['won', 'installed'] })).toEqual(SENT);

    await new DatabaseInboundReplyStore(database).record({
      workspaceId: SITE,
      leadId,
      inboundId: `inbound-${leadId}`,
      subject: 'Re: Your router',
      text: 'It works, thanks!',
    });
    expect(await mail(leadId, { startedAt })).toEqual(stop('customer_replied'));
    const later = new Date(Date.now() + 60_000).toISOString();
    expect(await mail(leadId, { startedAt: later })).toEqual(SENT);

    const contactHash = environment.contactHash(`lead-${leadId}@example.test`);
    const optOut = () =>
      new DatabaseEmailStore(database).recordUnsubscribe({
        workspaceId: SITE,
        contactHash,
        leadId,
        version: 'ci',
        now: new Date(),
      });
    await optOut();
    await optOut();
    expect(await mail(leadId, {})).toEqual(stop('unsubscribed'));
    expect(await mail(leadId, { kind: 'service' })).toEqual(SENT);
    const events = (await eventJobs(leadId)).map((job) => job.payload.event);
    expect(events.filter((event) => event === 'lead.unsubscribed')).toHaveLength(1);
    const reply = (await eventJobs(leadId)).find((job) => job.payload.event === 'lead.replied');
    if (!reply) throw new Error('no reply event');
    await deliver(reply);
    expect(told()).toMatchObject({
      by: { kind: 'customer' },
      change: { reply: { subject: 'Re: Your router', text: 'It works, thanks!' } },
    });

    expect(await mail(await insertLead({ email: null }), {})).toEqual(stop('no_email'));
    const archived = await insertLead();
    await admin`update app.leads set deleted_at = now() where id = ${archived}`;
    expect(await mail(archived, {})).toEqual(stop('lead_archived'));
  });

  it('stops a workflow that mails one lead in a loop', async () => {
    const leadId = await insertLead();
    for (let sent = 0; sent < 5; sent += 1) expect(await mail(leadId, {})).toEqual(SENT);
    expect(await mail(leadId, {})).toMatchObject({ status: 429 });
    expect(await mailJobs(leadId)).toHaveLength(5);
  });

  it('tells an app only what it asked for, and nothing once it is removed', async () => {
    const scope = write(OTHER_SITE);
    const saved = await connections.create(scope, {
      name: 'Zapier',
      format: 'json',
      url: 'https://hooks.example.com/other',
      auth: 'none',
      headerName: null,
    });
    if (saved.status !== 'ok') throw new Error(saved.status);
    const other = saved.connection.id;
    expect((await apps.saveSubscription(write(), other, { events: [] })).status).toBe('not_found');
    await apps.saveSubscription(scope, other, { events: ['lead.replied'] });
    const { secret: key } = await newKey(['leads:write'], OTHER_SITE);
    const leadId = await insertLead({ workspaceId: OTHER_SITE });
    await call('PATCH', `/leads/${leadId}`, { status: 'contacted' }, { key });
    expect(await eventJobs(leadId)).toHaveLength(0);
    await apps.saveSubscription(scope, other, { events: ['lead.status_changed'] });
    await call('PATCH', `/leads/${leadId}`, { status: 'qualified' }, { key });
    expect(await eventJobs(leadId)).toHaveLength(1);
    await connections.archive(scope, other);
    await call('PATCH', `/leads/${leadId}`, { status: 'won' }, { key });
    expect(await eventJobs(leadId)).toHaveLength(1);
  });
});
