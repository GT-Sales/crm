import { centralPeopleSiteSchema, type CentralPeopleSite } from '@gt-sales/contracts';
import { contextWorkspaceId, uuidSql, withTenantTx, type StaffAccessRow } from '@gt-sales/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { decideAccess } from '../staff/authorization.js';
import { INVITATION_TTL_DAYS, parseStaffAccess } from '../staff/store.js';

const rowsSchema = z.array(
  z.object({
    membershipId: z.uuid(),
    status: z.enum(['active', 'pending']),
    actorId: z.uuid().nullable(),
    displayName: z.string().nullable(),
    email: z.string().nullable(),
    roles: z.array(z.string()),
    /** Epoch milliseconds, so Postgres' own date text never needs parsing. */
    invitedAt: z.number(),
    expired: z.boolean(),
  }),
);

const inviteDays = sql.raw(String(INVITATION_TTL_DAYS));

/**
 * One site's active staff and unaccepted invitations, expired ones included,
 * or undefined when the grant is gone or this person may not invite staff
 * there. The access check and the list are one statement without bind
 * parameters, as `readSiteOverview`. An active member's address is never read;
 * an invited address is, as on the site's own Team page.
 */
export function readSitePeople(
  actorId: string,
  workspaceId: string,
): Promise<CentralPeopleSite | undefined> {
  return withTenantTx({ actorId, workspaceId }, async (tx) => {
    const [row] = await tx.execute<StaffAccessRow & Record<string, unknown>>(sql`
      select access.membership_id as "membershipId", access.status,
        access.role_names as "roleNames", access.permission_rows as "permissionRows",
        (select coalesce(json_agg(json_build_object(
            'membershipId', m.id, 'status', m.status, 'actorId', m.user_id,
            'displayName', m.display_name,
            'email', case when m.status = 'pending' then m.invited_email end,
            'roles', array(select r.name::text from app.membership_roles mr
              join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
              where mr.workspace_id = m.workspace_id and mr.membership_id = m.id
              order by r.name),
            'invitedAt', floor(extract(epoch from m.created_at) * 1000),
            'expired', m.created_at <= now() - make_interval(days => ${inviteDays})
          ) order by m.created_at, m.id), '[]'::json)
          from app.memberships m
          where m.workspace_id = ${contextWorkspaceId} and m.membership_type = 'staff'
            and m.status in ('active', 'pending')) as "people"
      from app.staff_access_snapshot(${contextWorkspaceId}, ${uuidSql(actorId)}) access
      where app.central_admin_grant_status() = 'active'
    `);
    if (!row || !decideAccess(parseStaffAccess(row), 'staff.invite').allowed) return undefined;
    const people = rowsSchema.parse(row['people']);
    return centralPeopleSiteSchema.parse({
      workspaceId,
      members: people
        .filter((person) => person.status === 'active')
        .map(({ membershipId, actorId: memberId, displayName, roles }) => ({
          membershipId,
          actorId: memberId,
          displayName,
          roles,
          isSelf: memberId === actorId,
        })),
      invitations: people
        .filter((person) => person.status === 'pending' && person.email !== null)
        .map(({ membershipId, email, roles, invitedAt, expired }) => ({
          membershipId,
          email,
          roles,
          invitedAt: new Date(invitedAt).toISOString(),
          expiresAt: new Date(invitedAt + INVITATION_TTL_DAYS * 86_400_000).toISOString(),
          expired,
        })),
    });
  });
}
