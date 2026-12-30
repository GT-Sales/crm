import { randomUUID } from 'node:crypto';

import { and, asc, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  auditEvents,
  automationRuns,
  automationStepRuns,
  automationTimers,
  automationVersions,
  automationWaits,
  automations,
  emailTemplates,
  leads,
  memberships,
  withTenantTx,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  AUTOMATION_MAX_FLOWS,
  AUTOMATION_RUN_PAGE,
  BUILT_IN_AUTOMATION_KEYS,
  CUSTOMER_EMAIL_TEMPLATES,
  NON_LEAD_TEMPLATES,
  EMPTY_FLOW_DRAFT,
  FLOW_TASK_VARIABLES,
  PROPERTY_FILL_IN_PREFIX,
  automationKeySchema,
  automationVersionStatusSchema,
  emailTemplateLabel,
  fillInsForTemplate,
  flowNeedsLeadManage,
  flowDraftSchemaFor,
  isSiteTemplateKey,
  leadTypeCatalog,
  timerDueAt,
  triggerLeadTypes,
  walkSteps,
  automationReasonSchema,
  automationRunStatusSchema,
  automationStepOutcomeSchema,
  builtInFlowDefinition,
  builtInFlowName,
  checkFlowAgainstSite,
  flowDefinitionSchemaFor,
  flowStepKindSchema,
  flowTriggerKindSchema,
  generateFlowKey,
  isBuiltInAutomationKey,
  overlappingEmailFlows,
  type AutomationKey,
  type ActivateFlowRequest,
  type CreateFlowRequest,
  type FlowCatalogResponse,
  type FlowDefinition,
  type FlowDraft,
  type FlowTrigger,
  type FlowVersionSummary,
  type SaveFlowDraftRequest,
  type FlowIssue,
  type FlowOrigin,
  type FlowOverlapWarning,
  type FlowRun,
  type FlowLeadCountsResponse,
  type FlowStatsResponse,
  type FlowSite,
  type FlowStepRun,
  type UpdateFlowDetailsRequest,
} from '@gt-sales/contracts';

import { sensitiveFieldsKey } from '../crypto/cipher.js';
import { templatePropertyKeys } from '../email/markup.js';
import { loadPlanOptions } from '../plans/options.js';
import { loadPropertyCatalog } from '../properties/catalog.js';
import type { Scope, WriteScope } from '../tenant-scope.js';
import { notPaused, readCampaignSettings } from './campaigns.js';
import { occurrenceDate } from './occurrences.js';
import { connectionChoices, connectionsReady } from './connection-store.js';
import { readLeadCounts } from './lead-counts.js';
import { cancelFlowWork, takeFlowSwitch } from './records.js';
import { AUTOMATION_OVERDUE_AFTER_MS } from './schedule.js';
import { campaignChoices, loadFlowSite } from './site.js';

/**
 * A site's automation flows (phase 8 spec §4, §6, §8): the six built-ins,
 * seeded lazily on the pages that show them (never in a move or a submit, so a
 * site that never opened the page has every rule off), and the custom flows
 * staff make, at most `AUTOMATION_MAX_FLOWS` not archived, built-ins included
 * (R1). Every change is audited with the flow's key and its new state, never a
 * customer detail; draft saves are not (P15). Bulk changes to a flow's waits
 * and timers claim rows `FOR UPDATE SKIP LOCKED` (P7).
 */

export interface StoredFlow {
  id: string;
  key: AutomationKey;
  origin: FlowOrigin;
  name: string;
  description: string | null;
  enabled: boolean;
  archived: boolean;
  /** A campaign that is on and holds its leads where they are. */
  paused: boolean;
  revision: number;
  activeVersion: {
    id: string;
    version: number;
    definition: unknown;
    activatedAt: Date;
    activatedBy: string | null;
  } | null;
  draft: { id: string; version: number; definition: unknown } | null;
  lastRunAt: Date | null;
  runCount: number;
  createdAt: Date;
}

export type FlowStoreOutcome<T> =
  | { status: 'ok'; value: T }
  | {
      status:
        | 'not_found'
        | 'revision_conflict'
        | 'limit_reached'
        | 'no_active_version'
        | 'not_builtin'
        | 'builtin'
        | 'archived'
        | 'needs_lead_manage';
    }
  | { status: 'invalid'; issues: FlowIssue[] | string[] };

export interface FlowListResult {
  flows: StoredFlow[];
  /** By flow key: the first issue of its active version (or `definition_invalid`). */
  needsAttention: ReadonlyMap<string, FlowIssue>;
  warnings: FlowOverlapWarning[];
  /** The archived list's next page (its last flow's key), or null. */
  nextBefore: AutomationKey | null;
}

/** The archived flows are listed a page at a time: archiving has no limit. */
export const ARCHIVED_FLOW_PAGE = 50;

export interface FlowStore {
  /**
   * Seeds missing built-ins first (`ensureBuiltInFlows`, spec §6); returns the
   * flows not archived, or a page of the archived ones (most recently archived
   * first, before the flow `before`).
   */
  list(ctx: Scope, options: { archived: boolean; before?: string }): Promise<FlowListResult>;
  /** Also seeds. */
  get(ctx: Scope, key: AutomationKey): Promise<StoredFlow | undefined>;
  create(ctx: WriteScope, input: CreateFlowRequest): Promise<FlowStoreOutcome<StoredFlow>>;
  updateDetails(
    ctx: WriteScope,
    key: AutomationKey,
    input: UpdateFlowDetailsRequest,
  ): Promise<FlowStoreOutcome<StoredFlow>>;
  /**
   * `ai` is an Ask AI switch-off card's confirmation: its root id and card go
   * in the audit, and `expectedRevision` is checked for switching off too, so
   * a flow changed since the card was prepared is refused (`revision_conflict`).
   */
  setEnabled(
    ctx: WriteScope,
    key: AutomationKey,
    enabled: boolean,
    expectedRevision?: number,
    ai?: { aiActionId: string; aiCardId?: string },
  ): Promise<FlowStoreOutcome<StoredFlow>>;
  /**
   * Holds a campaign that is on, or lets it go on. Nobody loses their place:
   * what is due meanwhile, new leads included, runs once it goes on. Anything
   * but a campaign that is on is refused (`revision_conflict`).
   */
  setPaused(
    ctx: WriteScope,
    key: AutomationKey,
    paused: boolean,
  ): Promise<FlowStoreOutcome<StoredFlow>>;
  archive(ctx: WriteScope, key: AutomationKey): Promise<FlowStoreOutcome<StoredFlow>>;
  restore(ctx: WriteScope, key: AutomationKey): Promise<FlowStoreOutcome<StoredFlow>>;
  /** How many leads each flow holds now, and how many came in each day. */
  leadCounts(ctx: Scope): Promise<Omit<FlowLeadCountsResponse, 'requestId'>>;
  /** How many leads reached each step; undefined without such a flow. */
  getStats(
    ctx: Scope,
    key: AutomationKey,
  ): Promise<Omit<FlowStatsResponse, 'requestId'> | undefined>;
  listRuns(
    ctx: Scope,
    key: AutomationKey,
    options: { before?: string; includeLeadNames: boolean },
  ): Promise<{ runs: FlowRun[]; nextBefore: string | null } | undefined>;
  getRun(
    ctx: Scope,
    key: AutomationKey,
    runId: string,
    options: { includeLeadNames: boolean },
  ): Promise<FlowRun | undefined>;
  /**
   * Saves the whole draft against `expectedRevision`: a new `draft` version
   * (numbered after every other) when there is none, else the draft rewritten.
   * The structure is checked for the flow's own origin (a custom flow never
   * holds the step `main`); site issues are returned as warnings. Not audited.
   */
  saveDraft(
    ctx: WriteScope,
    key: AutomationKey,
    input: SaveFlowDraftRequest,
  ): Promise<FlowStoreOutcome<{ flow: StoredFlow; issues: FlowIssue[] }>>;
  discardDraft(ctx: WriteScope, key: AutomationKey): Promise<FlowStoreOutcome<StoredFlow>>;
  /**
   * The draft becomes the active version in one transaction (the old one
   * retired, pending timers recomputed or voided); the flow's switch is
   * untouched. `mayChangeLeads`: the caller also has `lead.manage` (R5).
   */
  activate(
    ctx: WriteScope,
    key: AutomationKey,
    input: ActivateFlowRequest & { mayChangeLeads: boolean },
  ): Promise<FlowStoreOutcome<StoredFlow>>;
  /**
   * Ask AI's switch-on card, in one transaction: the draft (if any) is made
   * live and the flow switched on, against the revision the card showed.
   * Unlike `setEnabled`, a flow already on with nothing to publish is refused
   * (`revision_conflict`): someone else did it.
   */
  turnOn(
    ctx: WriteScope,
    key: AutomationKey,
    input: { expectedRevision: number; mayChangeLeads: boolean },
    ai: { aiActionId: string; aiCardId?: string },
  ): Promise<FlowStoreOutcome<StoredFlow>>;
  /** Built-ins only: the draft becomes the default definition and the name the label. */
  reset(ctx: WriteScope, key: AutomationKey): Promise<FlowStoreOutcome<StoredFlow>>;
  getVersion(
    ctx: Scope,
    key: AutomationKey,
    version: number,
  ): Promise<StoredFlowVersion | undefined>;
  /** Newest first, at most `FLOW_VERSION_LIST_MAX`. */
  versions(ctx: Scope, key: AutomationKey): Promise<FlowVersionSummary[]>;
  catalog(ctx: Scope): Promise<Omit<FlowCatalogResponse, 'requestId'>>;
  /** Everything a flow's page shows (seeds first); undefined when the site has no such flow. */
  detail(ctx: Scope, key: AutomationKey): Promise<FlowDetail | undefined>;
}

export interface StoredFlowVersion {
  version: number;
  status: FlowVersionSummary['status'];
  definition: unknown;
  activatedAt: Date | null;
  activatedBy: string | null;
  createdAt: Date;
}

/**
 * A flow as its page reads it. A stored definition that no longer parses for
 * the flow's origin is served as `definition: null` (with `definition_invalid`
 * as the issue) rather than failing the page (review minor 8).
 */
export interface FlowDetail {
  flow: StoredFlow;
  needsAttention: FlowIssue | null;
  draft: { version: number; definition: FlowDraft | null; issues: FlowIssue[] } | null;
  active: { version: number; definition: FlowDefinition | null } | null;
  versions: FlowVersionSummary[];
}

/** Versions a flow's page lists; older ones stay readable one at a time. */
export const FLOW_VERSION_LIST_MAX = 500;

type FlowDatabase = Pick<DatabaseClient, 'withTenantTx'>;

const AUDIT_ACTOR_LABEL = 'staff actor';

const activeVersion = alias(automationVersions, 'active_version');
const draftVersion = alias(automationVersions, 'draft_version');

const flowColumns = {
  id: automations.id,
  key: automations.key,
  origin: automations.origin,
  name: automations.name,
  description: automations.description,
  enabled: automations.enabled,
  archivedAt: automations.archivedAt,
  pausedAt: automations.pausedAt,
  revision: automations.revision,
  lastRunAt: automations.lastRunAt,
  runCount: automations.runCount,
  createdAt: automations.createdAt,
  activeId: activeVersion.id,
  activeNumber: activeVersion.version,
  activeDefinition: activeVersion.definition,
  activeAt: activeVersion.activatedAt,
  activeBy: activeVersion.activatedBy,
  draftId: draftVersion.id,
  draftNumber: draftVersion.version,
  draftDefinition: draftVersion.definition,
};

type FlowRow = {
  id: string;
  key: string;
  origin: string;
  name: string | null;
  description: string | null;
  enabled: boolean;
  archivedAt: Date | null;
  pausedAt: Date | null;
  revision: number;
  lastRunAt: Date | null;
  runCount: number;
  createdAt: Date;
  activeId: string | null;
  activeNumber: number | null;
  activeDefinition: unknown;
  activeAt: Date | null;
  activeBy: string | null;
  draftId: string | null;
  draftNumber: number | null;
  draftDefinition: unknown;
};

const originOf = (origin: string): FlowOrigin => (origin === 'custom' ? 'custom' : 'builtin');

function toStoredFlow(row: FlowRow): StoredFlow {
  const key = automationKeySchema.parse(row.key);
  return {
    id: row.id,
    key,
    origin: originOf(row.origin),
    name: row.name ?? (isBuiltInAutomationKey(key) ? builtInFlowName(key) : key),
    description: row.description,
    enabled: row.enabled,
    archived: row.archivedAt !== null,
    paused: row.pausedAt !== null,
    revision: row.revision,
    activeVersion:
      row.activeId !== null && row.activeNumber !== null && row.activeAt !== null
        ? {
            id: row.activeId,
            version: row.activeNumber,
            definition: row.activeDefinition,
            activatedAt: row.activeAt,
            activatedBy: row.activeBy,
          }
        : null,
    draft:
      row.draftId !== null && row.draftNumber !== null
        ? { id: row.draftId, version: row.draftNumber, definition: row.draftDefinition }
        : null,
    lastRunAt: row.lastRunAt,
    runCount: row.runCount,
    createdAt: row.createdAt,
  };
}

/** The flows of the site that `where` picks, with their active version and draft. */
function selectFlows(tx: TenantTransaction, workspaceId: string, where: SQL | undefined) {
  return tx
    .select(flowColumns)
    .from(automations)
    .leftJoin(
      activeVersion,
      and(
        eq(activeVersion.workspaceId, automations.workspaceId),
        eq(activeVersion.id, automations.activeVersionId),
      ),
    )
    .leftJoin(
      draftVersion,
      and(
        eq(draftVersion.workspaceId, automations.workspaceId),
        eq(draftVersion.automationId, automations.id),
        eq(draftVersion.status, 'draft'),
      ),
    )
    .where(and(eq(automations.workspaceId, workspaceId), where));
}

/** The site's flows `where` picks, parsed. */
export async function selectFlowsOf(
  tx: TenantTransaction,
  workspaceId: string,
  where: SQL | undefined,
): Promise<StoredFlow[]> {
  return (await selectFlows(tx, workspaceId, where)).map(toStoredFlow);
}

export async function readFlow(
  tx: TenantTransaction,
  workspaceId: string,
  key: string,
): Promise<StoredFlow | undefined> {
  const [row] = await selectFlows(tx, workspaceId, eq(automations.key, key));
  return row ? toStoredFlow(row) : undefined;
}

/** The flow row, locked for this transaction's change; undefined when the site has no such flow. */
async function lockFlow(
  tx: TenantTransaction,
  workspaceId: string,
  key: string,
): Promise<
  | {
      id: string;
      origin: FlowOrigin;
      enabled: boolean;
      archived: boolean;
      paused: boolean;
      revision: number;
      activeVersionId: string | null;
    }
  | undefined
> {
  const [row] = await tx
    .select({
      id: automations.id,
      origin: automations.origin,
      enabled: automations.enabled,
      archivedAt: automations.archivedAt,
      pausedAt: automations.pausedAt,
      revision: automations.revision,
      activeVersionId: automations.activeVersionId,
    })
    .from(automations)
    .where(and(eq(automations.workspaceId, workspaceId), eq(automations.key, key)))
    // Not FOR UPDATE: the engine's run inserts take a key-share lock on the
    // flow row through their FK, which FOR NO KEY UPDATE does not wait on.
    .for('no key update');
  if (!row) return undefined;
  return {
    id: row.id,
    origin: originOf(row.origin),
    enabled: row.enabled,
    archived: row.archivedAt !== null,
    paused: row.pausedAt !== null,
    revision: row.revision,
    activeVersionId: row.activeVersionId,
  };
}

/** `takeFlowSwitch` for a flow named by key, taken before its row is locked. */
async function takeFlowSwitchByKey(
  tx: TenantTransaction,
  workspaceId: string,
  key: string,
): Promise<void> {
  const [row] = await tx
    .select({ id: automations.id })
    .from(automations)
    .where(and(eq(automations.workspaceId, workspaceId), eq(automations.key, key)));
  if (row) await takeFlowSwitch(tx, workspaceId, row.id);
}

/** Serialises the 50-flow count of one site (P14). */
async function lockFlowCount(tx: TenantTransaction, workspaceId: string): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('automations:' || ${workspaceId}::text, 0))`,
  );
}

async function countLiveFlows(tx: TenantTransaction, workspaceId: string): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(automations)
    .where(and(eq(automations.workspaceId, workspaceId), isNull(automations.archivedAt)));
  return row?.count ?? 0;
}

async function audit(
  tx: TenantTransaction,
  ctx: WriteScope,
  input: { action: string; entityId: string; before?: unknown; after: unknown },
): Promise<void> {
  await tx.insert(auditEvents).values({
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    actorLabel: AUDIT_ACTOR_LABEL,
    action: input.action,
    entity: 'automation',
    entityId: input.entityId,
    requestId: ctx.requestId,
    before: input.before ?? null,
    after: input.after,
  });
}

/**
 * Seeds the site's built-in flows (spec §6): any missing row is inserted off,
 * named its label, with version 1 active (`activated_by` null); a built-in row
 * with no active version (one the phase 4 backend made in the deploy window)
 * gets one; a null name is filled. Idempotent and safe under concurrency
 * (`on conflict do nothing`, then the rows still missing a version locked).
 * Never called in a move or a submit.
 */
/**
 * Who seeds a site's built-in flows (ENG-L3, AUTH-9): the system, not
 * whoever first opened Automations (a viewer) or asked Ask AI about them.
 * One audit row records the seeding and who set it off.
 */
export const BUILT_IN_SEED_ACTOR_ID = '00000000-0000-4000-8000-0000000000b1';

export async function ensureBuiltInFlows(tx: TenantTransaction, scope: Scope): Promise<void> {
  const { workspaceId } = scope;
  const actorId = BUILT_IN_SEED_ACTOR_ID;
  const existing = await tx
    .select({
      key: automations.key,
      name: automations.name,
      activeVersionId: automations.activeVersionId,
    })
    .from(automations)
    .where(and(eq(automations.workspaceId, workspaceId), eq(automations.origin, 'builtin')));
  const complete = new Set(
    existing
      .filter((row) => row.name !== null && row.activeVersionId !== null)
      .map((row) => row.key),
  );
  if (BUILT_IN_AUTOMATION_KEYS.every((key) => complete.has(key))) return;

  const present = new Set(existing.map((row) => row.key));
  const missing = BUILT_IN_AUTOMATION_KEYS.filter((key) => !present.has(key));
  const seeded: string[] = [...missing];
  if (missing.length > 0) {
    await tx
      .insert(automations)
      .values(
        missing.map((key) => ({
          workspaceId,
          key,
          origin: 'builtin',
          name: builtInFlowName(key),
          enabled: false,
          createdBy: actorId,
          updatedBy: actorId,
        })),
      )
      .onConflictDoNothing({ target: [automations.workspaceId, automations.key] });
  }

  // Locked, so a concurrent seeding waits and then finds the version made.
  const unversioned = await tx
    .select({ id: automations.id, key: automations.key })
    .from(automations)
    .where(
      and(
        eq(automations.workspaceId, workspaceId),
        eq(automations.origin, 'builtin'),
        isNull(automations.activeVersionId),
      ),
    )
    // In id order, as every lock on several flow rows is taken.
    .orderBy(asc(automations.id))
    .for('no key update');
  for (const row of unversioned) {
    if (!isBuiltInAutomationKey(row.key)) continue;
    if (!seeded.includes(row.key)) seeded.push(row.key);
    const version = await nextVersionNumber(tx, workspaceId, row.id);
    const [saved] = await tx
      .insert(automationVersions)
      .values({
        workspaceId,
        automationId: row.id,
        version,
        status: 'active',
        definition: builtInFlowDefinition(row.key),
        createdBy: actorId,
        activatedAt: new Date(),
      })
      .returning({ id: automationVersions.id });
    if (!saved) throw new Error('the built-in version was not inserted');
    await tx
      .update(automations)
      .set({ activeVersionId: saved.id })
      .where(and(eq(automations.workspaceId, workspaceId), eq(automations.id, row.id)));
  }

  for (const key of BUILT_IN_AUTOMATION_KEYS) {
    await tx
      .update(automations)
      .set({ name: builtInFlowName(key) })
      .where(
        and(
          eq(automations.workspaceId, workspaceId),
          eq(automations.key, key),
          isNull(automations.name),
        ),
      );
  }

  if (seeded.length > 0) {
    await tx.insert(auditEvents).values({
      workspaceId,
      actorId,
      actorLabel: 'system',
      action: 'automation.builtins_seeded',
      entity: 'workspace',
      entityId: workspaceId,
      requestId: randomUUID(),
      after: { keys: seeded, openedBy: scope.actorId },
    });
  }
}

export async function nextVersionNumber(
  tx: TenantTransaction,
  workspaceId: string,
  automationId: string,
): Promise<number> {
  const [row] = await tx
    .select({ max: sql<number>`coalesce(max(${automationVersions.version}), 0)::int` })
    .from(automationVersions)
    .where(
      and(
        eq(automationVersions.workspaceId, workspaceId),
        eq(automationVersions.automationId, automationId),
      ),
    );
  return (row?.max ?? 0) + 1;
}

/** The active definition as it parses for the flow's origin; null when there is none or it no longer parses. */
export function parsedActiveDefinition(flow: StoredFlow): FlowDefinition | null {
  if (!flow.activeVersion) return null;
  const parsed = flowDefinitionSchemaFor(flow.origin).safeParse(flow.activeVersion.definition);
  return parsed.success ? parsed.data : null;
}

/**
 * What the flow does, for the list: its active version, or its draft while it
 * was never activated. Null when that one cannot be read.
 */
export function flowOutline(flow: StoredFlow): FlowDraft | null {
  const stored = flow.activeVersion ?? flow.draft;
  if (!stored) return null;
  const parsed = flowDraftSchemaFor(flow.origin).safeParse(stored.definition);
  return parsed.success ? parsed.data : null;
}

const DEFINITION_INVALID: FlowIssue = {
  path: 'definition',
  code: 'definition_invalid',
  ref: 'definition',
};

/**
 * What needs someone about a flow now: its first site issue,
 * `definition_invalid`, a departed activator, overdue waits or timers
 * (`overdue` holds the ids of flows with work two ticks past due), or null.
 */
export function flowAttention(
  flow: StoredFlow,
  site: FlowSite,
  overdue: ReadonlySet<string> = new Set(),
): FlowIssue | null {
  if (!flow.activeVersion) return null;
  const definition = parsedActiveDefinition(flow);
  if (!definition) return DEFINITION_INVALID;
  const issue = checkFlowAgainstSite(definition, site)[0];
  if (issue) return issue;
  // A version activated by someone who has since left still runs, as the
  // scheduler, but its lead-changing steps need its activator: say so, so
  // someone who may activate it does.
  const activator = flow.activeVersion.activatedBy;
  if (activator !== null && !site.memberIds.has(activator)) {
    return { path: 'activatedBy', code: 'activator_unavailable', ref: '' };
  }
  if (overdue.has(flow.id)) return { path: 'schedule', code: 'work_overdue', ref: '' };
  return null;
}

/** Flows of this site with a pending wait or timer two ticks past due (ENG-4, ENG-9). */
async function overdueFlowIds(tx: TenantTransaction, workspaceId: string): Promise<Set<string>> {
  const before = new Date(Date.now() - AUTOMATION_OVERDUE_AFTER_MS).toISOString();
  const rows = await tx.execute<{ id: string }>(sql`
    select automation_id as id from app.automation_waits
    where workspace_id = ${workspaceId} and status = 'pending' and resume_at < ${before}::timestamptz
      and ${notPaused(workspaceId)}
    union
    select automation_id from app.automation_timers
    where workspace_id = ${workspaceId} and status = 'pending' and due_at < ${before}::timestamptz
      and ${notPaused(workspaceId)}
  `);
  return new Set(rows.map((row) => row.id));
}

/** Built-ins in `BUILT_IN_AUTOMATION_KEYS` order, then custom flows by creation, then id. */
function byFlowOrder(left: StoredFlow, right: StoredFlow): number {
  const rank = (flow: StoredFlow) =>
    isBuiltInAutomationKey(flow.key)
      ? BUILT_IN_AUTOMATION_KEYS.indexOf(flow.key)
      : BUILT_IN_AUTOMATION_KEYS.length;
  return (
    rank(left) - rank(right) ||
    left.createdAt.getTime() - right.createdAt.getTime() ||
    (left.id < right.id ? -1 : left.id > right.id ? 1 : 0)
  );
}

/** A flow named in another screen (the templates it sends, a warning). */
export interface FlowNameRef {
  key: AutomationKey;
  name: string;
}

/**
 * By template key, the flows not archived whose active version sends it, in
 * flow order. A built-in the site has no row for yet counts with its default
 * (version 1 as the seeding writes it). Read in the caller's transaction;
 * writes nothing.
 */
export async function flowsSendingTemplates(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<ReadonlyMap<string, FlowNameRef[]>> {
  const rows = await selectFlows(tx, workspaceId, isNull(automations.archivedAt));
  const flows = rows.map(toStoredFlow);
  const present = new Set(flows.map((flow) => flow.key));
  const entries: { ref: FlowNameRef; definition: FlowDefinition | null; order: StoredFlow }[] =
    flows.map((flow) => ({
      ref: { key: flow.key, name: flow.name },
      definition: parsedActiveDefinition(flow),
      order: flow,
    }));
  for (const key of BUILT_IN_AUTOMATION_KEYS) {
    if (present.has(key)) continue;
    entries.push({
      ref: { key, name: builtInFlowName(key) },
      definition: builtInFlowDefinition(key),
      order: {
        id: '',
        key,
        origin: 'builtin',
        name: builtInFlowName(key),
        description: null,
        enabled: false,
        archived: false,
        paused: false,
        revision: 0,
        activeVersion: null,
        draft: null,
        lastRunAt: null,
        runCount: 0,
        createdAt: new Date(0),
      },
    });
  }
  entries.sort((left, right) => byFlowOrder(left.order, right.order));
  const byTemplate = new Map<string, FlowNameRef[]>();
  for (const entry of entries) {
    if (!entry.definition) continue;
    const sent = new Set<string>();
    walkSteps(entry.definition.steps, (step) => {
      if (step.kind === 'send_email') sent.add(step.template);
    });
    for (const template of sent) {
      const list = byTemplate.get(template) ?? [];
      list.push(entry.ref);
      byTemplate.set(template, list);
    }
  }
  return byTemplate;
}

// ---------------------------------------------------------------------------
// Runs

type RunRow = {
  id: string;
  leadId: string;
  status: string;
  outcome: string | null;
  reason: string | null;
  detail: string | null;
  triggerKind: string | null;
  version: number | null;
  createdAt: Date;
  finishedAt: Date | null;
};

const reasonOf = (reason: string | null) => {
  const parsed = automationReasonSchema.safeParse(reason);
  return parsed.success ? parsed.data : null;
};

/** Steps per run in a response (the contract's cap). */
const MAX_RUN_STEPS = 200;

async function shapeRuns(
  tx: TenantTransaction,
  workspaceId: string,
  rows: readonly RunRow[],
  includeLeadNames: boolean,
): Promise<FlowRun[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((row) => row.id);
  const steps = await tx
    .select({
      runId: automationStepRuns.runId,
      stepId: automationStepRuns.stepId,
      stepKind: automationStepRuns.stepKind,
      outcome: automationStepRuns.outcome,
      branch: automationStepRuns.branch,
      reason: automationStepRuns.reason,
      detail: automationStepRuns.detail,
      createdAt: automationStepRuns.createdAt,
    })
    .from(automationStepRuns)
    .where(
      and(eq(automationStepRuns.workspaceId, workspaceId), inArray(automationStepRuns.runId, ids)),
    )
    .orderBy(asc(automationStepRuns.createdAt), asc(automationStepRuns.id));
  const stepsByRun = new Map<string, FlowStepRun[]>();
  for (const step of steps) {
    const kind = flowStepKindSchema.safeParse(step.stepKind);
    const outcome = automationStepOutcomeSchema.safeParse(step.outcome);
    if (!kind.success || !outcome.success) continue;
    const list = stepsByRun.get(step.runId) ?? [];
    stepsByRun.set(step.runId, list);
    if (list.length >= MAX_RUN_STEPS) continue;
    list.push({
      stepId: step.stepId,
      stepKind: kind.data,
      outcome: outcome.data,
      branch: step.branch === 'yes' || step.branch === 'no' ? step.branch : null,
      reason: reasonOf(step.reason),
      detail: step.detail,
      at: step.createdAt.toISOString(),
    });
  }

  const waits = await tx
    .select({ runId: automationWaits.runId, resumeAt: automationWaits.resumeAt })
    .from(automationWaits)
    .where(
      and(
        eq(automationWaits.workspaceId, workspaceId),
        inArray(automationWaits.runId, ids),
        eq(automationWaits.status, 'pending'),
      ),
    );
  const resumeAt = new Map(waits.map((wait) => [wait.runId, wait.resumeAt]));

  // Names are read only when asked for: a lead's name is contact data.
  const names = new Map<string, string | null>();
  if (includeLeadNames) {
    const named = await tx
      .select({ id: leads.id, fullName: leads.fullName })
      .from(leads)
      .where(
        and(
          eq(leads.workspaceId, workspaceId),
          inArray(leads.id, [...new Set(rows.map((row) => row.leadId))]),
        ),
      );
    for (const lead of named) names.set(lead.id, lead.fullName);
  }

  return rows.map((row): FlowRun => {
    const reason = reasonOf(row.reason);
    const base = {
      id: row.id,
      leadId: row.leadId,
      leadName: includeLeadNames ? (names.get(row.leadId) ?? null) : null,
      reason,
      detail: row.detail,
      version: row.version,
      startedAt: row.createdAt.toISOString(),
    };
    if (row.outcome !== null) {
      // A phase 4 run: its outcome says what happened, whatever `status` defaulted to.
      const queued = row.outcome === 'queued';
      return {
        ...base,
        status: queued ? 'completed' : 'skipped',
        triggerKind: null,
        finishedAt: (row.finishedAt ?? row.createdAt).toISOString(),
        resumeAt: null,
        legacy: true,
        steps: [
          {
            stepId: 'main',
            stepKind: 'send_email',
            outcome: queued ? 'done' : 'skipped',
            branch: null,
            reason,
            detail: null,
            at: row.createdAt.toISOString(),
          },
        ],
      };
    }
    const status = automationRunStatusSchema.safeParse(row.status);
    const triggerKind = flowTriggerKindSchema.safeParse(row.triggerKind);
    const resume = resumeAt.get(row.id);
    return {
      ...base,
      status: status.success ? status.data : 'failed',
      triggerKind: triggerKind.success ? triggerKind.data : null,
      finishedAt: row.finishedAt?.toISOString() ?? null,
      resumeAt: status.success && status.data === 'waiting' && resume ? resume.toISOString() : null,
      legacy: false,
      steps: stepsByRun.get(row.id) ?? [],
    };
  });
}

const runColumns = {
  id: automationRuns.id,
  leadId: automationRuns.leadId,
  status: automationRuns.status,
  outcome: automationRuns.outcome,
  reason: automationRuns.reason,
  detail: automationRuns.detail,
  triggerKind: automationRuns.triggerKind,
  version: automationVersions.version,
  createdAt: automationRuns.createdAt,
  finishedAt: automationRuns.finishedAt,
};

function selectRuns(tx: TenantTransaction, workspaceId: string, where: SQL | undefined) {
  return tx
    .select(runColumns)
    .from(automationRuns)
    .leftJoin(
      automationVersions,
      and(
        eq(automationVersions.workspaceId, automationRuns.workspaceId),
        eq(automationVersions.id, automationRuns.versionId),
      ),
    )
    .where(and(eq(automationRuns.workspaceId, workspaceId), where));
}

/** Whether the site has the flow `key` (a built-in always exists, seeded or not). */
async function flowExists(tx: TenantTransaction, workspaceId: string, key: AutomationKey) {
  if (isBuiltInAutomationKey(key)) return true;
  const [row] = await tx
    .select({ id: automations.id })
    .from(automations)
    .where(and(eq(automations.workspaceId, workspaceId), eq(automations.key, key)));
  return row !== undefined;
}

// ---------------------------------------------------------------------------
// Drafts, activation and timers

/** Zod's messages, each once (a message is the issue code where one applies). */
function problemsOf(issues: readonly { message: string }[]): string[] {
  return [...new Set(issues.map((issue) => issue.message))];
}

async function readDraftRow(
  tx: TenantTransaction,
  workspaceId: string,
  automationId: string,
): Promise<{ id: string; version: number; definition: unknown } | undefined> {
  const [row] = await tx
    .select({
      id: automationVersions.id,
      version: automationVersions.version,
      definition: automationVersions.definition,
    })
    .from(automationVersions)
    .where(
      and(
        eq(automationVersions.workspaceId, workspaceId),
        eq(automationVersions.automationId, automationId),
        eq(automationVersions.status, 'draft'),
      ),
    )
    .for('no key update');
  return row;
}

/** Writes `definition` as the flow's draft: the draft rewritten, or a new one numbered after every version. */
async function writeDraft(
  tx: TenantTransaction,
  ctx: WriteScope,
  automationId: string,
  definition: FlowDraft | FlowDefinition,
): Promise<void> {
  const draft = await readDraftRow(tx, ctx.workspaceId, automationId);
  if (draft) {
    await tx
      .update(automationVersions)
      .set({ definition })
      .where(
        and(
          eq(automationVersions.workspaceId, ctx.workspaceId),
          eq(automationVersions.id, draft.id),
        ),
      );
    return;
  }
  await tx.insert(automationVersions).values({
    workspaceId: ctx.workspaceId,
    automationId,
    version: await nextVersionNumber(tx, ctx.workspaceId, automationId),
    status: 'draft',
    definition,
    createdBy: ctx.actorId,
  });
}

async function bumpRevision(
  tx: TenantTransaction,
  ctx: WriteScope,
  automationId: string,
  extra: { name?: string; activeVersionId?: string } = {},
): Promise<void> {
  await tx
    .update(automations)
    .set({
      ...extra,
      revision: sql`${automations.revision} + 1`,
      updatedBy: ctx.actorId,
      updatedAt: new Date(),
    })
    .where(and(eq(automations.workspaceId, ctx.workspaceId), eq(automations.id, automationId)));
}

const TASK_OCCURRENCE = /^task:[^:]+:(\d{4}-\d{2}-\d{2})$/;

/** Whether a pending timer still belongs to `trigger` for a lead of `leadType`. */
function timerStillMatches(
  trigger: FlowTrigger,
  timer: { triggerKind: string; stage: string | null; occurrence: string },
  leadType: string,
): boolean {
  if (trigger.kind !== timer.triggerKind) return false;
  if (trigger.kind === 'date_near' && occurrenceDate(timer.occurrence)?.key !== trigger.key) {
    return false;
  }
  if (trigger.kind === 'time_in_stage') {
    return trigger.leadType === leadType && trigger.stage === timer.stage;
  }
  return triggerLeadTypes(trigger).includes(leadType);
}

/**
 * After an activation, the flow's pending timers follow the new trigger: each
 * gets the due time the new delay gives from its `event_at`, or becomes
 * `void` when the new trigger's kind, type or stage no longer covers it.
 * Claimed `FOR UPDATE SKIP LOCKED` (P7): one a tick holds is left as it is,
 * and the tick re-checks the version active when it fires.
 */
async function recomputeTimers(
  tx: TenantTransaction,
  workspaceId: string,
  automationId: string,
  trigger: FlowTrigger,
): Promise<void> {
  const rows = await tx.execute<{
    id: string;
    trigger_kind: string;
    stage: string | null;
    occurrence: string;
    event_at: string;
    lead_type: string;
  }>(sql`
    select t.id, t.trigger_kind, t.stage, t.occurrence, t.event_at, l.lead_type
    from app.automation_timers t
    join app.leads l on l.workspace_id = t.workspace_id and l.id = t.lead_id
    where t.workspace_id = ${workspaceId} and t.automation_id = ${automationId}
      and t.status = 'pending'
    for update of t skip locked
  `);
  const { timeZone } = await readCampaignSettings(tx, workspaceId);
  const moved: { id: string; due: string }[] = [];
  const voided: string[] = [];
  for (const row of rows) {
    const due = timerStillMatches(
      trigger,
      { triggerKind: row.trigger_kind, stage: row.stage, occurrence: row.occurrence },
      row.lead_type,
    )
      ? timerDueAt(trigger, {
          eventAt: new Date(row.event_at),
          ...(trigger.kind === 'task_overdue'
            ? { dueDay: TASK_OCCURRENCE.exec(row.occurrence)?.[1] ?? '' }
            : trigger.kind === 'date_near'
              ? { dueDay: occurrenceDate(row.occurrence)?.value ?? '', timeZone }
              : {}),
        })
      : null;
    if (due) moved.push({ id: row.id, due: due.toISOString() });
    else voided.push(row.id);
  }
  if (moved.length > 0) {
    await tx.execute(sql`
      update app.automation_timers t
      set due_at = v.due, updated_at = now()
      from jsonb_to_recordset(${JSON.stringify(moved)}::jsonb) as v(id uuid, due timestamptz)
      where t.workspace_id = ${workspaceId} and t.id = v.id
    `);
  }
  if (voided.length > 0) {
    await tx
      .update(automationTimers)
      .set({ status: 'void', updatedAt: new Date() })
      .where(
        and(eq(automationTimers.workspaceId, workspaceId), inArray(automationTimers.id, voided)),
      );
  }
}

async function listVersions(
  tx: TenantTransaction,
  workspaceId: string,
  automationId: string,
): Promise<FlowVersionSummary[]> {
  const rows = await tx
    .select({
      version: automationVersions.version,
      status: automationVersions.status,
      activatedAt: automationVersions.activatedAt,
      activatedBy: automationVersions.activatedBy,
    })
    .from(automationVersions)
    .where(
      and(
        eq(automationVersions.workspaceId, workspaceId),
        eq(automationVersions.automationId, automationId),
      ),
    )
    .orderBy(desc(automationVersions.version))
    .limit(FLOW_VERSION_LIST_MAX);
  return rows.map((row) => ({
    version: row.version,
    status: automationVersionStatusSchema.parse(row.status),
    activatedAt: row.activatedAt?.toISOString() ?? null,
    activatedBy: row.activatedBy,
  }));
}

/** A property's per-type entries for the types it applies to. */
function propertyUses(catalog: Awaited<ReturnType<typeof loadPropertyCatalog>>, key: string) {
  return Object.keys(leadTypeCatalog).flatMap((leadType) => {
    const entry = catalog.forType(leadType).find((property) => property.key === key);
    return entry ? [{ leadType, entry }] : [];
  });
}

// ---------------------------------------------------------------------------
// The store

export class DatabaseFlowStore implements FlowStore {
  constructor(protected readonly database: FlowDatabase = { withTenantTx }) {}

  list(ctx: Scope, options: { archived: boolean; before?: string }): Promise<FlowListResult> {
    return this.database.withTenantTx(ctx, async (tx) => {
      await ensureBuiltInFlows(tx, ctx);
      let flows: StoredFlow[];
      let nextBefore: AutomationKey | null = null;
      if (options.archived) {
        const page = await this.archivedPage(tx, ctx.workspaceId, options.before);
        flows = page.flows;
        nextBefore = page.nextBefore;
      } else {
        const rows = await selectFlows(tx, ctx.workspaceId, isNull(automations.archivedAt));
        flows = rows.map(toStoredFlow).sort(byFlowOrder);
      }
      const site = await loadFlowSite(tx, ctx.workspaceId);
      const overdue = await overdueFlowIds(tx, ctx.workspaceId);
      const needsAttention = new Map<string, FlowIssue>();
      for (const flow of flows) {
        const issue = flowAttention(flow, site, overdue);
        if (issue) needsAttention.set(flow.key, issue);
      }
      const warnings = options.archived
        ? []
        : overlappingEmailFlows(
            flows.map((flow) => ({
              key: flow.key,
              name: flow.name,
              enabled: flow.enabled,
              definition: parsedActiveDefinition(flow),
            })),
          );
      return { flows, needsAttention, warnings, nextBefore };
    });
  }

  private async archivedPage(
    tx: TenantTransaction,
    workspaceId: string,
    before: string | undefined,
  ): Promise<{ flows: StoredFlow[]; nextBefore: AutomationKey | null }> {
    let after: SQL | undefined;
    if (before !== undefined) {
      const [cursor] = await tx
        .select({ id: automations.id })
        .from(automations)
        .where(
          and(
            eq(automations.workspaceId, workspaceId),
            eq(automations.key, before),
            isNotNull(automations.archivedAt),
          ),
        );
      if (!cursor) return { flows: [], nextBefore: null };
      // Compared in SQL: a JavaScript date would lose the microseconds.
      after = sql`(${automations.archivedAt}, ${automations.id}) < (select c.archived_at, c.id from app.automations c where c.workspace_id = ${workspaceId} and c.id = ${cursor.id})`;
    }
    const rows = await selectFlows(tx, workspaceId, and(isNotNull(automations.archivedAt), after))
      .orderBy(desc(automations.archivedAt), desc(automations.id))
      .limit(ARCHIVED_FLOW_PAGE + 1);
    const flows = rows.slice(0, ARCHIVED_FLOW_PAGE).map(toStoredFlow);
    const last = flows.at(-1);
    return {
      flows,
      nextBefore: rows.length > ARCHIVED_FLOW_PAGE && last ? last.key : null,
    };
  }

  get(ctx: Scope, key: AutomationKey): Promise<StoredFlow | undefined> {
    return this.database.withTenantTx(ctx, async (tx) => {
      await ensureBuiltInFlows(tx, ctx);
      return readFlow(tx, ctx.workspaceId, key);
    });
  }

  create(ctx: WriteScope, input: CreateFlowRequest): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      await ensureBuiltInFlows(tx, ctx);
      await lockFlowCount(tx, ctx.workspaceId);
      if ((await countLiveFlows(tx, ctx.workspaceId)) >= AUTOMATION_MAX_FLOWS) {
        return { status: 'limit_reached' };
      }
      let created: { id: string; key: string } | undefined;
      // A clash of two random keys is next to impossible; try again if it happens.
      for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
        [created] = await tx
          .insert(automations)
          .values({
            workspaceId: ctx.workspaceId,
            key: generateFlowKey(),
            origin: 'custom',
            name: input.name,
            description: input.description || null,
            enabled: false,
            createdBy: ctx.actorId,
            updatedBy: ctx.actorId,
          })
          .onConflictDoNothing({ target: [automations.workspaceId, automations.key] })
          .returning({ id: automations.id, key: automations.key });
      }
      if (!created) throw new Error('no free flow key was found');
      await tx.insert(automationVersions).values({
        workspaceId: ctx.workspaceId,
        automationId: created.id,
        version: 1,
        status: 'draft',
        definition: EMPTY_FLOW_DRAFT,
        createdBy: ctx.actorId,
      });
      await audit(tx, ctx, {
        action: 'automation.created',
        entityId: created.id,
        after: { key: created.key, origin: 'custom', version: 1 },
      });
      return this.okFlow(tx, ctx.workspaceId, created.key);
    });
  }

  updateDetails(
    ctx: WriteScope,
    key: AutomationKey,
    input: UpdateFlowDetailsRequest,
  ): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      await ensureBuiltInFlows(tx, ctx);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      if (locked.revision !== input.expectedRevision) return { status: 'revision_conflict' };
      const current = await readFlow(tx, ctx.workspaceId, key);
      if (!current) return { status: 'not_found' };
      const changes: { name?: string; description?: string | null } = {};
      if (input.name !== undefined && input.name !== current.name) changes.name = input.name;
      if (input.description !== undefined) {
        const description = input.description === '' ? null : input.description;
        if (description !== current.description) changes.description = description;
      }
      const fields = Object.keys(changes);
      if (fields.length === 0) return { status: 'ok', value: current };
      await tx
        .update(automations)
        .set({
          ...changes,
          revision: sql`${automations.revision} + 1`,
          updatedBy: ctx.actorId,
          updatedAt: new Date(),
        })
        .where(and(eq(automations.workspaceId, ctx.workspaceId), eq(automations.id, locked.id)));
      await audit(tx, ctx, {
        action: 'automation.renamed',
        entityId: locked.id,
        after: { key, fields },
      });
      return this.okFlow(tx, ctx.workspaceId, key);
    });
  }

  setEnabled(
    ctx: WriteScope,
    key: AutomationKey,
    enabled: boolean,
    expectedRevision?: number,
    ai?: { aiActionId: string; aiCardId?: string },
  ): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      await ensureBuiltInFlows(tx, ctx);
      // Before the row: a tick resuming this flow then waits for the switch (P7).
      await takeFlowSwitchByKey(tx, ctx.workspaceId, key);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      if (locked.enabled === enabled) return this.okFlow(tx, ctx.workspaceId, key);
      // ENG-L4: switching on checks the revision the caller saw; switching
      // off never waits on it.
      if (
        (enabled || ai !== undefined) &&
        expectedRevision !== undefined &&
        locked.revision !== expectedRevision
      )
        return { status: 'revision_conflict' };
      if (enabled && locked.archived) return { status: 'archived' };
      if (enabled && locked.activeVersionId === null) return { status: 'no_active_version' };
      await tx
        .update(automations)
        .set({
          enabled,
          ...(enabled ? {} : { pausedAt: null }),
          updatedBy: ctx.actorId,
          updatedAt: new Date(),
        })
        .where(and(eq(automations.workspaceId, ctx.workspaceId), eq(automations.id, locked.id)));
      if (!enabled) await cancelFlowWork(tx, ctx.workspaceId, locked.id, 'flow_switched_off');
      await audit(tx, ctx, {
        action: 'automation.toggled',
        entityId: locked.id,
        before: { key, enabled: locked.enabled },
        after: {
          key,
          enabled,
          ...(ai ? { aiActionId: ai.aiActionId } : {}),
          ...(ai?.aiCardId ? { aiCardId: ai.aiCardId } : {}),
        },
      });
      return this.okFlow(tx, ctx.workspaceId, key);
    });
  }

  setPaused(
    ctx: WriteScope,
    key: AutomationKey,
    paused: boolean,
  ): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      // As the switch (P7): a tick that claimed one of its items waits, then sees it paused.
      await takeFlowSwitchByKey(tx, ctx.workspaceId, key);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      if (locked.archived) return { status: 'archived' };
      const current = await readFlow(tx, ctx.workspaceId, key);
      if (!current) return { status: 'not_found' };
      if (locked.enabled && locked.paused === paused) return { status: 'ok', value: current };
      const campaign = flowOutline({ ...current, draft: null })?.campaign;
      if (!locked.enabled || (paused && !campaign)) return { status: 'revision_conflict' };
      await tx
        .update(automations)
        .set({
          pausedAt: paused ? new Date() : null,
          updatedBy: ctx.actorId,
          updatedAt: new Date(),
        })
        .where(and(eq(automations.workspaceId, ctx.workspaceId), eq(automations.id, locked.id)));
      await audit(tx, ctx, {
        action: paused ? 'automation.paused' : 'automation.resumed',
        entityId: locked.id,
        before: { key, paused: locked.paused },
        after: { key, paused },
      });
      return this.okFlow(tx, ctx.workspaceId, key);
    });
  }

  archive(ctx: WriteScope, key: AutomationKey): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      if (isBuiltInAutomationKey(key)) return { status: 'builtin' };
      await takeFlowSwitchByKey(tx, ctx.workspaceId, key);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      if (locked.origin !== 'custom') return { status: 'builtin' };
      if (locked.archived) return this.okFlow(tx, ctx.workspaceId, key);
      // Switched off first: its waiting runs are cancelled and its timers voided.
      if (locked.enabled) {
        await cancelFlowWork(tx, ctx.workspaceId, locked.id, 'flow_switched_off');
      }
      await tx
        .update(automations)
        .set({
          enabled: false,
          pausedAt: null,
          archivedAt: new Date(),
          updatedBy: ctx.actorId,
          updatedAt: new Date(),
        })
        .where(and(eq(automations.workspaceId, ctx.workspaceId), eq(automations.id, locked.id)));
      await audit(tx, ctx, {
        action: 'automation.archived',
        entityId: locked.id,
        before: { key, enabled: locked.enabled, archived: false },
        after: { key, enabled: false, archived: true },
      });
      return this.okFlow(tx, ctx.workspaceId, key);
    });
  }

  restore(ctx: WriteScope, key: AutomationKey): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      if (isBuiltInAutomationKey(key)) return { status: 'builtin' };
      await ensureBuiltInFlows(tx, ctx);
      await lockFlowCount(tx, ctx.workspaceId);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      if (locked.origin !== 'custom') return { status: 'builtin' };
      if (!locked.archived) return this.okFlow(tx, ctx.workspaceId, key);
      if ((await countLiveFlows(tx, ctx.workspaceId)) >= AUTOMATION_MAX_FLOWS) {
        return { status: 'limit_reached' };
      }
      await tx
        .update(automations)
        .set({ archivedAt: null, updatedBy: ctx.actorId, updatedAt: new Date() })
        .where(and(eq(automations.workspaceId, ctx.workspaceId), eq(automations.id, locked.id)));
      await audit(tx, ctx, {
        action: 'automation.restored',
        entityId: locked.id,
        before: { key, archived: true },
        after: { key, archived: false, enabled: false },
      });
      return this.okFlow(tx, ctx.workspaceId, key);
    });
  }

  leadCounts(ctx: Scope) {
    return this.database.withTenantTx(ctx, (tx) => readLeadCounts(tx, ctx.workspaceId));
  }

  getStats(
    ctx: Scope,
    key: AutomationKey,
  ): Promise<Omit<FlowStatsResponse, 'requestId'> | undefined> {
    return this.database.withTenantTx(ctx, async (tx) => {
      const flow = await readFlow(tx, ctx.workspaceId, key);
      if (!flow) return undefined;
      const steps = await tx.execute<{
        step_id: string;
        done: string;
        waiting: string;
        missed: string;
      }>(sql`
        select s.step_id,
          count(distinct s.run_id) filter (where s.outcome = 'done')::text as done,
          count(distinct w.run_id)::text as waiting,
          count(distinct s.run_id) filter (where s.outcome in ('skipped', 'failed'))::text as missed
        from app.automation_runs r
        join app.automation_step_runs s
          on s.workspace_id = r.workspace_id and s.run_id = r.id
        left join app.automation_waits w
          on w.workspace_id = s.workspace_id and w.run_id = s.run_id
            and w.step_id = s.step_id and w.status = 'pending'
        where r.workspace_id = ${ctx.workspaceId} and r.automation_id = ${flow.id}
        group by s.step_id
        limit 2000
      `);
      const [started] = await tx.execute<{ count: string }>(sql`
        select count(distinct s.run_id)::text as count
        from app.automation_runs r
        join app.automation_step_runs s
          on s.workspace_id = r.workspace_id and s.run_id = r.id
        where r.workspace_id = ${ctx.workspaceId} and r.automation_id = ${flow.id}
      `);
      return {
        started: Number(started?.count ?? 0),
        steps: steps.map((row) => ({
          stepId: row.step_id,
          done: Number(row.done),
          waiting: Number(row.waiting),
          missed: Number(row.missed),
        })),
      };
    });
  }

  listRuns(
    ctx: Scope,
    key: AutomationKey,
    options: { before?: string; includeLeadNames: boolean },
  ): Promise<{ runs: FlowRun[]; nextBefore: string | null } | undefined> {
    return this.database.withTenantTx(ctx, async (tx) => {
      if (!(await flowExists(tx, ctx.workspaceId, key))) return undefined;
      // By key, so a phase 4 run with no `automation_id` still lists.
      let after: SQL | undefined;
      if (options.before !== undefined) {
        const [cursor] = await tx
          .select({ id: automationRuns.id })
          .from(automationRuns)
          .where(
            and(
              eq(automationRuns.workspaceId, ctx.workspaceId),
              eq(automationRuns.automationKey, key),
              eq(automationRuns.id, options.before),
            ),
          );
        if (!cursor) return { runs: [], nextBefore: null };
        // Compared in SQL: a JavaScript date would lose the microseconds.
        after = sql`(${automationRuns.createdAt}, ${automationRuns.id}) < (select c.created_at, c.id from app.automation_runs c where c.workspace_id = ${ctx.workspaceId} and c.id = ${cursor.id})`;
      }
      const rows = await selectRuns(
        tx,
        ctx.workspaceId,
        and(eq(automationRuns.automationKey, key), after),
      )
        .orderBy(desc(automationRuns.createdAt), desc(automationRuns.id))
        .limit(AUTOMATION_RUN_PAGE + 1);
      const page = rows.slice(0, AUTOMATION_RUN_PAGE);
      const runs = await shapeRuns(tx, ctx.workspaceId, page, options.includeLeadNames);
      const last = page.at(-1);
      return {
        runs,
        nextBefore: rows.length > AUTOMATION_RUN_PAGE && last ? last.id : null,
      };
    });
  }

  getRun(
    ctx: Scope,
    key: AutomationKey,
    runId: string,
    options: { includeLeadNames: boolean },
  ): Promise<FlowRun | undefined> {
    return this.database.withTenantTx(ctx, async (tx) => {
      const rows = await selectRuns(
        tx,
        ctx.workspaceId,
        and(eq(automationRuns.automationKey, key), eq(automationRuns.id, runId)),
      );
      const [run] = await shapeRuns(tx, ctx.workspaceId, rows, options.includeLeadNames);
      return run;
    });
  }

  saveDraft(
    ctx: WriteScope,
    key: AutomationKey,
    input: SaveFlowDraftRequest,
  ): Promise<FlowStoreOutcome<{ flow: StoredFlow; issues: FlowIssue[] }>> {
    return this.database.withTenantTx(
      ctx,
      async (tx): Promise<FlowStoreOutcome<{ flow: StoredFlow; issues: FlowIssue[] }>> => {
        await ensureBuiltInFlows(tx, ctx);
        const locked = await lockFlow(tx, ctx.workspaceId, key);
        if (!locked) return { status: 'not_found' };
        if (locked.revision !== input.expectedRevision) return { status: 'revision_conflict' };
        if (locked.archived) return { status: 'archived' };
        // The request schema takes `main` (a built-in's draft travels with it);
        // the flow's own origin decides whether it may hold it.
        const parsed = flowDraftSchemaFor(locked.origin).safeParse(input.definition);
        if (!parsed.success) return { status: 'invalid', issues: problemsOf(parsed.error.issues) };
        await writeDraft(tx, ctx, locked.id, parsed.data);
        await bumpRevision(tx, ctx, locked.id);
        const issues = checkFlowAgainstSite(parsed.data, await loadFlowSite(tx, ctx.workspaceId));
        const flow = await readFlow(tx, ctx.workspaceId, key);
        if (!flow) throw new Error('the flow vanished inside its own transaction');
        return { status: 'ok', value: { flow, issues } };
      },
    );
  }

  discardDraft(ctx: WriteScope, key: AutomationKey): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      await ensureBuiltInFlows(tx, ctx);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      const draft = await readDraftRow(tx, ctx.workspaceId, locked.id);
      if (!draft) return this.okFlow(tx, ctx.workspaceId, key);
      await tx
        .update(automationVersions)
        .set({ status: 'discarded' })
        .where(
          and(
            eq(automationVersions.workspaceId, ctx.workspaceId),
            eq(automationVersions.id, draft.id),
          ),
        );
      await bumpRevision(tx, ctx, locked.id);
      await audit(tx, ctx, {
        action: 'automation.draft_discarded',
        entityId: locked.id,
        after: { key, version: draft.version },
      });
      return this.okFlow(tx, ctx.workspaceId, key);
    });
  }

  activate(
    ctx: WriteScope,
    key: AutomationKey,
    input: ActivateFlowRequest & { mayChangeLeads: boolean },
  ): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      await ensureBuiltInFlows(tx, ctx);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      if (locked.revision !== input.expectedRevision) return { status: 'revision_conflict' };
      if (locked.archived) return { status: 'archived' };
      const draft = await readDraftRow(tx, ctx.workspaceId, locked.id);
      if (!draft) return { status: 'invalid', issues: ['no_draft'] };
      const parsed = flowDefinitionSchemaFor(locked.origin).safeParse(draft.definition);
      if (!parsed.success) return { status: 'invalid', issues: problemsOf(parsed.error.issues) };
      const definition = parsed.data;
      const issues = checkFlowAgainstSite(definition, await loadFlowSite(tx, ctx.workspaceId));
      if (issues.length > 0) return { status: 'invalid', issues };
      if (flowNeedsLeadManage(definition.steps) && !input.mayChangeLeads) {
        return { status: 'needs_lead_manage' };
      }

      const now = new Date();
      if (locked.activeVersionId !== null) {
        await tx
          .update(automationVersions)
          .set({ status: 'retired', retiredAt: now })
          .where(
            and(
              eq(automationVersions.workspaceId, ctx.workspaceId),
              eq(automationVersions.id, locked.activeVersionId),
            ),
          );
      }
      await tx
        .update(automationVersions)
        .set({ status: 'active', activatedBy: ctx.actorId, activatedAt: now })
        .where(
          and(
            eq(automationVersions.workspaceId, ctx.workspaceId),
            eq(automationVersions.id, draft.id),
          ),
        );
      await bumpRevision(tx, ctx, locked.id, { activeVersionId: draft.id });
      await recomputeTimers(tx, ctx.workspaceId, locked.id, definition.trigger);
      await audit(tx, ctx, {
        action: 'automation.activated',
        entityId: locked.id,
        after: { key, version: draft.version },
      });
      return this.okFlow(tx, ctx.workspaceId, key);
    });
  }

  turnOn(
    ctx: WriteScope,
    key: AutomationKey,
    input: { expectedRevision: number; mayChangeLeads: boolean },
    ai: { aiActionId: string; aiCardId?: string },
  ): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      const inside = new DatabaseFlowStore({ withTenantTx: async (_scope, work) => work(tx) });
      await ensureBuiltInFlows(tx, ctx);
      // The lock order of the switch (P7), then the row, then what each part checks.
      await takeFlowSwitchByKey(tx, ctx.workspaceId, key);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      if (locked.revision !== input.expectedRevision) return { status: 'revision_conflict' };
      const draft = await readDraftRow(tx, ctx.workspaceId, locked.id);
      if (locked.enabled && !draft) return { status: 'revision_conflict' };
      let revision = locked.revision;
      if (draft) {
        // A refusal here has written nothing; from here on every check has passed.
        const published = await inside.activate(ctx, key, input);
        if (published.status !== 'ok') return published;
        revision = published.value.revision;
      }
      const switched = await inside.setEnabled(ctx, key, true, revision, ai);
      if (switched.status === 'ok' && locked.enabled) {
        // Only published: the switch wrote no audit, so the card's receipt is written here.
        await audit(tx, ctx, {
          action: 'automation.toggled',
          entityId: locked.id,
          before: { key, enabled: true },
          after: { key, enabled: true, published: true, ...ai },
        });
      }
      return switched;
    });
  }

  reset(ctx: WriteScope, key: AutomationKey): Promise<FlowStoreOutcome<StoredFlow>> {
    return this.database.withTenantTx(ctx, async (tx): Promise<FlowStoreOutcome<StoredFlow>> => {
      await ensureBuiltInFlows(tx, ctx);
      const locked = await lockFlow(tx, ctx.workspaceId, key);
      if (!locked) return { status: 'not_found' };
      if (locked.origin !== 'builtin' || !isBuiltInAutomationKey(key)) {
        return { status: 'not_builtin' };
      }
      await writeDraft(tx, ctx, locked.id, builtInFlowDefinition(key));
      await bumpRevision(tx, ctx, locked.id, { name: builtInFlowName(key) });
      await audit(tx, ctx, { action: 'automation.reset', entityId: locked.id, after: { key } });
      return this.okFlow(tx, ctx.workspaceId, key);
    });
  }

  getVersion(
    ctx: Scope,
    key: AutomationKey,
    version: number,
  ): Promise<StoredFlowVersion | undefined> {
    return this.database.withTenantTx(ctx, async (tx) => {
      const [row] = await tx
        .select({
          version: automationVersions.version,
          status: automationVersions.status,
          definition: automationVersions.definition,
          activatedAt: automationVersions.activatedAt,
          activatedBy: automationVersions.activatedBy,
          createdAt: automationVersions.createdAt,
        })
        .from(automationVersions)
        .innerJoin(
          automations,
          and(
            eq(automations.workspaceId, automationVersions.workspaceId),
            eq(automations.id, automationVersions.automationId),
          ),
        )
        .where(
          and(
            eq(automationVersions.workspaceId, ctx.workspaceId),
            eq(automations.key, key),
            eq(automationVersions.version, version),
          ),
        );
      if (!row) return undefined;
      return { ...row, status: automationVersionStatusSchema.parse(row.status) };
    });
  }

  versions(ctx: Scope, key: AutomationKey): Promise<FlowVersionSummary[]> {
    return this.database.withTenantTx(ctx, async (tx) => {
      const flow = await readFlow(tx, ctx.workspaceId, key);
      return flow ? listVersions(tx, ctx.workspaceId, flow.id) : [];
    });
  }

  detail(ctx: Scope, key: AutomationKey): Promise<FlowDetail | undefined> {
    return this.database.withTenantTx(ctx, async (tx) => {
      await ensureBuiltInFlows(tx, ctx);
      const flow = await readFlow(tx, ctx.workspaceId, key);
      if (!flow) return undefined;
      const site = await loadFlowSite(tx, ctx.workspaceId);
      let draft: FlowDetail['draft'] = null;
      if (flow.draft) {
        const parsed = flowDraftSchemaFor(flow.origin).safeParse(flow.draft.definition);
        draft = parsed.success
          ? {
              version: flow.draft.version,
              definition: parsed.data,
              issues: checkFlowAgainstSite(parsed.data, site),
            }
          : { version: flow.draft.version, definition: null, issues: [DEFINITION_INVALID] };
      }
      return {
        flow,
        needsAttention: flowAttention(flow, site, await overdueFlowIds(tx, ctx.workspaceId)),
        draft,
        active: flow.activeVersion
          ? { version: flow.activeVersion.version, definition: parsedActiveDefinition(flow) }
          : null,
        versions: await listVersions(tx, ctx.workspaceId, flow.id),
      };
    });
  }

  catalog(ctx: Scope): Promise<Omit<FlowCatalogResponse, 'requestId'>> {
    return this.database.withTenantTx(ctx, async (tx) => {
      const plans = await loadPlanOptions(tx);
      const catalog = await loadPropertyCatalog(tx, 'lead', { plans });

      const siteMade = await tx
        .select({
          key: emailTemplates.key,
          name: emailTemplates.name,
          subject: emailTemplates.subject,
          body: emailTemplates.body,
        })
        .from(emailTemplates)
        .where(
          and(
            eq(emailTemplates.workspaceId, ctx.workspaceId),
            sql`${emailTemplates.key} like 'tpl\\_%'`,
            // Archived templates are not offered (and have no limit, so they are never listed here).
            isNull(emailTemplates.archivedAt),
          ),
        )
        .orderBy(sql`lower(${emailTemplates.name})`, asc(emailTemplates.key));
      const templates: FlowCatalogResponse['templates'] = [
        // A flow cannot send the tracking code (P11) or an applicant's thank-you.
        ...CUSTOMER_EMAIL_TEMPLATES.filter(
          (template) => !NON_LEAD_TEMPLATES.includes(template),
        ).map((template) => ({
          key: template,
          name: emailTemplateLabel(template),
          builtIn: true,
          archived: false,
          fillIns: [...fillInsForTemplate(template)],
        })),
        ...siteMade.flatMap((row) =>
          isSiteTemplateKey(row.key)
            ? [
                {
                  key: row.key,
                  name: emailTemplateLabel(row.key, row.name),
                  builtIn: false,
                  archived: false,
                  fillIns: [
                    ...fillInsForTemplate(row.key),
                    ...templatePropertyKeys(row.subject, row.body).map(
                      (property) => `${PROPERTY_FILL_IN_PREFIX}${property}` as const,
                    ),
                  ],
                },
              ]
            : [],
        ),
      ];

      const members = await tx
        .select({ actorId: memberships.userId, displayName: memberships.displayName })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, ctx.workspaceId),
            eq(memberships.membershipType, 'staff'),
            eq(memberships.status, 'active'),
          ),
        )
        .orderBy(asc(memberships.createdAt));

      const properties: FlowCatalogResponse['properties'] = catalog.all.flatMap((property) => {
        if (property.sensitive || property.hidden) return [];
        const uses = propertyUses(catalog, property.key);
        if (uses.length === 0) return [];
        const options = property.options
          ?.filter((option) => !option.hidden)
          .map((option) => ({ value: option.value, label: option.label }));
        return [
          {
            key: property.key,
            label: property.label,
            kind: property.kind,
            ...(options ? { options } : {}),
            leadTypes: uses.map((use) => use.leadType),
            condition: uses.some((use) =>
              catalog.filterable(use.leadType).some((entry) => entry.key === property.key),
            ),
            update: uses.some(
              (use) =>
                use.entry.editable &&
                !use.entry.sensitive &&
                (use.entry.storage === 'custom' || use.entry.storage === 'form'),
            ),
            taskVariable: true,
            emailVariable: uses.every((use) => !use.entry.staffOnly),
          },
        ];
      });

      const received = new Set(
        (
          await tx
            .selectDistinct({ leadType: leads.leadType })
            .from(leads)
            .where(eq(leads.workspaceId, ctx.workspaceId))
        ).map((row) => row.leadType),
      );

      return {
        leadTypes: Object.entries(leadTypeCatalog).map(([leadType, entry]) => ({
          key: leadType,
          label: entry.label,
          stages: entry.stages.map((stage) => ({ key: stage.key, label: stage.label })),
          used: received.has(leadType),
        })),
        templates,
        members: members.flatMap((row) =>
          row.actorId === null ? [] : [{ actorId: row.actorId, displayName: row.displayName }],
        ),
        plans: plans.map((plan) => ({
          id: plan.id,
          name: plan.name,
          leadType: plan.leadType,
          active: plan.active,
        })),
        properties,
        taskVariables: [...FLOW_TASK_VARIABLES],
        // Null where a key could not be kept: no migration, or no sealing key.
        connections:
          sensitiveFieldsKey() !== undefined && (await connectionsReady(tx))
            ? await connectionChoices(tx, ctx.workspaceId)
            : null,
        campaigns: await campaignChoices(tx, ctx.workspaceId),
      };
    });
  }

  /** The flow as stored after a change, as an `ok` outcome. */
  protected async okFlow(
    tx: TenantTransaction,
    workspaceId: string,
    key: string,
  ): Promise<FlowStoreOutcome<StoredFlow>> {
    const flow = await readFlow(tx, workspaceId, key);
    if (!flow) throw new Error('the flow vanished inside its own transaction');
    return { status: 'ok', value: flow };
  }
}
