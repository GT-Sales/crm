import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { auditEvents, leadIdentities, withTenantTx, type DatabaseClient } from '@gt-sales/db';

import { openSensitiveValue, sealSensitiveValue } from '../crypto/cipher.js';

/**
 * Clears the SINs CanadaWide's old admin table still holds in plain text
 * (migration 0065; owner decision, 2026-12-22). For each one: seal it into the
 * CRM under the same id if the CRM has no copy, open the sealed copy, and only
 * when it gives back exactly the same number remove the plain row. Each SIN is
 * its own transaction, so one that fails keeps its plain row and stops nothing
 * else. Runs with the daily retention pass and is a no-op once the table is
 * clear. Neither a SIN nor an error's text is ever logged or returned.
 */

export interface LegacySinResult {
  /** SINs only the old table had, now sealed in the CRM. */
  sealed: number;
  /** Plain rows removed, each after its sealed copy opened to the same number. */
  removed: number;
  /** Plain rows left in place: no matching sealed copy could be proven. */
  kept: number;
}

interface LegacySin extends Record<string, unknown> {
  id: string;
  leadId: string;
  sin: string;
  dateOfBirth: string;
  consentedAt: string;
  createdAt: string;
}

export class DatabaseLegacySinCleaner {
  constructor(
    private readonly secret: string,
    private readonly database: Pick<DatabaseClient, 'withTenantTx'> = { withTenantTx },
  ) {}

  async clear(scope: { workspaceId: string; actorId: string }): Promise<LegacySinResult> {
    const result: LegacySinResult = { sealed: 0, removed: 0, kept: 0 };
    const pending = await this.database.withTenantTx(scope, async (tx) => {
      // Migrations are applied by hand; before 0065 there is nothing to call.
      const [fn] = await tx.execute<{ present: boolean }>(
        sql`select to_regprocedure('app.remove_canadawide_legacy_sin(uuid)') is not null as present`,
      );
      if (!fn?.present) return [];
      return [
        ...(await tx.execute<LegacySin>(sql`
          select id, lead_id as "leadId", sin, date_of_birth::text as "dateOfBirth",
                 consented_at::text as "consentedAt", created_at::text as "createdAt"
          from app.canadawide_legacy_sins()
        `)),
      ];
    });
    const requestId = randomUUID();
    for (const legacy of pending) {
      try {
        const sealed = await this.clearOne(scope, legacy, requestId);
        if (sealed) result.sealed += 1;
        result.removed += 1;
      } catch {
        result.kept += 1;
      }
    }
    return result;
  }

  /** Throws, rolling everything back, unless the sealed copy is proven. True when it was new. */
  private clearOne(
    scope: { workspaceId: string; actorId: string },
    legacy: LegacySin,
    requestId: string,
  ): Promise<boolean> {
    const binding = {
      workspaceId: scope.workspaceId,
      recordId: legacy.id,
      field: 'sin' as const,
    };
    return this.database.withTenantTx(scope, async (tx) => {
      const inserted = await tx
        .insert(leadIdentities)
        .values({
          id: legacy.id,
          workspaceId: scope.workspaceId,
          leadId: legacy.leadId,
          idType: 'sin',
          sinSealed: sealSensitiveValue(this.secret, binding, legacy.sin),
          sinLast3: legacy.sin.slice(-3),
          dateOfBirth: legacy.dateOfBirth,
          creditCheckConsentAt: new Date(legacy.consentedAt),
          createdBy: scope.actorId,
          createdAt: new Date(legacy.createdAt),
        })
        .onConflictDoNothing({ target: leadIdentities.id })
        .returning({ id: leadIdentities.id });

      // Read back what is stored, never what was just computed.
      const [stored] = await tx.execute<{ sinSealed: string }>(sql`
        select sin_sealed as "sinSealed" from app.lead_identities
        where workspace_id = ${scope.workspaceId} and id = ${legacy.id} and id_type = 'sin'
      `);
      if (!stored || openSensitiveValue(this.secret, binding, stored.sinSealed) !== legacy.sin) {
        throw new Error('legacy_sin_not_proven');
      }
      const [removal] = await tx.execute<{ removed: boolean }>(
        sql`select app.remove_canadawide_legacy_sin(${legacy.id}::uuid) as removed`,
      );
      if (removal?.removed !== true) throw new Error('legacy_sin_not_removed');

      await tx.insert(auditEvents).values({
        workspaceId: scope.workspaceId,
        actorId: scope.actorId,
        actorLabel: 'scheduler',
        action: 'lead.legacy_sin_removed',
        entity: 'lead',
        entityId: legacy.leadId,
        requestId,
        after: { identityId: legacy.id, sealedNow: inserted.length > 0 },
      });
      return inserted.length > 0;
    });
  }
}
