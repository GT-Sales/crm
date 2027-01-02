import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '@gt-sales/db';
import {
  AUTOMATION_DATE_GRACE_MS,
  campaignRulesSchema,
  campaignSettingsSchema,
  conditionGroupSchema,
  conditionVerdict,
  dateMoment,
  DEFAULT_CAMPAIGN_SETTINGS,
  hasLeadTag,
  isFilled,
  zonedClock,
  zonedInstant,
  type AutomationReason,
  type CampaignRules,
  type CampaignSettings,
  type CampaignSource,
  type ConditionGroup,
  type PropertyCatalog,
} from '@gt-sales/contracts';

import type { CustomerEmailEnvironment } from '../email/senders.js';
import { hasOptedOut, isSuppressed } from '../email/store.js';
import { cancelWaitingRun } from './records.js';
import type { AutomationLead } from './run.js';

/**
 * Who is in a campaign (`app.campaign_leads`) and what ends it. The engine
 * runs a campaign like any flow; this keeps the lead's place in it, one
 * campaign at a time but for those a tag starts, which run side by side. Lock order everywhere: a due wait, the lead, then its
 * campaign row; other rows a tick may hold are skipped, never waited on.
 */

export async function readCampaignSettings(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<CampaignSettings> {
  const [row] = await tx.execute<Record<string, unknown>>(sql`
    select time_zone as "timeZone", send_from_hour as "sendFromHour",
      send_until_hour as "sendUntilHour", max_emails_per_day as "maxEmailsPerDay"
    from app.campaign_settings where workspace_id = ${workspaceId}
  `);
  const parsed = campaignSettingsSchema.safeParse(row);
  return parsed.success ? parsed.data : DEFAULT_CAMPAIGN_SETTINGS;
}

/**
 * For a row with an `automation_id`: its campaign is not paused. What is due in
 * a paused one stays as it is until it goes on, so it is no backlog either.
 */
export const notPaused = (workspaceId: string) => sql`automation_id not in (
  select p.id from app.automations p
  where p.workspace_id = ${workspaceId} and p.paused_at is not null
)`;

/** The lead's row in the run's campaign, and nothing else, becomes this run's. */
export interface CampaignJoin {
  source: CampaignSource;
  addedBy: string;
  /** Started by a tag: the lead may be in other campaigns at the same time. */
  alongside?: boolean;
  /** A lead a group add scheduled: its row, waiting for this start. */
  scheduledId?: string;
}

/**
 * Puts the lead in: a new `active` row, or its scheduled one started. Returns
 * why not when the lead is in another campaign, or was in this one before and
 * the campaign takes nobody twice (a person who picks it by hand may).
 */
export async function joinCampaign(
  tx: TenantTransaction,
  workspaceId: string,
  input: {
    automationId: string;
    leadId: string;
    runId: string;
    rules: CampaignRules;
    now: Date;
    join: CampaignJoin;
  },
): Promise<AutomationReason | undefined> {
  const at = input.now.toISOString();
  if (input.join.scheduledId) {
    const started = await tx.execute(sql`
      update app.campaign_leads
      set status = 'active', run_id = ${input.runId}, updated_at = now()
      where workspace_id = ${workspaceId} and id = ${input.join.scheduledId}
        and status = 'scheduled'
      returning id
    `);
    return started.length > 0 ? undefined : 'in_other_campaign';
  }
  if (!input.rules.allowAgain && input.join.source !== 'staff') {
    const before = await tx.execute(sql`
      select 1 from app.campaign_leads
      where workspace_id = ${workspaceId} and automation_id = ${input.automationId}
        and lead_id = ${input.leadId} and status in ('finished', 'stopped')
      limit 1
    `);
    if (before.length > 0) return 'already_in_campaign';
  }
  // A place whose run already ended (its row was held when the run stopped) is over.
  await tx.execute(sql`
    update app.campaign_leads c
    set status = 'stopped', reason = coalesce(r.reason, 'flow_switched_off'),
      ended_at = now(), updated_at = now()
    from app.automation_runs r
    where c.workspace_id = ${workspaceId} and c.lead_id = ${input.leadId}
      and c.status = 'active' and r.workspace_id = c.workspace_id and r.id = c.run_id
      and r.status in ('cancelled', 'failed', 'skipped')
  `);
  if (!input.join.alongside) {
    const other = await tx.execute(sql`
      select 1 from app.campaign_leads
      where workspace_id = ${workspaceId} and lead_id = ${input.leadId}
        and status in ('scheduled', 'active')
      limit 1
    `);
    if (other.length > 0) return 'in_other_campaign';
  }
  const joined = await tx.execute(sql`
    insert into app.campaign_leads
      (workspace_id, automation_id, lead_id, run_id, status, source, starts_at, added_by)
    values (${workspaceId}, ${input.automationId}, ${input.leadId}, ${input.runId}, 'active',
      ${input.join.source}, ${at}::timestamptz, ${input.join.addedBy})
    on conflict do nothing
    returning id
  `);
  return joined.length > 0 ? undefined : 'in_other_campaign';
}

/** Why a campaign should end for a lead now. */
export type CampaignStop =
  | { kind: 'replied' }
  /** The lead moved; a move the campaign's own run made never ends it. */
  | { kind: 'stage'; stage: string; byRunId: string | null }
  /**
   * The lead's tags changed: a sequence started by a tag that came off is over,
   * and so is one whose tag filter the lead no longer passes.
   */
  | {
      kind: 'tags_changed';
      removed: readonly string[];
      before: readonly string[];
      after: readonly string[];
      byRunId: string | null;
    }
  | {
      kind: 'always';
      /** Only this campaign; every one of the lead's without it. */
      key?: string;
      reason: Extract<
        AutomationReason,
        'unsubscribed' | 'removed_by_staff' | 'switched_campaign' | 'lead_archived'
      >;
    };

function endedBy(
  stop: CampaignStop,
  rules: CampaignRules,
  runId: string | null,
  startTag: string | null,
  when: ConditionGroup | null,
): { status: 'finished' | 'stopped'; reason: AutomationReason } | undefined {
  if (stop.kind === 'always') return { status: 'stopped', reason: stop.reason };
  if (stop.kind === 'tags_changed') {
    // A sequence may change its own lead's tags and go on.
    if (stop.byRunId !== null && stop.byRunId === runId) return undefined;
    const untagged = startTag !== null && hasLeadTag(stop.removed, startTag);
    const filteredOut =
      conditionVerdict(when, { tags: stop.before }) !== false &&
      conditionVerdict(when, { tags: stop.after }) === false;
    return untagged || filteredOut ? { status: 'stopped', reason: 'removed_by_staff' } : undefined;
  }
  if (stop.kind === 'replied') {
    return rules.stopOnReply ? { status: 'stopped', reason: 'customer_replied' } : undefined;
  }
  if (rules.goalStages.includes(stop.stage)) return { status: 'finished', reason: 'goal_reached' };
  if (stop.byRunId !== null && stop.byRunId === runId) return undefined;
  return rules.stopOnStatusChange ? { status: 'stopped', reason: 'status_changed' } : undefined;
}

/**
 * Ends the lead's campaign when its rules (those of the version the lead is
 * on) say so, with the run waiting in it. The caller holds the lead's lock.
 * A run a tick holds at this moment sees its place gone and stops itself.
 * One that already ran to its end counts too while a mail of it has yet to
 * leave: that mail is then not sent ({@link campaignMailWithdrawn}).
 */
export async function stopLeadCampaign(
  tx: TenantTransaction,
  workspaceId: string,
  leadId: string,
  stop: CampaignStop,
): Promise<boolean> {
  // Going on to another campaign leaves what the last one already queued.
  const unsent =
    stop.kind === 'always' && stop.reason === 'switched_campaign'
      ? sql`false`
      : sql`c.status = 'finished' and exists (
          select 1 from app.automation_step_runs s
          join app.outbox_jobs j on j.workspace_id = s.workspace_id and j.id = s.job_id
          where s.workspace_id = c.workspace_id and s.run_id = c.run_id
            and j.job_type = 'lead_customer_email' and j.status in ('pending', 'processing')
        )`;
  const rows = await tx.execute<{
    id: string;
    runId: string | null;
    rules: unknown;
    startTag: string | null;
    when: unknown;
  }>(sql`
    select c.id, c.run_id as "runId", v.definition -> 'campaign' as rules,
      v.definition #> '{trigger,when}' as "when",
      case when r.trigger_kind = 'tag_added' then v.definition #>> '{trigger,tag}' end as "startTag"
    from app.campaign_leads c
    join app.automations a on a.workspace_id = c.workspace_id and a.id = c.automation_id
    left join app.automation_runs r on r.workspace_id = c.workspace_id and r.id = c.run_id
    left join app.automation_versions v
      on v.workspace_id = c.workspace_id and v.id = coalesce(r.version_id, a.active_version_id)
    where c.workspace_id = ${workspaceId} and c.lead_id = ${leadId}
      and (c.status in ('scheduled', 'active') or (${unsent}))
      ${stop.kind === 'always' && stop.key ? sql`and a.key = ${stop.key}` : sql``}
    order by c.id
    for update of c
  `);
  let stopped = false;
  for (const row of rows) {
    const rules = campaignRulesSchema.safeParse(row.rules);
    if (!rules.success && stop.kind !== 'always') continue;
    const when = conditionGroupSchema.safeParse(row.when);
    const end = endedBy(
      stop,
      rules.success
        ? rules.data
        : { stopOnReply: true, stopOnStatusChange: true, goalStages: [], allowAgain: false },
      row.runId,
      row.startTag,
      when.success ? when.data : null,
    );
    if (!end) continue;
    await tx.execute(sql`
      update app.campaign_leads
      set status = ${end.status}, reason = ${end.reason}, ended_at = now(), updated_at = now()
      where workspace_id = ${workspaceId} and id = ${row.id}
    `);
    if (row.runId) {
      await cancelWaitingRun(tx, workspaceId, { runId: row.runId, reason: end.reason });
    }
    stopped = true;
  }
  return stopped;
}

/**
 * A customer who answered about one order has answered: the campaigns of their
 * other leads (the same email address) stop by their own rules too. The caller
 * holds the first lead's lock; the others are locked in id order.
 */
export async function stopSameCustomerCampaigns(
  tx: TenantTransaction,
  workspaceId: string,
  leadId: string,
): Promise<void> {
  const others = await tx.execute<{ id: string }>(sql`
    select l.id from app.leads l
    where l.workspace_id = ${workspaceId} and l.id <> ${leadId}
      and lower(l.email) = (
        select lower(e.email) from app.leads e
        where e.workspace_id = ${workspaceId} and e.id = ${leadId}
      )
      and exists (
        select 1 from app.campaign_leads c
        where c.workspace_id = l.workspace_id and c.lead_id = l.id
      )
    order by l.id
    for update of l
  `);
  for (const other of others) {
    await stopLeadCampaign(tx, workspaceId, other.id, { kind: 'replied' });
  }
}

/** The ends of a campaign after which the customer should get nothing more of it. */
const WITHDRAWING_REASONS: readonly AutomationReason[] = [
  'customer_replied',
  'status_changed',
  'unsubscribed',
  'removed_by_staff',
  'switched_campaign',
  'lead_archived',
  'flow_switched_off',
];

/**
 * Asked right before a queued mail leaves: whether the campaign it belongs to
 * ended for the lead since, was switched off, or lost its lead to the archive.
 * A campaign that only ran to its end, or failed at
 * a later step, still sends what it queued, and so does one whose own move
 * reached its goal.
 */
export async function campaignMailWithdrawn(
  tx: TenantTransaction,
  workspaceId: string,
  jobId: string,
): Promise<boolean> {
  const [place] = await tx.execute<{
    status: string;
    reason: AutomationReason | null;
    ownMove: boolean;
    closed: boolean;
  }>(sql`
    select c.status, c.reason, coalesce((
      select l.data ->> 'automation' = a.key from app.lead_activities l
      where l.workspace_id = c.workspace_id and l.lead_id = c.lead_id and l.kind = 'status_change'
      order by l.created_at desc, l.id desc limit 1
    ), false) as "ownMove",
      (not a.enabled or a.archived_at is not null or l.deleted_at is not null) as closed
    from app.automation_step_runs s
    join app.campaign_leads c on c.workspace_id = s.workspace_id and c.run_id = s.run_id
    join app.automations a on a.workspace_id = c.workspace_id and a.id = c.automation_id
    join app.leads l on l.workspace_id = c.workspace_id and l.id = c.lead_id
    where s.workspace_id = ${workspaceId} and s.job_id = ${jobId}
    limit 1
  `);
  // Switched off or archived since, a campaign whose last mail was still queued too.
  if (place?.closed) return true;
  if (!place?.reason) return false;
  if (place.reason === 'goal_reached') return !place.ownMove;
  return place.status === 'stopped' && WITHDRAWING_REASONS.includes(place.reason);
}

/** Whether a campaign's run still has its lead: undefined while it does, else why it ended. */
export async function campaignEnded(
  tx: TenantTransaction,
  workspaceId: string,
  runId: string,
): Promise<AutomationReason | undefined> {
  const [row] = await tx.execute<{ status: string; reason: AutomationReason | null }>(sql`
    select status, reason from app.campaign_leads
    where workspace_id = ${workspaceId} and run_id = ${runId}
  `);
  if (!row || row.status === 'active') return undefined;
  return row.reason ?? 'removed_by_staff';
}

/** The run's campaign ends for the lead because the run itself moves it on. */
export async function leaveCampaignOfRun(
  tx: TenantTransaction,
  workspaceId: string,
  runId: string,
): Promise<void> {
  await tx.execute(sql`
    update app.campaign_leads
    set status = 'finished', reason = 'switched_campaign', ended_at = now(), updated_at = now()
    where workspace_id = ${workspaceId} and run_id = ${runId} and status = 'active'
  `);
}

export async function countCampaignEmail(
  tx: TenantTransaction,
  workspaceId: string,
  runId: string,
): Promise<void> {
  await tx.execute(sql`
    update app.campaign_leads set emails_sent = emails_sent + 1, updated_at = now()
    where workspace_id = ${workspaceId} and run_id = ${runId}
  `);
}

export type MailGate =
  | { kind: 'send' }
  | { kind: 'later'; at: Date }
  | { kind: 'stop'; reason: 'unsubscribed' | 'address_blocked' };

/** The next moment campaign mail may go out: now inside the hours, else the hour they open. */
export function nextSendingMoment(settings: CampaignSettings, now: Date, tomorrow = false): Date {
  const clock = zonedClock(now, settings.timeZone);
  const opens = (days: number) =>
    zonedInstant(
      clock.year,
      clock.month,
      clock.day + days,
      settings.sendFromHour,
      settings.timeZone,
    );
  if (tomorrow || clock.hour >= settings.sendUntilHour) return opens(1);
  return clock.hour < settings.sendFromHour ? opens(0) : now;
}

/**
 * Asked right before every campaign email: the customer still wants mail, it
 * is inside the site's sending hours, and the day's limit is not used up. The
 * limit is the customer's: one with two orders has two leads and one inbox.
 */
export async function campaignMailGate(
  tx: TenantTransaction,
  input: {
    workspaceId: string;
    lead: AutomationLead;
    environment: CustomerEmailEnvironment;
    settings: CampaignSettings;
    now: Date;
  },
): Promise<MailGate> {
  const { workspaceId, lead, environment, settings, now } = input;
  const address = lead.email?.trim();
  if (address && environment.providerReady) {
    const contactHash = environment.contactHash(address);
    if (await hasOptedOut(tx, workspaceId, contactHash)) {
      return { kind: 'stop', reason: 'unsubscribed' };
    }
    if (await isSuppressed(tx, workspaceId, contactHash)) {
      return { kind: 'stop', reason: 'address_blocked' };
    }
  }
  const at = nextSendingMoment(settings, now);
  if (at.getTime() > now.getTime()) return { kind: 'later', at };
  const clock = zonedClock(now, settings.timeZone);
  const today = zonedInstant(clock.year, clock.month, clock.day, 0, settings.timeZone);
  const [sent] = await tx.execute<{ count: number }>(sql`
    select count(*)::int as count
    from app.lead_activities a
    join app.automation_step_runs s
      on s.workspace_id = a.workspace_id and s.job_id::text = a.data ->> 'jobId'
    join app.campaign_leads c on c.workspace_id = s.workspace_id and c.run_id = s.run_id
    where a.workspace_id = ${workspaceId} and a.kind = 'system'
      and a.lead_id in (
        select ${lead.id}::uuid
        union
        select l.id from app.leads l
        where l.workspace_id = ${workspaceId} and lower(l.email) = lower(${address ?? null}::text)
      )
      and a.data ->> 'event' = 'customer_emailed' and c.lead_id = a.lead_id
      and a.created_at >= ${today.toISOString()}::timestamptz
  `);
  return (sent?.count ?? 0) >= settings.maxEmailsPerDay
    ? { kind: 'later', at: nextSendingMoment(settings, now, true) }
    : { kind: 'send' };
}

/** A detail of the lead as stored, whoever may read it; undefined when it has none. */
export function storedDetail(
  lead: Pick<AutomationLead, 'leadType' | 'form' | 'customValues' | 'order'>,
  catalog: PropertyCatalog,
  key: string,
): unknown {
  const property = catalog.forType(lead.leadType).find((entry) => entry.key === key);
  if (!property) return undefined;
  const source =
    property.storage === 'form'
      ? lead.form
      : property.storage === 'custom'
        ? lead.customValues
        : lead.order;
  const field = property.storageKey ?? property.key;
  if (!source || !Object.hasOwn(source, field)) return undefined;
  const value: unknown = Reflect.get(source, field);
  return isFilled(value) ? value : undefined;
}

export type DateArrival =
  | { kind: 'now' }
  | { kind: 'later'; at: Date }
  /** The moment was gone well before the run got to it. */
  | { kind: 'passed' }
  | { kind: 'missing' };

/** Where the moment of a date step is, from the date the lead has now. */
export function dateArrival(
  value: unknown,
  step: { days: number; hour: number },
  timeZone: string,
  now: Date,
): DateArrival {
  const at = dateMoment(value, { days: step.days, hour: step.hour, timeZone });
  if (!at) return { kind: 'missing' };
  if (at.getTime() > now.getTime()) return { kind: 'later', at };
  return now.getTime() - at.getTime() <= AUTOMATION_DATE_GRACE_MS
    ? { kind: 'now' }
    : { kind: 'passed' };
}

/**
 * A detail of the lead changed: runs waiting for a date or a detail, or
 * holding a mail meant for one, look again at the next tick, so a new
 * delivery date moves its emails.
 */
export async function wakeDetailWaits(
  tx: TenantTransaction,
  workspaceId: string,
  leadId: string,
): Promise<void> {
  await tx.execute(sql`
    update app.automation_waits w
    set resume_at = now(), updated_at = now()
    where w.id in (
      select p.id from app.automation_waits p
      where p.workspace_id = ${workspaceId} and p.lead_id = ${leadId} and p.status = 'pending'
        and exists (
          select 1 from app.automation_step_runs s
          where s.workspace_id = p.workspace_id and s.run_id = p.run_id and s.step_id = p.step_id
            and s.outcome = 'waiting' and s.step_kind <> 'wait'
        )
      for update skip locked
    )
  `);
}

/**
 * Keeps the daily groups of one group add a day apart by when they really
 * start: a group the scheduler reaches after closing, or days late, moves to
 * the next day mail can go out, and the groups after it move with it. Adds
 * without groups are left alone. Run before the due places are read.
 */
export async function spaceOutGroups(
  tx: TenantTransaction,
  workspaceId: string,
  now: Date,
): Promise<void> {
  // One add is one transaction, so its rows share `created_at` (kept as text: a Date drops microseconds).
  const adds = await tx.execute<{ automationId: string; createdAt: string }>(sql`
    select distinct automation_id as "automationId", created_at::text as "createdAt"
    from app.campaign_leads
    where workspace_id = ${workspaceId} and status = 'scheduled'
      and starts_at <= ${now.toISOString()}::timestamptz and ${notPaused(workspaceId)}
  `);
  if (adds.length === 0) return;
  const settings = await readCampaignSettings(tx, workspaceId);
  const { timeZone, sendFromHour } = settings;
  const dayOf = (at: Date) => {
    const { year, month, day } = zonedClock(at, timeZone);
    return Date.UTC(year, month - 1, day);
  };
  const nextDay = (at: Date) => {
    const { year, month, day } = zonedClock(at, timeZone);
    return zonedInstant(year, month, day + 1, sendFromHour, timeZone);
  };
  const opens = nextSendingMoment(settings, now);
  for (const add of adds) {
    const which = sql`workspace_id = ${workspaceId} and automation_id = ${add.automationId}
      and created_at = ${add.createdAt}::timestamptz and source = 'bulk'`;
    const groups = await tx.execute<{ startsAt: Date | string; waiting: boolean; begun: boolean }>(
      sql`
        select starts_at as "startsAt", bool_or(status = 'scheduled') as waiting,
          bool_or(run_id is not null) as begun
        from app.campaign_leads where ${which}
        group by starts_at order by starts_at
      `,
    );
    if (groups.length < 2) continue;
    const taken = groups.flatMap((group) => {
      const at = new Date(group.startsAt);
      return group.begun ? [{ at: at.getTime(), day: dayOf(at) }] : [];
    });
    let earliest = opens;
    // Last group first when writing, so a moved group never merges with one still to move.
    const moves: { from: Date; to: Date }[] = [];
    for (const group of groups) {
      if (!group.waiting) continue;
      const from = new Date(group.startsAt);
      const onTime = dayOf(from) === dayOf(earliest) && earliest.getTime() <= now.getTime();
      let to = onTime || from > earliest ? from : earliest;
      while (taken.some((other) => other.at !== from.getTime() && other.day === dayOf(to))) {
        to = nextDay(to);
      }
      if (to.getTime() !== from.getTime()) moves.push({ from, to });
      earliest = nextDay(to);
    }
    for (const { from, to } of moves.reverse()) {
      await tx.execute(sql`
        update app.campaign_leads
        set starts_at = ${to.toISOString()}::timestamptz, updated_at = now()
        where id in (
          select id from app.campaign_leads
          where ${which} and status = 'scheduled'
            and starts_at = ${from.toISOString()}::timestamptz
          for update skip locked
        )
      `);
    }
  }
}
