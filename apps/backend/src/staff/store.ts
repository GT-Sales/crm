import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import {
  auditEvents,
  type DatabaseClient,
  type StaffAccessRow,
  membershipRoles,
  memberships,
  roles,
  staffAccessSnapshot,
  type TenantTransaction,
  withActorTx,
  withTenantTx,
} from '@gt-sales/db';
import {
  membershipStatusSchema,
  staffPermissionNameSchema,
  staffRoleNameSchema,
  type AssignableMember,
  type PendingInvitation,
  type StaffWorkspace,
} from '@gt-sales/contracts';
import { permissionEffects, type StaffRoleName } from '@gt-sales/types';
import { z } from 'zod';

import { readStaffBranding } from '../branding/store.js';
import type { StaffAccessSnapshot, StaffAccessStore } from './authorization.js';
import { queueStaffInvitationEmail } from './invitation-email.js';

const permissionEffectSchema = z.enum(permissionEffects);

export function parseStaffAccess(row: StaffAccessRow): StaffAccessSnapshot {
  return {
    membershipId: row.membershipId,
    status: membershipStatusSchema.parse(row.status),
    roles: row.roleNames.map((name) => staffRoleNameSchema.parse(name)),
    permissions: row.permissionRows.map((permission) => ({
      name: staffPermissionNameSchema.parse(permission.name),
      effect: permissionEffectSchema.parse(permission.effect),
    })),
  };
}

interface StaffWorkspaceRow {
  [key: string]: unknown;
  id: string;
  slug: string;
  name: string;
  membershipId: string;
  roleNames: string[];
}

export interface BootstrapStaffInput {
  actorId: string;
  verifiedEmail: string;
  requestId: string;
}

/**
 * How long an invitation can be claimed, counted from when it was sent
 * (`memberships.created_at`). Mirrors the 14 days in
 * `app.accept_staff_invitations` (migration 0031); change both together.
 */
export const INVITATION_TTL_DAYS = 14;

export interface InviteStaffInput {
  actorId: string;
  workspaceId: string;
  normalizedEmail: string;
  roleNames: readonly StaffRoleName[];
  requestId: string;
  /** The caller queues one email for several sites in the same transaction. */
  withoutEmail?: true;
}

export type RevokeResult =
  | 'revoked'
  | 'already_revoked'
  | 'not_found'
  | 'self'
  /** The caller is no longer an active owner, so may no longer remove anyone. */
  | 'forbidden'
  /** Removing this owner would leave the site without one. */
  | 'last_owner';

/** What changing a member's roles came to. */
export type SetMemberRolesResult =
  | 'updated'
  | 'not_found'
  /** Owners do not change their own roles, so no one demotes themselves by mistake. */
  | 'self'
  /** The caller is no longer an active owner. */
  | 'forbidden'
  /** Taking the owner role away would leave the site without one. */
  | 'last_owner';

/** The owner's view of the team: invitations not yet accepted and members' roles (Settings → Team). */
export interface StaffInvitationStore {
  /** Owner: replaces an active member's roles, audited. */
  setMemberRoles(input: {
    actorId: string;
    workspaceId: string;
    membershipId: string;
    roleNames: readonly StaffRoleName[];
    requestId: string;
  }): Promise<SetMemberRolesResult>;
  /** Owner: invitations not yet accepted and still claimable. */
  listInvitations(input: { actorId: string; workspaceId: string }): Promise<PendingInvitation[]>;
  /**
   * Emails a pending invitation again; its 14 days are not reset. `mayGive`
   * is asked about the invitation's roles: `forbidden` when it says no.
   */
  resendInvitation(input: {
    actorId: string;
    workspaceId: string;
    membershipId: string;
    requestId: string;
    mayGive?: (roles: readonly StaffRoleName[]) => boolean;
  }): Promise<'queued' | 'not_found' | 'forbidden'>;
}

export interface StaffStore extends StaffAccessStore {
  bootstrapStaff(input: BootstrapStaffInput): Promise<StaffWorkspace[]>;
  inviteStaff(input: InviteStaffInput): Promise<string>;
  revokeStaff(input: {
    actorId: string;
    workspaceId: string;
    membershipId: string;
    requestId: string;
  }): Promise<RevokeResult>;
  /**
   * Active staff members as assignee options: actor and membership ids, roles
   * and the name each chose for themselves; never an email.
   */
  listAssignableMembers(workspaceId: string, actorId: string): Promise<AssignableMember[]>;
  /** Sets the actor's own display name on each of their active memberships; returns how many. */
  setDisplayName(input: {
    actorId: string;
    displayName: string;
    requestId: string;
  }): Promise<number>;
}

type StaffDatabase = Pick<DatabaseClient, 'withActorTx' | 'withTenantTx' | 'staffAccessSnapshot'>;

const defaultStaffDatabase: StaffDatabase = { withActorTx, withTenantTx, staffAccessSnapshot };

/** The site's invitations not yet accepted and still claimable, newest first. */
async function pendingInvitationsIn(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<PendingInvitation[]> {
  const rows = await tx.execute<{
    [key: string]: unknown;
    membershipId: string;
    email: string;
    roles: string[];
    invitedAt: string | Date;
  }>(sql`
    select m.id as "membershipId", m.invited_email as "email",
      coalesce(array_agg(r.name order by r.name) filter (where r.name is not null), '{}') as "roles",
      m.created_at as "invitedAt"
    from app.memberships m
    left join app.membership_roles mr
      on mr.workspace_id = m.workspace_id and mr.membership_id = m.id
    left join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
    where m.workspace_id = ${workspaceId}
      and m.membership_type = 'staff' and m.status = 'pending'
      and m.invited_email is not null
      and m.created_at > now() - make_interval(days => ${INVITATION_TTL_DAYS})
    group by m.id
    order by m.created_at desc, m.id
  `);
  return rows.map((row) => {
    const invitedAt = new Date(row.invitedAt);
    return {
      membershipId: row.membershipId,
      email: row.email,
      roles: row.roles.map((role) => staffRoleNameSchema.parse(role)),
      invitedAt: invitedAt.toISOString(),
      expiresAt: new Date(
        invitedAt.getTime() + INVITATION_TTL_DAYS * 24 * 60 * 60 * 1000,
      ).toISOString(),
    };
  });
}

/**
 * Whether the actor is an active manager here now and the target is neither an
 * owner nor a manager. The target's row is locked first, so a role change that
 * is under way (which locks it too, below) is settled before its roles are read.
 */
async function managerMayRemove(
  tx: TenantTransaction,
  input: { actorId: string; workspaceId: string; membershipId: string },
): Promise<boolean> {
  await tx.execute(sql`
    select 1 from app.memberships m
    where m.workspace_id = ${input.workspaceId}
      and (m.id = ${input.membershipId} or m.user_id = ${input.actorId}::uuid)
    order by m.id
    for update of m
  `);
  const [row] = await tx.execute<{ [key: string]: unknown; allowed: boolean }>(sql`
    select exists (
      select 1 from app.memberships m
      join app.membership_roles mr on mr.workspace_id = m.workspace_id and mr.membership_id = m.id
      join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
      where m.workspace_id = ${input.workspaceId} and m.user_id = ${input.actorId}::uuid
        and m.membership_type = 'staff' and m.status = 'active' and r.name::text = 'manager'
    ) and not exists (
      select 1 from app.membership_roles mr
      join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
      where mr.workspace_id = ${input.workspaceId} and mr.membership_id = ${input.membershipId}
        and r.name::text in ('owner', 'manager')
    ) as allowed
  `);
  return row?.allowed === true;
}

export class DatabaseStaffStore implements StaffStore, StaffInvitationStore {
  constructor(private readonly database: StaffDatabase = defaultStaffDatabase) {}

  async bootstrapStaff(input: BootstrapStaffInput): Promise<StaffWorkspace[]> {
    return this.database.withActorTx(input.actorId, async (tx) => {
      // One statement: the invitations accepted first, then the verified
      // address recorded on every active membership where it changed (R9),
      // for staff notification mail; it is never returned.
      await tx.execute(sql`
        select app.record_staff_notification_email(${input.verifiedEmail})
        from (
          select app.accept_staff_invitations(${input.verifiedEmail}, ${input.requestId}) as accepted
        ) invitations
      `);
      const rows = await tx.execute<StaffWorkspaceRow>(sql`
        select
          workspace_id as "id",
          workspace_slug as "slug",
          workspace_name as "name",
          membership_id as "membershipId",
          role_names as "roleNames"
        from app.list_staff_workspaces()
      `);

      // Settings → Branding, read for every site at once (the switcher shows
      // each site's mark); none before migration 0058 is applied.
      const branding = await readStaffBranding(tx);
      return rows.map((row) => ({
        id: row.id,
        slug: row.slug,
        name: row.name,
        membershipId: row.membershipId,
        roles: staffRoleNameSchema.array().parse(row.roleNames),
        branding: branding.get(row.id) ?? null,
      }));
    });
  }

  async loadStaffAccess(
    actorId: string,
    workspaceId: string,
  ): Promise<StaffAccessSnapshot | undefined> {
    // Every staff request runs this before its data, and the pooler is remote:
    // one call to app.staff_access_snapshot (migration 0004) is one round trip,
    // where a tenant transaction around the same read cost four.
    const row = await this.database.staffAccessSnapshot({ actorId, workspaceId });
    if (!row) return undefined;

    return parseStaffAccess(row);
  }

  async inviteStaff(input: InviteStaffInput): Promise<string> {
    return this.database.withTenantTx(
      { actorId: input.actorId, workspaceId: input.workspaceId },
      async (tx) => {
        // An invitation that was never claimed in time cannot be claimed any
        // more (migration 0031) but would still hold the one pending slot for
        // this address, so a new invitation retires it first. A live one is left
        // alone and the insert below reports the conflict as before.
        await tx
          .update(memberships)
          .set({ status: 'revoked', revokedAt: new Date() })
          .where(
            and(
              eq(memberships.workspaceId, input.workspaceId),
              eq(memberships.membershipType, 'staff'),
              eq(memberships.status, 'pending'),
              sql`lower(${memberships.invitedEmail}) = ${input.normalizedEmail.toLowerCase()}`,
              sql`${memberships.createdAt} <= now() - make_interval(days => ${INVITATION_TTL_DAYS})`,
            ),
          );
        const [membership] = await tx
          .insert(memberships)
          .values({
            workspaceId: input.workspaceId,
            invitedEmail: input.normalizedEmail,
            membershipType: 'staff',
            status: 'pending',
          })
          .returning({ id: memberships.id, createdAt: memberships.createdAt });
        if (!membership) throw new Error('membership insert did not return an id');

        // A role added after a site was set up (Hiring, 13 Dec 2026) has no
        // row there yet: create the ones this invitation names, once.
        await tx
          .insert(roles)
          .values(input.roleNames.map((name) => ({ workspaceId: input.workspaceId, name })))
          .onConflictDoNothing({ target: [roles.workspaceId, roles.name] });
        const roleRows = await tx
          .select({ id: roles.id, name: roles.name })
          .from(roles)
          .where(
            and(eq(roles.workspaceId, input.workspaceId), inArray(roles.name, input.roleNames)),
          );
        if (roleRows.length !== new Set(input.roleNames).size) {
          throw new Error('workspace role seed is incomplete');
        }
        await tx.insert(membershipRoles).values(
          roleRows.map((role) => ({
            workspaceId: input.workspaceId,
            membershipId: membership.id,
            roleId: role.id,
          })),
        );
        await tx.insert(auditEvents).values({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          actorLabel: 'staff actor',
          action: 'membership.invited',
          entity: 'membership',
          entityId: membership.id,
          requestId: input.requestId,
          after: { status: 'pending', roles: input.roleNames },
        });
        if (input.withoutEmail) return membership.id;
        // The invitation email, in the same transaction: no invitation without
        // its mail, no mail for an invitation that rolled back.
        await queueStaffInvitationEmail(tx, {
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          membershipId: membership.id,
          toAddress: input.normalizedEmail,
          roles: input.roleNames,
          invitedAt: membership.createdAt,
          ttlDays: INVITATION_TTL_DAYS,
          dedupeSuffix: '0',
        });

        return membership.id;
      },
    );
  }

  async revokeStaff(input: {
    actorId: string;
    workspaceId: string;
    membershipId: string;
    requestId: string;
  }): Promise<RevokeResult> {
    return this.database.withTenantTx(
      { actorId: input.actorId, workspaceId: input.workspaceId },
      async (tx) => {
        // Serialised per site: the site's active owners are locked (in id
        // order, so two removals cannot wait on each other) before anything is
        // decided, so two owners removing each other at once take turns, and
        // the second finds its own membership already revoked. Who may
        // remove whom (`staff.remove`: an owner anyone, a manager agents) was
        // checked in part before this transaction and is settled here.
        const owners = await tx.execute<{ id: string; userId: string | null }>(sql`
          select m.id, m.user_id as "userId"
          from app.memberships m
          where m.workspace_id = ${input.workspaceId}
            and m.membership_type = 'staff' and m.status = 'active'
            and exists (
              select 1
              from app.membership_roles mr
              join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
              where mr.workspace_id = m.workspace_id and mr.membership_id = m.id
                and r.name = 'owner'
            )
          order by m.id
          for update of m
        `);
        const actorIsOwner = owners.some((owner) => owner.userId === input.actorId);

        const [target] = await tx
          .select({ id: memberships.id, status: memberships.status, userId: memberships.userId })
          .from(memberships)
          .where(
            and(
              eq(memberships.workspaceId, input.workspaceId),
              eq(memberships.id, input.membershipId),
              eq(memberships.membershipType, 'staff'),
            ),
          )
          .limit(1);
        if (!actorIsOwner && !(await managerMayRemove(tx, input))) return 'forbidden';
        if (!target) return 'not_found';
        if (target.userId === input.actorId) return 'self';
        if (target.status === 'revoked') return 'already_revoked';
        if (
          owners.some((owner) => owner.id === target.id) &&
          !owners.some((owner) => owner.id !== target.id)
        ) {
          return 'last_owner';
        }

        await tx
          .update(memberships)
          .set({ status: 'revoked', revokedAt: new Date() })
          .where(
            and(
              eq(memberships.workspaceId, input.workspaceId),
              eq(memberships.id, input.membershipId),
            ),
          );
        await tx.insert(auditEvents).values({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          actorLabel: 'staff actor',
          action: 'membership.revoked',
          entity: 'membership',
          entityId: input.membershipId,
          requestId: input.requestId,
          before: { status: target.status },
          after: { status: 'revoked' },
        });
        return 'revoked';
      },
    );
  }

  async setMemberRoles(input: {
    actorId: string;
    workspaceId: string;
    membershipId: string;
    roleNames: readonly StaffRoleName[];
    requestId: string;
  }): Promise<SetMemberRolesResult> {
    return this.database.withTenantTx(
      { actorId: input.actorId, workspaceId: input.workspaceId },
      async (tx) => {
        // The site's active owners are locked first, as revokeStaff does, so
        // two owners changing each other at once take turns and the site
        // always keeps one. `staff.roles.manage` was checked before this
        // transaction and is checked again here against the locked rows.
        const owners = await tx.execute<{ id: string; userId: string | null }>(sql`
          select m.id, m.user_id as "userId"
          from app.memberships m
          where m.workspace_id = ${input.workspaceId}
            and m.membership_type = 'staff' and m.status = 'active'
            and exists (
              select 1
              from app.membership_roles mr
              join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
              where mr.workspace_id = m.workspace_id and mr.membership_id = m.id
                and r.name = 'owner'
            )
          order by m.id
          for update of m
        `);
        if (!owners.some((owner) => owner.userId === input.actorId)) return 'forbidden';

        const [target] = await tx
          .select({ id: memberships.id, userId: memberships.userId })
          .from(memberships)
          .where(
            and(
              eq(memberships.workspaceId, input.workspaceId),
              eq(memberships.id, input.membershipId),
              eq(memberships.membershipType, 'staff'),
              eq(memberships.status, 'active'),
            ),
          )
          .limit(1)
          .for('update');
        if (!target) return 'not_found';
        if (target.userId === input.actorId) return 'self';
        const wasOwner = owners.some((owner) => owner.id === target.id);
        if (
          wasOwner &&
          !input.roleNames.includes('owner') &&
          !owners.some((owner) => owner.id !== target.id)
        ) {
          return 'last_owner';
        }

        const before = await tx.execute<{ name: StaffRoleName }>(sql`
          select r.name::text as name
          from app.membership_roles mr
          join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
          where mr.workspace_id = ${input.workspaceId} and mr.membership_id = ${target.id}
          order by r.name
        `);

        // A role added after the site was set up has no row there yet.
        await tx
          .insert(roles)
          .values(input.roleNames.map((name) => ({ workspaceId: input.workspaceId, name })))
          .onConflictDoNothing({ target: [roles.workspaceId, roles.name] });
        const roleRows = await tx
          .select({ id: roles.id })
          .from(roles)
          .where(
            and(
              eq(roles.workspaceId, input.workspaceId),
              inArray(roles.name, [...input.roleNames]),
            ),
          );
        if (roleRows.length !== new Set(input.roleNames).size) {
          throw new Error('workspace role seed is incomplete');
        }
        await tx
          .delete(membershipRoles)
          .where(
            and(
              eq(membershipRoles.workspaceId, input.workspaceId),
              eq(membershipRoles.membershipId, target.id),
            ),
          );
        await tx.insert(membershipRoles).values(
          roleRows.map((role) => ({
            workspaceId: input.workspaceId,
            membershipId: target.id,
            roleId: role.id,
          })),
        );
        await tx.insert(auditEvents).values({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          actorLabel: 'staff actor',
          action: 'membership.roles_changed',
          entity: 'membership',
          entityId: target.id,
          requestId: input.requestId,
          before: { roles: before.map((row) => row.name) },
          after: { roles: [...input.roleNames] },
        });
        return 'updated';
      },
    );
  }

  async setDisplayName(input: {
    actorId: string;
    displayName: string;
    requestId: string;
  }): Promise<number> {
    // The runtime role reaches one site per transaction, so each membership
    // is renamed in its own; the sites come from the same bootstrap function
    // sign-in uses, which lists only active memberships.
    const workspaceIds = await this.database.withActorTx(input.actorId, async (tx) => {
      const rows = await tx.execute<{ [key: string]: unknown; workspaceId: string }>(sql`
        select workspace_id as "workspaceId" from app.list_staff_workspaces()
      `);
      return rows.map((row) => row.workspaceId);
    });

    let renamed = 0;
    for (const workspaceId of workspaceIds) {
      renamed += await this.database.withTenantTx(
        { actorId: input.actorId, workspaceId },
        async (tx) => {
          const updated = await tx
            .update(memberships)
            .set({ displayName: input.displayName })
            .where(
              and(
                eq(memberships.workspaceId, workspaceId),
                eq(memberships.userId, input.actorId),
                eq(memberships.membershipType, 'staff'),
                eq(memberships.status, 'active'),
              ),
            )
            .returning({ id: memberships.id });
          const membership = updated[0];
          if (!membership) return 0;
          await tx.insert(auditEvents).values({
            workspaceId,
            actorId: input.actorId,
            actorLabel: 'staff actor',
            action: 'membership.display_name_set',
            entity: 'membership',
            entityId: membership.id,
            requestId: input.requestId,
            after: { displayName: input.displayName },
          });
          return 1;
        },
      );
    }
    return renamed;
  }

  listInvitations(input: { actorId: string; workspaceId: string }): Promise<PendingInvitation[]> {
    return this.database.withTenantTx(input, (tx) => pendingInvitationsIn(tx, input.workspaceId));
  }

  async resendInvitation(input: {
    actorId: string;
    workspaceId: string;
    membershipId: string;
    requestId: string;
    mayGive?: (roles: readonly StaffRoleName[]) => boolean;
  }): Promise<'queued' | 'not_found' | 'forbidden'> {
    return this.database.withTenantTx(
      { actorId: input.actorId, workspaceId: input.workspaceId },
      async (tx) => {
        const [invitation] = (await pendingInvitationsIn(tx, input.workspaceId)).filter(
          (row) => row.membershipId === input.membershipId,
        );
        if (!invitation) return 'not_found';
        if (input.mayGive && !input.mayGive(invitation.roles)) return 'forbidden';
        await queueStaffInvitationEmail(tx, {
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          membershipId: invitation.membershipId,
          toAddress: invitation.email,
          roles: invitation.roles,
          invitedAt: new Date(invitation.invitedAt),
          ttlDays: INVITATION_TTL_DAYS,
          dedupeSuffix: input.requestId,
        });
        await tx.insert(auditEvents).values({
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          actorLabel: 'staff actor',
          action: 'membership.invitation_resent',
          entity: 'membership',
          entityId: invitation.membershipId,
          requestId: input.requestId,
        });
        return 'queued';
      },
    );
  }

  listAssignableMembers(workspaceId: string, actorId: string): Promise<AssignableMember[]> {
    return this.database.withTenantTx({ workspaceId, actorId }, async (tx) => {
      const rows = await tx
        .select({
          membershipId: memberships.id,
          userId: memberships.userId,
          displayName: memberships.displayName,
          roleName: roles.name,
        })
        .from(memberships)
        .leftJoin(
          membershipRoles,
          and(
            eq(membershipRoles.workspaceId, memberships.workspaceId),
            eq(membershipRoles.membershipId, memberships.id),
          ),
        )
        .leftJoin(
          roles,
          and(
            eq(roles.workspaceId, membershipRoles.workspaceId),
            eq(roles.id, membershipRoles.roleId),
          ),
        )
        .where(
          and(
            eq(memberships.workspaceId, workspaceId),
            eq(memberships.membershipType, 'staff'),
            eq(memberships.status, 'active'),
          ),
        )
        .orderBy(asc(memberships.createdAt));

      const byMembership = new Map<string, AssignableMember>();
      for (const row of rows) {
        // An active membership always has its user (memberships_identity_state_check).
        if (!row.userId) continue;
        const entry = byMembership.get(row.membershipId) ?? {
          membershipId: row.membershipId,
          actorId: row.userId,
          displayName: row.displayName,
          roles: [],
          isSelf: row.userId === actorId,
        };
        if (row.roleName) entry.roles.push(staffRoleNameSchema.parse(row.roleName));
        byMembership.set(row.membershipId, entry);
      }
      return [...byMembership.values()];
    });
  }
}
