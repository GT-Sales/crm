import { staffWorkspaceSchema } from '@gt-sales/contracts';
import { parseStaffAccess } from '../staff/store.js';
import { decideAccess, type StaffAction } from '../staff/authorization.js';
import { uuidSql, withActorTx, type StaffAccessRow, type TenantTransaction } from '@gt-sales/db';
import { sql } from 'drizzle-orm';
import { z } from 'zod';

import type { CentralAdminStore } from './authorization.js';

const statusSchema = z.enum(['active', 'grant_missing', 'grant_revoked']);
const outcomeSchema = z.enum([
  'allowed',
  'grant_missing',
  'grant_revoked',
  'site_denied',
  'unavailable',
]);

/** An action or outcome name as a literal; throws on anything but lower-case dotted words. */
export function nameSql(value: string) {
  if (!/^[a-z_.]{1,64}$/.test(value)) throw new Error('central decision names must be plain words');
  return sql.raw(`'${value}'::text`);
}

// Read every selected membership in one statement snapshot. Missing memberships
// produce no row, so require the complete set of unique, validated site IDs.
export async function stillAuthorized(
  tx: TenantTransaction,
  actorId: string,
  ids: string[],
  actions: StaffAction[],
) {
  const selected = sql.join(
    ids.map((id) => sql`(${id}::uuid)`),
    sql`,`,
  );
  const rows = await tx.execute<StaffAccessRow & Record<string, unknown>>(sql`
    select membership_id as "membershipId", status, role_names as "roleNames",
           permission_rows as "permissionRows"
    from (values ${selected}) as sites(id)
    cross join lateral app.staff_access_snapshot(sites.id, ${actorId}::uuid)
  `);
  return (
    rows.length === ids.length &&
    rows.every((row) => {
      const access = parseStaffAccess(row);
      return actions.every((action) => decideAccess(access, action).allowed);
    })
  );
}

export class DatabaseCentralAdminStore implements CentralAdminStore {
  constructor(private readonly runAsActor: typeof withActorTx = withActorTx) {}

  private async schemaReady(tx: Pick<TenantTransaction, 'execute'>): Promise<boolean> {
    const [row] = await tx.execute<{ ready: boolean }>(sql`
      select to_regprocedure('app.central_admin_grant_status()') is not null
        and to_regprocedure('app.record_central_admin_decision(uuid,text,text,uuid)') is not null
        as ready
    `);
    return row?.ready === true;
  }

  // Listing memberships must never accept invitations or update notification details.
  async listSites(actorId: string) {
    return this.runAsActor(actorId, async (tx) => {
      const rows = await tx.execute(sql`
        select workspace_id as id, workspace_slug as slug, workspace_name as name,
               membership_id as "membershipId", role_names as roles
        from app.list_staff_workspaces()
        where cardinality(role_names) > 0 and app.central_admin_grant_status() = 'active'
        order by workspace_name, workspace_slug
      `);
      return staffWorkspaceSchema.array().parse(rows);
    });
  }

  async loadGrant(actorId: string) {
    return this.runAsActor(actorId, async (tx) => {
      if (!(await this.schemaReady(tx))) throw new Error('central admin schema unavailable');
      const [row] = await tx.execute<{ status: string }>(sql`
        select app.central_admin_grant_status() as status
      `);
      return statusSchema.parse(row?.status);
    });
  }

  // Earlier batches may have lost access while later sites were calculated.
  // Recheck the complete scope before returning any totals or CSV.
  async confirmReport(actorId: string, requestId: string, ids: string[], exportCsv: boolean) {
    return this.runAsActor(actorId, async (tx) => {
      const allowed = await stillAuthorized(
        tx,
        actorId,
        ids,
        exportCsv ? ['workspace.read', 'export.bulk'] : ['workspace.read'],
      );
      const [row] = await tx.execute(sql`
        select app.record_central_admin_decision(
          ${requestId}::uuid, ${exportCsv ? 'central.export' : 'central.report'}::text,
          ${allowed ? 'allowed' : 'site_denied'}::text, null
        ) as outcome
      `);
      return allowed && row?.['outcome'] === 'allowed';
    });
  }

  async recordDecision(event: Parameters<CentralAdminStore['recordDecision']>[0]) {
    const { actorId, requestId, action, outcome, workspaceId } = event;
    return this.runAsActor(actorId, async (tx) => {
      if (outcome === 'unavailable' && !(await this.schemaReady(tx))) return outcome;
      // Literals, not bind parameters, so the statement takes one round trip
      // instead of two (see `tenantContextStatement`). Only UUIDs and plain
      // dotted names get through.
      const [row] = await tx.execute<{ outcome: string }>(sql`
        select app.record_central_admin_decision(
          ${uuidSql(requestId)}, ${nameSql(action)}, ${nameSql(outcome)},
          ${workspaceId === null ? sql.raw('null::uuid') : uuidSql(workspaceId)}
        ) as outcome
      `);
      return outcomeSchema.parse(row?.outcome);
    });
  }
}
