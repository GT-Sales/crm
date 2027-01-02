import { randomUUID } from 'node:crypto';

import { and, eq, sql } from 'drizzle-orm';
import {
  automationRuns,
  automationWaits,
  uuidSql,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  AUTOMATION_DATE_GRACE_MS,
  AUTOMATION_MAX_AUTOMATED_RUNS_PER_DAY,
  AUTOMATION_MAX_CHAIN_DEPTH,
  AUTOMATION_MAX_DETAIL_WAIT_DAYS,
  BUILT_IN_AUTOMATION_KEYS,
  automationKeySchema,
  timerDueAt,
  triggerLeadTypes,
  builtInFlowName,
  checkFlowAgainstSite,
  durationMs,
  flowDefinitionSchemaFor,
  flowTriggerSchema,
  hasLeadTag,
  isBuiltInAutomationKey,
  triggerMatchesEvent,
  type AutomationKey,
  type AutomationReason,
  type CampaignRefusal,
  type CampaignSource,
  type ConditionGroup,
  type EmailSkipped,
  type FlowDefinition,
  type FlowIssue,
  type FlowSite,
  type FlowStep,
  type FlowTrigger,
  type LeadActivity,
  type PropertyCatalog,
  type RunFailure,
} from '@gt-sales/contracts';

import type { CustomerEmailEnvironment } from '../email/senders.js';
import { sanitizeLogIdentifier } from '../http/logger.js';
import { intakeCheckCode } from '../intake-check/check.js';
import {
  activatorMayChangeLeads,
  emailSkippedFor,
  isActiveMember,
  mailLabel,
  runActionStep,
  type StepContext,
  type ActionStep,
  type StepResult,
} from './actions.js';
import {
  campaignEnded,
  campaignMailGate,
  countCampaignEmail,
  dateArrival,
  joinCampaign,
  leaveCampaignOfRun,
  readCampaignSettings,
  stopLeadCampaign,
  storedDetail,
  type CampaignJoin,
} from './campaigns.js';
import { evaluateConditionGroup } from './conditions.js';
import {
  cancelWaitingRun,
  detailOf,
  finishRun,
  holdFlowSwitch,
  insertStepRun,
  StepRunShapeError,
} from './records.js';
import { mailRunFailure } from './run-failure-mail.js';
import { readAutomationLead } from './run.js';
import { loadFlowSite } from './site.js';
import type { StaffNotificationEnvironment } from './staff-notification.js';
import { dateOccurrence, occurrenceDate } from './occurrences.js';

/**
 * The flow engine (spec §5): inside the transaction of a move or a submit it
 * reads the site's live flows in one statement, so a flow activated or
 * switched while the write is in flight is seen either as it was or as it is,
 * never half; it matches each event to each flow, guards loops, checks the
 * flow against the site and runs its steps, each in a savepoint, through the
 * outbox. Nothing it does for a flow's sake fails the write: a step that
 * throws is recorded `failed`, a flow that cannot run is recorded `skipped`
 * with the key at fault. Every record names keys, ids and versions only.
 */

export interface FlowEvent {
  kind: 'lead_submitted' | 'stage_entered' | 'property_changed' | 'customer_replied' | 'tag_added';
  leadId: string;
  leadType: string;
  stage: string;
  previousStage?: string;
  occurrence: string;
  depth: number;
  /** The flows whose moves led here, oldest first (R8). */
  chain: readonly string[];
  parentRunId: string | null;
  at: Date;
  /** `property_changed`: every detail the write changed, with its new value (null: cleared). */
  changed?: Readonly<Record<string, unknown>>;
  /** `tag_added`: the tags the write added. */
  tags?: readonly string[];
  /** The lead's tags before and after the write (see `triggerMatchesEvent`). */
  previousTags?: readonly string[];
  leadTags?: readonly string[];
}

/** The site snapshot, read once per write and only when a flow's trigger matches (P23). */
export interface FlowSiteHolder {
  get(tx: TenantTransaction): Promise<FlowSite>;
}

export interface FireFlowsContext {
  workspaceId: string;
  /** The write's actor: a customer email is queued as it (P19). */
  actorId: string;
  requestId: string;
  environment: CustomerEmailEnvironment;
  catalog?: PropertyCatalog;
  /** P24, tests only: called once after the flows are read. */
  afterFlowsRead?: () => Promise<void>;
  /** The clock of a wait's resume time; the scheduler passes its own. */
  now?: () => Date;
  /** Shared by the nested firings of one write; made by the first. */
  siteHolder?: FlowSiteHolder;
  /**
   * The runs that started during the write (I1). The outermost firing of a
   * write makes it and counts them on their flows once, at its end, in flow
   * id order, so no write holds a flow row while it fires more flows.
   */
  startedRuns?: string[];
  /** What staff notification mail needs; read from the environment when absent. */
  staffNotifications?: StaffNotificationEnvironment;
  /**
   * ENG-5: when set, a run that starts is queued here instead of run in this
   * write: its row and a start wait due now are written, and the caller runs
   * it after the write commits (`runQueuedStarts`). The scheduler runs any the
   * caller does not reach. Only a person's or the website's own write sets it.
   */
  queued?: string[];
}

/** The wait step id a queued start resumes from: before the first step. */
export const START_STEP_ID = '__start';

export interface FireFlowsResult {
  skipped: EmailSkipped[];
  activities: LeadActivity[];
}

export interface LiveFlow {
  id: string;
  key: AutomationKey;
  name: string;
  origin: 'builtin' | 'custom';
  versionId: string;
  version: number;
  activatedBy: string | null;
  definition: unknown;
  /** A paused campaign: leads still come in and keep their place, and nothing runs. */
  paused: boolean;
}

export interface RunState {
  id: string;
  flow: LiveFlow;
  definition: FlowDefinition;
  leadId: string;
  leadType: string;
  occurrence: string;
  depth: number;
  chain: readonly string[];
  triggerKind: FlowTrigger['kind'];
  /** The step a resumed run was parked at and tries again; its `waiting` row is written. */
  parkedAt?: string;
}

/** What starting a flow came to: its run, or why there is none (a repeat has neither). */
export type StartResult = FireFlowsResult & {
  runId?: string;
  refused?: AutomationReason | 'conditions_not_met';
};

const emptyResult = (): FireFlowsResult => ({ skipped: [], activities: [] });

function mergeInto(target: FireFlowsResult, source: FireFlowsResult | undefined): void {
  if (!source) return;
  target.skipped.push(...source.skipped);
  target.activities.push(...source.activities);
}

/** A holder that loads the site on first use, with the catalogue the write already has. */
export function flowSiteHolder(workspaceId: string, catalog?: PropertyCatalog): FlowSiteHolder {
  let loaded: Promise<FlowSite> | undefined;
  return {
    get(tx) {
      loaded ??= loadFlowSite(tx, workspaceId, catalog);
      return loaded;
    },
  };
}

const builtInOrder = new Map<string, number>(BUILT_IN_AUTOMATION_KEYS.map((key, i) => [key, i]));

interface LiveFlowRow {
  [key: string]: unknown;
  id: string;
  key: string;
  name: string | null;
  origin: string;
  createdAt: Date | string;
  versionId: string;
  version: number;
  activatedBy: string | null;
  definition: unknown;
  paused: boolean;
}

/**
 * The site's live flows in one statement: on, not archived, with the version
 * `active_version_id` names; built-ins in key order, then custom flows by
 * creation, then id.
 */
export async function readLiveFlows(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<LiveFlow[]> {
  const rows = await tx.execute<LiveFlowRow>(sql`
    select a.id, a.key, a.name, a.origin, a.created_at as "createdAt",
      v.id as "versionId", v.version, v.activated_by as "activatedBy", v.definition,
      a.paused_at is not null as paused
    from app.automations a
    join app.automation_versions v
      on v.workspace_id = a.workspace_id and v.id = a.active_version_id
    where a.workspace_id = ${uuidSql(workspaceId)}
      and a.enabled
      and a.archived_at is null
  `);
  const flows: Array<LiveFlow & { createdAt: number }> = [];
  for (const row of rows) {
    const key = automationKeySchema.safeParse(row.key);
    if (!key.success) continue;
    const origin = row.origin === 'custom' ? 'custom' : 'builtin';
    const name =
      row.name ?? (isBuiltInAutomationKey(key.data) ? builtInFlowName(key.data) : key.data);
    flows.push({
      id: row.id,
      key: key.data,
      name,
      origin,
      versionId: row.versionId,
      version: Number(row.version),
      activatedBy: row.activatedBy,
      definition: row.definition,
      paused: row.paused,
      createdAt: new Date(row.createdAt).getTime(),
    });
  }
  flows.sort((a, b) => {
    const ai = builtInOrder.get(a.key);
    const bi = builtInOrder.get(b.key);
    if (ai !== undefined || bi !== undefined) {
      return (ai ?? Number.MAX_SAFE_INTEGER) - (bi ?? Number.MAX_SAFE_INTEGER);
    }
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return flows.map(({ createdAt: _createdAt, ...flow }) => flow);
}

/** The stored definition's trigger, when it still reads as one. */
export function storedTrigger(definition: unknown): FlowTrigger | undefined {
  if (typeof definition !== 'object' || definition === null || !('trigger' in definition)) {
    return undefined;
  }
  const parsed = flowTriggerSchema.safeParse(definition.trigger);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Every live flow each event triggers, in order (submission flows before the
 * stage flows of the same write, R4); never throws for a flow's sake. A lead
 * the customer never submitted fires nothing.
 *
 * Each call reads the live flows once, unless the caller hands over the ones
 * it read (`liveFlows`); a nested firing (a flow's own move) and a
 * `writeTimers` not given them read them again, so under READ COMMITTED a
 * version activated mid-write may be seen by the nested events but not the
 * top ones. Every run still uses exactly one version (R2).
 */
export async function fireFlows(
  tx: TenantTransaction,
  context: FireFlowsContext,
  events: readonly FlowEvent[],
  liveFlows?: readonly LiveFlow[],
): Promise<FireFlowsResult> {
  const result = emptyResult();
  if (events.length === 0) return result;
  const flows = liveFlows ?? (await readLiveFlows(tx, context.workspaceId));
  if (context.afterFlowsRead) await context.afterFlowsRead();
  // Matched before any savepoint or read: a flow the event does not trigger
  // costs the write no round trip.
  const matched = events.map((event) => ({
    event,
    flows: flows.flatMap((flow) => {
      const trigger = storedTrigger(flow.definition);
      return trigger && triggerMatchesEvent(trigger, event) ? [{ flow, trigger }] : [];
    }),
  }));
  if (matched.every((entry) => entry.flows.length === 0)) return result;
  const base: FireFlowsContext = {
    ...context,
    siteHolder: context.siteHolder ?? flowSiteHolder(context.workspaceId, context.catalog),
  };

  await countingRuns(tx, base, async (fire) => {
    // A submitted lead never goes back to a draft, so one read serves every event of the write.
    const submitted = new Map<string, boolean>();
    for (const { event, flows: triggered } of matched) {
      if (triggered.length === 0) continue;
      let leadSubmitted = submitted.get(event.leadId);
      if (leadSubmitted === undefined) {
        const lead = await readAutomationLead(tx, context.workspaceId, event.leadId);
        leadSubmitted = lead.submitted;
        submitted.set(event.leadId, leadSubmitted);
      }
      if (!leadSubmitted) continue;
      for (const { flow, trigger } of triggered) {
        try {
          mergeInto(
            result,
            await tx.transaction((savepoint) => fireFlow(savepoint, fire, flow, event, trigger)),
          );
        } catch (error) {
          logFlowFailure(fire, flow.key, error);
        }
      }
    }
  });
  return result;
}

/**
 * Runs `body` with the write's list of started runs: the caller's when it has
 * one (a nested firing), else a new one this call counts at its end.
 */
async function countingRuns<T>(
  tx: TenantTransaction,
  context: FireFlowsContext,
  body: (fire: FireFlowsContext) => Promise<T>,
): Promise<T> {
  if (context.startedRuns) return body(context);
  const startedRuns: string[] = [];
  const value = await body({ ...context, startedRuns });
  await countStartedRuns(tx, context.workspaceId, startedRuns);
  return value;
}

/**
 * `run_count` and `last_run_at` for the runs that started and are still
 * there (a run in a rolled-back savepoint is gone and not counted): one
 * statement locks the flow rows in id order first, so two writes never take
 * them in opposite orders, and a second counts them.
 */
async function countStartedRuns(
  tx: TenantTransaction,
  workspaceId: string,
  runIds: readonly string[],
): Promise<void> {
  if (runIds.length === 0) return;
  // Literals, so each statement is one round trip (`uuidSql`).
  const site = uuidSql(workspaceId);
  const ids = sql.join(runIds.map(uuidSql), sql`, `);
  // Locked first, in id order, by a statement of their own; then counted. `no key update`
  // is the lock the update needs: it does not wait on the key-share locks every run
  // insert's foreign key holds on its flow in other writes.
  await tx.execute(sql`
    select a.id from app.automations a
    where a.workspace_id = ${site}
      and a.id in (
        select r.automation_id from app.automation_runs r
        where r.workspace_id = ${site} and r.id in (${ids})
      )
    order by a.id
    for no key update of a
  `);
  await tx.execute(sql`
    update app.automations a
    set run_count = a.run_count + started.n, last_run_at = now()
    from (
      select r.automation_id, count(*)::int as n
      from app.automation_runs r
      where r.workspace_id = ${site} and r.id in (${ids}) and r.automation_id is not null
      group by r.automation_id
    ) started
    where a.workspace_id = ${site} and a.id = started.automation_id
  `);
}

interface RunInsert {
  flow: LiveFlow;
  event: Pick<FlowEvent, 'leadId' | 'occurrence' | 'depth' | 'parentRunId' | 'chain'>;
  triggerKind: FlowTrigger['kind'];
  skipped?: { reason: AutomationReason; detail?: string };
  /** ENG-5: the run waits for its queued start (`queueStart`) from the outset. */
  queued?: boolean;
}

/**
 * The run's row, once per flow, lead and occurrence: `undefined` when the
 * occurrence already ran (`automation_runs_occurrence_unique`). A skipped
 * run is written finished; a queued run `waiting`; a run that starts is
 * `completed` until its steps say otherwise.
 */
export async function insertRun(
  tx: TenantTransaction,
  workspaceId: string,
  input: RunInsert,
): Promise<string | undefined> {
  const status = input.skipped ? 'skipped' : input.queued ? 'waiting' : 'completed';
  const reason = input.skipped?.reason ?? null;
  const detail = input.skipped?.detail === undefined ? null : detailOf([input.skipped.detail]);
  const rows = await tx.execute<{ id: string }>(sql`
    insert into app.automation_runs (
      workspace_id, automation_key, automation_id, version_id, lead_id, status, reason, detail,
      occurrence, trigger_kind, depth, parent_run_id, chain, created_at, updated_at, finished_at
    ) values (
      ${workspaceId}, ${input.flow.key}, ${input.flow.id}, ${input.flow.versionId},
      ${input.event.leadId}, ${status}, ${reason}, ${detail}, ${input.event.occurrence},
      ${input.triggerKind}, ${input.event.depth}, ${input.event.parentRunId},
      ${`{${input.event.chain.join(',')}}`}::text[],
      clock_timestamp(), clock_timestamp(),
      ${input.skipped ? sql`clock_timestamp()` : sql`null`}
    )
    on conflict (workspace_id, automation_key, lead_id, occurrence)
      where occurrence is not null
      do nothing
    returning id
  `);
  // A started run is counted on its flow at the end of the write (`countStartedRuns`).
  return rows[0]?.id;
}

/** The first issue a flow has on this site, by where it sits. */
function firstIssue(issues: readonly FlowIssue[], inWhen: boolean): FlowIssue | undefined {
  return issues.find((issue) => issue.path.startsWith('trigger.when') === inWhen);
}

/** One flow for one event that triggers it, inside its own savepoint. */
async function fireFlow(
  tx: TenantTransaction,
  fire: FireFlowsContext,
  flow: LiveFlow,
  event: FlowEvent,
  trigger: FlowTrigger,
): Promise<FireFlowsResult> {
  return startFlowRun(tx, fire, flow, {
    leadId: event.leadId,
    leadType: event.leadType,
    occurrence: event.occurrence,
    depth: event.depth,
    chain: event.chain,
    parentRunId: event.parentRunId,
    triggerKind: trigger.kind,
    // Every automation a tag takes part in runs: its sequence starts beside any
    // other. A person adding a tag automation's own tag starts it again; one that
    // a filter completes keeps to its "a lead can be in it again".
    ...(trigger.kind === 'tag_added' || event.kind === 'tag_added'
      ? {
          join: {
            source:
              event.depth === 0 &&
              trigger.kind === 'tag_added' &&
              hasLeadTag(event.tags ?? [], trigger.tag)
                ? ('staff' as const)
                : ('auto' as const),
            addedBy: fire.actorId,
            alongside: true,
          },
        }
      : {}),
  });
}

/**
 * A flow whose trigger matched (an event, or a due timer): parse and check
 * the version, its `when`, the loop guard, then the run and its steps. What
 * is wrong with the flow itself (it no longer parses, it names something the
 * site cannot use) is a skipped run with the reason and the key at fault;
 * a `when` that does not hold records nothing.
 */
export async function startFlowRun(
  tx: TenantTransaction,
  fire: FireFlowsContext,
  flow: LiveFlow,
  start: {
    leadId: string;
    leadType: string;
    occurrence: string;
    depth: number;
    chain: readonly string[];
    parentRunId: string | null;
    triggerKind: FlowTrigger['kind'];
    /** How the lead comes into a campaign; by the campaign's own start when absent. */
    join?: CampaignJoin;
  },
): Promise<StartResult> {
  const { workspaceId } = fire;
  const refuse = async (reason: AutomationReason, detail?: string): Promise<StartResult> => {
    await runInsert({ reason, ...(detail === undefined ? {} : { detail }) });
    return { ...emptyResult(), refused: reason };
  };
  const runInsert = (skipped?: RunInsert['skipped']) =>
    insertRun(tx, workspaceId, {
      flow,
      event: start,
      triggerKind: start.triggerKind,
      ...(skipped ? { skipped } : { queued: fire.queued !== undefined || flow.paused }),
    });

  const parsed = flowDefinitionSchemaFor(flow.origin).safeParse(flow.definition);
  if (!parsed.success) {
    return refuse('definition_invalid');
  }
  const definition = parsed.data;
  const site = await siteOf(tx, fire);
  const issues = checkFlowAgainstSite(definition, site);
  // A `when` that names something gone cannot be weighed: the flow is skipped for it.
  const whenIssue = firstIssue(issues, true);
  if (whenIssue) {
    return refuse(whenIssue.code, whenIssue.ref);
  }
  // A lead put in by hand still needs the status the campaign starts at: nobody
  // is asked to sign for an order that was not won.
  const picked = start.triggerKind === 'campaign_picked';
  const { trigger } = definition;
  const startsAt =
    picked && (trigger.kind === 'stage_entered' || trigger.kind === 'time_in_stage')
      ? trigger.stage
      : 'any';
  const groups: ConditionGroup[] = [
    ...(startsAt === 'any'
      ? []
      : [
          {
            match: 'all' as const,
            items: [{ kind: 'stage' as const, op: 'in' as const, stages: [startsAt] }],
          },
        ]),
    ...(definition.trigger.when ? [definition.trigger.when] : []),
  ];
  for (const group of groups) {
    const holds = await evaluateConditionGroup(tx, {
      workspaceId,
      leadId: start.leadId,
      leadType: start.leadType,
      group,
      catalog: site.catalog,
    });
    if (!holds) return { ...emptyResult(), refused: 'conditions_not_met' };
  }
  if (start.chain.includes(flow.key)) {
    return refuse('loop_prevented', flow.key);
  }
  // The chain guard above sees one write. A flow set off by an automation (a
  // stage timer, or another flow's move) can still loop across writes: two
  // flows moving a lead back and forth each hour. Those runs stop at a daily
  // count per flow and lead; a person's or the website's own moves never do.
  if (start.triggerKind === 'time_in_stage' || start.depth > 0) {
    const since = new Date((fire.now?.() ?? new Date()).getTime() - 24 * 60 * 60 * 1000);
    const [recent] = await tx.execute<{ count: number }>(sql`
      select count(*)::int as count from app.automation_runs
      where workspace_id = ${workspaceId} and automation_id = ${flow.id}
        and lead_id = ${start.leadId} and status in ('completed', 'waiting', 'failed')
        and created_at > ${since.toISOString()}::timestamptz
    `);
    if ((recent?.count ?? 0) >= AUTOMATION_MAX_AUTOMATED_RUNS_PER_DAY) {
      return refuse('run_limit_reached', flow.key);
    }
  }
  // One member of a team email who left keeps it from nobody else: that step names them.
  const issue = firstIssue(
    issues.filter(
      ({ code, path }) => code !== 'member_unavailable' || !/\.actorIds\.\d+$/.test(path),
    ),
    false,
  );
  if (issue) {
    return refuse(issue.code, issue.ref);
  }

  // One change can complete a filter twice over: an automation it set off adds
  // the tag the filter waits for and starts this flow, and then the change
  // itself reaches it. The run from further down the chain is the one that counts.
  const nested = await tx.execute(sql`
    select 1 from app.automation_runs
    where workspace_id = ${workspaceId} and automation_id = ${flow.id}
      and lead_id = ${start.leadId} and status <> 'skipped' and depth > ${start.depth}
      and created_at >= transaction_timestamp()
    limit 1
  `);
  if (nested.length > 0) return emptyResult();

  const runId = await runInsert();
  if (!runId) return emptyResult();
  if (definition.campaign) {
    const refused = await joinCampaign(tx, workspaceId, {
      automationId: flow.id,
      leadId: start.leadId,
      runId,
      rules: definition.campaign,
      now: fire.now?.() ?? new Date(),
      join: start.join ?? { source: 'auto', addedBy: fire.actorId },
    });
    if (refused) {
      await finishRun(tx, workspaceId, runId, { status: 'skipped', reason: refused });
      return { ...emptyResult(), refused };
    }
  }
  fire.startedRuns?.push(runId);
  if (fire.queued || flow.paused) {
    await queueStart(tx, fire, { runId, automationId: flow.id, leadId: start.leadId });
    // A paused campaign's start waits for it to go on; the scheduler runs it then.
    if (!flow.paused) fire.queued?.push(runId);
    return { ...emptyResult(), runId };
  }
  const run: RunState = {
    id: runId,
    flow,
    definition,
    leadId: start.leadId,
    leadType: start.leadType,
    occurrence: start.occurrence,
    depth: start.depth,
    chain: start.chain,
    triggerKind: start.triggerKind,
  };
  const ran = await runSteps(tx, fire, run, []);
  await closeRun(tx, workspaceId, runId, ran.ended, new Date(clock(fire)));
  return { skipped: ran.skipped, activities: ran.activities, runId };
}

/** Writes how a run's steps ended; one left waiting stays open. */
async function closeRun(
  tx: TenantTransaction,
  workspaceId: string,
  runId: string,
  ended: Ended,
  now: Date,
): Promise<void> {
  if (ended === 'waiting') return;
  if (typeof ended === 'object') {
    await finishRun(tx, workspaceId, runId, { status: 'cancelled', reason: ended.stopped });
    return;
  }
  if (ended === 'failed') {
    await failRun(tx, workspaceId, runId, 'step_failed', now);
    return;
  }
  await finishRun(tx, workspaceId, runId, { status: ended });
}

/** Ends a run as failed and tells the site's owners. */
async function failRun(
  tx: TenantTransaction,
  workspaceId: string,
  runId: string,
  reason: RunFailure,
  now: Date,
): Promise<void> {
  await finishRun(tx, workspaceId, runId, { status: 'failed', reason });
  await mailRunFailure(tx, workspaceId, runId, reason, now);
}

export function siteOf(tx: TenantTransaction, fire: FireFlowsContext): Promise<FlowSite> {
  const holder = fire.siteHolder ?? flowSiteHolder(fire.workspaceId, fire.catalog);
  return holder.get(tx);
}

/** `stopped`: the run ends before its last step, for the lead's sake and not as a failure. */
type Ended = 'completed' | 'waiting' | 'failed' | { stopped: AutomationReason };

/**
 * Where in a definition a step sits, as indices: `[i]` at the top, then for
 * each if/else on the way a branch (0 then, 1 else) and an index in it.
 */
export type StepPosition = readonly number[];

/** The position of the step after `stepId` (which may be past its sequence's end), or undefined. */
export function positionAfter(
  steps: readonly FlowStep[],
  stepId: string,
): StepPosition | undefined {
  const search = (sequence: readonly FlowStep[], prefix: number[]): number[] | undefined => {
    for (let index = 0; index < sequence.length; index += 1) {
      const step = sequence[index];
      if (!step) continue;
      if (step.id === stepId) return [...prefix, index + 1];
      if (step.kind === 'if_else') {
        const found =
          search(step.then, [...prefix, index, 0]) ?? search(step.else, [...prefix, index, 1]);
        if (found) return found;
      }
    }
    return undefined;
  };
  return search(steps, []);
}

/**
 * Runs `run`'s steps from `startAt` (`[]` = the top), recording each; stops
 * at a wait or the end. T8 calls it to resume after a wait.
 */
export async function runSteps(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  startAt: StepPosition,
): Promise<FireFlowsResult & { ended: Ended }> {
  const result = emptyResult();
  const { steps } = run.definition;
  const back = await movedDate(tx, context, run, startAt);
  const held = back
    ? { from: back, passed: false }
    : await weighHeldMail(tx, context, run, startAt);
  if (held === 'waiting' || 'stopped' in held) return { ...result, ended: held };
  const from = held.passed ? held.from : await branchStillHolds(tx, context, run, held.from);
  const ended = await runSequence(tx, context, run, steps, from, result, held.passed);
  return { ...result, ended };
}

/**
 * What this one step names that the site can no longer use. A member who left
 * or a campaign that is gone is the step's own to weigh: a team email still
 * reaches the others.
 */
function stepIssue(
  definition: FlowDefinition,
  step: FlowStep,
  site: FlowSite,
): FlowIssue | undefined {
  const alone = step.kind === 'if_else' ? { ...step, then: [], else: [] } : step;
  const own = (issue: FlowIssue) =>
    issue.path.startsWith('steps.') &&
    (step.kind === 'if_else' ||
      (issue.code !== 'member_unavailable' && issue.code !== 'campaign_unavailable'));
  return checkFlowAgainstSite({ ...definition, steps: [alone] }, site).find(own);
}

async function runSequence(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  sequence: readonly FlowStep[],
  position: StepPosition,
  result: FireFlowsResult,
  /** Set while a date's moment is long gone: what was meant for it is left out, in branches too. */
  passed: boolean,
): Promise<Ended> {
  const [first = 0, branch, ...rest] = position;
  if (branch !== undefined) {
    // Resuming inside a branch: the if/else already chose it, and nothing follows it (R7).
    const step = sequence[first];
    if (!step || step.kind !== 'if_else') return 'completed';
    const steps = branch === 0 ? step.then : step.else;
    return runSequence(tx, context, run, steps, rest, result, passed);
  }
  for (let index = first; ; index += 1) {
    const step = sequence[index];
    if (!step) break;
    const site = await siteOf(tx, context);
    const issue = stepIssue(run.definition, step, site);
    if (issue) {
      await insertStepRun(tx, context.workspaceId, {
        runId: run.id,
        stepId: step.id,
        stepKind: step.kind,
        outcome: 'skipped',
        reason: issue.code,
        detail: detailOf([issue.ref]),
      });
      // Without its check or its date there is no telling what comes next.
      if (step.kind === 'if_else' || step.kind === 'wait_until' || step.kind === 'wait_for') {
        return { stopped: issue.code };
      }
      continue;
    }
    if (step.kind === 'if_else') {
      const holds = await evaluateConditionGroup(tx, {
        workspaceId: context.workspaceId,
        leadId: run.leadId,
        leadType: run.leadType,
        group: step.condition,
        catalog: site.catalog,
      });
      await insertStepRun(tx, context.workspaceId, {
        runId: run.id,
        stepId: step.id,
        stepKind: 'if_else',
        outcome: 'done',
        branch: holds ? 'yes' : 'no',
      });
      return runSequence(tx, context, run, holds ? step.then : step.else, [], result, passed);
    }
    if (step.kind === 'wait') {
      await parkRun(tx, context, run, step, new Date(clock(context) + durationMs(step.for)));
      return 'waiting';
    }
    if (step.kind === 'wait_until' || step.kind === 'wait_for') {
      const arrival = await detailWait(tx, context, run, step);
      if (arrival === 'waiting' || typeof arrival === 'object') return arrival;
      passed = arrival === 'passed';
      continue;
    }
    if (step.kind === 'move_campaign') {
      if (await moveCampaign(tx, context, run, step, result)) return 'completed';
      continue;
    }
    if (passed) {
      await insertStepRun(tx, context.workspaceId, {
        runId: run.id,
        stepId: step.id,
        stepKind: step.kind,
        outcome: 'skipped',
        reason: 'date_passed',
      });
      continue;
    }
    // Back at a date that moved: customers and staff hear of the new day, but a
    // task or a change to the lead that was done stays done once.
    if (
      step.kind !== 'send_email' &&
      step.kind !== 'write_email' &&
      step.kind !== 'notify_staff' &&
      dateBefore(run.definition, step.id) &&
      (await stepDone(tx, context.workspaceId, run.id, step.id))
    ) {
      continue;
    }
    const mails = step.kind === 'send_email' || step.kind === 'write_email';
    if (mails && run.definition.campaign) {
      const gate = await campaignMailGate(tx, {
        workspaceId: context.workspaceId,
        lead: await readAutomationLead(tx, context.workspaceId, run.leadId),
        environment: context.environment,
        settings: await readCampaignSettings(tx, context.workspaceId),
        now: new Date(clock(context)),
      });
      if (gate.kind === 'later') {
        await parkRun(tx, context, run, step, gate.at);
        return 'waiting';
      }
      if (gate.kind === 'stop') {
        await insertStepRun(tx, context.workspaceId, {
          runId: run.id,
          stepId: step.id,
          stepKind: step.kind,
          outcome: 'skipped',
          reason: gate.reason,
        });
        return { stopped: gate.reason };
      }
    }
    const done = await runAction(tx, context, run, step, result);
    if (done.outcome === 'failed') return 'failed';
    if (run.definition.campaign) {
      if (mails && done.outcome === 'done') {
        await countCampaignEmail(tx, context.workspaceId, run.id);
      }
      // The step's own move may have reached the campaign's goal.
      if (step.kind === 'update_lead') {
        const stopped = await campaignEnded(tx, context.workspaceId, run.id);
        if (stopped) return { stopped };
      }
    }
  }
  return 'completed';
}

const clock = (context: FireFlowsContext): number => (context.now?.() ?? new Date()).getTime();

function stepAt(steps: readonly FlowStep[], position: StepPosition): FlowStep | undefined {
  const [index = 0, branch, ...rest] = position;
  const step = steps[index];
  if (branch === undefined) return step;
  return step?.kind === 'if_else' ? stepAt(branch === 0 ? step.then : step.else, rest) : undefined;
}

type DateStep = Extract<FlowStep, { kind: 'wait_until' }>;

/** The date steps a run at `position` has behind it, oldest first, on its own way through the branches. */
function dateStepsBefore(
  steps: readonly FlowStep[],
  position: StepPosition,
): { step: DateStep; at: StepPosition }[] {
  const [index, branch, ...rest] = position;
  if (index === undefined) return [];
  const found = steps
    .slice(0, index)
    .flatMap((step, at) => (step.kind === 'wait_until' ? [{ step, at: [at] }] : []));
  const here = steps[index];
  if (branch === undefined || here?.kind !== 'if_else') return found;
  const inside = dateStepsBefore(branch === 0 ? here.then : here.else, rest);
  return [...found, ...inside.map(({ step, at }) => ({ step, at: [index, branch, ...at] }))];
}

/** The date step whose date the step `stepId` goes by: the last one before it. */
function dateBefore(
  definition: Pick<FlowDefinition, 'steps'>,
  stepId: string,
): DateStep | undefined {
  const position = positionAfter(definition.steps, stepId);
  return position && dateStepsBefore(definition.steps, position).at(-1)?.step;
}

async function stepDone(
  tx: TenantTransaction,
  workspaceId: string,
  runId: string,
  stepId: string,
): Promise<boolean> {
  const rows = await tx.execute(sql`
    select 1 from app.automation_step_runs
    where workspace_id = ${workspaceId} and run_id = ${runId} and step_id = ${stepId}
      and outcome = 'done'
    limit 1
  `);
  return rows.length > 0;
}

/**
 * Where a resumed run goes back to when the date it goes by has moved: a date
 * step it already passed now lies ahead, which only a later date explains. It
 * goes back to the first of them whose moment is not long gone, so the
 * customer is reminded of the new day as of the old one. Undefined when the
 * run just goes on. Steps that go by another date are never gone back over:
 * their own moments may be gone by the time the run returns to them.
 */
async function movedDate(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  startAt: StepPosition,
): Promise<StepPosition | undefined> {
  const { steps } = run.definition;
  const behind = dateStepsBefore(steps, startAt);
  const here = stepAt(steps, startAt);
  const key = here?.kind === 'wait_until' ? here.key : behind.at(-1)?.step.key;
  if (behind.length === 0 || key === undefined) return undefined;
  const other = behind.findLastIndex(({ step }) => step.key !== key);
  const value = await detailOfLead(tx, context, run, key);
  const { timeZone } = await readCampaignSettings(tx, context.workspaceId);
  const now = new Date(clock(context));
  const arrivals = behind
    .slice(other + 1)
    .map(({ step, at }) => ({ at, kind: dateArrival(value, step, timeZone, now).kind }));
  if (!arrivals.some(({ kind }) => kind === 'later')) return undefined;
  return arrivals.find(({ kind }) => kind !== 'passed')?.at;
}

/** The date a mail is meant for: the last one its run waited for, or the one that started the run. */
export interface MailDate {
  key: string;
  days: number;
  hour: number;
  /** The date step; null when the date is the trigger's. */
  at: StepPosition | null;
  /** Whether a step between the date and the mail did something, which is never done twice. */
  acted: boolean;
  /** Whether one of those was a mail: the customer has begun to hear about this date. */
  mailed: boolean;
}

/** The {@link MailDate} of the mail step `stepId`; undefined when nothing ties it to a date. */
export function mailDateOf(
  definition: Pick<FlowDefinition, 'trigger' | 'steps'>,
  stepId: string,
  triggerKind: FlowTrigger['kind'],
): MailDate | undefined {
  const search = (
    steps: readonly FlowStep[],
    prefix: StepPosition,
    before: MailDate | undefined,
  ): { date: MailDate | undefined } | undefined => {
    let date = before;
    for (const [index, step] of steps.entries()) {
      const mails = step.kind === 'send_email' || step.kind === 'write_email';
      if (step.id === stepId) return { date: mails ? date : undefined };
      if (step.kind === 'if_else') {
        const found =
          search(step.then, [...prefix, index, 0], date) ??
          search(step.else, [...prefix, index, 1], date);
        if (found) return found;
      } else if (step.kind === 'wait_until') {
        const { key, days, hour } = step;
        date = { key, days, hour, at: [...prefix, index], acted: false, mailed: false };
      } else if (step.kind === 'wait' || step.kind === 'wait_for') {
        date = undefined;
      } else if (date) {
        date = { ...date, acted: true, mailed: date.mailed || mails };
      }
    }
    return undefined;
  };
  const { trigger, steps } = definition;
  const started: MailDate | undefined =
    triggerKind === 'date_near' && trigger.kind === 'date_near'
      ? {
          key: trigger.key,
          days: trigger.days,
          hour: trigger.hour,
          at: null,
          acted: false,
          mailed: false,
        }
      : undefined;
  return search(steps, [], started)?.date;
}

/**
 * A mail held back (for the sending hours or the day's limit) is weighed again
 * against its date as the lead has it now, whatever ran in between: it goes
 * on, waits for the new date, or is left out when that is long gone. Steps
 * already done are not repeated; with none in between, the run goes back to
 * the date step itself, so a branch after it is chosen anew.
 */
async function weighHeldMail(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  startAt: StepPosition,
): Promise<{ from: StepPosition; passed: boolean } | 'waiting' | { stopped: AutomationReason }> {
  const on = { from: startAt, passed: false };
  const mail = stepAt(run.definition.steps, startAt);
  if (!mail || mail.id !== run.parkedAt) return on;
  if (mail.kind !== 'send_email' && mail.kind !== 'write_email') return on;
  const date = mailDateOf(run.definition, mail.id, run.triggerKind);
  if (!date) return on;
  const value = await detailOfLead(tx, context, run, date.key);
  if (date.at === null) await takeOverDate(tx, context, run, date.key, value);
  const { timeZone } = await readCampaignSettings(tx, context.workspaceId);
  const arrival = dateArrival(value, date, timeZone, new Date(clock(context)));
  if (arrival.kind === 'now') return on;
  if (arrival.kind !== 'later' && date.mailed) return on;
  if (date.at !== null && !date.acted) return { from: date.at, passed: false };
  if (arrival.kind === 'passed') return { from: startAt, passed: true };
  if (arrival.kind === 'missing') {
    return awaitDetail(tx, context, run, mail, AUTOMATION_MAX_DETAIL_WAIT_DAYS);
  }
  await parkRun(tx, context, run, mail, arrival.at);
  return 'waiting';
}

/**
 * A run waiting for a date the lead no longer has: the branch that date is in
 * is chosen anew when it has done nothing yet and its check now says the other
 * one (a technician visit that became a self-installation). Otherwise the run
 * stays where it is, waiting for the date to come back.
 */
async function branchStillHolds(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  startAt: StepPosition,
): Promise<StepPosition> {
  const { steps } = run.definition;
  const step = stepAt(steps, startAt);
  if (step?.kind !== 'wait_until' || step.id !== run.parkedAt || startAt.length < 3) return startAt;
  if ((await detailOfLead(tx, context, run, step.key)) !== undefined) return startAt;
  const check = startAt.slice(0, -2);
  const parent = stepAt(steps, check);
  if (parent?.kind !== 'if_else') return startAt;
  const [side = 0, index = 0] = startAt.slice(-2);
  const before = (side === 0 ? parent.then : parent.else).slice(0, index);
  const acted = before.some(({ kind }) => !['wait', 'wait_until', 'wait_for'].includes(kind));
  const site = await siteOf(tx, context);
  if (acted || stepIssue(run.definition, parent, site)) return startAt;
  const holds = await evaluateConditionGroup(tx, {
    workspaceId: context.workspaceId,
    leadId: run.leadId,
    leadType: run.leadType,
    group: parent.condition,
    catalog: site.catalog,
  });
  return holds === (side === 0) ? startAt : check;
}

/**
 * The date that started this run moved while its mail was held. This run
 * follows the new date, so the start written for that date is not needed.
 */
async function takeOverDate(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  key: string,
  value: unknown,
): Promise<void> {
  if (typeof value !== 'string' || dateOccurrence(key, value) === run.occurrence) return;
  await tx.execute(sql`
    update app.automation_timers set status = 'void', updated_at = now()
    where id in (
      select id from app.automation_timers
      where workspace_id = ${context.workspaceId} and automation_id = ${run.flow.id}
        and lead_id = ${run.leadId} and status = 'pending' and trigger_kind = 'date_near'
        and occurrence = ${dateOccurrence(key, value)}
      for update skip locked
    )
  `);
}

async function detailOfLead(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  key: string,
): Promise<unknown> {
  const site = await siteOf(tx, context);
  const lead = await readAutomationLead(tx, context.workspaceId, run.leadId);
  return storedDetail(lead, site.catalog, key);
}

/**
 * A wait for a date or a detail, weighed from what the lead has now: go on,
 * go on past what the date was for, wait, or stop when the detail never came.
 */
async function detailWait(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  step: Extract<FlowStep, { kind: 'wait_until' | 'wait_for' }>,
): Promise<'now' | 'passed' | 'waiting' | { stopped: AutomationReason }> {
  const { workspaceId } = context;
  const now = clock(context);
  const record = (outcome: 'done' | 'skipped', reason?: AutomationReason) =>
    insertStepRun(tx, workspaceId, {
      runId: run.id,
      stepId: step.id,
      stepKind: step.kind,
      outcome,
      ...(reason ? { reason } : {}),
    });
  if (step.kind === 'wait_until') {
    const { timeZone } = await readCampaignSettings(tx, workspaceId);
    const value = await detailOfLead(tx, context, run, step.key);
    const arrival = dateArrival(value, step, timeZone, new Date(now));
    if (arrival.kind === 'now') {
      await record('done');
      return 'now';
    }
    if (arrival.kind === 'passed') {
      await record('skipped', 'date_passed');
      return 'passed';
    }
    if (arrival.kind === 'later') {
      await parkRun(tx, context, run, step, arrival.at);
      return 'waiting';
    }
  } else {
    for (const key of step.keys) {
      if ((await detailOfLead(tx, context, run, key)) !== undefined) {
        await record('done');
        return 'now';
      }
    }
  }
  return awaitDetail(
    tx,
    context,
    run,
    step,
    step.kind === 'wait_for' ? step.maxDays : AUTOMATION_MAX_DETAIL_WAIT_DAYS,
  );
}

/** Waits at `step` for a detail the lead does not have, `days` at most from when it first waited there. */
async function awaitDetail(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  step: FlowStep,
  days: number,
): Promise<'waiting' | { stopped: AutomationReason }> {
  const { workspaceId } = context;
  const now = clock(context);
  const [parked] = await tx.execute<{ since: Date | string | null }>(sql`
    select min(created_at) as since from app.automation_step_runs
    where workspace_id = ${workspaceId} and run_id = ${run.id} and step_id = ${step.id}
      and outcome = 'waiting'
  `);
  const since = parked?.since ? new Date(parked.since).getTime() : now;
  const until = since + days * 24 * 60 * 60 * 1000;
  if (until <= now) {
    await insertStepRun(tx, workspaceId, {
      runId: run.id,
      stepId: step.id,
      stepKind: step.kind,
      outcome: 'skipped',
      reason: 'date_missing',
    });
    return { stopped: 'date_missing' };
  }
  await parkRun(tx, context, run, step, new Date(until));
  return 'waiting';
}

/** Puts the lead in another campaign; false when that cannot be, and the run goes on. */
async function moveCampaign(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  step: Extract<FlowStep, { kind: 'move_campaign' }>,
  result: FireFlowsResult,
): Promise<boolean> {
  const record = (outcome: 'done' | 'skipped', reason?: AutomationReason) =>
    insertStepRun(tx, context.workspaceId, {
      runId: run.id,
      stepId: step.id,
      stepKind: 'move_campaign',
      outcome,
      detail: step.flowKey,
      ...(reason ? { reason } : {}),
    });
  if (run.depth + 1 > AUTOMATION_MAX_CHAIN_DEPTH) {
    await record('skipped', 'chain_too_deep');
    return false;
  }
  // R5: putting a lead in a campaign is lead work, so the activator must still be allowed it.
  if (!(await activatorMayChangeLeads(tx, context.workspaceId, run.flow.activatedBy))) {
    await record('skipped', 'activator_not_allowed');
    return false;
  }
  const moved = await pickCampaign(tx, context, {
    leadId: run.leadId,
    key: step.flowKey,
    source: 'flow',
    from: run,
  });
  mergeInto(result, moved);
  if (moved.refused) {
    await record('skipped', 'campaign_unavailable');
    return false;
  }
  await record('done');
  return true;
}

class CampaignRefused extends Error {
  constructor(readonly refusal: CampaignRefusal) {
    super(refusal);
    this.name = 'CampaignRefused';
  }
}

/**
 * Puts one lead in a campaign by name, whatever starts that campaign by
 * itself: the lead leaves the one it is in, then starts here. When it cannot
 * start, nothing changed and the reason comes back.
 */
export async function pickCampaign(
  tx: TenantTransaction,
  context: FireFlowsContext,
  pick: {
    leadId: string;
    key: string;
    source: Extract<CampaignSource, 'staff' | 'flow'>;
    /** The run whose step moves the lead. */
    from?: RunState;
  },
): Promise<FireFlowsResult & { refused?: CampaignRefusal }> {
  const { workspaceId } = context;
  const lead = await lockItemLead(tx, workspaceId, pick.leadId);
  if (!lead || lead.gone || !lead.submitted) {
    return { ...emptyResult(), refused: 'lead_archived' };
  }
  const flow = (await readLiveFlows(tx, workspaceId)).find((live) => live.key === pick.key);
  if (!flow) return { ...emptyResult(), refused: 'campaign_unavailable' };
  const trigger = storedTrigger(flow.definition);
  const parsed = flowDefinitionSchemaFor(flow.origin).safeParse(flow.definition);
  if (!trigger || !parsed.success || !parsed.data.campaign) {
    return { ...emptyResult(), refused: 'campaign_unavailable' };
  }
  if (!triggerLeadTypes(trigger).includes(lead.leadType)) {
    return { ...emptyResult(), refused: 'wrong_lead_type' };
  }
  const base: FireFlowsContext = {
    ...context,
    siteHolder: context.siteHolder ?? flowSiteHolder(workspaceId, context.catalog),
  };
  const queuedBefore = context.queued?.length ?? 0;
  try {
    return await tx.transaction((savepoint) =>
      countingRuns(savepoint, base, async (fire) => {
        if (pick.from) await leaveCampaignOfRun(savepoint, workspaceId, pick.from.id);
        await stopLeadCampaign(savepoint, workspaceId, pick.leadId, {
          kind: 'always',
          reason: 'switched_campaign',
        });
        const { runId, refused, ...started } = await startFlowRun(savepoint, fire, flow, {
          leadId: pick.leadId,
          leadType: lead.leadType,
          occurrence: `pick:${randomUUID()}`,
          depth: pick.from ? pick.from.depth + 1 : 0,
          chain: pick.from ? [...pick.from.chain, pick.from.flow.key] : [],
          parentRunId: pick.from?.id ?? null,
          triggerKind: 'campaign_picked',
          join: { source: pick.source, addedBy: context.actorId },
        });
        if (!runId) {
          throw new CampaignRefused(
            refused === 'conditions_not_met' ? 'conditions_not_met' : 'needs_attention',
          );
        }
        return started;
      }),
    );
  } catch (error) {
    if (!(error instanceof CampaignRefused)) throw error;
    context.queued?.splice(queuedBefore);
    return { ...emptyResult(), refused: error.refusal };
  }
}

/**
 * Starts a lead a group add scheduled, when its day came. The lead is locked
 * before its row, as everywhere; a row taken out meanwhile starts nothing.
 */
export async function startScheduledCampaign(
  tx: TenantTransaction,
  context: FireFlowsContext,
  placeId: string,
  now: Date,
): Promise<'started' | 'stopped' | 'skipped'> {
  const { workspaceId } = context;
  const [place] = await tx.execute<{ leadId: string; automationId: string; addedBy: string }>(sql`
    select lead_id as "leadId", automation_id as "automationId", added_by as "addedBy"
    from app.campaign_leads where workspace_id = ${workspaceId} and id = ${placeId}
  `);
  if (!place) return 'skipped';
  const lead = await lockItemLead(tx, workspaceId, place.leadId);
  const held = await tx.execute(sql`
    select 1 from app.campaign_leads
    where workspace_id = ${workspaceId} and id = ${placeId} and status = 'scheduled'
      and starts_at <= ${now.toISOString()}::timestamptz
    for update
  `);
  if (held.length === 0) return 'skipped';
  const stop = async (reason: AutomationReason) => {
    await tx.execute(sql`
      update app.campaign_leads
      set status = 'stopped', reason = ${reason}, ended_at = now(), updated_at = now()
      where workspace_id = ${workspaceId} and id = ${placeId} and status = 'scheduled'
    `);
    return 'stopped' as const;
  };
  if (!lead || lead.gone || !lead.submitted) return stop('lead_archived');
  await holdFlowSwitch(tx, workspaceId, place.automationId);
  const flow = (await readLiveFlows(tx, workspaceId)).find(
    (live) => live.id === place.automationId,
  );
  if (!flow) return stop('flow_switched_off');
  if (flow.paused) return 'skipped';
  const parsed = flowDefinitionSchemaFor(flow.origin).safeParse(flow.definition);
  if (!parsed.success || !parsed.data.campaign) return stop('campaign_unavailable');
  // The version live now may be for other leads than the one the group was added to.
  if (!triggerLeadTypes(parsed.data.trigger).includes(lead.leadType)) {
    return stop('campaign_unavailable');
  }
  const fire: FireFlowsContext = {
    ...context,
    actorId: await actingActor(tx, workspaceId, flow.activatedBy, context.actorId),
    now: () => now,
    siteHolder: context.siteHolder ?? flowSiteHolder(workspaceId, context.catalog),
  };
  const started = await countingRuns(tx, fire, (counted) =>
    startFlowRun(tx, counted, flow, {
      leadId: place.leadId,
      leadType: lead.leadType,
      occurrence: `group:${placeId}`,
      depth: 0,
      chain: [],
      parentRunId: null,
      triggerKind: 'campaign_picked',
      join: { source: 'bulk', addedBy: place.addedBy, scheduledId: placeId },
    }),
  );
  if (started.runId) return 'started';
  return stop(
    started.refused && started.refused !== 'conditions_not_met'
      ? started.refused
      : 'campaign_unavailable',
  );
}

/** Leaves the run waiting at `step` until `resumeAt`: one `waiting` row per stay, one wait row per run. */
async function parkRun(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  step: FlowStep,
  resumeAt: Date,
): Promise<void> {
  const now = context.now?.() ?? new Date();
  if (run.parkedAt !== step.id) {
    await insertStepRun(tx, context.workspaceId, {
      runId: run.id,
      stepId: step.id,
      stepKind: step.kind,
      outcome: 'waiting',
    });
  }
  // A run has one wait row (`run_id` is unique): a later wait in the same run reuses it.
  await tx
    .insert(automationWaits)
    .values({
      workspaceId: context.workspaceId,
      runId: run.id,
      automationId: run.flow.id,
      leadId: run.leadId,
      stepId: step.id,
      resumeAt,
    })
    .onConflictDoUpdate({
      target: automationWaits.runId,
      set: { stepId: step.id, resumeAt, status: 'pending', attempts: 0, updatedAt: now },
    });
  await tx
    .update(automationRuns)
    .set({ status: 'waiting', updatedAt: now })
    .where(and(eq(automationRuns.workspaceId, context.workspaceId), eq(automationRuns.id, run.id)));
}

/**
 * A queued start (ENG-5): the run waits at {@link START_STEP_ID}, due now, so
 * its steps run after the write commits, by its caller or else by the tick.
 */
async function queueStart(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: { runId: string; automationId: string; leadId: string },
): Promise<void> {
  const now = context.now?.() ?? new Date();
  await tx.insert(automationWaits).values({
    workspaceId: context.workspaceId,
    runId: run.runId,
    automationId: run.automationId,
    leadId: run.leadId,
    stepId: START_STEP_ID,
    resumeAt: now,
  });
}

/** One action step in its own savepoint; a throw is the step `failed`, recorded outside it. */
async function runAction(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  step: ActionStep,
  result: FireFlowsResult,
): Promise<StepResult> {
  const site = await siteOf(tx, context);
  let outcome: StepResult;
  try {
    outcome = await tx.transaction(async (savepoint) => {
      const lead = await readAutomationLead(savepoint, context.workspaceId, run.leadId);
      const date = dateBefore(run.definition, step.id);
      const meantFor = date && storedDetail(lead, site.catalog, date.key);
      const ctx: StepContext = {
        tx: savepoint,
        fire: context,
        run,
        lead,
        site,
        ...(typeof meantFor === 'string' ? { meantFor } : {}),
      };
      return runActionStep(ctx, step);
    });
  } catch (error) {
    outcome = await failedStep(tx, context, run, step, error);
  }
  try {
    await insertStepRun(tx, context.workspaceId, {
      runId: run.id,
      stepId: step.id,
      stepKind: step.kind,
      outcome: outcome.outcome,
      ...(outcome.reason ? { reason: outcome.reason } : {}),
      ...(outcome.detail !== undefined ? { detail: detailOf([outcome.detail]) } : {}),
      ...(outcome.jobId ? { jobId: outcome.jobId } : {}),
      ...(outcome.taskId ? { taskId: outcome.taskId } : {}),
    });
  } catch (error) {
    // ENG-L7: a record that does not fit is the step failed, never the whole
    // run rolled back (which could fire it again after its action happened).
    if (!(error instanceof StepRunShapeError)) throw error;
    logStepFailure(context, run.flow.key, step.kind, error);
    await insertStepRun(tx, context.workspaceId, {
      runId: run.id,
      stepId: step.id,
      stepKind: step.kind,
      outcome: 'failed',
      reason: 'step_failed',
    });
    return { outcome: 'failed', reason: 'step_failed' };
  }
  if (outcome.emailSkipped) result.skipped.push(outcome.emailSkipped);
  if (outcome.activities) result.activities.push(...outcome.activities);
  mergeInto(result, outcome.nested);
  return outcome;
}

/** A step that threw: `compose_failed` for a mail that would not compose or fit its job, else `step_failed`. */
async function failedStep(
  tx: TenantTransaction,
  context: FireFlowsContext,
  run: RunState,
  step: ActionStep,
  error: unknown,
): Promise<StepResult> {
  if (step.kind !== 'send_email' && step.kind !== 'write_email') {
    logStepFailure(context, run.flow.key, step.kind, error);
    return { outcome: 'failed', reason: 'step_failed' };
  }
  const template = mailLabel(run.flow, step);
  logComposeFailure(context, run.flow.key, template);
  return {
    outcome: 'failed',
    reason: 'compose_failed',
    emailSkipped: await emailSkippedFor(tx, context.workspaceId, run.flow, template, {
      reason: 'compose_failed',
    }),
  };
}

/** One structured warning naming the flow and its template; never the lead, its address or the error's text. */
function logComposeFailure(context: FireFlowsContext, automation: string, template: string): void {
  console.warn(
    JSON.stringify({
      event: 'automation_compose_failed',
      requestId: sanitizeLogIdentifier(context.requestId) ?? 'unknown',
      workspaceId: sanitizeLogIdentifier(context.workspaceId) ?? 'unknown',
      automation,
      template,
    }),
  );
}

function logStepFailure(
  context: FireFlowsContext,
  automation: string,
  stepKind: string,
  error: unknown,
): void {
  console.warn(
    JSON.stringify({
      event: 'automation_step_failed',
      requestId: sanitizeLogIdentifier(context.requestId) ?? 'unknown',
      workspaceId: sanitizeLogIdentifier(context.workspaceId) ?? 'unknown',
      automation,
      stepKind,
      code: errorCode(error),
    }),
  );
}

function logFlowFailure(context: FireFlowsContext, automation: string, error: unknown): void {
  console.warn(
    JSON.stringify({
      event: 'automation_flow_failed',
      requestId: sanitizeLogIdentifier(context.requestId) ?? 'unknown',
      workspaceId: sanitizeLogIdentifier(context.workspaceId) ?? 'unknown',
      automation,
      code: errorCode(error),
    }),
  );
}

/** A bounded code for a log line, as the intake check makes it; never the error's text. */
export function errorCode(error: unknown): string {
  return intakeCheckCode(error);
}

// ---------------------------------------------------------------------------
// The scheduler's work: waits and timers (spec §5, P7, P17, P18, R2, R3)

/** Test seams of the scheduler's items; production sets none. */
export interface ItemHooks {
  /** Called right after the item is claimed, outside any savepoint (a killed tick). */
  afterClaim?: () => Promise<void>;
  /** Called inside a resume's savepoint, before its steps (a resume that throws). */
  insideResume?: () => Promise<void>;
  /** Told of a resume that threw (the tick logs it by code). */
  onFailure?: (error: unknown) => void;
  /** Where a resume's skipped mail and activities go (a queued start's caller). */
  collect?: FireFlowsResult;
  /** A queued start keeps its write's actor instead of the activator's (P19). */
  keepActor?: boolean;
}

const RESUME_MAX_ATTEMPTS = 5;

interface ClaimedWait {
  [key: string]: unknown;
  id: string;
  runId: string;
  automationId: string;
  leadId: string;
  stepId: string;
  attempts: number;
}

interface WaitingRun {
  [key: string]: unknown;
  status: string;
  versionId: string | null;
  occurrence: string | null;
  depth: number;
  parentRunId: string | null;
  triggerKind: string | null;
  /** `text[]`, null on runs written before migration 0026. */
  chain: unknown;
}

interface VersionedFlow {
  [key: string]: unknown;
  id: string;
  key: string;
  name: string | null;
  origin: string;
  enabled: boolean;
  archived: boolean;
  paused: boolean;
  versionId: string;
  version: number;
  activatedBy: string | null;
  definition: unknown;
}

interface ItemLead {
  [key: string]: unknown;
  leadType: string;
  stage: string;
  submitted: boolean;
  gone: boolean;
}

/** The lead an item works on, locked after the item (lock order: wait or timer, then lead). */
async function lockItemLead(
  tx: TenantTransaction,
  workspaceId: string,
  leadId: string,
): Promise<ItemLead | undefined> {
  const [lead] = await tx.execute<ItemLead>(sql`
    select l.lead_type as "leadType", l.stage, l.status <> 'incomplete' as submitted,
      (l.deleted_at is not null or l.customer_data_restricted_at is not null) as gone
    from app.leads l
    where l.workspace_id = ${workspaceId} and l.id = ${leadId}
    for update
  `);
  return lead;
}

/**
 * Who a resumed or timed run acts as: the member who activated the version
 * while they are still an active member of the site, else the scheduler. A
 * flow keeps mailing after its activator leaves, but never in their name; its
 * lead-changing steps still need the activator's own `lead.manage` (R5) and
 * are skipped without it, and the list says so ("Needs attention").
 */
async function actingActor(
  tx: TenantTransaction,
  workspaceId: string,
  activatedBy: string | null,
  fallback: string,
): Promise<string> {
  if (activatedBy === null) return fallback;
  return (await isActiveMember(tx, workspaceId, activatedBy)) ? activatedBy : fallback;
}

/** A flow's row with one version of it (unlocked: read after `holdFlowSwitch`). */
async function readVersionedFlow(
  tx: TenantTransaction,
  workspaceId: string,
  automationId: string,
  versionId: string,
): Promise<(LiveFlow & { enabled: boolean; archived: boolean }) | undefined> {
  const [row] = await tx.execute<VersionedFlow>(sql`
    select a.id, a.key, a.name, a.origin, a.enabled, a.archived_at is not null as archived,
      a.paused_at is not null as paused, v.id as "versionId", v.version, v.activated_by as "activatedBy", v.definition
    from app.automations a
    join app.automation_versions v on v.workspace_id = a.workspace_id and v.automation_id = a.id
    where a.workspace_id = ${workspaceId} and a.id = ${automationId} and v.id = ${versionId}
  `);
  if (!row) return undefined;
  const key = automationKeySchema.safeParse(row.key);
  if (!key.success) return undefined;
  return {
    id: row.id,
    key: key.data,
    name: row.name ?? (isBuiltInAutomationKey(key.data) ? builtInFlowName(key.data) : key.data),
    origin: row.origin === 'custom' ? 'custom' : 'builtin',
    versionId: row.versionId,
    version: Number(row.version),
    activatedBy: row.activatedBy,
    definition: row.definition,
    enabled: row.enabled,
    archived: row.archived,
    paused: row.paused,
  };
}

/** P6: the flows a run's moves came through, oldest first, by `parent_run_id` (3 hops at most). */
async function chainOf(
  tx: TenantTransaction,
  workspaceId: string,
  parentRunId: string | null,
): Promise<string[]> {
  const chain: string[] = [];
  let next = parentRunId;
  for (let hop = 0; next !== null && hop < AUTOMATION_MAX_CHAIN_DEPTH; hop += 1) {
    const [parent] = await tx.execute<{ key: string; parentRunId: string | null }>(sql`
      select automation_key as key, parent_run_id as "parentRunId"
      from app.automation_runs where workspace_id = ${workspaceId} and id = ${next}
    `);
    if (!parent) break;
    chain.unshift(parent.key);
    next = parent.parentRunId;
  }
  return chain;
}

const triggerKindSchema = flowTriggerSchema.options.map((option) => option.shape.kind.value);
function asTriggerKind(value: string | null): FlowTrigger['kind'] {
  return triggerKindSchema.find((kind) => kind === value) ?? 'stage_entered';
}

/**
 * Resumes a run whose wait is due, on its own version (R2): a lead archived
 * or restricted cancels it `lead_archived`, a flow off or archived
 * `flow_switched_off`; a step the site can no longer run is weighed on its own;
 * else the wait's step is done and the steps after it run with the lead as
 * it is now, the run's depth and chain. A resume that throws is rolled back,
 * counts an attempt and, at the fifth, fails the run `resume_failed`.
 */
export async function resumeRun(
  tx: TenantTransaction,
  context: FireFlowsContext,
  waitId: string,
  now: Date,
  hooks: ItemHooks = {},
): Promise<'resumed' | 'cancelled' | 'failed' | 'skipped'> {
  const { workspaceId } = context;
  const [wait] = await tx.execute<ClaimedWait>(sql`
    select w.id, w.run_id as "runId", w.automation_id as "automationId", w.lead_id as "leadId",
      w.step_id as "stepId", w.attempts
    from app.automation_waits w
    where w.workspace_id = ${workspaceId} and w.id = ${waitId}
      and w.status = 'pending' and w.resume_at <= ${now.toISOString()}::timestamptz
    for update skip locked
  `);
  if (!wait) return 'skipped';
  await hooks.afterClaim?.();
  const cancel = async (reason: AutomationReason, detail?: string) => {
    await cancelWaitingRun(tx, workspaceId, {
      runId: wait.runId,
      reason,
      ...(detail !== undefined ? { detail } : {}),
    });
    return 'cancelled' as const;
  };

  const [run] = await tx.execute<WaitingRun>(sql`
    select status, version_id as "versionId", occurrence, depth, parent_run_id as "parentRunId",
      trigger_kind as "triggerKind", chain
    from app.automation_runs where workspace_id = ${workspaceId} and id = ${wait.runId}
  `);
  if (!run || run.status !== 'waiting' || run.versionId === null || run.occurrence === null) {
    await tx
      .update(automationWaits)
      .set({ status: 'cancelled', updatedAt: now })
      .where(and(eq(automationWaits.workspaceId, workspaceId), eq(automationWaits.id, wait.id)));
    return 'cancelled';
  }
  const lead = await lockItemLead(tx, workspaceId, wait.leadId);
  if (!lead || lead.gone) return cancel('lead_archived');
  await holdFlowSwitch(tx, workspaceId, wait.automationId);
  const flow = await readVersionedFlow(tx, workspaceId, wait.automationId, run.versionId);
  if (!flow || !flow.enabled || flow.archived) return cancel('flow_switched_off');
  // Paused while a tick held this wait: it stays pending and runs when the campaign goes on.
  if (flow.paused) return 'skipped';
  // A reply or a move may have ended the campaign while a tick held this wait.
  const over = await campaignEnded(tx, workspaceId, wait.runId);
  if (over) return cancel(over);
  const parsed = flowDefinitionSchemaFor(flow.origin).safeParse(flow.definition);
  if (!parsed.success) return cancel('definition_invalid');
  const fire: FireFlowsContext = {
    ...context,
    // P19: the activator's writes, else the scheduler's; a former member's never.
    // A queued start its own write runs keeps that write's actor, as it would inline.
    actorId: hooks.keepActor
      ? context.actorId
      : await actingActor(tx, workspaceId, flow.activatedBy, context.actorId),
    now: () => now,
    siteHolder: context.siteHolder ?? flowSiteHolder(workspaceId, context.catalog),
  };
  // What the site can no longer do is weighed step by step (`stepIssue`): one
  // broken step late in a flow does not end it for everyone on the way there.
  await siteOf(tx, fire);
  const starting = wait.stepId === START_STEP_ID;
  const after = starting ? [] : positionAfter(parsed.data.steps, wait.stepId);
  if (!after) return cancel('definition_invalid', wait.stepId);
  // A plain wait is over once due. Any other step a run waits at is weighed again.
  const again = !starting && !isPlainWait(parsed.data.steps, wait.stepId);
  const position = again ? [...after.slice(0, -1), (after.at(-1) ?? 1) - 1] : after;

  const state: RunState = {
    id: wait.runId,
    flow,
    definition: parsed.data,
    leadId: wait.leadId,
    leadType: lead.leadType,
    occurrence: run.occurrence,
    depth: Number(run.depth),
    // ENG-L1: the chain the run was written with; older runs walk their parents.
    chain: Array.isArray(run.chain)
      ? run.chain.filter((key): key is string => typeof key === 'string')
      : await chainOf(tx, workspaceId, run.parentRunId),
    triggerKind: asTriggerKind(run.triggerKind),
    ...(again ? { parkedAt: wait.stepId } : {}),
  };
  try {
    await tx.transaction(async (savepoint) => {
      await hooks.insideResume?.();
      // A queued start has no wait step of its own to mark done.
      if (!starting && !again) {
        await insertStepRun(savepoint, workspaceId, {
          runId: wait.runId,
          stepId: wait.stepId,
          stepKind: 'wait',
          outcome: 'done',
        });
      }
      await savepoint
        .update(automationWaits)
        .set({ status: 'resumed', updatedAt: now })
        .where(and(eq(automationWaits.workspaceId, workspaceId), eq(automationWaits.id, wait.id)));
      await countingRuns(savepoint, fire, async (counted) => {
        const ran = await runSteps(savepoint, counted, state, position);
        if (hooks.collect) mergeInto(hooks.collect, ran);
        await closeRun(savepoint, workspaceId, wait.runId, ran.ended, now);
      });
    });
    return 'resumed';
  } catch (error) {
    hooks.onFailure?.(error);
    await noteResumeFailure(tx, workspaceId, wait, now);
    return 'failed';
  }
}

function isPlainWait(steps: readonly FlowStep[], stepId: string): boolean {
  return steps.some((step) =>
    step.kind === 'if_else'
      ? isPlainWait(step.then, stepId) || isPlainWait(step.else, stepId)
      : step.id === stepId && step.kind === 'wait',
  );
}

/** The first retry of a failed resume; each later one waits twice as long (ENG-L2). */
export const RESUME_RETRY_BASE_MS = 5 * 60_000;

/** The kind of the step a run waits at, as its `waiting` row has it. */
async function waitingStepKind(
  tx: TenantTransaction,
  workspaceId: string,
  wait: Pick<ClaimedWait, 'runId' | 'stepId'>,
): Promise<FlowStep['kind']> {
  const [row] = await tx.execute<{ kind: FlowStep['kind'] }>(sql`
    select step_kind as kind from app.automation_step_runs
    where workspace_id = ${workspaceId} and run_id = ${wait.runId} and step_id = ${wait.stepId}
      and outcome = 'waiting'
    limit 1
  `);
  return row?.kind ?? 'wait';
}

/**
 * A resume that failed: one more attempt counted and the next one pushed back
 * (5, 10, 20, 40 minutes); at the fifth the wait is cancelled and the run
 * fails `resume_failed`, its wait step saying so (P25; a queued start has no
 * wait step).
 */
async function noteResumeFailure(
  tx: TenantTransaction,
  workspaceId: string,
  wait: Pick<ClaimedWait, 'id' | 'runId' | 'stepId' | 'attempts'>,
  now: Date,
): Promise<void> {
  const attempts = Math.min(Number(wait.attempts) + 1, RESUME_MAX_ATTEMPTS);
  const givenUp = attempts >= RESUME_MAX_ATTEMPTS;
  const resumeAt = new Date(now.getTime() + RESUME_RETRY_BASE_MS * 2 ** (attempts - 1));
  await tx
    .update(automationWaits)
    .set({
      attempts,
      updatedAt: now,
      ...(givenUp ? { status: 'cancelled' } : { resumeAt }),
    })
    .where(and(eq(automationWaits.workspaceId, workspaceId), eq(automationWaits.id, wait.id)));
  if (givenUp) {
    if (wait.stepId !== START_STEP_ID) {
      await insertStepRun(tx, workspaceId, {
        runId: wait.runId,
        stepId: wait.stepId,
        stepKind: await waitingStepKind(tx, workspaceId, wait),
        outcome: 'failed',
        reason: 'resume_failed',
      });
    }
    await failRun(tx, workspaceId, wait.runId, 'resume_failed', now);
  }
}

/**
 * ENG-L2: a resume whose whole transaction failed (a lost connection, say)
 * could not count its attempt; the tick counts it here, in a fresh one, so a
 * wait that keeps failing that way still gives up at the fifth.
 */
export async function recordResumeFailure(
  tx: TenantTransaction,
  workspaceId: string,
  waitId: string,
  now: Date,
): Promise<void> {
  const [wait] = await tx.execute<ClaimedWait>(sql`
    select w.id, w.run_id as "runId", w.automation_id as "automationId", w.lead_id as "leadId",
      w.step_id as "stepId", w.attempts
    from app.automation_waits w
    where w.workspace_id = ${workspaceId} and w.id = ${waitId} and w.status = 'pending'
    for update skip locked
  `);
  if (wait) await noteResumeFailure(tx, workspaceId, wait, now);
}

interface ClaimedTimer {
  [key: string]: unknown;
  id: string;
  automationId: string;
  leadId: string;
  triggerKind: string;
  occurrence: string;
  subjectId: string | null;
  stage: string | null;
  eventAt: Date | string;
}

/** The due day a `task_overdue` occurrence names (`task:<id>:<YYYY-MM-DD>`). */
function occurrenceDay(occurrence: string): string | undefined {
  const day = occurrence.split(':')[2];
  return day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
}

/**
 * Fires a due timer (P7): void when what started it no longer holds (the
 * lead archived, restricted or not submitted; the stay ended; the task
 * closed or moved; the flow off, archived, without an active version, or
 * with another trigger now; its `when` false); deferred when the version
 * active now puts it later; else fired, running the active version from its
 * first step at depth 0 with the timer's occurrence.
 */
export async function fireTimer(
  tx: TenantTransaction,
  context: FireFlowsContext,
  timerId: string,
  now: Date,
  hooks: ItemHooks = {},
): Promise<'fired' | 'void' | 'deferred' | 'skipped'> {
  const { workspaceId } = context;
  const [timer] = await tx.execute<ClaimedTimer>(sql`
    select t.id, t.automation_id as "automationId", t.lead_id as "leadId",
      t.trigger_kind as "triggerKind", t.occurrence, t.subject_id as "subjectId", t.stage,
      t.event_at as "eventAt"
    from app.automation_timers t
    where t.workspace_id = ${workspaceId} and t.id = ${timerId}
      and t.status = 'pending' and t.due_at <= ${now.toISOString()}::timestamptz
    for update skip locked
  `);
  if (!timer) return 'skipped';
  await hooks.afterClaim?.();
  const settle = async (status: 'void' | 'fired') => {
    await tx.execute(sql`
      update app.automation_timers
      set status = ${status}, updated_at = ${now.toISOString()}::timestamptz
      where workspace_id = ${workspaceId} and id = ${timer.id}
    `);
    return status;
  };
  const eventAt = new Date(timer.eventAt);

  const lead = await lockItemLead(tx, workspaceId, timer.leadId);
  if (!lead || lead.gone || !lead.submitted) return settle('void');
  if (timer.triggerKind === 'time_in_stage') {
    if (lead.stage !== timer.stage) return settle('void');
    // The stay is this timer's only while its entry is the lead's latest move:
    // any move recorded after the entry ended it. Entries keep clock time
    // (migration 0023), so moves a flow chains into one write are ordered too;
    // without the entry row, the entry's time kept as `event_at` is used.
    const entryId = timer.occurrence.startsWith('stay:') ? timer.occurrence.slice(5) : '';
    const moved = await tx.execute(sql`
      select 1 from app.lead_activities a
      left join app.lead_activities e
        on e.workspace_id = a.workspace_id and e.id::text = ${entryId}
      where a.workspace_id = ${workspaceId} and a.lead_id = ${timer.leadId}
        and a.kind = 'status_change' and a.id::text <> ${entryId}
        and (
          (e.id is not null and a.created_at > e.created_at)
          or (e.id is null and date_trunc('milliseconds', a.created_at) > ${eventAt.toISOString()}::timestamptz)
        )
      limit 1
    `);
    if (moved.length > 0) return settle('void');
  }
  const dueDay = timer.triggerKind === 'task_overdue' ? occurrenceDay(timer.occurrence) : undefined;
  if (timer.triggerKind === 'task_overdue') {
    const open = await tx.execute(sql`
      select 1 from app.lead_tasks k
      where k.workspace_id = ${workspaceId} and k.id = ${timer.subjectId}
        and k.lead_id = ${timer.leadId} and k.status in ('backlog', 'open', 'in_progress', 'in_review')
        and to_char(k.due_at at time zone 'UTC', 'YYYY-MM-DD') = ${dueDay ?? ''}
      limit 1
    `);
    if (open.length === 0) return settle('void');
  }
  const dated = timer.triggerKind === 'date_near' ? occurrenceDate(timer.occurrence) : undefined;

  await holdFlowSwitch(tx, workspaceId, timer.automationId);
  const flow = (await readLiveFlows(tx, workspaceId)).find(
    (live) => live.id === timer.automationId,
  );
  if (!flow) return settle('void');
  if (flow.paused) return 'skipped';
  const trigger = storedTrigger(flow.definition);
  if (!trigger || trigger.kind !== timer.triggerKind) return settle('void');
  if (trigger.kind === 'time_in_stage') {
    if (trigger.leadType !== lead.leadType || trigger.stage !== timer.stage) return settle('void');
  } else if (!triggerLeadTypes(trigger).includes(lead.leadType)) {
    return settle('void');
  }

  const fire: FireFlowsContext = {
    ...context,
    actorId: await actingActor(tx, workspaceId, flow.activatedBy, context.actorId),
    now: () => now,
    siteHolder: context.siteHolder ?? flowSiteHolder(workspaceId, context.catalog),
  };
  if (trigger.kind === 'date_near') {
    // The date the timer was written for must still be the lead's.
    const { catalog } = await siteOf(tx, fire);
    const stored = await readAutomationLead(tx, workspaceId, timer.leadId);
    if (!dated || dated.key !== trigger.key) return settle('void');
    if (storedDetail(stored, catalog, dated.key) !== dated.value) return settle('void');
  }
  const parsed = flowDefinitionSchemaFor(flow.origin).safeParse(flow.definition);
  if (parsed.success && parsed.data.trigger.when) {
    const site = await siteOf(tx, fire);
    const whenIssue = firstIssue(checkFlowAgainstSite(parsed.data, site), true);
    // A `when` naming something gone is the run's to record (skipped); a false one voids.
    if (!whenIssue) {
      const holds = await evaluateConditionGroup(tx, {
        workspaceId,
        leadId: timer.leadId,
        leadType: lead.leadType,
        group: parsed.data.trigger.when,
        catalog: site.catalog,
      });
      if (!holds) return settle('void');
    }
  }

  const day = dueDay ?? dated?.value;
  const dueAt = timerDueAt(trigger, {
    eventAt,
    ...(day ? { dueDay: day } : {}),
    ...(dated ? { timeZone: (await readCampaignSettings(tx, workspaceId)).timeZone } : {}),
  });
  if (!dueAt) return settle('void');
  if (dueAt.getTime() > now.getTime()) {
    await tx.execute(sql`
      update app.automation_timers
      set due_at = ${dueAt.toISOString()}::timestamptz, updated_at = ${now.toISOString()}::timestamptz
      where workspace_id = ${workspaceId} and id = ${timer.id}
    `);
    return 'deferred';
  }
  // “See you tomorrow” is not said days later, however late the scheduler comes.
  if (dated && now.getTime() - dueAt.getTime() > AUTOMATION_DATE_GRACE_MS) return settle('void');
  await settle('fired');
  await countingRuns(tx, fire, (counted) =>
    startFlowRun(tx, counted, flow, {
      leadId: timer.leadId,
      leadType: lead.leadType,
      occurrence: timer.occurrence,
      depth: 0,
      chain: [],
      parentRunId: null,
      triggerKind: trigger.kind,
    }),
  );
  return 'fired';
}

/**
 * ENG-5: runs the starts a write queued (`FireFlowsContext.queued`), after it
 * committed, each in its own transaction through the resume path, as the
 * write's actor. What they skipped and wrote is returned for the write's
 * response. A start that fails here is left to the tick, which retries it as
 * it retries any due wait; one already claimed elsewhere is skipped.
 */
export async function runQueuedStarts(
  database: Pick<DatabaseClient, 'withTenantTx'>,
  context: FireFlowsContext,
  runIds: readonly string[],
): Promise<FireFlowsResult> {
  const collect = emptyResult();
  for (const runId of runIds) {
    try {
      await database.withTenantTx(
        { workspaceId: context.workspaceId, actorId: context.actorId },
        async (tx) => {
          const [wait] = await tx.execute<{ id: string }>(sql`
            select id from app.automation_waits
            where workspace_id = ${context.workspaceId} and run_id = ${runId}
              and step_id = ${START_STEP_ID} and status = 'pending'
          `);
          if (!wait) return;
          await resumeRun(tx, context, wait.id, context.now?.() ?? new Date(), {
            collect,
            keepActor: true,
            onFailure: (error) => logFlowFailure(context, runId, error),
          });
        },
      );
    } catch (error) {
      logFlowFailure(context, runId, error);
    }
  }
  return collect;
}
