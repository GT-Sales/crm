import { createHash } from 'node:crypto';
import { and, eq, isNull, sql, type SQL } from 'drizzle-orm';
import {
  appKeys,
  emailTemplates,
  outboxJobs,
  withTenantTx,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  APP_EMAILS_PER_LEAD_PER_DAY,
  CUSTOMER_EMAIL_JOB_TYPE,
  CUSTOMER_EMAIL_TEMPLATES,
  NON_LEAD_TEMPLATES,
  customerEmailJobPayloadSchema,
  emailTemplateKeySchema,
  emailTemplateLabel,
  leadTypeCatalog,
  leadTypeEntry,
  type AppEmailStopReason,
  type AppLead,
  type AppOptionsResponse,
  type CustomerEmailJobPayload,
  type EmailTemplateKey,
  type ListAppLeadsQuery,
  type PropertyCatalog,
  type SendAppEmailRequest,
  type SiteProperty,
  type UpdateAppLeadRequest,
} from '@gt-sales/contracts';

import { automationLeadOf } from '../automations/run.js';
import { siteIdentity } from '../automations/staff-notification.js';
import { composeCustomerEmail } from '../email/compose.js';
import { renderPlainCustomerEmail } from '../email/layout.js';
import { queueComposedEmail } from '../email/queue.js';
import {
  customerEmailEnvironmentFromEnv,
  resolveSiteSender,
  type CustomerEmailEnvironment,
} from '../email/senders.js';
import { hasOptedOut, isSuppressed } from '../email/store.js';
import {
  unsubscribeLinkFromEnv,
  withUnsubscribe,
  type UnsubscribeLink,
} from '../email/unsubscribe.js';
import { lockLead } from '../leads/work-writes.js';
import { loadPropertyCatalog } from '../properties/catalog.js';
import type { Scope, WriteScope } from '../tenant-scope.js';
import { appReadable, leadLink, selectAppLeads, toAppLead } from './leads.js';

/**
 * What a connected app does with a site's leads beyond the writes it shares
 * with staff (`leads/work-store.ts`): it finds them, reads them, and asks the
 * CRM to email their customers.
 */

type Named = { key: string; label: string };

/** The entry a word names, by its key or its label, any case. */
function named<T extends Named>(entries: readonly T[], word: string): T | undefined {
  const wanted = word.trim().toLowerCase();
  return (
    entries.find((entry) => entry.key.toLowerCase() === wanted) ??
    entries.find((entry) => entry.label.toLowerCase() === wanted)
  );
}

const leadTypeList = Object.entries(leadTypeCatalog).map(([key, entry]) => ({
  key,
  label: entry.label,
  stages: entry.stages,
}));

/** The stage key a word names for a lead type. */
export function stageOf(leadType: string, word: string): string | undefined {
  return named(leadTypeEntry(leadType)?.stages ?? [], word)?.key;
}

/** Whether an app may set a property: one staff can edit, kept on the lead's form or as a custom value. */
const canChange = (property: SiteProperty): boolean =>
  appReadable(property) && property.editable && property.storage !== 'order';

type DetailValue = NonNullable<UpdateAppLeadRequest['details']>[string];

/** A value as the lead stores it, from the words an app reads: an option's label, `Yes`, `12`. */
function storedValue(property: SiteProperty, value: DetailValue): DetailValue {
  if (typeof value !== 'string') return value;
  const word = value.trim().toLowerCase();
  if (property.kind === 'choice') {
    const options = property.options ?? [];
    const option =
      options.find((entry) => entry.value === value) ??
      options.find((entry) => !entry.hidden && entry.label.toLowerCase() === word);
    return option?.value ?? value;
  }
  if (property.kind === 'yesNo') {
    if (word === 'yes' || word === 'true') return true;
    if (word === 'no' || word === 'false') return false;
  }
  if (property.kind === 'number' && word !== '' && Number.isFinite(Number(word))) {
    return Number(word);
  }
  return value;
}

/** An app's details as the two edits a lead update takes, or the detail it may not set. */
export function detailEdits(
  catalog: PropertyCatalog,
  leadType: string,
  details: NonNullable<UpdateAppLeadRequest['details']>,
):
  | {
      ok: true;
      form: Record<string, DetailValue>;
      customValues: Record<string, DetailValue>;
    }
  | { ok: false; field: string } {
  const properties = new Map(catalog.forType(leadType).map((entry) => [entry.key, entry]));
  const form: Record<string, DetailValue> = {};
  const customValues: Record<string, DetailValue> = {};
  for (const [key, value] of Object.entries(details)) {
    const property = properties.get(key);
    if (!property || !canChange(property)) return { ok: false, field: key };
    const edits = property.storage === 'custom' ? customValues : form;
    edits[key] = storedValue(property, value);
  }
  return { ok: true, form, customValues };
}

const CURSOR =
  /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(?:\.\d{1,6})?[+-]\d\d(?::\d\d)?)\|([0-9a-f-]{36})$/;

function readCursor(cursor: string): { at: string; id: string } | undefined {
  const match = CURSOR.exec(Buffer.from(cursor, 'base64url').toString('utf8'));
  return match?.[1] && match[2] ? { at: match[1], id: match[2] } : undefined;
}

export type ListAppLeadsOutcome =
  | { status: 'ok'; leads: AppLead[]; nextCursor: string | null }
  | { status: 'invalid'; field: 'type' | 'status' | 'cursor' };

/** Why a mail could not be written. */
type UnwrittenMail =
  | { status: 'no_sender' }
  | { status: 'invalid'; field: 'onlyIfStatus' | 'template' }
  /** The lead has nothing for these fill-ins of the template. */
  | { status: 'missing'; missing: string[] };

type WrittenMail = { status: 'ok'; payload: CustomerEmailJobPayload; templateName: string };

export type SendAppEmailOutcome =
  | { status: 'sent' }
  | { status: 'stopped'; reason: AppEmailStopReason }
  | { status: 'not_found' | 'limit_reached' | 'no_unsubscribe_link' }
  | UnwrittenMail;

export interface AppStore {
  options(ctx: Scope): Promise<Pick<AppOptionsResponse, 'website' | 'leadTypes' | 'emails'>>;
  listLeads(ctx: Scope, query: ListAppLeadsQuery): Promise<ListAppLeadsOutcome>;
  /** The lead and the site's catalogue; undefined when it is archived, restricted or not the site's. */
  getLead(
    ctx: Scope,
    leadId: string,
  ): Promise<{ lead: AppLead; catalog: PropertyCatalog } | undefined>;
  sendEmail(
    ctx: WriteScope,
    leadId: string,
    input: SendAppEmailRequest,
    idempotencyKey: string | undefined,
  ): Promise<SendAppEmailOutcome>;
  noteKeyUse(key: { workspaceId: string; keyId: string }): Promise<void>;
}

/** The saved emails an app may name: a site's own, and the built-in ones about a lead. */
async function usableTemplates(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<{ key: string; name: string }[]> {
  const own = await tx
    .select({ key: emailTemplates.key, name: emailTemplates.name })
    .from(emailTemplates)
    .where(
      and(
        eq(emailTemplates.workspaceId, workspaceId),
        sql`${emailTemplates.key} like 'tpl\\_%'`,
        isNull(emailTemplates.archivedAt),
      ),
    )
    .orderBy(sql`lower(${emailTemplates.name})`, emailTemplates.key);
  return [
    ...own.map((row) => ({ key: row.key, name: row.name ?? row.key })),
    ...CUSTOMER_EMAIL_TEMPLATES.filter((key) => !NON_LEAD_TEMPLATES.includes(key)).map((key) => ({
      key,
      name: emailTemplateLabel(key),
    })),
  ];
}

/** The names a site's leads go by: what apps send, and what their setup page lists. */
export async function readAppOptions(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<Pick<AppOptionsResponse, 'website' | 'leadTypes' | 'emails'>> {
  const identity = await siteIdentity(tx);
  const catalog = await loadPropertyCatalog(tx);
  return {
    website: identity.name,
    leadTypes: leadTypeList.map((type) => ({
      key: type.key,
      label: type.label,
      statuses: type.stages.map(({ key, label }) => ({ key, label })),
      fields: catalog
        .forType(type.key)
        .filter(appReadable)
        .map((property) => ({
          key: property.key,
          label: property.label,
          kind: property.kind,
          canChange: canChange(property),
          ...(property.kind === 'choice' && property.options
            ? {
                options: property.options
                  .filter((option) => !option.hidden)
                  .map((option) => ({ key: option.value, label: option.label })),
              }
            : {}),
        })),
    })),
    emails: await usableTemplates(tx, workspaceId),
  };
}

export class DatabaseAppStore implements AppStore {
  constructor(
    private readonly adminOrigin: string,
    private readonly database: Pick<DatabaseClient, 'withTenantTx'> = { withTenantTx },
    private readonly environment: CustomerEmailEnvironment = customerEmailEnvironmentFromEnv(),
    private readonly unsubscribeLink: UnsubscribeLink = unsubscribeLinkFromEnv(),
  ) {}

  options(ctx: Scope) {
    return this.database.withTenantTx(ctx, (tx) => readAppOptions(tx, ctx.workspaceId));
  }

  async listLeads(ctx: Scope, query: ListAppLeadsQuery): Promise<ListAppLeadsOutcome> {
    const where: SQL[] = [sql`true`];
    let types = leadTypeList;
    if (query.type !== undefined) {
      const type = named(leadTypeList, query.type);
      if (!type) return { status: 'invalid', field: 'type' };
      types = [type];
      where.push(sql`l.lead_type = ${type.key}`);
    }
    if (query.status !== undefined) {
      const word = query.status;
      const pairs = types.flatMap((type) => {
        const stage = named(type.stages, word);
        return stage ? [sql`(l.lead_type = ${type.key} and l.stage = ${stage.key})`] : [];
      });
      if (pairs.length === 0) return { status: 'invalid', field: 'status' };
      where.push(sql`(${sql.join(pairs, sql` or `)})`);
    }
    if (query.receivedSince !== undefined) {
      where.push(sql`l.created_at >= ${query.receivedSince}::timestamptz`);
    }
    if (query.cursor !== undefined) {
      const after = readCursor(query.cursor);
      if (!after) return { status: 'invalid', field: 'cursor' };
      where.push(sql`(l.created_at, l.id) > (${after.at}::timestamptz, ${after.id}::uuid)`);
    }
    return this.database.withTenantTx(ctx, async (tx): Promise<ListAppLeadsOutcome> => {
      const rows = await selectAppLeads(
        tx,
        ctx.workspaceId,
        sql.join(where, sql` and `),
        query.limit + 1,
      );
      const page = rows.slice(0, query.limit);
      const last = rows.length > query.limit ? page.at(-1) : undefined;
      const identity = await siteIdentity(tx);
      const catalog = await loadPropertyCatalog(tx);
      return {
        status: 'ok',
        leads: page.map((row) =>
          toAppLead(row, catalog, leadLink(this.adminOrigin, identity.slug, row.id)),
        ),
        nextCursor: last
          ? Buffer.from(`${last.cursorAt}|${last.id}`, 'utf8').toString('base64url')
          : null,
      };
    });
  }

  getLead(ctx: Scope, leadId: string) {
    return this.database.withTenantTx(ctx, async (tx) => {
      const [row] = await selectAppLeads(tx, ctx.workspaceId, sql`l.id = ${leadId}::uuid`, 1);
      if (!row) return undefined;
      const identity = await siteIdentity(tx);
      const catalog = await loadPropertyCatalog(tx);
      return {
        lead: toAppLead(row, catalog, leadLink(this.adminOrigin, identity.slug, row.id)),
        catalog,
      };
    });
  }

  /**
   * Queues one mail, or says why the series it belongs to should stop. All of
   * it runs under the lead's lock, so a status changed or a reply recorded
   * before the mail is queued is always seen.
   */
  sendEmail(
    ctx: WriteScope,
    leadId: string,
    input: SendAppEmailRequest,
    idempotencyKey: string | undefined,
  ): Promise<SendAppEmailOutcome> {
    return this.database.withTenantTx(ctx, async (tx): Promise<SendAppEmailOutcome> => {
      const stopped = (reason: AppEmailStopReason) => ({ status: 'stopped' as const, reason });
      const lead = await lockLead(tx, ctx.workspaceId, leadId);
      if (!lead) return { status: 'not_found' };

      const dedupeKey = `app:${ctx.actorId}:${leadId}:${createHash('sha256')
        .update(idempotencyKey ?? ctx.requestId)
        .digest('hex')}`;
      const [sentBefore] = await tx
        .select({ id: outboxJobs.id })
        .from(outboxJobs)
        .where(
          and(
            eq(outboxJobs.workspaceId, ctx.workspaceId),
            eq(outboxJobs.jobType, CUSTOMER_EMAIL_JOB_TYPE),
            eq(outboxJobs.dedupeKey, dedupeKey),
          ),
        );
      if (sentBefore) return { status: 'sent' };

      if (lead.trashed) return stopped('lead_archived');
      if (input.onlyIfStatus !== undefined) {
        const words = Array.isArray(input.onlyIfStatus) ? input.onlyIfStatus : [input.onlyIfStatus];
        const stages = words.map((word) => stageOf(lead.leadType, word));
        // A misspelt status would otherwise end every series without a word.
        if (stages.includes(undefined)) return { status: 'invalid', field: 'onlyIfStatus' };
        if (!stages.includes(lead.stage)) return stopped('status_changed');
      }
      if (input.startedAt !== undefined) {
        const [reply] = await tx.execute<{ id: string }>(sql`
          select a.id from app.lead_activities a
          where a.workspace_id = ${ctx.workspaceId}::uuid and a.lead_id = ${leadId}::uuid
            and a.kind = 'system' and a.data ->> 'event' = 'customer_replied'
            and a.created_at >= ${input.startedAt}::timestamptz
          limit 1
        `);
        if (reply) return stopped('customer_replied');
      }
      const address = customerEmailJobPayloadSchema.shape.toAddress.safeParse(lead.email?.trim());
      if (!address.success) return stopped('no_email');
      if (!this.environment.providerReady) return { status: 'no_sender' };
      const contactHash = this.environment.contactHash(address.data);
      const followUp = input.kind === 'follow_up';
      if (followUp && (await hasOptedOut(tx, ctx.workspaceId, contactHash))) {
        return stopped('unsubscribed');
      }
      if (await isSuppressed(tx, ctx.workspaceId, contactHash)) return stopped('address_blocked');

      const [recent] = await tx.execute<{ count: number }>(sql`
        select count(*)::int as count from app.lead_activities a
        where a.workspace_id = ${ctx.workspaceId}::uuid and a.lead_id = ${leadId}::uuid
          and a.kind = 'system' and a.data ->> 'event' = 'customer_emailed'
          and a.data ->> 'appName' is not null
          and a.created_at > now() - interval '24 hours'
      `);
      if ((recent?.count ?? 0) >= APP_EMAILS_PER_LEAD_PER_DAY) return { status: 'limit_reached' };

      const written = await this.write(tx, ctx, lead, address.data, input);
      if (written.status !== 'ok') return written;
      let { payload } = written;
      if (followUp) {
        const url = this.unsubscribeLink({ workspaceId: ctx.workspaceId, contactHash, leadId });
        if (!url) return { status: 'no_unsubscribe_link' };
        payload = customerEmailJobPayloadSchema.parse({
          ...payload,
          rendered: withUnsubscribe(payload.rendered, url),
          unsubscribeUrl: url,
        });
      }
      await queueComposedEmail(tx, {
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        requestId: ctx.requestId,
        leadId,
        dedupeKey,
        payload,
        automation: null,
        templateName: written.templateName,
        ...(ctx.app ? { app: ctx.app } : {}),
      });
      return { status: 'sent' };
    });
  }

  /** The mail from a saved template, or from the subject and body the app wrote. */
  private async write(
    tx: TenantTransaction,
    ctx: WriteScope,
    lead: NonNullable<Awaited<ReturnType<typeof lockLead>>>,
    toAddress: string,
    input: SendAppEmailRequest,
  ): Promise<WrittenMail | UnwrittenMail> {
    if (input.template !== undefined) {
      const usable = await usableTemplates(tx, ctx.workspaceId);
      const found = named(
        usable.map((entry) => ({ key: entry.key, label: entry.name })),
        input.template,
      );
      const key = emailTemplateKeySchema.safeParse(found?.key);
      if (!key.success) return { status: 'invalid', field: 'template' };
      return this.fromTemplate(tx, ctx, lead, key.data);
    }
    const site = await resolveSiteSender(tx, ctx.workspaceId);
    if (!site || input.subject === undefined || input.body === undefined) {
      return { status: 'no_sender' };
    }
    const payload = customerEmailJobPayloadSchema.parse({
      leadId: lead.id,
      // A label for this one mail; never read as a saved template.
      template: `tpl_${ctx.requestId.replace(/-/g, '').slice(0, 16)}`,
      templateVersion: 0,
      toAddress,
      contactHash: this.environment.contactHash(toAddress),
      sender: site.sender,
      rendered: renderPlainCustomerEmail({
        subject: input.subject,
        body: input.body,
        branding: site.branding,
        siteUrl: site.siteUrl,
      }),
    });
    return { status: 'ok', payload, templateName: 'Written message' };
  }

  private async fromTemplate(
    tx: TenantTransaction,
    ctx: WriteScope,
    lead: NonNullable<Awaited<ReturnType<typeof lockLead>>>,
    template: EmailTemplateKey,
  ): Promise<WrittenMail | UnwrittenMail> {
    const composed = await composeCustomerEmail(tx, this.environment, {
      workspaceId: ctx.workspaceId,
      template,
      recipient: { kind: 'lead', lead: automationLeadOf(lead) },
    });
    if (composed.kind === 'ready') {
      return {
        status: 'ok',
        payload: composed.payload,
        templateName: composed.templateName,
      };
    }
    if (composed.reason === 'missing_fill_in') {
      return { status: 'missing', missing: composed.missing ?? [] };
    }
    if (composed.reason === 'template_unavailable') {
      return { status: 'invalid', field: 'template' };
    }
    return { status: 'no_sender' };
  }

  async noteKeyUse(key: { workspaceId: string; keyId: string }): Promise<void> {
    await this.database.withTenantTx(
      { workspaceId: key.workspaceId, actorId: key.keyId },
      async (tx) => {
        await tx
          .update(appKeys)
          .set({ lastUsedAt: new Date() })
          .where(and(eq(appKeys.workspaceId, key.workspaceId), eq(appKeys.id, key.keyId)));
      },
    );
  }
}
