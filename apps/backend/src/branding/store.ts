import { eq, sql } from 'drizzle-orm';
import {
  auditEvents,
  withTenantTx,
  workspaceBranding,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import type { SiteBranding } from '@gt-sales/contracts';

import type { WriteScope } from '../tenant-scope.js';
import { brandingReady } from './schema-probe.js';

/**
 * Settings → Branding: a site's accent colour and logo inside the admin. One
 * row per site; Reset saves nulls. The audit event names the fields that
 * changed, never their values (a logo is a whole image).
 */
export interface BrandingStore {
  /** The saved branding, or `not_ready` while migrations 0057/0058 are not applied. */
  save(ctx: WriteScope, input: SiteBranding): Promise<SiteBranding | 'not_ready'>;
}

type BrandingDatabase = Pick<DatabaseClient, 'withTenantTx'>;

const FIELDS = ['accentColor', 'logo'] as const;

export class DatabaseBrandingStore implements BrandingStore {
  constructor(private readonly database: BrandingDatabase = { withTenantTx }) {}

  save(ctx: WriteScope, input: SiteBranding): Promise<SiteBranding | 'not_ready'> {
    return this.database.withTenantTx(ctx, async (tx) => {
      if (!(await brandingReady(tx))) return 'not_ready';
      const [existing] = await tx
        .select()
        .from(workspaceBranding)
        .where(eq(workspaceBranding.workspaceId, ctx.workspaceId))
        .for('update');
      const values = { accentColor: input.accentColor, logoData: input.logo };
      const [saved] = await tx
        .insert(workspaceBranding)
        .values({ workspaceId: ctx.workspaceId, ...values, updatedBy: ctx.actorId })
        .onConflictDoUpdate({
          target: workspaceBranding.workspaceId,
          set: { ...values, updatedBy: ctx.actorId, updatedAt: new Date() },
        })
        .returning();
      if (!saved) throw new Error('branding upsert did not return a row');
      const before: SiteBranding = {
        accentColor: existing?.accentColor ?? null,
        logo: existing?.logoData ?? null,
      };
      await tx.insert(auditEvents).values({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        actorLabel: 'staff actor',
        action: 'workspace.branding_updated',
        entity: 'workspace_branding',
        entityId: ctx.workspaceId,
        requestId: ctx.requestId,
        before: null,
        after: { fields: FIELDS.filter((field) => before[field] !== input[field]) },
      });
      return { accentColor: saved.accentColor, logo: saved.logoData };
    });
  }
}

/**
 * The branding of every site where the actor has an active staff membership,
 * by site id; empty before the migrations are applied. Runs in the actor's
 * transaction (no site context), as the workspace list does.
 */
export async function readStaffBranding(
  tx: Pick<TenantTransaction, 'execute'>,
): Promise<Map<string, SiteBranding>> {
  if (!(await brandingReady(tx))) return new Map();
  const rows = await tx.execute<{
    workspaceId: string;
    accentColor: string | null;
    logoData: string | null;
  }>(sql`
    select workspace_id as "workspaceId", accent_color as "accentColor", logo_data as "logoData"
    from app.list_staff_workspace_branding()
  `);
  return new Map(
    rows.map((row) => [row.workspaceId, { accentColor: row.accentColor, logo: row.logoData }]),
  );
}
