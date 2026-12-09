import { and, eq, isNull } from 'drizzle-orm';
import { jobApplications, leads, withTenantTx } from '@gt-sales/db';
import { DEFAULT_DOCUMENT_TYPE_KEYS, type DocumentParentType } from '@gt-sales/contracts';

import type { DocumentContextResolver } from './service.js';

type DocumentDatabase = Pick<import('@gt-sales/db').DatabaseClient, 'withTenantTx'>;

/**
 * Document kinds a lead may attach, whatever its type. Kept deliberately
 * narrow: identity and immigration documents the intake forms collect.
 */
export const DEFAULT_LEAD_DOCUMENT_TYPES: readonly string[] = DEFAULT_DOCUMENT_TYPE_KEYS;

/**
 * Reads the document context from the tenant DB. Everything runs under tenant
 * RLS, so a parent belonging to another workspace simply returns nothing
 * (`found: false`). Only leads carry documents: an order is a lead's order
 * details, not a record of its own.
 */
export class DatabaseDocumentContextResolver implements DocumentContextResolver {
  constructor(private readonly database: DocumentDatabase = { withTenantTx }) {}

  async resolveChecklist(input: {
    workspaceId: string;
    actorId: string;
    recordType: DocumentParentType;
    recordId: string;
  }): Promise<{ found: false } | { found: true; allowed: readonly string[] }> {
    if (input.recordType === 'job_application') return this.resolveApplication(input);
    if (input.recordType !== 'lead') return { found: false };
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const [lead] = await tx
          .select({ id: leads.id })
          .from(leads)
          .where(
            and(
              eq(leads.workspaceId, input.workspaceId),
              isNull(leads.customerDataRestrictedAt),
              eq(leads.id, input.recordId),
            ),
          )
          .limit(1);
        if (!lead) return { found: false };
        return { found: true, allowed: DEFAULT_LEAD_DOCUMENT_TYPES };
      },
    );
  }

  /**
   * A started (not yet submitted) job application takes its CV and, unless
   * its job asks for none, a voice note. A submitted one takes nothing more.
   */
  private async resolveApplication(input: {
    workspaceId: string;
    actorId: string;
    recordId: string;
  }): Promise<{ found: false } | { found: true; allowed: readonly string[] }> {
    return this.database.withTenantTx(
      { workspaceId: input.workspaceId, actorId: input.actorId },
      async (tx) => {
        const [application] = await tx
          .select({ voiceNote: jobApplications.voiceNote })
          .from(jobApplications)
          .where(
            and(
              eq(jobApplications.workspaceId, input.workspaceId),
              eq(jobApplications.id, input.recordId),
              eq(jobApplications.status, 'draft'),
            ),
          )
          .limit(1);
        if (!application) return { found: false };
        return {
          found: true,
          allowed: application.voiceNote === 'off' ? ['cv'] : ['cv', 'voice_note'],
        };
      },
    );
  }

  /** No order records exist yet; an order-scoped lookup resolves to nothing. */
  async resolveOrderLeadId(_input: {
    workspaceId: string;
    actorId: string;
    orderId: string;
  }): Promise<string | undefined> {
    return undefined;
  }
}
