import {
  CENTRAL_OVERVIEW_DAYS,
  centralOverviewSiteSchema,
  type CentralOverviewSite,
} from '@gt-sales/contracts';
import { contextWorkspaceId, uuidSql, withTenantTx, type StaffAccessRow } from '@gt-sales/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import { EXCLUDED_FROM_NEW } from '../analytics/store.js';
import { STAFF_CONFIRMED_NOT_DELIVERED } from '../jobs/store.js';
import { decideAccess } from '../staff/authorization.js';
import { INVITATION_TTL_DAYS, parseStaffAccess } from '../staff/store.js';
import { nameSql } from './store.js';

const count = z.coerce.number().int().nonnegative();
const figuresSchema = z.object({
  leads: count,
  staff: count,
  pendingInvites: count,
  expiredInvites: count,
  jobProblems: count,
  unpricedPlans: count,
  ownModels: z.boolean(),
});

const days = sql.raw(String(CENTRAL_OVERVIEW_DAYS));
const inviteDays = sql.raw(String(INVITATION_TTL_DAYS));
const excludedPairs = Object.entries(EXCLUDED_FROM_NEW).flatMap(([type, stages]) =>
  stages.map((stage) => sql`(${nameSql(type)}, ${nameSql(stage)})`),
);
const excludedFromNew =
  excludedPairs.length === 0
    ? sql`false`
    : sql`(l.lead_type::text, l.stage::text) in (${sql.join(excludedPairs, sql`, `)})`;

/**
 * One site's overview figures, or undefined when the grant or the membership
 * is gone. The access check and the counts are one statement without bind
 * parameters, so a site costs one database round trip beside the transaction
 * (docs/central-admin/ARCHITECTURE.md, Speed). Counts only: no name, address
 * or amount leaves Postgres.
 */
export function readSiteOverview(
  actorId: string,
  workspaceId: string,
): Promise<CentralOverviewSite | undefined> {
  return withTenantTx({ actorId, workspaceId }, async (tx) => {
    const [row] = await tx.execute<StaffAccessRow & Record<string, unknown>>(sql`
      select access.membership_id as "membershipId", access.status,
        access.role_names as "roleNames", access.permission_rows as "permissionRows",
        (select count(*) from app.leads l
          where l.workspace_id = ${contextWorkspaceId} and l.deleted_at is null
            and l.customer_data_restricted_at is null and not (${excludedFromNew})
            and l.created_at >= (((now() at time zone 'UTC')::date - (${days} - 1))::timestamp
              at time zone 'UTC')) as "leads",
        members.staff, members."pendingInvites", members."expiredInvites",
        (select count(*) from app.outbox_jobs j
          where j.workspace_id = ${contextWorkspaceId}
            and (j.status = 'uncertain' or (j.status = 'failed'
              and j.last_error_code is distinct from ${nameSql(STAFF_CONFIRMED_NOT_DELIVERED)}))
        ) as "jobProblems",
        (select count(*) from app.plans p
          where p.workspace_id = ${contextWorkspaceId} and p.active and p.price_minor = 0
        ) as "unpricedPlans",
        exists (select 1 from app.ai_model_settings s
          where s.workspace_id = ${contextWorkspaceId}) as "ownModels"
      from app.staff_access_snapshot(${contextWorkspaceId}, ${uuidSql(actorId)}) access
      cross join (
        select count(*) filter (where m.status = 'active') as staff,
          count(*) filter (where m.status = 'pending'
            and m.created_at > now() - make_interval(days => ${inviteDays})) as "pendingInvites",
          count(*) filter (where m.status = 'pending'
            and m.created_at <= now() - make_interval(days => ${inviteDays})) as "expiredInvites"
        from app.memberships m
        where m.workspace_id = ${contextWorkspaceId} and m.membership_type = 'staff'
      ) members
      where app.central_admin_grant_status() = 'active'
    `);
    if (!row) return undefined;
    const access = parseStaffAccess(row);
    if (!decideAccess(access, 'workspace.read').allowed) return undefined;
    const invites = decideAccess(access, 'staff.invite').allowed;
    const models = decideAccess(access, 'integration.manage').allowed;
    const figures = figuresSchema.parse(row);
    return centralOverviewSiteSchema.parse({
      workspaceId,
      ...figures,
      pendingInvites: invites ? figures.pendingInvites : null,
      expiredInvites: invites ? figures.expiredInvites : null,
      ownModels: models ? figures.ownModels : null,
    });
  });
}
