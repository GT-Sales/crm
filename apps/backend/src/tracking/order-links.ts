import { randomBytes } from 'node:crypto';

import { and, eq, isNull, sql } from 'drizzle-orm';
import { leadActivities, trackingOrderLinks, type TenantTransaction } from '@gt-sales/db';
import { trackingReferenceSchema, type TrackingGrant } from '@gt-sales/contracts';

import { normalizeTrackingEmail, orderLinkHash, signTrackingGrant } from './secrets.js';
import type { WebsiteScope } from './store.js';

const LINK_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const OPEN_INTERVAL_MS = 60 * 60 * 1000;

/** Old deployments can still edit leads during the migration window. */
async function linksReady(tx: TenantTransaction): Promise<boolean> {
  const [row] = await tx.execute<{ ready: boolean }>(sql`
    select to_regclass('app.tracking_order_links') is not null as ready
  `);
  return row?.ready === true;
}

/** Called under the submitting draft's lead lock. */
export async function issueOrderLink(
  tx: TenantTransaction,
  input: { workspaceId: string; leadId: string; secret: string; now: Date; replayed?: true },
): Promise<TrackingGrant | null> {
  if (!(await linksReady(tx))) return null;
  if (input.replayed) {
    // A replay can replace a lost response. It cannot undo an email correction,
    // or add a link to a submission that did not originally opt in.
    const [prior] = await tx.execute<{ id: string }>(sql`
      select links.id
      from app.tracking_order_links links
      join app.leads l on l.workspace_id = links.workspace_id and l.id = links.lead_id
      where links.workspace_id = ${input.workspaceId} and links.lead_id = ${input.leadId}
        and links.revoked_at is null and links.expires_at > ${input.now.toISOString()}
        and l.stage not in ('completed', 'cancelled')
      limit 1
    `);
    if (!prior) return null;
  }
  const token = `gtol_${randomBytes(32).toString('base64url')}`;
  const expiresAt = new Date(input.now.getTime() + LINK_LIFETIME_MS);
  await tx.insert(trackingOrderLinks).values({
    workspaceId: input.workspaceId,
    leadId: input.leadId,
    tokenHash: orderLinkHash(input.secret, input.workspaceId, token),
    expiresAt,
    createdAt: input.now,
  });
  return { token, expiresAt: expiresAt.toISOString() };
}

export async function revokeOrderLinks(
  tx: TenantTransaction,
  workspaceId: string,
  leadId: string,
): Promise<void> {
  if (!(await linksReady(tx))) return;
  await tx
    .update(trackingOrderLinks)
    .set({ revokedAt: sql`clock_timestamp()` })
    .where(
      and(
        eq(trackingOrderLinks.workspaceId, workspaceId),
        eq(trackingOrderLinks.leadId, leadId),
        isNull(trackingOrderLinks.revokedAt),
      ),
    );
}

export async function redeemOrderLink(
  tx: TenantTransaction,
  input: WebsiteScope & { secret: string; token: string; now: Date },
): Promise<
  { grant: TrackingGrant; reference: string; email: string; maskedEmail: string } | undefined
> {
  if (!(await linksReady(tx))) return undefined;
  const tokenHash = orderLinkHash(input.secret, input.workspaceId, input.token);
  // Serialize with contact updates and other link opens on this lead.
  const [lead] = await tx.execute<{ id: string; email: string; reference: string | null }>(sql`
    select l.id, l.email, l.external_ref as reference
    from app.tracking_order_links links
    join app.leads l on l.workspace_id = links.workspace_id and l.id = links.lead_id
    where links.workspace_id = ${input.workspaceId} and links.token_hash = ${tokenHash}
      and l.lead_type = 'sim_order' and l.status = 'submitted'
      and l.deleted_at is null and l.customer_data_restricted_at is null
      and l.stage not in ('completed', 'cancelled') and l.email is not null
    for update of l
  `);
  if (!lead) return undefined;
  // Read the link again under the lead lock, after any contact correction.
  const [link] = await tx
    .select({ id: trackingOrderLinks.id })
    .from(trackingOrderLinks)
    .where(
      and(
        eq(trackingOrderLinks.workspaceId, input.workspaceId),
        eq(trackingOrderLinks.tokenHash, tokenHash),
        isNull(trackingOrderLinks.revokedAt),
        sql`${trackingOrderLinks.expiresAt} > ${input.now.toISOString()}`,
      ),
    );
  const reference = trackingReferenceSchema.safeParse(lead.reference);
  const normalizedEmail = normalizeTrackingEmail(lead.email);
  const at = normalizedEmail.lastIndexOf('@');
  if (!link || !reference.success || at < 1 || at === normalizedEmail.length - 1) return undefined;

  const [recent] = await tx.execute<{ id: string }>(sql`
    select id from app.tracking_order_links
    where workspace_id = ${input.workspaceId} and lead_id = ${lead.id}
      and last_opened_at > ${new Date(input.now.getTime() - OPEN_INTERVAL_MS).toISOString()}
    limit 1
  `);
  if (!recent) {
    await tx
      .update(trackingOrderLinks)
      .set({ lastOpenedAt: input.now })
      .where(
        and(
          eq(trackingOrderLinks.workspaceId, input.workspaceId),
          eq(trackingOrderLinks.id, link.id),
        ),
      );
    await tx.insert(leadActivities).values({
      workspaceId: input.workspaceId,
      leadId: lead.id,
      actorId: input.actorId,
      kind: 'system',
      data: { event: 'order_link_opened' },
    });
  }
  const [initial] = normalizedEmail;
  return {
    grant: signTrackingGrant(
      input.secret,
      {
        workspaceId: input.workspaceId,
        normalizedEmail,
        leadId: lead.id,
      },
      input.now.getTime(),
    ),
    reference: reference.data,
    // The site shows the order's email in full (an owner decision of
    // December 2026); the masked form stays for a site that still reads it.
    email: normalizedEmail,
    maskedEmail: `${initial}•••${normalizedEmail.slice(at)}`,
  };
}
