import { once } from 'node:events';
import type { Server } from 'node:http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { staffRoleNameSchema } from '@gt-sales/contracts';
import type { StaffRoleName } from '@gt-sales/types';

import {
  createDailyReportRoutes,
  type DailyReportRouteStore,
} from '../src/routes/daily-reports.js';
import { decideAccess } from '../src/staff/authorization.js';

const REQUEST = '10000000-0000-4000-8000-00000000f891';
const SITE = '20000000-0000-4000-8000-00000000f891';
const OTHER = '20000000-0000-4000-8000-00000000f892';
const ACTOR = '30000000-0000-4000-8000-00000000f891';
const SESSION = '40000000-0000-4000-8000-00000000f891';
const DATE = '2026-01-12';

const store = {
  mine: vi.fn<DailyReportRouteStore['mine']>(),
  checkIn: vi
    .fn<DailyReportRouteStore['checkIn']>()
    .mockResolvedValue({ sessionId: SESSION, date: DATE }),
  saveDraft: vi
    .fn<DailyReportRouteStore['saveDraft']>()
    .mockResolvedValue({ challenges: 'Blocked', nextSteps: '' }),
  checkout: vi.fn<DailyReportRouteStore['checkout']>(),
  team: vi
    .fn<DailyReportRouteStore['team']>()
    .mockResolvedValue({ date: DATE, today: DATE, asOf: `${DATE}T12:00:00.000Z`, members: [] }),
  member: vi.fn<DailyReportRouteStore['member']>(),
};

describe('daily report routes', () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    const app = express().use(express.json());
    app.use((req, _res, next) => {
      req.id = REQUEST;
      next();
    });
    app.use(
      createDailyReportRoutes({
        store,
        decide: async (req, workspaceId, action) => {
          const role = staffRoleNameSchema.parse(req.headers['x-fixture-role']);
          return {
            actor: { actorId: ACTOR, verifiedEmail: 'fixture@example.test' },
            decision: decideAccess(
              workspaceId === SITE
                ? {
                    membershipId: ACTOR,
                    status: role === 'viewer' ? 'revoked' : 'active',
                    roles: [role],
                    permissions: [],
                  }
                : undefined,
              action,
            ),
          };
        },
        reportFailure: () => {},
      }),
    );
    server = app.listen(0);
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('test server did not open');
    url = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  function request(role: StaffRoleName, path: string, method = 'GET', body?: object, site = SITE) {
    return fetch(`${url}/workspaces/${site}/reports/daily/${path}`, {
      method,
      headers: { 'x-fixture-role': role, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  }

  it('lets agents and managers check in under their verified actor and denies unauthorized roles or tenants', async () => {
    for (const role of ['leads', 'manager'] as const) {
      const response = await request(role, 'check-in', 'POST');
      expect(response.status).toBe(200);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toMatchObject({ sessionId: SESSION, date: DATE });
    }
    expect((await request('owner', 'check-in', 'POST')).status).toBe(403);
    expect((await request('hiring', 'mine')).status).toBe(403);
    expect((await request('viewer', 'mine')).status).toBe(403);
    expect((await request('leads', 'check-in', 'POST', {}, OTHER)).status).toBe(403);
    expect(store.checkIn).toHaveBeenCalledTimes(2);
    expect(store.checkIn).toHaveBeenLastCalledWith({ workspaceId: SITE, actorId: ACTOR });
  });

  it('restricts team and individual reports to owners and validates report dates', async () => {
    expect((await request('owner', `team?date=${DATE}`)).status).toBe(200);
    expect(store.team).toHaveBeenCalledWith({ workspaceId: SITE, actorId: ACTOR, date: DATE });
    expect((await request('manager', 'team')).status).toBe(403);
    expect((await request('leads', `team/${ACTOR}?date=${DATE}`)).status).toBe(403);
    expect((await request('owner', 'team?date=2026-02-31')).status).toBe(400);
    expect((await request('owner', `team/${ACTOR}`)).status).toBe(400);
    expect(store.team).toHaveBeenCalledTimes(1);
    expect(store.member).not.toHaveBeenCalled();
  });

  it('bounds draft notes and takes the employee identity from the session', async () => {
    const path = `sessions/${SESSION}/draft`;
    expect(
      (await request('leads', path, 'PATCH', { challenges: 'x'.repeat(2001), nextSteps: '' }))
        .status,
    ).toBe(400);
    expect(
      (await request('leads', path, 'PATCH', { challenges: '', nextSteps: '', actorId: REQUEST }))
        .status,
    ).toBe(400);
    const valid = await request('manager', path, 'PATCH', {
      challenges: '  Blocked  ',
      nextSteps: '',
    });
    expect(valid.status).toBe(200);
    expect(store.saveDraft).toHaveBeenCalledOnce();
    expect(store.saveDraft).toHaveBeenCalledWith({
      workspaceId: SITE,
      actorId: ACTOR,
      sessionId: SESSION,
      challenges: 'Blocked',
      nextSteps: '',
    });
  });
});
