import { randomUUID } from 'node:crypto';

import { sql } from 'drizzle-orm';
import { withTenantTx, type DatabaseClient } from '@gt-sales/db';
import { CUSTOMER_EMAIL_JOB_TYPE } from '@gt-sales/contracts';

import { readAutomationLead } from '../automations/run.js';
import { composeCustomerEmail } from '../email/compose.js';
import { queueComposedEmail } from '../email/queue.js';
import type { CustomerEmailEnvironment } from '../email/senders.js';
import { sanitizeLogIdentifier } from '../http/logger.js';

/**
 * GCS-135: the one customer confirmation for a receipt-enabled storefront
 * submission (CanadaWide, `Idempotency-Key: cw-receipt:<id>`), sent by the
 * CRM through the outbox instead of by the website.
 *
 * Once per lead, after the CRM holds it, whichever way it got there:
 *
 * - an internet lead the intake saved, or the fallback importer brought in
 *   after the website answered "pending";
 * - a mobility lead once its identity step is recorded (the website confirmed
 *   mobility only after the ID step), or one the importer brought in (a
 *   pending mobility submission never reaches the ID step; staff call it).
 *
 * The receipt key is the proof the storefront handed the confirmation over:
 * the CRM intake and the fallback RPC both complete
 * `sha256('cw-receipt:<lead id>')` for the lead, and nothing else does. A
 * legacy (`cw-lead:`) submission is still confirmed by the website and never
 * matches here.
 *
 * The mail is the site's own `order_received` template, queued under the
 * built-in `order_received` flow's dedupe key for the submission
 * (`<lead>:order_received:submitted`), so this and that flow can never both
 * send to one lead, and the outbox's retries, backoff and `uncertain` review
 * apply as to every customer mail (AGENTS.md rule 6). A mail that cannot be
 * made (no address, a missing fill-in) is logged once per process by its
 * reason and lead id, never a value, and left for staff.
 */

/** How far back a lead is still confirmed: inside the receipt claims' life and the importer's window. */
export const RECEIPT_CONFIRMATION_WINDOW_DAYS = 3;
/** Bounded per site and pass, so one outbox tick never holds a long transaction. */
export const RECEIPT_CONFIRMATION_BATCH = 50;
/** `consent_version` the fallback importer writes on the leads it brings in. */
export const FALLBACK_IMPORT_CONSENT_VERSION = 'cw-intake-fallback';

/** The built-in `order_received` flow's dedupe key for a submission (automations/actions.ts). */
export function receiptConfirmationDedupeKey(leadId: string): string {
  return `${leadId}:order_received:submitted`;
}

export interface ReceiptConfirmationResult {
  queued: number;
  skipped: number;
}

export interface ReceiptConfirmationDependencies {
  database?: Pick<DatabaseClient, 'withTenantTx'>;
  environment: CustomerEmailEnvironment;
  /** Leads already logged as unconfirmable by this process. */
  skippedLeads?: Set<string>;
  /** The audit request id of this pass; a fresh one by default. */
  requestId?: string;
}

const MAX_REMEMBERED_SKIPS = 10_000;

export async function queueReceiptConfirmations(
  dependencies: ReceiptConfirmationDependencies,
  input: { authorizedWorkspaceIds: readonly string[]; actorId: string },
): Promise<ReceiptConfirmationResult> {
  const database = dependencies.database ?? { withTenantTx };
  const skippedLeads = dependencies.skippedLeads ?? new Set<string>();
  const requestId = dependencies.requestId ?? randomUUID();
  const totals: ReceiptConfirmationResult = { queued: 0, skipped: 0 };
  if (!dependencies.environment.providerReady) return totals;

  for (const workspaceId of new Set(input.authorizedWorkspaceIds)) {
    const remembered = [...skippedLeads].slice(-RECEIPT_CONFIRMATION_BATCH * 20);
    const result = await database.withTenantTx(
      { workspaceId, actorId: input.actorId },
      async (tx) => {
        const rows = await tx.execute<{ id: string }>(sql`
          select l.id
          from app.leads l
          join app.idempotency_keys k
            on k.workspace_id = l.workspace_id
           and k.scope = 'lead_submission'
           and k.status = 'completed'
           and k.lead_id = l.id
           and k.key_hash = encode(sha256(convert_to('cw-receipt:' || l.id::text, 'UTF8')), 'hex')
          where l.workspace_id = ${workspaceId}
            and l.status <> 'incomplete'
            and l.deleted_at is null
            and l.customer_data_restricted_at is null
            and l.created_at > now() - make_interval(days => ${RECEIPT_CONFIRMATION_WINDOW_DAYS})
            and (
              l.lead_type = 'internet'
              or (
                l.lead_type = 'mobility'
                and (
                  l.consent_version = ${FALLBACK_IMPORT_CONSENT_VERSION}
                  or exists (
                    select 1 from app.lead_identities i
                    where i.workspace_id = l.workspace_id and i.lead_id = l.id
                  )
                )
              )
            )
            and not exists (
              select 1 from app.outbox_jobs j
              where j.workspace_id = l.workspace_id
                and j.job_type = ${CUSTOMER_EMAIL_JOB_TYPE}
                and j.dedupe_key = l.id::text || ':order_received:submitted'
            )
            ${
              remembered.length > 0
                ? sql`and l.id::text not in (${sql.join(
                    remembered.map((id) => sql`${id}`),
                    sql`, `,
                  )})`
                : sql``
            }
          order by l.created_at
          limit ${RECEIPT_CONFIRMATION_BATCH}
        `);
        const counts: ReceiptConfirmationResult = { queued: 0, skipped: 0 };
        for (const { id } of [...rows]) {
          const lead = await readAutomationLead(tx, workspaceId, id);
          const composed = await composeCustomerEmail(tx, dependencies.environment, {
            workspaceId,
            template: 'order_received',
            recipient: { kind: 'lead', lead },
          });
          if (composed.kind === 'skipped') {
            counts.skipped += 1;
            if (skippedLeads.size >= MAX_REMEMBERED_SKIPS) skippedLeads.clear();
            skippedLeads.add(id);
            console.warn(
              JSON.stringify({
                event: 'receipt_confirmation_skipped',
                leadId: sanitizeLogIdentifier(id) ?? 'unknown',
                reason: composed.reason,
                ...(composed.missing ? { missing: composed.missing } : {}),
              }),
            );
            continue;
          }
          const queued = await queueComposedEmail(tx, {
            workspaceId,
            actorId: input.actorId,
            requestId,
            leadId: id,
            dedupeKey: receiptConfirmationDedupeKey(id),
            payload: composed.payload,
            automation: null,
            system: 'receipt_confirmation',
            templateName: composed.templateName,
          });
          if (queued.queued) counts.queued += 1;
        }
        return counts;
      },
    );
    totals.queued += result.queued;
    totals.skipped += result.skipped;
  }
  if (totals.queued > 0 || totals.skipped > 0) {
    console.info(JSON.stringify({ event: 'receipt_confirmations', ...totals }));
  }
  return totals;
}
