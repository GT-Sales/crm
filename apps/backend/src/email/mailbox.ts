import { contextWorkspaceId, withTenantTx, type DatabaseClient } from '@gt-sales/db';
import {
  MAILBOX_PAGE_SIZE,
  mailboxItemSchema,
  type MailboxBox,
  type MailboxItem,
  type MailboxResponse,
} from '@gt-sales/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';

import { likePattern, taggedWith } from '../leads/lead-filters.js';
import { iso } from '../leads/staff-queries.js';
import { MAIL_STATUS, toLeadActivity } from '../leads/lead-work-queries.js';
import type { Scope } from '../tenant-scope.js';

/**
 * Mail → the site's sent mail. One page of the `customer_emailed` timeline
 * entries of active, unrestricted leads: each customer's latest (with how many
 * they were sent), or one customer's, newest first, each with its lead and how
 * the send went. The entry is read exactly as the lead page reads it
 * (`toLeadActivity`), so both show the same subject, text and status.
 * Reads only.
 */
export interface MailboxPage {
  readonly items: readonly MailboxItem[];
  readonly total: number;
  /** The per-customer list for the Mail page only. */
  readonly counts?: MailboxCounts;
}

export type MailboxCounts = NonNullable<MailboxResponse['counts']>;

/** How the Mail page asks for its list; Ask AI's plain read leaves it out. */
export interface MailboxView {
  readonly box?: MailboxBox;
  /** A name, an email, or words of any mail in the conversation. */
  readonly search?: string;
  /** Only customers whose lead has this tag. */
  readonly tag?: string;
}

export interface MailboxStore {
  /**
   * Without `leadId`: each customer's latest mail, newest first. With it: that
   * customer's mails. With `view` (the Mail page's list): the customers who
   * replied last come first on every page, narrowed and counted.
   */
  list(
    scope: Scope,
    input: { page: number; leadId?: string; view?: MailboxView },
  ): Promise<MailboxPage>;
}

const countsRowSchema = z.object({
  all: z.coerce.number().int().nonnegative(),
  replies: z.coerce.number().int().nonnegative(),
  problems: z.coerce.number().int().nonnegative(),
});

/** Conversations (`m`, each customer's latest mail) by box. */
const IN_BOX: Record<MailboxBox, SQL> = {
  replies: sql`m.data ->> 'event' = 'customer_replied'`,
  problems: sql`m."mailStatus" in ('bounced', 'complained', 'failed', 'uncertain', 'skipped')`,
};

const rowSchema = z.object({
  id: z.uuid(),
  actorId: z.uuid(),
  kind: z.string(),
  body: z.string().nullable(),
  data: z.unknown(),
  createdAt: z.string(),
  mailStatus: z.string().nullable(),
  leadId: z.uuid(),
  leadType: z.string(),
  leadName: z.string().nullable(),
  mails: z.coerce.number().int().positive().nullable(),
  total: z.coerce.number().int().nonnegative(),
});

export class DatabaseMailbox implements MailboxStore {
  constructor(private readonly database: Pick<DatabaseClient, 'withTenantTx'> = { withTenantTx }) {}

  list(
    scope: Scope,
    input: { page: number; leadId?: string; view?: MailboxView },
  ): Promise<MailboxPage> {
    const offset = (input.page - 1) * MAILBOX_PAGE_SIZE;
    return this.database.withTenantTx(scope, async (tx) => {
      await tx.execute(sql`set transaction read only`);
      await tx.execute(sql`select set_config('statement_timeout', '5000', true)`);
      const columns = sql`
        a.id, a.actor_id as "actorId", a.kind, a.body, a.data,
        a.created_at as at,
        ${MAIL_STATUS} as "mailStatus",
        l.id as "leadId", l.lead_type as "leadType",
        coalesce(l.full_name, l.email) as "leadName"
      `;
      const source = sql`
        from app.lead_activities a
        join app.leads l on l.workspace_id = a.workspace_id and l.id = a.lead_id
        where a.workspace_id = ${contextWorkspaceId}
          and a.kind = 'system'
          and a.data ->> 'event' in ('customer_emailed', 'customer_replied')
          and l.deleted_at is null
          and l.customer_data_restricted_at is null
      `;
      const view = input.leadId ? undefined : input.view;
      const pattern = view?.search ? likePattern(view.search) : undefined;
      const searched = pattern
        ? sql`and (l.full_name ilike ${pattern} or l.email ilike ${pattern} or exists (
            select 1 from app.lead_activities s
            where s.workspace_id = l.workspace_id and s.lead_id = l.id
              and s.kind = 'system'
              and s.data ->> 'event' in ('customer_emailed', 'customer_replied')
              and s.body ilike ${pattern}
          ))`
        : sql``;
      // Each customer once, by their latest mail.
      const latest = sql`
        select distinct on (a.lead_id) ${columns},
          count(*) over (partition by a.lead_id) as mails
        ${source} ${searched} ${view?.tag ? sql`and ${taggedWith([view.tag])}` : sql``}
        order by a.lead_id, a.created_at desc, a.id desc
      `;
      const rows = await tx.execute<{ [key: string]: unknown }>(
        input.leadId
          ? sql`
              select m.*, ${iso('m.at')} as "createdAt", null::bigint as mails,
                count(*) over () as total
              from (select ${columns} ${source} and l.id = ${input.leadId}) m
              order by m.at desc, m.id desc
              limit ${MAILBOX_PAGE_SIZE} offset ${offset}
            `
          : sql`
              select m.*, ${iso('m.at')} as "createdAt", count(*) over () as total
              from (${latest}) m
              ${view?.box ? sql`where ${IN_BOX[view.box]}` : sql``}
              order by ${view ? sql`(${IN_BOX.replies}) desc,` : sql``} m.at desc, m.id desc
              limit ${MAILBOX_PAGE_SIZE} offset ${offset}
            `,
      );
      const [counted] = view
        ? await tx.execute<{ [key: string]: unknown }>(sql`
            select count(*) as "all",
              count(*) filter (where ${IN_BOX.replies}) as replies,
              count(*) filter (where ${IN_BOX.problems}) as problems
            from (${latest}) m
          `)
        : [];
      const parsed = rows.map((row) => rowSchema.parse(row));
      const items = parsed.flatMap((row) => {
        const entry = toLeadActivity(row);
        if (
          entry.kind !== 'system' ||
          (entry.event !== 'customer_emailed' && entry.event !== 'customer_replied')
        )
          return [];
        // A row this version cannot show (say, a newer lead type) is left out
        // rather than failing the page.
        const item = mailboxItemSchema.safeParse({
          id: entry.id,
          direction: entry.event === 'customer_replied' ? 'in' : 'out',
          createdAt: entry.createdAt,
          actorId: entry.actorId,
          viaAi: entry.viaAi,
          automation: entry.automation,
          automationName: entry.automationName,
          appName: entry.appName,
          template: entry.template,
          templateName: entry.templateName,
          subject: entry.subject,
          text: entry.text,
          textCut: entry.textCut,
          otherSender: entry.otherSender,
          mailStatus: entry.mailStatus,
          ...(row.mails === null ? {} : { mails: row.mails }),
          lead: { id: row.leadId, leadType: row.leadType, name: row.leadName },
        });
        return item.success ? [item.data] : [];
      });
      return {
        items,
        total: parsed[0]?.total ?? 0,
        ...(counted ? { counts: countsRowSchema.parse(counted) } : {}),
      };
    });
  }
}
