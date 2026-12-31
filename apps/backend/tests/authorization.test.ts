import { describe, expect, it } from 'vitest';
import { staffPermissionNames, staffRoleNames } from '@gt-sales/types';

import {
  createAuthorize,
  decideAccess,
  type StaffAccessSnapshot,
  type StaffAccessStore,
} from '../src/staff/authorization.js';

const ACTOR = '20000000-0000-4000-8000-000000000001';
const WORKSPACE_A = '10000000-0000-4000-8000-000000000001';
const WORKSPACE_B = '10000000-0000-4000-8000-000000000002';

class MemoryAccessStore implements StaffAccessStore {
  readonly rows = new Map<string, StaffAccessSnapshot>();

  async loadStaffAccess(actorId: string, workspaceId: string) {
    return this.rows.get(`${actorId}:${workspaceId}`);
  }
}

function activeAccess(
  roles: StaffAccessSnapshot['roles'],
  permissions: StaffAccessSnapshot['permissions'] = [],
): StaffAccessSnapshot {
  return {
    membershipId: '30000000-0000-4000-8000-000000000001',
    status: 'active',
    roles,
    permissions,
  };
}

describe('central staff authorization', () => {
  it('denies an owner in workspace A from reading workspace B without membership', async () => {
    const store = new MemoryAccessStore();
    store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess(['owner']));
    const authorize = createAuthorize({ accessStore: store });

    await expect(
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_B, action: 'workspace.read' }),
    ).resolves.toEqual({ allowed: false, reason: 'membership_missing' });
  });

  it('denies a pending or revoked membership before looking at roles', async () => {
    const store = new MemoryAccessStore();
    const authorize = createAuthorize({ accessStore: store });
    for (const status of ['pending', 'revoked'] as const) {
      store.rows.set(`${ACTOR}:${WORKSPACE_A}`, { ...activeAccess(['owner']), status });
      await expect(
        authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'workspace.read' }),
      ).resolves.toEqual({ allowed: false, reason: `membership_${status}` });
    }
  });

  it('lets owners, managers and agents reveal a sealed value; no retired role or permission grants it', async () => {
    const store = new MemoryAccessStore();
    const authorize = createAuthorize({ accessStore: store });
    const reveal = () =>
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'sensitive.reveal' });

    for (const role of ['owner', 'manager', 'leads'] as const) {
      store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess([role]));
      await expect(reveal()).resolves.toMatchObject({ allowed: true, reason: 'role_allowed' });
    }

    for (const role of ['orders', 'partners', 'finance', 'content', 'viewer'] as const) {
      store.rows.set(
        `${ACTOR}:${WORKSPACE_A}`,
        activeAccess(
          [role],
          [
            { name: 'document_download', effect: 'allow' },
            { name: 'financial_data', effect: 'allow' },
            { name: 'bulk_export', effect: 'allow' },
            { name: 'deletion', effect: 'allow' },
            { name: 'invoice_approval', effect: 'allow' },
            { name: 'integration_management', effect: 'allow' },
          ],
        ),
      );
      await expect(reveal()).resolves.toEqual({ allowed: false, reason: 'permission_denied' });
    }
  });

  it('grants the documents override to the owner and the Orders role only, never by an individual permission', async () => {
    const store = new MemoryAccessStore();
    const authorize = createAuthorize({ accessStore: store });
    const override = () =>
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'order.override' });
    const everyPermission = staffPermissionNames.map((name) => ({
      name,
      effect: 'allow' as const,
    }));

    for (const role of ['owner', 'orders'] as const) {
      store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess([role]));
      await expect(override()).resolves.toMatchObject({ allowed: true, reason: 'role_allowed' });
    }
    for (const role of ['leads', 'partners', 'finance', 'content', 'viewer'] as const) {
      store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess([role], everyPermission));
      await expect(override()).resolves.toEqual({ allowed: false, reason: 'permission_denied' });
    }
    // A member holding Leads and Orders together has it through Orders.
    store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess(['leads', 'orders']));
    await expect(override()).resolves.toMatchObject({ allowed: true });
  });

  it('reserves lead imports for owners even with every individual permission', () => {
    const grants = staffPermissionNames.map((name) => ({ name, effect: 'allow' as const }));
    for (const role of staffRoleNames) {
      expect(decideAccess(activeAccess([role], grants), 'lead.import').allowed).toBe(
        role === 'owner',
      );
    }
  });

  it('lets only the owner export leads, and anyone with the bulk export permission', () => {
    const exportOf = (access: StaffAccessSnapshot) => decideAccess(access, 'lead.export');

    expect(exportOf(activeAccess(['owner']))).toMatchObject({
      allowed: true,
      reason: 'role_allowed',
    });
    // Every other permission together does not grant it.
    const others = staffPermissionNames
      .filter((name) => name !== 'bulk_export')
      .map((name) => ({ name, effect: 'allow' as const }));
    for (const role of staffRoleNames.filter((name) => name !== 'owner')) {
      expect(exportOf(activeAccess([role], others))).toEqual({
        allowed: false,
        reason: 'permission_denied',
      });
      expect(
        exportOf(activeAccess([role], [{ name: 'bulk_export', effect: 'allow' }])),
      ).toMatchObject({ allowed: true, reason: 'individual_allowed' });
    }
    // A deny wins over the role, the owner's included, and over an allow.
    for (const role of ['owner', 'leads'] as const) {
      expect(
        exportOf(
          activeAccess(
            [role],
            [
              { name: 'bulk_export', effect: 'allow' },
              { name: 'bulk_export', effect: 'deny' },
            ],
          ),
        ),
      ).toEqual({ allowed: false, reason: 'permission_denied' });
    }
    // The permission still covers the older `export.bulk` action, and grants nothing else.
    const viewerWithExport = activeAccess(['viewer'], [{ name: 'bulk_export', effect: 'allow' }]);
    expect(decideAccess(viewerWithExport, 'export.bulk').allowed).toBe(true);
    expect(decideAccess(viewerWithExport, 'lead.manage').allowed).toBe(false);
    expect(decideAccess(viewerWithExport, 'revenue.view').allowed).toBe(false);
    expect(decideAccess(activeAccess(['leads']), 'export.bulk').allowed).toBe(false);
  });

  it('shows money (revenue.view) to the owner only, never through another role or a permission', async () => {
    const store = new MemoryAccessStore();
    const authorize = createAuthorize({ accessStore: store });
    const revenue = () =>
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'revenue.view' });
    const everyPermission = staffPermissionNames.map((name) => ({
      name,
      effect: 'allow' as const,
    }));

    store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess(['owner']));
    await expect(revenue()).resolves.toMatchObject({ allowed: true, reason: 'role_allowed' });
    for (const role of ['leads', 'orders', 'partners', 'finance', 'content', 'viewer'] as const) {
      store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess([role], everyPermission));
      await expect(revenue()).resolves.toEqual({ allowed: false, reason: 'permission_denied' });
    }
  });

  it('denies the Orders role a document download without an individual permission', async () => {
    const store = new MemoryAccessStore();
    store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess(['orders']));
    const authorize = createAuthorize({ accessStore: store });

    await expect(
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'document.download' }),
    ).resolves.toEqual({ allowed: false, reason: 'permission_denied' });
  });

  it('allows an individually granted privileged permission alongside ordinary work', async () => {
    const store = new MemoryAccessStore();
    store.rows.set(
      `${ACTOR}:${WORKSPACE_A}`,
      activeAccess(['orders'], [{ name: 'document_download', effect: 'allow' }]),
    );
    const authorize = createAuthorize({ accessStore: store });
    // Owner decision (25 Oct 2026): no multi-factor step, so the grant alone
    // is enough for a privileged action.
    await expect(
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'document.download' }),
    ).resolves.toMatchObject({ allowed: true, reason: 'individual_allowed' });
    await expect(
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'order.manage' }),
    ).resolves.toMatchObject({ allowed: true, reason: 'role_allowed' });
  });

  it('lets an explicit deny override a role allow', async () => {
    const store = new MemoryAccessStore();
    const authorize = createAuthorize({ accessStore: store });
    store.rows.set(
      `${ACTOR}:${WORKSPACE_A}`,
      activeAccess(['owner'], [{ name: 'document_download', effect: 'deny' }]),
    );
    await expect(
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'document.download' }),
    ).resolves.toEqual({ allowed: false, reason: 'permission_denied' });
  });

  it('allows a Finance member a privileged finance action', async () => {
    const store = new MemoryAccessStore();
    store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess(['finance']));
    const authorize = createAuthorize({ accessStore: store });

    await expect(
      authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action: 'financial.read' }),
    ).resolves.toMatchObject({ allowed: true, reason: 'role_allowed' });
  });

  it('allows an Owner every privileged action on the signed-in session alone', async () => {
    const store = new MemoryAccessStore();
    store.rows.set(`${ACTOR}:${WORKSPACE_A}`, activeAccess(['owner']));
    const authorize = createAuthorize({ accessStore: store });

    for (const action of ['staff.invite', 'record.delete', 'integration.manage'] as const) {
      await expect(
        authorize({ actorId: ACTOR, workspaceId: WORKSPACE_A, action }),
      ).resolves.toMatchObject({ allowed: true, reason: 'role_allowed' });
    }
  });

  it('hiring.manage (applications, CVs, job posts) is for the owner, managers, agents and the old Hiring role, never a permission', () => {
    const everyPermission = staffPermissionNames.map((name) => ({
      name,
      effect: 'allow' as const,
    }));
    for (const role of staffRoleNames) {
      const hires = ['owner', 'manager', 'leads', 'hiring'].includes(role);
      expect(decideAccess(activeAccess([role]), 'hiring.manage').allowed).toBe(hires);
      expect(decideAccess(activeAccess([role], everyPermission), 'hiring.manage').allowed).toBe(
        hires,
      );
    }
  });

  it('the Hiring role reads the site and works Hiring, and nothing else', () => {
    const hiring = activeAccess(['hiring']);
    expect(decideAccess(hiring, 'workspace.read').allowed).toBe(true);
    expect(decideAccess(hiring, 'hiring.manage').allowed).toBe(true);
    for (const action of [
      'lead.manage',
      'order.manage',
      'financial.read',
      'revenue.view',
      'lead.export',
      'staff.invite',
    ] as const) {
      expect(decideAccess(hiring, action).allowed).toBe(false);
    }
  });

  it('property.manage is allowed for owner and denied for every other role', () => {
    const everyPermission = staffPermissionNames.map((name) => ({
      name,
      effect: 'allow' as const,
    }));
    for (const role of staffRoleNames) {
      expect(decideAccess(activeAccess([role]), 'property.manage').allowed).toBe(role === 'owner');
      // No individual permission grants it either.
      expect(decideAccess(activeAccess([role], everyPermission), 'property.manage').allowed).toBe(
        role === 'owner',
      );
    }
  });
});
