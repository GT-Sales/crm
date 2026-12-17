import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiErrorResponseSchema,
  SITE_LOGO_MAX_CHARS,
  siteBrandingResponseSchema,
  type StaffWorkspace,
} from '@gt-sales/contracts';
import type { StaffRoleName } from '@gt-sales/types';

import { createApp } from '../src/app.js';
import type { StaffSessionVerifier, VerifiedStaffSession } from '../src/auth/session.js';
import type { BrandingStore } from '../src/branding/store.js';
import type { LeadStore } from '../src/leads/store.js';
import type { StaffAccessSnapshot } from '../src/staff/authorization.js';
import type { StaffStore } from '../src/staff/store.js';
import type { WebsiteCredentialStore } from '../src/website/store.js';

const ACTOR = '20000000-0000-4000-8000-000000000e57';
const WORKSPACE = '10000000-0000-4000-8000-000000000e57';
const MEMBERSHIP = '30000000-0000-4000-8000-000000000e57';
const PNG = 'data:image/png;base64,iVBORw0KGgo=';

const workspace: StaffWorkspace = {
  id: WORKSPACE,
  slug: 'getcanadasim',
  name: 'Get Canada Sim',
  membershipId: MEMBERSHIP,
  roles: ['owner'],
};

class TokenVerifier implements StaffSessionVerifier {
  readonly sessions = new Map<string, VerifiedStaffSession>([
    ['token', { actorId: ACTOR, verifiedEmail: 'owner@example.test' }],
  ]);
  async verify(accessToken: string) {
    return this.sessions.get(accessToken);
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

const leadStore: LeadStore = {
  readLead: vi.fn(async () => ({ status: 'grant_invalid' as const })),
  createLead: vi.fn(),
  updateLead: vi.fn(),
  listLeads: vi.fn(),
};

const noopCredentialStore: WebsiteCredentialStore = {
  createCredential: async () => {
    throw new Error('unused');
  },
  listCredentials: async () => [],
  revokeCredential: async () => ({ status: 'not_found' }),
};

let server: Server;
let baseUrl: string;
let staff: MemoryStaffStore;
let branding: { save: ReturnType<typeof vi.fn<BrandingStore['save']>> };

beforeEach(async () => {
  staff = new MemoryStaffStore();
  branding = { save: vi.fn<BrandingStore['save']>(async (_ctx, input) => input) };
  server = createApp({
    staff: {
      sessionVerifier: new TokenVerifier(),
      store: staff,
      credentialStore: noopCredentialStore,
      leadStore,
      brandingStore: branding,
    },
  }).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected TCP server');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const put = (body: unknown) =>
  fetch(`${baseUrl}/api/v1/staff/workspaces/${WORKSPACE}/branding`, {
    method: 'PUT',
    headers: { authorization: 'Bearer token', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const errorOf = async (response: Response) =>
  apiErrorResponseSchema.parse(await response.json()).error;

const asRole = (role: StaffRoleName) => {
  staff.access = { ...staff.access, roles: [role] };
};

describe('PUT …/branding', () => {
  it("saves the owner's colour, lower-cased, and logo", async () => {
    const response = await put({ accentColor: '#0F766E', logo: PNG });
    expect(response.status).toBe(200);
    const body = siteBrandingResponseSchema.parse(await response.json());
    expect(body.branding).toEqual({ accentColor: '#0f766e', logo: PNG });
    expect(branding.save).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WORKSPACE, actorId: ACTOR }),
      { accentColor: '#0f766e', logo: PNG },
    );
  });

  it('refuses anyone who may not manage integrations', async () => {
    for (const role of ['leads', 'orders', 'viewer', 'content'] as const) {
      asRole(role);
      const response = await put({ accentColor: null, logo: null });
      expect(response.status, role).toBe(403);
      expect((await errorOf(response)).code).toBe('permission_denied');
    }
    expect(branding.save).not.toHaveBeenCalled();
  });

  it('refuses a body that is not a colour and a raster logo', async () => {
    for (const body of [
      { accentColor: 'red', logo: null },
      { accentColor: null, logo: 'https://example.com/logo.png' },
      { accentColor: null },
    ]) {
      const response = await put(body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect((await errorOf(response)).code).toBe('invalid_request');
    }
    expect(branding.save).not.toHaveBeenCalled();
  });

  it('takes a logo at the largest size the contract allows, and refuses one past it', async () => {
    const prefix = 'data:image/png;base64,';
    const largest = prefix + 'A'.repeat(SITE_LOGO_MAX_CHARS - prefix.length);
    const accepted = await put({ accentColor: null, logo: largest });
    expect(accepted.status).toBe(200);
    expect(branding.save).toHaveBeenCalledTimes(1);

    const tooBig = await put({ accentColor: null, logo: largest + 'AAAA' });
    expect(tooBig.status).toBe(400);
    expect((await errorOf(tooBig)).code).toBe('invalid_request');
  });

  it('answers 409 branding_not_ready before the migration is applied', async () => {
    branding.save.mockResolvedValueOnce('not_ready');
    const response = await put({ accentColor: '#2563eb', logo: null });
    expect(response.status).toBe(409);
    expect((await errorOf(response)).code).toBe('branding_not_ready');
  });
});
