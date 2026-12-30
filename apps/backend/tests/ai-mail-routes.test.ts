import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aiCapabilitiesResponseSchema,
  aiMailResponseSchema,
  apiErrorResponseSchema,
  type MailboxItem,
  type StaffWorkspace,
} from '@gt-sales/contracts';
import type { RateLimitInput } from '@gt-sales/db';

import { createFakeEngine, type AssistantEngine, type EngineInput } from '../src/ai/engine.js';
import type { AiTurnLog } from '../src/ai/logging.js';
import type { AiReadService } from '../src/ai/read-service.js';
import { createApp } from '../src/app.js';
import type { StaffSessionVerifier, VerifiedStaffSession } from '../src/auth/session.js';
import type { MailboxStore } from '../src/email/mailbox.js';
import type { LeadStore } from '../src/leads/store.js';
import type { StaffAccessSnapshot } from '../src/staff/authorization.js';
import type { StaffStore } from '../src/staff/store.js';
import type { WebsiteCredentialStore } from '../src/website/store.js';

const ACTOR = '20000000-0000-4000-8000-000000000f91';
const WORKSPACE = '10000000-0000-4000-8000-000000000f91';
const MEMBERSHIP = '30000000-0000-4000-8000-000000000f91';
const VERIFIED = 'owner@example.test';

const workspace: StaffWorkspace = {
  id: WORKSPACE,
  slug: 'getcanadasim',
  name: 'Get Canada Sim',
  membershipId: MEMBERSHIP,
  roles: ['owner'],
};

class TokenVerifier implements StaffSessionVerifier {
  async verify(accessToken: string): Promise<VerifiedStaffSession | undefined> {
    return accessToken === 'token' ? { actorId: ACTOR, verifiedEmail: VERIFIED } : undefined;
  }
}

class MemoryStaffStore implements StaffStore {
  access: StaffAccessSnapshot = {
    membershipId: MEMBERSHIP,
    status: 'active',
    roles: ['owner'],
    permissions: [],
  };
  setDisplayName = vi.fn(async () => 1);
  async bootstrapStaff() {
    return [workspace];
  }
  async loadStaffAccess(actorId: string, workspaceId: string) {
    return actorId === ACTOR && workspaceId === WORKSPACE ? this.access : undefined;
  }
  async inviteStaff(): Promise<string> {
    throw new Error('unused');
  }
  async revokeStaff() {
    return 'not_found' as const;
  }
  async listAssignableMembers() {
    return [];
  }
}

const unusedLeadStore: LeadStore = {
  readLead: async () => ({ status: 'grant_invalid' }),
  createLead: () => {
    throw new Error('unused');
  },
  updateLead: () => {
    throw new Error('unused');
  },
  listLeads: () => {
    throw new Error('unused');
  },
};

const noopCredentialStore: WebsiteCredentialStore = {
  createCredential: async () => {
    throw new Error('unused');
  },
  listCredentials: async () => [],
  revokeCredential: async () => ({ status: 'not_found' }),
};

const LEAD = '40000000-0000-4000-8000-000000000f91';

const leadHint = vi.fn<AiReadService['leadHint']>();
const reads: AiReadService = {
  overview: async () => ({ received: 0, submitted: 0, byStage: [] }),
  findLeads: async () => ({ rows: [], total: 0 }),
  leadSummary: async () => undefined,
  openTasks: async () => ({ rows: [], total: 0 }),
  isActiveMember: async () => true,
  leadHint,
};

const mail = (direction: 'in' | 'out', text: string): MailboxItem => ({
  id: crypto.randomUUID(),
  direction,
  createdAt: '2026-11-13T12:00:00.000Z',
  actorId: ACTOR,
  subject: 'About your order',
  text,
  lead: { id: LEAD, leadType: 'sim_order', name: 'Nadia Khan' },
});

const list = vi.fn<MailboxStore['list']>();
const record = vi.fn<(turn: AiTurnLog) => Promise<void>>();
let seen: EngineInput[];
let server: Server | undefined;
let baseUrl: string;
let staff: MemoryStaffStore;

async function start(
  options: {
    answer?: string;
    engine?: AssistantEngine;
    mailText?: true;
    sites?: string[];
    rateLimit?: (input: RateLimitInput) => Promise<{ allowed: boolean; retryAfterSeconds: number }>;
  } = {},
) {
  const fake = options.engine ?? createFakeEngine([{ chunks: [options.answer ?? 'Hi Nadia.'] }]);
  server = createApp({
    staff: {
      sessionVerifier: new TokenVerifier(),
      store: staff,
      credentialStore: noopCredentialStore,
      leadStore: unusedLeadStore,
      mailbox: { list },
      ai: {
        config: {
          enabled: true,
          apiKey: 'test-key-not-real',
          signingKey: 'test-key-not-real',
          modelId: 'test/model',
          workspaceIds: new Set(options.sites ?? [WORKSPACE]),
          ...(options.mailText ? { mailText: true } : {}),
        },
        siteContext: {
          siteContext: async () => ({
            siteId: WORKSPACE,
            slug: 'getcanadasim',
            name: 'Get Canada Sim',
            leadTypes: ['sim_order'],
          }),
        },
        reads,
        engine: {
          kind: 'fake',
          stream(input) {
            seen.push(input);
            return fake.stream(input);
          },
        },
        rateLimit: options.rateLimit ?? (async () => ({ allowed: true, retryAfterSeconds: 0 })),
        turns: { record },
      },
    },
  }).listen(0);
  const listening = server;
  await new Promise<void>((resolve) => listening.once('listening', resolve));
  const address = listening.address();
  if (address === null || typeof address === 'string') throw new Error('expected TCP server');
  baseUrl = `http://127.0.0.1:${address.port}/api/v1/staff/workspaces/${WORKSPACE}/ai`;
}

beforeEach(() => {
  staff = new MemoryStaffStore();
  seen = [];
  list.mockReset();
  list.mockResolvedValue({
    items: [mail('in', 'When does it ship? Call 647 555 0199.')],
    total: 1,
  });
  record.mockReset();
  record.mockResolvedValue(undefined);
  leadHint.mockReset();
  leadHint.mockResolvedValue({
    leadId: LEAD,
    reference: 'MS-101',
    name: 'Nadia Khan',
    stage: 'pending',
    leadType: 'sim_order',
  });
});

afterEach(async () => {
  const running = server;
  server = undefined;
  if (running) await new Promise<void>((resolve) => running.close(() => resolve()));
});

const ask = (body: Record<string, unknown>) =>
  fetch(`${baseUrl}/mail`, {
    method: 'POST',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: JSON.stringify({ leadId: LEAD, ...body }),
  });
const codeOf = async (response: Response) =>
  apiErrorResponseSchema.parse(await response.json()).error.code;
const capabilities = async () =>
  aiCapabilitiesResponseSchema.parse(
    await (
      await fetch(`${baseUrl}/capabilities`, { headers: { authorization: 'Bearer token' } })
    ).json(),
  );

describe('POST /workspaces/:id/ai/mail', () => {
  it('drafts a reply from the conversation, with no contact details, and records the turn', async () => {
    await start({ mailText: true, answer: 'Hi Nadia, it ships tomorrow.' });
    const response = await ask({ task: 'reply' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(aiMailResponseSchema.parse(await response.json()).draft).toEqual({
      body: 'Hi Nadia, it ships tomorrow.',
    });
    expect(list.mock.calls[0]?.[1]).toEqual({ page: 1, leadId: LEAD });
    const sent = JSON.stringify(seen[0]?.messages);
    expect(sent).toContain('When does it ship?');
    expect(sent).not.toContain('0199');
    expect(seen[0]?.tools).toEqual({});
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'completed', toolCalls: 0, records: 1 }),
    );
    expect(JSON.stringify(record.mock.calls)).not.toContain('ships');
  });

  it('without the switch reads no mail: no reply or summary, but it still writes', async () => {
    await start({ answer: 'Subject: Your SIM\n\nHi Nadia.' });
    for (const task of ['reply', 'summary']) {
      const refused = await ask({ task });
      expect(refused.status).toBe(409);
      expect(await codeOf(refused)).toBe('feature_not_ready');
    }
    const written = await ask({ task: 'write', instruction: 'Say it ships tomorrow.' });
    expect(aiMailResponseSchema.parse(await written.json()).draft).toEqual({
      subject: 'Your SIM',
      body: 'Hi Nadia.',
    });
    expect(list).not.toHaveBeenCalled();
    expect((await capabilities()).mail).toEqual({ reads: false });
  });

  it('summarises, and has nothing to answer where the customer never wrote', async () => {
    await start({ mailText: true, answer: '- Wants a date.' });
    const summary = await ask({ task: 'summary' });
    expect(aiMailResponseSchema.parse(await summary.json()).summary).toBe('- Wants a date.');
    list.mockResolvedValue({ items: [mail('out', 'Hello')], total: 1 });
    expect((await ask({ task: 'reply' })).status).toBe(409);
    expect(seen).toHaveLength(1);
    expect((await capabilities()).mail).toEqual({ reads: true });
  });

  it('refuses a role that cannot email customers, before reading anything', async () => {
    staff.access = { ...staff.access, roles: ['viewer'] };
    await start({ mailText: true });
    expect((await ask({ task: 'reply' })).status).toBe(403);
    expect(list).not.toHaveBeenCalled();
    expect(leadHint).not.toHaveBeenCalled();
    expect(seen).toHaveLength(0);
  });

  it('answers 404 for a lead of another site, or one that is archived or erased', async () => {
    leadHint.mockResolvedValue(undefined);
    await start({ mailText: true });
    const response = await ask({ task: 'summary' });
    expect(response.status).toBe(404);
    expect(seen).toHaveLength(0);
  });

  it('is off for a site that is not listed', async () => {
    await start({ sites: [] });
    const response = await ask({ task: 'write', instruction: 'Hello' });
    expect(response.status).toBe(503);
    expect(seen).toHaveLength(0);
  });

  it('spends the chat’s own budgets and stops at them, or when they cannot be read', async () => {
    const buckets: string[] = [];
    await start({
      rateLimit: async (input) => {
        buckets.push(input.bucketKey);
        return { allowed: !input.bucketKey.startsWith('ai_site_day'), retryAfterSeconds: 30 };
      },
    });
    const response = await ask({ task: 'write', instruction: 'Hello' });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('30');
    expect(buckets).toEqual([
      `ai_actor:${ACTOR}:${WORKSPACE}`,
      `ai_site:${WORKSPACE}`,
      `ai_site_day:${WORKSPACE}`,
    ]);
    expect(seen).toHaveLength(0);
  });

  it('gives nothing to a member whose role was taken away while it wrote', async () => {
    const engine: AssistantEngine = {
      kind: 'fake',
      async *stream() {
        staff.access = { ...staff.access, roles: ['viewer'] };
        yield { type: 'text', text: 'Hi Nadia.' };
        yield { type: 'finish' };
      },
    };
    await start({ engine });
    const response = await ask({ task: 'write', instruction: 'Hello' });
    expect(response.status).toBe(403);
    expect(await response.text()).not.toContain('Nadia');
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'access_lost' }));
  });

  it('fails plainly on an empty answer and refuses a malformed request', async () => {
    await start({ answer: '  ' });
    expect((await ask({ task: 'write', instruction: 'Hello' })).status).toBe(503);
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'failed' }));
    expect((await ask({ task: 'write' })).status).toBe(400);
    expect((await ask({ task: 'send' })).status).toBe(400);
  });
});
