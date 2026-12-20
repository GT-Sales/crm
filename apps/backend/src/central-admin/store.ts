import { staffWorkspaceSchema } from '@gt-sales/contracts';
import { withActorTx, type TenantTransaction } from '@gt-sales/db';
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

  async recordDecision(event: Parameters<CentralAdminStore['recordDecision']>[0]) {
    const { actorId, requestId, action, outcome, workspaceId } = event;
    return this.runAsActor(actorId, async (tx) => {
      if (outcome === 'unavailable' && !(await this.schemaReady(tx))) return outcome;
      const [row] = await tx.execute<{ outcome: string }>(sql`
        select app.record_central_admin_decision(
          ${requestId}::uuid, ${action}::text, ${outcome}::text, ${workspaceId}::uuid
        ) as outcome
      `);
      return outcomeSchema.parse(row?.outcome);
    });
  }
}
