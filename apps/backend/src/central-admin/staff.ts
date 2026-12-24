import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  auditEvents,
  staffAccessSnapshot,
  withActorTx,
  withTenantTx,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  centralStaffResponseSchema,
  type CentralInviteRequest,
  type CentralInviteResponse,
  type CentralStaffRequest,
  type CentralStaffResponse,
} from '@gt-sales/contracts';
import { stillAuthorized } from './store.js';
import { queueStaffInvitationEmail } from '../staff/invitation-email.js';
import { DatabaseStaffStore, INVITATION_TTL_DAYS } from '../staff/store.js';

type Membership = CentralStaffResponse['membership'];

// Exact match on a verified address or an unexpired invitation. Never expose the stored address.
async function findMembership(
  tx: TenantTransaction,
  workspaceId: string,
  email: string,
  actorId: string,
) {
  const rows = await tx.execute(sql`
   select m.id as "membershipId",m.status,coalesce(m.user_id=${actorId}::uuid,false) as "isSelf",
     array(select r.name::text from app.membership_roles mr join app.roles r
       on r.workspace_id=mr.workspace_id and r.id=mr.role_id
       where mr.workspace_id=m.workspace_id and mr.membership_id=m.id order by r.name) as roles
   from app.memberships m where m.workspace_id=${workspaceId} and m.membership_type='staff'
     and ((m.status='active' and m.notification_email=${email}) or
          (m.status='pending' and lower(m.invited_email)=${email}
            and m.created_at>now()-make_interval(days=>${INVITATION_TTL_DAYS})))
   order by m.id limit 2 for update of m
 `);
  if (rows.length > 1) return 'conflict' as const;
  return centralStaffResponseSchema.shape.membership.parse(rows[0] ?? null);
}

export function centralStaffAction(input: CentralStaffRequest) {
  switch (input.operation) {
    case 'revoke':
      return 'staff.remove';
    case 'update':
      return 'staff.roles.manage';
    default:
      return 'staff.invite';
  }
}

export async function lockCentralOwner(
  tx: TenantTransaction,
  { actorId, workspaceId, requestId }: { actorId: string; workspaceId: string; requestId: string },
  action: ReturnType<typeof centralStaffAction>,
  audit: 'central.staff.check' | 'central.models.save',
) {
  // Serialize owners in the same order as the site store.
  const owners = await tx.execute(sql`
     select m.user_id from app.memberships m where m.workspace_id=${workspaceId}
       and m.status='active' and m.membership_type='staff'
       and exists(select 1 from app.membership_roles mr join app.roles r
         on r.workspace_id=mr.workspace_id and r.id=mr.role_id
         where mr.workspace_id=m.workspace_id and mr.membership_id=m.id and r.name='owner')
     order by m.id for update of m
   `);
  // A concurrent demotion edits membership_roles, not the locked membership
  // itself. A fresh statement sees changes committed while we waited.
  const allowed =
    owners.some((row) => row['user_id'] === actorId) &&
    (await stillAuthorized(tx, actorId, [workspaceId], [action]));
  // The audit function rechecks the global grant and holds it through commit.
  const [grant] = await tx.execute(sql`
      select app.record_central_admin_decision(
        ${requestId},${audit},${allowed ? 'allowed' : 'site_denied'},${allowed ? workspaceId : null}
      ) as outcome
    `);
  return allowed && grant?.['outcome'] === 'allowed';
}
/** The site's staff commands, audit and outbox on an open, locked transaction. */
function staffStoreIn(tx: TenantTransaction, scope: { actorId: string; workspaceId: string }) {
  return new DatabaseStaffStore({
    withActorTx,
    staffAccessSnapshot,
    withTenantTx: async (ctx, run) => {
      if (ctx.actorId !== scope.actorId || ctx.workspaceId !== scope.workspaceId)
        throw new Error('Unexpected staff scope');
      return run(tx);
    },
  });
}

const sentSchema = z.object({ name: z.string().min(1), invitedAt: z.coerce.date() });

/**
 * Invites one address to several sites in one transaction, with one email that
 * names them all: signing in accepts every waiting invitation at once
 * (`app.accept_staff_invitations`). A site that refuses is reported and left
 * out; any error undoes them all, so no invitation is left without its email.
 */
export async function inviteToCentralSites(
  actorId: string,
  requestId: string,
  input: CentralInviteRequest,
): Promise<CentralInviteResponse['sites']> {
  const email = input.email.trim().toLowerCase();
  // One order for every caller, so two invites never wait on each other's owner locks.
  const [first, ...rest] = [...input.workspaceIds].sort();
  if (!first) return [];
  return withTenantTx({ actorId, workspaceId: first }, async (tx) => {
    const sites: CentralInviteResponse['sites'] = [];
    const sent: { workspaceId: string; membershipId: string; name: string; invitedAt: Date }[] = [];
    // Row security shows one site at a time: the one in this setting.
    const enter = (workspaceId: string) =>
      tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);

    for (const workspaceId of [first, ...rest]) {
      const scope = { actorId, workspaceId, requestId };
      await enter(workspaceId);
      if (!(await lockCentralOwner(tx, scope, 'staff.invite', 'central.staff.check'))) {
        sites.push({ workspaceId, outcome: 'forbidden' });
        continue;
      }
      const current = await findMembership(tx, workspaceId, email, actorId);
      if (
        current === 'conflict' ||
        (current &&
          (current.status !== 'pending' ||
            current.roles.length !== input.roles.length ||
            !input.roles.every((role) => current.roles.includes(role))))
      ) {
        sites.push({ workspaceId, outcome: 'conflict' });
        continue;
      }
      let membershipId = current?.membershipId;
      if (membershipId) {
        await tx.insert(auditEvents).values({
          workspaceId,
          actorId,
          actorLabel: 'staff actor',
          action: 'membership.invitation_resent',
          entity: 'membership',
          entityId: membershipId,
          requestId,
        });
      } else {
        membershipId = await staffStoreIn(tx, scope).inviteStaff({
          ...scope,
          normalizedEmail: email,
          roleNames: input.roles,
          withoutEmail: true,
        });
      }
      const [row] = await tx.execute(sql`
        select w.workspace_name as name, m.created_at as "invitedAt"
        from app.current_workspace_identity() w, app.memberships m
        where m.workspace_id = ${workspaceId} and m.id = ${membershipId}
      `);
      sent.push({ workspaceId, membershipId, ...sentSchema.parse(row) });
      sites.push({ workspaceId, outcome: current ? 'resent' : 'invited' });
    }

    const [lead] = sent;
    if (lead) {
      await enter(lead.workspaceId);
      await queueStaffInvitationEmail(tx, {
        workspaceId: lead.workspaceId,
        actorId,
        membershipId: lead.membershipId,
        toAddress: email,
        roles: input.roles,
        // The first to expire: the email must not promise longer than any site gives.
        invitedAt: new Date(Math.min(...sent.map((entry) => entry.invitedAt.getTime()))),
        ttlDays: INVITATION_TTL_DAYS,
        dedupeSuffix: requestId,
        siteNames: sent.map((entry) => entry.name).sort((a, b) => a.localeCompare(b)),
      });
    }
    return sites;
  });
}

export async function manageCentralStaff(
  actorId: string,
  requestId: string,
  input: CentralStaffRequest,
): Promise<Membership | 'forbidden' | 'conflict'> {
  const { workspaceId } = input;
  const scope = { actorId, workspaceId, requestId };
  const email = input.email.trim().toLowerCase();
  return withTenantTx(scope, async (tx) => {
    if (!(await lockCentralOwner(tx, scope, centralStaffAction(input), 'central.staff.check')))
      return 'forbidden';
    const current = await findMembership(tx, workspaceId, email, actorId);
    if (input.operation === 'lookup' || current === 'conflict') return current;
    if (current?.isSelf) return 'conflict';
    const staff = staffStoreIn(tx, scope);
    if (input.operation === 'invite') {
      if (current)
        return current.roles.length === input.roles.length &&
          input.roles.every((role) => current.roles.includes(role))
          ? current
          : 'conflict';
      await staff.inviteStaff({ ...scope, normalizedEmail: email, roleNames: input.roles });
    } else {
      if (!current || input.membershipId !== current.membershipId) return 'conflict';
      const target = { ...scope, membershipId: current.membershipId };
      if (input.operation === 'revoke') {
        return (await staff.revokeStaff(target)) === 'revoked' ? null : 'conflict';
      }
      if (
        current.status !== 'active' ||
        (await staff.setMemberRoles({ ...target, roleNames: input.roles })) !== 'updated'
      )
        return 'conflict';
    }
    return findMembership(tx, workspaceId, email, actorId);
  });
}
