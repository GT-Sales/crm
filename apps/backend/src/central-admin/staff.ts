import { sql } from 'drizzle-orm';
import {
  staffAccessSnapshot,
  withActorTx,
  withTenantTx,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  centralStaffResponseSchema,
  type CentralStaffRequest,
  type CentralStaffResponse,
} from '@gt-sales/contracts';
import { stillAuthorized } from './store.js';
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
    // Reuse the site command, audit and outbox on this same locked transaction.
    const staff = new DatabaseStaffStore({
      withActorTx,
      staffAccessSnapshot,
      withTenantTx: async (ctx, run) => {
        if (ctx.actorId !== actorId || ctx.workspaceId !== workspaceId)
          throw new Error('Unexpected staff scope');
        return run(tx);
      },
    });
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
