import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  auditEvents,
  automations,
  withTenantTx,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  AUTOMATION_RUN_STATUSES,
  CAMPAIGN_AUDIENCE_MAX,
  CAMPAIGN_LEADS_PAGE,
  DEFAULT_CAMPAIGN_RULES,
  automationKeySchema,
  automationReasonSchema,
  campaignLeadStatusSchema,
  campaignRulesSchema,
  campaignStages,
  campaignSourceSchema,
  draftTriggerTypes,
  leadStageSchema,
  leadTypeSchema,
  zonedClock,
  zonedInstant,
  type AutomationKey,
  type CampaignAudienceRequest,
  type CampaignAudienceResponse,
  type CampaignLead,
  type CampaignLeadsQuery,
  type CampaignRefusal,
  type CampaignSettings,
  type LeadTagSummary,
  type CampaignSummary,
  type FlowDraft,
  type FlowDraftStep,
  type LeadCampaignResponse,
} from '@gt-sales/contracts';

import {
  customerEmailEnvironmentFromEnv,
  type CustomerEmailEnvironment,
} from '../email/senders.js';
import type { Scope, WriteScope } from '../tenant-scope.js';
import { nextSendingMoment, readCampaignSettings, stopLeadCampaign } from './campaigns.js';
import {
  createSiteTag,
  deleteSiteTag,
  readLeadTags,
  type CreateLeadTagOutcome,
  type DeleteLeadTagOutcome,
} from '../leads/lead-tags.js';
import { pickCampaign, runQueuedStarts } from './engine.js';
import { flowOutline, selectFlowsOf, type StoredFlow } from './flow-store.js';

/** The Campaigns page and the campaign of one lead: what they read, and what staff do there. */
export interface CampaignStore {
  list(ctx: Scope): Promise<{ campaigns: CampaignSummary[]; settings: CampaignSettings }>;
  /** Undefined when the site has no such campaign. */
  leads(
    ctx: Scope,
    key: AutomationKey,
    query: CampaignLeadsQuery,
    options: { includeLeadNames: boolean },
  ): Promise<{ leads: CampaignLead[]; total: number } | undefined>;
  /** Undefined when the lead does not exist. */
  ofLead(
    ctx: Scope,
    leadId: string,
    options: { includeLeadNames: boolean },
  ): Promise<LeadCampaign | undefined>;
  pick(
    ctx: WriteScope,
    leadId: string,
    key: AutomationKey | null,
    /** With no key: the one campaign the lead leaves, instead of all of them. */
    from?: AutomationKey,
  ): Promise<
    { status: 'ok' } | { status: 'not_found' } | { status: 'refused'; why: CampaignRefusal }
  >;
  /** The tags in use on the site. */
  tags(ctx: Scope): Promise<LeadTagSummary[]>;
  createTag(ctx: WriteScope, tag: string): Promise<CreateLeadTagOutcome>;
  deleteTag(ctx: WriteScope, tag: string): Promise<DeleteLeadTagOutcome>;
  addMany(
    ctx: WriteScope,
    key: AutomationKey,
    input: CampaignAudienceRequest,
  ): Promise<
    | { status: 'ok'; value: Omit<CampaignAudienceResponse, 'requestId'> }
    | { status: 'not_found' }
    | { status: 'refused'; why: CampaignRefusal }
  >;
  saveSettings(ctx: WriteScope, settings: CampaignSettings): Promise<CampaignSettings>;
}
export type LeadCampaign = Pick<LeadCampaignResponse, 'current' | 'running' | 'past' | 'choices'>;

const campaignOutline = (flow: StoredFlow): FlowDraft | null => {
  const outline = flowOutline(flow);
  return outline?.campaign ? outline : null;
};

/** The emails on the path that sends most of them. */
export function emailsInLongestPath(steps: readonly FlowDraftStep[]): number {
  let count = 0;
  for (const step of steps) {
    if (step.kind === 'write_email' || step.kind === 'send_email') count += 1;
    if (step.kind === 'if_else') {
      count += Math.max(emailsInLongestPath(step.then), emailsInLongestPath(step.else));
    }
  }
  return count;
}

type LeadRow = {
  id: string;
  campaignKey: string;
  campaignName: string;
  leadId: string;
  leadName: string | null;
  leadStage: string;
  leadType: string;
  status: string;
  source: string;
  reason: string | null;
  emailsSent: number;
  runStatus: string | null;
  startsAt: string;
  createdAt: string;
  endedAt: string | null;
  resumeAt: string | null;
  paused: boolean;
};

const iso = (value: string) => new Date(value).toISOString();

function toCampaignLead(row: LeadRow, includeLeadNames: boolean): CampaignLead {
  const status = campaignLeadStatusSchema.parse(row.status);
  const reason = automationReasonSchema.safeParse(row.reason);
  const next = status === 'scheduled' ? row.startsAt : status === 'active' ? row.resumeAt : null;
  return {
    id: row.id,
    campaignKey: automationKeySchema.parse(row.campaignKey),
    campaignName: row.campaignName,
    leadId: row.leadId,
    leadName: includeLeadNames ? row.leadName : null,
    leadStage: leadStageSchema.parse(row.leadStage),
    leadType: leadTypeSchema.parse(row.leadType),
    status,
    source: campaignSourceSchema.parse(row.source),
    reason: reason.success ? reason.data : null,
    emailsSent: row.emailsSent,
    runStatus: AUTOMATION_RUN_STATUSES.find((entry) => entry === row.runStatus) ?? null,
    nextAt: next && !row.paused ? iso(next) : null,
    paused: row.paused,
    startedAt: iso(row.startsAt),
    endedAt: row.endedAt ? iso(row.endedAt) : null,
  };
}

const placeColumns = sql`
  c.id, a.key as "campaignKey", coalesce(a.name, a.key) as "campaignName", c.lead_id as "leadId",
  l.full_name as "leadName", l.stage as "leadStage", l.lead_type as "leadType", c.status,
  c.source, c.reason, c.emails_sent as "emailsSent", r.status as "runStatus",
  c.starts_at as "startsAt", c.created_at as "createdAt", c.ended_at as "endedAt",
  w.resume_at as "resumeAt", a.paused_at is not null as paused
  from app.campaign_leads c
  join app.automations a on a.workspace_id = c.workspace_id and a.id = c.automation_id
  join app.leads l on l.workspace_id = c.workspace_id and l.id = c.lead_id
  left join app.automation_runs r on r.workspace_id = c.workspace_id and r.id = c.run_id
  left join app.automation_waits w
    on w.workspace_id = c.workspace_id and w.run_id = c.run_id and w.status = 'pending'`;

type CampaignDatabase = Pick<DatabaseClient, 'withTenantTx'>;

export class DatabaseCampaignStore implements CampaignStore {
  constructor(
    private readonly database: CampaignDatabase = { withTenantTx },
    private readonly environment: CustomerEmailEnvironment = customerEmailEnvironmentFromEnv(),
    private readonly now: () => Date = () => new Date(),
  ) {}

  private async campaigns(tx: TenantTransaction, workspaceId: string): Promise<StoredFlow[]> {
    const flows = await selectFlowsOf(tx, workspaceId, isNull(automations.archivedAt));
    return flows
      .filter((flow) => campaignOutline(flow) !== null)
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  list(ctx: Scope) {
    return this.database.withTenantTx(ctx, async (tx) => {
      const flows = await this.campaigns(tx, ctx.workspaceId);
      const counts = await tx.execute<{
        automationId: string;
        scheduled: number;
        active: number;
        finished: number;
        finishedNoEmail: number;
        stopped: number;
        switchedOff: number;
        replied: number;
        emailsSent: number;
      }>(sql`
        select automation_id as "automationId",
          count(*) filter (where status = 'scheduled')::int as scheduled,
          count(*) filter (where status = 'active')::int as active,
          count(*) filter (where status = 'finished')::int as finished,
          count(*) filter (where status = 'finished' and emails_sent = 0)::int
            as "finishedNoEmail",
          count(*) filter (where status = 'stopped')::int as stopped,
          count(*) filter (where status = 'stopped' and reason = 'flow_switched_off')::int
            as "switchedOff",
          count(*) filter (where reason = 'customer_replied')::int as replied,
          coalesce(sum(emails_sent), 0)::int as "emailsSent"
        from app.campaign_leads where workspace_id = ${ctx.workspaceId}
        group by automation_id
      `);
      const byFlow = new Map(counts.map(({ automationId, ...count }) => [automationId, count]));
      const campaigns = flows.map((flow): CampaignSummary => {
        const outline = campaignOutline(flow);
        const rules = campaignRulesSchema.safeParse(outline?.campaign);
        const types = outline?.trigger ? draftTriggerTypes(outline.trigger) : null;
        const stages = outline?.trigger ? campaignStages(outline.trigger) : null;
        return {
          key: flow.key,
          name: flow.name,
          description: flow.description,
          enabled: flow.enabled,
          paused: flow.paused,
          activeVersion: flow.activeVersion?.version ?? null,
          hasDraft: flow.draft !== null,
          leadTypes: [...(types ?? [])],
          stages: stages ? [...stages] : null,
          triggerKind: outline?.trigger?.kind ?? null,
          rules: rules.success ? rules.data : DEFAULT_CAMPAIGN_RULES,
          emails: emailsInLongestPath(outline?.steps ?? []),
          counts: byFlow.get(flow.id) ?? {
            scheduled: 0,
            active: 0,
            finished: 0,
            finishedNoEmail: 0,
            stopped: 0,
            switchedOff: 0,
            replied: 0,
            emailsSent: 0,
          },
        };
      });
      return { campaigns, settings: await readCampaignSettings(tx, ctx.workspaceId) };
    });
  }

  leads(
    ctx: Scope,
    key: AutomationKey,
    query: CampaignLeadsQuery,
    options: { includeLeadNames: boolean },
  ) {
    return this.database.withTenantTx(ctx, async (tx) => {
      const flow = await this.campaign(tx, ctx.workspaceId, key);
      if (!flow) return undefined;
      const status = query.status ? sql`and c.status = ${query.status}` : sql``;
      const where = sql`where c.workspace_id = ${ctx.workspaceId}
        and c.automation_id = ${flow.id} and l.deleted_at is null ${status}`;
      const [counted] = await tx.execute<{ total: number }>(sql`
        select count(*)::int as total from app.campaign_leads c
        join app.leads l on l.workspace_id = c.workspace_id and l.id = c.lead_id ${where}
      `);
      const rows = await tx.execute<LeadRow>(sql`
        select ${placeColumns} ${where}
        order by c.created_at desc, c.id desc
        limit ${CAMPAIGN_LEADS_PAGE} offset ${query.offset ?? 0}
      `);
      return {
        leads: rows.map((row) => toCampaignLead(row, options.includeLeadNames)),
        total: counted?.total ?? 0,
      };
    });
  }

  private async campaign(tx: TenantTransaction, workspaceId: string, key: AutomationKey) {
    const [flow] = await selectFlowsOf(
      tx,
      workspaceId,
      and(eq(automations.key, key), isNull(automations.archivedAt)),
    );
    return flow && campaignOutline(flow) ? flow : undefined;
  }

  ofLead(ctx: Scope, leadId: string, options: { includeLeadNames: boolean }) {
    return this.database.withTenantTx(ctx, async (tx) => {
      const [lead] = await tx.execute<{ leadType: string; closed: boolean }>(sql`
        select lead_type as "leadType", (deleted_at is not null or status = 'incomplete'
          or customer_data_restricted_at is not null) as closed
        from app.leads where workspace_id = ${ctx.workspaceId} and id = ${leadId}
      `);
      if (!lead) return undefined;
      const rows = await tx.execute<LeadRow>(sql`
        select ${placeColumns}
        where c.workspace_id = ${ctx.workspaceId} and c.lead_id = ${leadId}
        order by c.created_at desc, c.id desc limit 21
      `);
      const places = rows.map((row) => toCampaignLead(row, options.includeLeadNames));
      const isOpen = (place: CampaignLead) =>
        place.status === 'scheduled' || place.status === 'active';
      const choices = lead.closed
        ? []
        : (await this.campaigns(tx, ctx.workspaceId)).filter((flow) => {
            if (!flow.enabled || !flow.activeVersion) return false;
            const trigger = campaignOutline(flow)?.trigger;
            const types: readonly string[] = (trigger && draftTriggerTypes(trigger)) ?? [];
            return types.includes(lead.leadType);
          });
      return {
        current: places.find(isOpen) ?? null,
        running: places.filter(isOpen),
        past: places.filter((place) => !isOpen(place)).slice(0, 20),
        choices: choices.map((flow) => ({ key: flow.key, name: flow.name })),
      };
    });
  }

  tags(ctx: Scope) {
    return this.database.withTenantTx(ctx, (tx) => readLeadTags(tx, ctx.workspaceId));
  }

  createTag(ctx: WriteScope, tag: string) {
    return this.database.withTenantTx(ctx, (tx) => createSiteTag(tx, ctx, tag));
  }

  deleteTag(ctx: WriteScope, tag: string) {
    return this.database.withTenantTx(ctx, (tx) => deleteSiteTag(tx, ctx, tag));
  }

  async pick(ctx: WriteScope, leadId: string, key: AutomationKey | null, from?: AutomationKey) {
    const queued: string[] = [];
    const context = {
      workspaceId: ctx.workspaceId,
      actorId: ctx.actorId,
      requestId: ctx.requestId,
      environment: this.environment,
      now: this.now,
    };
    const outcome = await this.database.withTenantTx(ctx, async (tx) => {
      const [lead] = await tx.execute(sql`
        select 1 from app.leads
        where workspace_id = ${ctx.workspaceId} and id = ${leadId} for update
      `);
      if (!lead) return { status: 'not_found' as const };
      if (key === null) {
        await stopLeadCampaign(tx, ctx.workspaceId, leadId, {
          kind: 'always',
          reason: 'removed_by_staff',
          ...(from ? { key: from } : {}),
        });
      } else {
        const { refused } = await pickCampaign(
          tx,
          { ...context, queued },
          { leadId, key, source: 'staff' },
        );
        if (refused) return { status: 'refused' as const, why: refused };
      }
      await audit(tx, ctx, {
        action: key === null ? 'campaign.lead_removed' : 'campaign.lead_added',
        entity: 'lead',
        entityId: leadId,
        after: { campaign: key, ...(from ? { from } : {}) },
      });
      return { status: 'ok' as const };
    });
    if (outcome.status === 'ok' && queued.length > 0) {
      await runQueuedStarts(this.database, context, queued);
    }
    return outcome;
  }

  addMany(ctx: WriteScope, key: AutomationKey, input: CampaignAudienceRequest) {
    return this.database.withTenantTx(ctx, async (tx) => {
      const flow = await this.campaign(tx, ctx.workspaceId, key);
      if (!flow) return { status: 'not_found' as const };
      const refused = (why: CampaignRefusal) => ({ status: 'refused' as const, why });
      // Nobody would start in one that is off; the preview still counts.
      if (!input.preview && (!flow.enabled || !flow.activeVersion)) {
        return refused('campaign_unavailable');
      }
      const outline = campaignOutline(flow);
      const types: readonly string[] =
        (outline?.trigger && draftTriggerTypes(outline.trigger)) ?? [];
      if (!types.includes(input.leadType)) return refused('wrong_lead_type');
      const stages = outline?.trigger ? campaignStages(outline.trigger) : null;
      if (stages && !stages.includes(input.stage)) return refused('conditions_not_met');
      const rules = campaignRulesSchema.safeParse(outline?.campaign);
      const allowAgain = rules.success && rules.data.allowAgain;

      const rows = await tx.execute<{
        id: string;
        email: string | null;
        inCampaign: boolean;
        alreadyIn: boolean;
      }>(sql`
        select l.id, l.email,
          exists (select 1 from app.campaign_leads c where c.workspace_id = l.workspace_id
            and c.lead_id = l.id and c.status in ('scheduled', 'active')) as "inCampaign",
          exists (select 1 from app.campaign_leads c where c.workspace_id = l.workspace_id
            and c.lead_id = l.id and c.automation_id = ${flow.id}
            and c.status in ('finished', 'stopped')) as "alreadyIn"
        from app.leads l
        where l.workspace_id = ${ctx.workspaceId} and l.lead_type = ${input.leadType}
          and l.stage = ${input.stage} and l.status <> 'incomplete' and l.deleted_at is null
          and l.customer_data_restricted_at is null
        order by l.created_at, l.id
      `);
      const blocked = await this.blockedAddresses(tx, ctx.workspaceId);
      const leftOut = { noEmail: 0, unsubscribed: 0, inCampaign: 0, alreadyIn: 0, sameCustomer: 0 };
      // A customer with two orders is two leads and one inbox: the campaign goes to one of them.
      const reached = new Set(
        (
          await tx.execute<{ email: string }>(sql`
            select distinct lower(btrim(l.email)) as email from app.campaign_leads c
            join app.leads l on l.workspace_id = c.workspace_id and l.id = c.lead_id
            where c.workspace_id = ${ctx.workspaceId} and c.automation_id = ${flow.id}
              and l.email is not null
              ${allowAgain ? sql`and c.status in ('scheduled', 'active')` : sql``}
          `)
        ).map((row) => row.email),
      );
      const chosen: string[] = [];
      const most = input.limit ?? CAMPAIGN_AUDIENCE_MAX;
      for (const row of rows) {
        const address = row.email?.trim();
        if (!address) leftOut.noEmail += 1;
        else if (blocked.size > 0 && blocked.has(this.environment.contactHash(address))) {
          leftOut.unsubscribed += 1;
        } else if (row.inCampaign) leftOut.inCampaign += 1;
        else if (row.alreadyIn && !allowAgain) leftOut.alreadyIn += 1;
        else if (reached.has(address.toLowerCase())) leftOut.sameCustomer += 1;
        else if (chosen.length < most) {
          chosen.push(row.id);
          reached.add(address.toLowerCase());
        }
      }
      const perDay = input.perDay ?? Math.max(chosen.length, 1);
      const answer = {
        matched: rows.length,
        added: chosen.length,
        leftOut,
        days: Math.ceil(chosen.length / perDay),
      };
      if (input.preview || chosen.length === 0) return { status: 'ok' as const, value: answer };

      const settings = await readCampaignSettings(tx, ctx.workspaceId);
      const now = this.now();
      // The first group counts for the day its mail can go out: added after hours, that
      // is tomorrow, and the second group is the day after.
      const opens = input.perDay === null ? now : nextSendingMoment(settings, now);
      const clock = zonedClock(opens, settings.timeZone);
      const startOf = (day: number) =>
        day === 0
          ? opens
          : zonedInstant(
              clock.year,
              clock.month,
              clock.day + day,
              settings.sendFromHour,
              settings.timeZone,
            );
      let added = 0;
      for (let day = 0; day * perDay < chosen.length; day += 1) {
        const group = chosen.slice(day * perDay, (day + 1) * perDay);
        const placed = await tx.execute(sql`
          insert into app.campaign_leads
            (workspace_id, automation_id, lead_id, status, source, starts_at, added_by)
          select ${ctx.workspaceId}::uuid, ${flow.id}::uuid, id, 'scheduled', 'bulk',
            ${startOf(day).toISOString()}::timestamptz, ${ctx.actorId}::uuid
          from app.leads
          where workspace_id = ${ctx.workspaceId}
            and id in (${sql.join(
              group.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})
            and not exists (
              select 1 from app.campaign_leads c
              where c.workspace_id = leads.workspace_id and c.lead_id = leads.id
                and c.status in ('scheduled', 'active')
            )
          on conflict do nothing
          returning id
        `);
        added += placed.length;
      }
      await audit(tx, ctx, {
        action: 'campaign.leads_added',
        entity: 'automation',
        entityId: flow.id,
        after: { leadType: input.leadType, stage: input.stage, added, perDay: input.perDay },
      });
      return { status: 'ok' as const, value: { ...answer, added } };
    });
  }

  /** The hashes of every address that opted out or that mail cannot reach. */
  private async blockedAddresses(
    tx: TenantTransaction,
    workspaceId: string,
  ): Promise<ReadonlySet<string>> {
    if (!this.environment.providerReady) return new Set();
    const rows = await tx.execute<{ hash: string }>(sql`
      select contact_hash as hash from app.email_suppressions where workspace_id = ${workspaceId}
      union
      select contact_hash from (
        select distinct on (contact_hash) contact_hash, marketing_opt_in
        from app.marketing_consents where workspace_id = ${workspaceId}
        order by contact_hash, captured_at desc
      ) latest where not marketing_opt_in
    `);
    return new Set(rows.map((row) => row.hash));
  }

  saveSettings(ctx: WriteScope, settings: CampaignSettings) {
    return this.database.withTenantTx(ctx, async (tx) => {
      const before = await readCampaignSettings(tx, ctx.workspaceId);
      await tx.execute(sql`
        insert into app.campaign_settings (workspace_id, time_zone, send_from_hour,
          send_until_hour, max_emails_per_day, updated_by)
        values (${ctx.workspaceId}, ${settings.timeZone}, ${settings.sendFromHour},
          ${settings.sendUntilHour}, ${settings.maxEmailsPerDay}, ${ctx.actorId})
        on conflict (workspace_id) do update set time_zone = excluded.time_zone,
          send_from_hour = excluded.send_from_hour, send_until_hour = excluded.send_until_hour,
          max_emails_per_day = excluded.max_emails_per_day, updated_by = excluded.updated_by,
          updated_at = now()
      `);
      await audit(tx, ctx, {
        action: 'campaign.settings_saved',
        entity: 'workspace',
        entityId: ctx.workspaceId,
        before,
        after: settings,
      });
      return settings;
    });
  }
}

async function audit(
  tx: TenantTransaction,
  ctx: WriteScope,
  event: { action: string; entity: string; entityId: string; before?: unknown; after: unknown },
): Promise<void> {
  await tx.insert(auditEvents).values({
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    actorLabel: 'staff actor',
    requestId: ctx.requestId,
    ...event,
    before: event.before ?? null,
  });
}
