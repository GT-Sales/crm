import type { Server } from 'node:http';

import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CAMPAIGN_SETTINGS,
  apiErrorResponseSchema,
  campaignListResponseSchema,
  leadCampaignResponseSchema,
  leadTagsResponseSchema,
} from '@gt-sales/contracts';

import type { CampaignStore } from '../src/automations/campaign-store.js';
import { createCampaignRoutes } from '../src/routes/campaigns.js';
import { decideAccess, type StaffAccessSnapshot } from '../src/staff/authorization.js';

const SITE = '10000000-0000-4000-8000-000000000e71';
const LEAD = '40000000-0000-4000-8000-000000000e71';
const ACTOR = '20000000-0000-4000-8000-000000000e71';
const KEY = 'flow_abcdefghij012345';
const AUDIENCE = { leadType: 'internet', stage: 'qualified', perDay: null, preview: true };

let roles: StaffAccessSnapshot['roles'];
let store: ReturnType<typeof memoryStore>;
let failures: unknown[];
let server: Server;
let base: string;

function memoryStore() {
  return {
    list: vi.fn<CampaignStore['list']>(async () => ({
      campaigns: [],
      settings: DEFAULT_CAMPAIGN_SETTINGS,
    })),
    leads: vi.fn<CampaignStore['leads']>(async (_ctx, key) =>
      key === KEY ? { leads: [], total: 0 } : undefined,
    ),
    ofLead: vi.fn<CampaignStore['ofLead']>(async (_ctx, leadId) =>
      leadId === LEAD ? { current: null, past: [], choices: [] } : undefined,
    ),
    pick: vi.fn<CampaignStore['pick']>(async () => ({ status: 'ok' })),
    tags: vi.fn<CampaignStore['tags']>(async () => [
      { tag: 'VIP', leads: 2, automations: ['Offer'] },
    ]),
    createTag: vi.fn<CampaignStore['createTag']>(async (_ctx, tag) =>
      tag === 'VIP' ? { status: 'exists' } : { status: 'created', tag },
    ),
    deleteTag: vi.fn<CampaignStore['deleteTag']>(async (_ctx, tag) =>
      tag === 'Offer'
        ? { status: 'in_use', automations: ['Offer'] }
        : { status: 'deleted', leads: 2 },
    ),
    addMany: vi.fn<CampaignStore['addMany']>(async () => ({ status: 'not_found' })),
    saveSettings: vi.fn<CampaignStore['saveSettings']>(async (_ctx, settings) => settings),
  } satisfies CampaignStore;
}

beforeEach(async () => {
  roles = ['owner'];
  store = memoryStore();
  failures = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.id = '50000000-0000-4000-8000-000000000e71';
    next();
  });
  app.use(
    createCampaignRoutes({
      store,
      decide: async (_req, _workspaceId, action) => ({
        actor: { actorId: ACTOR, verifiedEmail: 'staff@example.test' },
        decision: decideAccess(
          { membershipId: 'm', status: 'active', roles, permissions: [] },
          action,
        ),
      }),
      reportFailure: (_req, error) => failures.push(error),
      canSeeContacts: () => true,
    }),
  );
  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  base = `http://127.0.0.1:${address.port}/workspaces/${SITE}`;
});

afterEach(() => new Promise((resolve) => server.close(resolve)));

const call = (method: string, path: string, body?: unknown) =>
  fetch(`${base}${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const code = async (response: Response) =>
  apiErrorResponseSchema.parse(await response.json()).error.code;

describe('campaign routes', () => {
  it('say what the person may do', async () => {
    const owner = campaignListResponseSchema.parse(await (await call('GET', '/campaigns')).json());
    expect(owner).toMatchObject({ canManage: true, canPick: true });
    roles = ['leads'];
    const agent = campaignListResponseSchema.parse(await (await call('GET', '/campaigns')).json());
    expect(agent).toMatchObject({ canManage: false, canPick: true });
  });

  it('let an agent pick a campaign for one lead, not add many or change the sending rules', async () => {
    roles = ['leads'];
    const picked = await call('PUT', `/leads/${LEAD}/campaign`, { campaign: KEY });
    expect(picked.status).toBe(200);
    expect(leadCampaignResponseSchema.parse(await picked.json())).toMatchObject({ canPick: true });
    expect(store.pick).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: SITE, actorId: ACTOR }),
      LEAD,
      KEY,
      undefined,
    );
    for (const response of [
      await call('POST', `/campaigns/${KEY}/audience`, AUDIENCE),
      await call('PUT', '/campaigns/settings', DEFAULT_CAMPAIGN_SETTINGS),
    ]) {
      expect(response.status).toBe(403);
      expect(await code(response)).toBe('permission_denied');
    }
    expect(store.addMany).not.toHaveBeenCalled();
    expect(store.saveSettings).not.toHaveBeenCalled();
  });

  it('list the site’s tags for anyone who works there', async () => {
    roles = ['leads'];
    const answer = await call('GET', '/lead-tags');
    expect(answer.status).toBe(200);
    expect(leadTagsResponseSchema.parse(await answer.json()).tags).toEqual([
      { tag: 'VIP', leads: 2, automations: ['Offer'] },
    ]);
  });

  it('let the owner and managers make and delete tags, not an agent', async () => {
    for (const role of ['owner', 'manager'] as const) {
      roles = [role];
      expect((await call('POST', '/lead-tags', { tag: 'Hot' })).status).toBe(201);
      const gone = await call('POST', '/lead-tags/delete', { tag: 'Hot' });
      expect(await gone.json()).toMatchObject({ leads: 2 });
    }
    store.createTag.mockClear();
    store.deleteTag.mockClear();
    roles = ['leads'];
    for (const path of ['/lead-tags', '/lead-tags/delete']) {
      const refused = await call('POST', path, { tag: 'Hot' });
      expect(refused.status).toBe(403);
      expect(await code(refused)).toBe('permission_denied');
    }
    expect(store.createTag).not.toHaveBeenCalled();
    expect(store.deleteTag).not.toHaveBeenCalled();
  });

  it('say why a tag cannot be made or deleted', async () => {
    const twice = await call('POST', '/lead-tags', { tag: 'VIP' });
    expect(twice.status).toBe(409);
    expect(await code(twice)).toBe('lead_tag_exists');
    const used = await call('POST', '/lead-tags/delete', { tag: 'Offer' });
    expect(used.status).toBe(409);
    const { error } = apiErrorResponseSchema.parse(await used.json());
    expect(error).toMatchObject({ code: 'lead_tag_in_use', details: { automations: ['Offer'] } });
  });

  it('refuse a pick from someone who does not work leads', async () => {
    roles = ['finance'];
    expect((await call('PUT', `/leads/${LEAD}/campaign`, { campaign: KEY })).status).toBe(403);
    expect(store.pick).not.toHaveBeenCalled();
  });

  it('say why a lead cannot join', async () => {
    store.pick.mockResolvedValueOnce({ status: 'refused', why: 'conditions_not_met' });
    const refused = await call('PUT', `/leads/${LEAD}/campaign`, { campaign: KEY });
    expect(refused.status).toBe(409);
    const { error } = apiErrorResponseSchema.parse(await refused.json());
    expect(error).toMatchObject({
      code: 'campaign_refused',
      details: { why: 'conditions_not_met' },
    });
  });

  it('answer 404 for an unknown lead or campaign, and 400 for a bad body', async () => {
    const other = LEAD.replace('e71', 'e72');
    expect(await code(await call('GET', `/leads/${other}/campaign`))).toBe('lead_not_found');
    expect(await code(await call('GET', '/campaigns/flow_zzzzzzzzzzzzzzzz/leads'))).toBe(
      'automation_not_found',
    );
    expect(await code(await call('POST', `/campaigns/${KEY}/audience`, AUDIENCE))).toBe(
      'automation_not_found',
    );
    const hours = { ...DEFAULT_CAMPAIGN_SETTINGS, sendFromHour: 20, sendUntilHour: 9 };
    expect((await call('PUT', '/campaigns/settings', hours)).status).toBe(400);
    expect(store.saveSettings).not.toHaveBeenCalled();
  });

  it('report a failure without its message', async () => {
    store.list.mockRejectedValueOnce(new Error('secret detail'));
    const failed = await call('GET', '/campaigns');
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('secret detail');
    expect(failures).toHaveLength(1);
  });
});
