import express from 'express';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  connectionResponseSchema,
  testConnectionResponseSchema,
  type Connection,
} from '@gt-sales/contracts';

import type { ConnectionStore, ConnectionTarget } from '../src/automations/connection-store.js';
import type { Post } from '../src/automations/send-data.js';
import {
  createAutomationConnectionRoutes,
  type AutomationConnectionRouteDependencies,
} from '../src/routes/automation-connections.js';
import { decideAccess, type StaffAccessSnapshot } from '../src/staff/authorization.js';

const SITE = '10000000-0000-4000-8000-000000000c01';
const ACTOR = '20000000-0000-4000-8000-000000000c01';
const APP = '40000000-0000-4000-8000-000000000c01';

const body = {
  name: 'Zapier',
  format: 'json',
  url: 'https://hooks.example.com/abc',
  auth: 'bearer',
  headerName: null,
  secret: 'top-secret-key',
};
const connection: Connection = {
  id: APP,
  name: 'Zapier',
  format: 'json',
  url: body.url,
  auth: 'bearer',
  headerName: null,
  hasSecret: true,
  lastSentAt: null,
  lastErrorCode: null,
  lastErrorAt: null,
};
const target: ConnectionTarget = {
  id: APP,
  name: 'Zapier',
  format: 'json',
  url: body.url,
  authHeaders: { Authorization: 'Bearer top-secret-key' },
};

let server: Server | undefined;
afterEach(() => server?.close());

async function start(
  role: StaffAccessSnapshot['roles'][number] = 'owner',
  overrides: Partial<AutomationConnectionRouteDependencies> = {},
) {
  const store = {
    list: vi.fn<ConnectionStore['list']>(async () => [connection]),
    create: vi.fn<ConnectionStore['create']>(async () => ({ status: 'ok', connection })),
    update: vi.fn<ConnectionStore['update']>(async () => ({ status: 'secret_required' })),
    archive: vi.fn<ConnectionStore['archive']>(async () => false),
    target: vi.fn<ConnectionStore['target']>(async () => target),
    recordResult: vi.fn<ConnectionStore['recordResult']>(async () => undefined),
  };
  const post = vi.fn<Post>(async () => ({ status: 200 }));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.id = '60000000-0000-4000-8000-000000000c01';
    next();
  });
  app.use(
    createAutomationConnectionRoutes({
      store,
      adminOrigin: 'https://crm.example',
      decide: async (_req, _workspaceId, action) => ({
        actor: { actorId: ACTOR, verifiedEmail: 'staff@example.test' },
        decision: decideAccess(
          { membershipId: APP, status: 'active', roles: [role], permissions: [] },
          action,
        ),
      }),
      reportFailure: (_req, error) => {
        throw error;
      },
      post,
      ...overrides,
    }),
  );
  server = app.listen(0);
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected TCP server');
  const call = (method: string, path = '', json?: unknown) =>
    fetch(
      `http://127.0.0.1:${address.port}/workspaces/${SITE}/automation-connections${path}`,
      json === undefined
        ? { method }
        : {
            method,
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(json),
          },
    );
  return { store, post, call };
}

describe('automation connection routes', () => {
  it('saves an app without ever answering its key', async () => {
    const { store, call } = await start();
    const response = await call('POST', '', body);
    expect(response.status).toBe(201);
    const text = await response.text();
    expect(connectionResponseSchema.parse(JSON.parse(text)).connection).toEqual(connection);
    expect(text).not.toContain('top-secret-key');
    expect(store.create).toHaveBeenCalledWith(
      { workspaceId: SITE, actorId: ACTOR, requestId: '60000000-0000-4000-8000-000000000c01' },
      body,
    );
  });

  it('is for people who may manage the site’s automations', async () => {
    const { store, call } = await start('viewer');
    for (const [method, path, json] of [
      ['GET', ''],
      ['POST', '', body],
      ['PUT', `/${APP}`, body],
      ['POST', `/${APP}/archive`],
      ['POST', `/${APP}/test`],
    ] as const) {
      expect((await call(method, path, json)).status, `${method} ${path}`).toBe(403);
    }
    for (const method of Object.values(store)) expect(method).not.toHaveBeenCalled();
  });

  it('refuses a bad address, and says when the key or the app is missing', async () => {
    const { store, call } = await start();
    expect((await call('POST', '', { ...body, url: 'http://10.0.0.1' })).status).toBe(400);
    expect(store.create).not.toHaveBeenCalled();
    const update = await call('PUT', `/${APP}`, { ...body, secret: undefined });
    expect(update.status).toBe(409);
    expect(await update.json()).toMatchObject({ error: { code: 'connection_secret_required' } });
    expect((await call('POST', `/${APP}/archive`)).status).toBe(404);
    expect((await call('POST', '/nope/test')).status).toBe(404);
  });

  it('tests with a made-up lead and keeps how it went', async () => {
    const { store, post, call } = await start();
    const good = testConnectionResponseSchema.parse(
      await (await call('POST', `/${APP}/test`)).json(),
    );
    expect(good).toMatchObject({ delivered: true, errorCode: null });
    const request = post.mock.calls[0]?.[0];
    if (!request) throw new Error('nothing was sent');
    expect(request.headers).toMatchObject({ Authorization: 'Bearer top-secret-key' });
    expect(JSON.parse(request.body)).toMatchObject({
      test: true,
      lead: { name: 'Test Customer', details: { city: 'Toronto' } },
    });
    post.mockResolvedValueOnce({ status: 401 });
    const bad = await (await call('POST', `/${APP}/test`)).json();
    expect(bad).toMatchObject({ delivered: false, errorCode: 'http_401' });
    expect(store.recordResult.mock.calls.map((args) => args[2])).toEqual([null, 'http_401']);
  });

  it('sends no test past the limit, or when the limiter is down', async () => {
    const limited = await start('owner', {
      rateLimit: async () => ({ allowed: false, retryAfterSeconds: 30 }),
    });
    expect((await limited.call('POST', `/${APP}/test`)).status).toBe(429);
    expect(limited.post).not.toHaveBeenCalled();
    server?.close();
    const down = await start('owner', {
      rateLimit: () => Promise.reject(new Error('down')),
      reportFailure: () => {},
    });
    expect((await down.call('POST', `/${APP}/test`)).status).toBe(503);
    expect(down.post).not.toHaveBeenCalled();
  });
});
