import { createHash } from 'node:crypto';

import { and, eq, sql } from 'drizzle-orm';
import {
  auditEvents,
  withTenantTx,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  LEAD_TAGS_MAX,
  aiLeadEditChangesSchema,
  conditionGroupSchema,
  conditionVerdict,
  applyCustomValueEdits,
  applyLeadFormEdit,
  editLeadTags,
  hasLeadTag,
  isFilled,
  triggerMatchesEvent,
  emailTemplateLabel,
  flowStepSchema,
  isLeadStage,
  isOrderLeadType,
  isSiteTemplateKey,
  leadFormSchema,
  requiredDocumentsFor,
  leadStageLabel,
  leadTypeLabel,
  triggerLeadTypes,
  stageGates,
  updateWorkspaceLeadRequestSchema,
  type AiLeadEditChanges,
  type LeadTagSummary,
  type AiLeadEditContext,
  type AiOrderDetailField,
  type AiStageMoveNeed,
  type FlowDefinition,
  type FlowStep,
  type FlowTrigger,
  type PropertyCatalog,
  type SiteProperty,
} from '@gt-sales/contracts';

import {
  mailDateOf,
  readLiveFlows,
  runQueuedStarts,
  storedTrigger,
  type LiveFlow,
} from '../automations/engine.js';
import { mayManageTags, newLeadTags, readLeadTags } from '../leads/lead-tags.js';
import { emailsInLongestPath } from '../automations/campaign-store.js';
import { readEmailTemplate } from '../email/settings-store.js';
import {
  customerEmailEnvironmentFromEnv,
  type CustomerEmailEnvironment,
} from '../email/senders.js';
import { findMissingDocuments } from '../leads/documents-check.js';
import { toLeadOrder } from '../leads/order.js';
import { planStageMove, todayInToronto } from '../leads/stage-move.js';
import { isClosingStage } from '../leads/types.js';
import { applyLeadUpdate, lockLead, type LockedLead } from '../leads/work-writes.js';
import { type UpdateLeadWorkOutcome } from '../leads/work-types.js';
import type { Scope, WriteScope } from '../tenant-scope.js';
import { sideEffectsDigest } from './card-safeguards.js';
import type { ArchiveLead } from './actions.js';

/**
 * The reads and the one write behind Ask AI's wider cards that the lead work
 * store does not already have: a lead edit's preview and confirmation (stage,
 * order details, form and custom values through `applyLeadUpdate`, the staff
 * edit's own path, with the site's catalogue) and the side effects a stage
 * move or an archive sets off (C3). Nothing here is reachable by the model:
 * the prepare tools only receive the card's words.
 */

/** The labels of the order details a stage move's card can carry, as the lead page names them. */
const ORDER_DETAIL_LABELS: Readonly<Record<AiOrderDetailField, string>> = {
  courier: 'Courier',
  trackingNumber: 'Tracking number',
  dispatchedAt: 'Dispatch date',
  activatedAt: 'Activation date',
  activationNumber: 'Activation number',
  activationAccount: 'Activation account',
};

const ORDER_FIELD_LABELS: Readonly<Record<string, string>> = {
  ...ORDER_DETAIL_LABELS,
  planId: 'Plan',
  quantity: 'Quantity',
  paymentStatus: 'Payment status',
  carrierCommission: 'Carrier commission',
};

/** JSON with sorted keys: a stored object comes back from JSONB in its own key order. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

const objectOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};

/** The form payload a lead stores, or an empty one. */
function formPayload(payload: unknown): Record<string, unknown> {
  const form = leadFormSchema.safeParse(payload);
  return form.success ? objectOf(form.data.payload) : {};
}

/** The lead state a lead edit card is prepared against, in one place, so preview and confirm agree. */
interface LeadEditState {
  stage: string;
  status: string;
  payload: unknown;
  customValues: unknown;
  orderDetails: unknown;
  tags: readonly string[];
}

/**
 * C4: the digest of everything a lead edit touches as it was when the card
 * was prepared: the stage and status (a move may submit a checkout), the whole
 * order, and the current value of each form and custom field the card names.
 */
export function leadEditVersion(state: LeadEditState, changes: AiLeadEditChanges): string {
  const form = formPayload(state.payload);
  const custom = objectOf(state.customValues);
  const pick = (from: Record<string, unknown>, keys: readonly string[]) =>
    Object.fromEntries(keys.map((key) => [key, from[key] ?? null]));
  return createHash('sha256')
    .update(
      canonical({
        stage: state.stage,
        status: state.status,
        order: objectOf(state.orderDetails),
        form: pick(form, Object.keys(changes.form ?? {})),
        custom: pick(custom, Object.keys(changes.customValues ?? {})),
        // Only on a card about tags, so the digest of any other card stays as it was.
        ...(changes.addTags || changes.removeTags ? { tags: [...state.tags].sort() } : {}),
      }),
    )
    .digest('hex');
}

/** A value as the person reads it on a card: an option's label, Yes/No, or the text. */
function shown(property: SiteProperty | undefined, value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const option = property?.options?.find((entry) => entry.value === value);
  if (option) return option.label.slice(0, 1000);
  if (typeof value === 'string' || typeof value === 'number') return String(value).slice(0, 1000);
  return JSON.stringify(value).slice(0, 1000);
}

/**
 * One step's effect in words, in the present ("sends …") or after "may"
 * ("send …"). A branch is not one of them: `flowRunSentence` reads its steps
 * as ones that may run.
 */
function stepWords(
  step: Exclude<FlowStep, { kind: 'if_else' }>,
  templates: ReadonlyMap<string, string>,
  leadType: string,
  form: 'present' | 'base',
): string {
  const verb = (present: string, base: string) => (form === 'present' ? present : base);
  switch (step.kind) {
    case 'send_email':
      return `${verb('sends', 'send')} the “${templates.get(step.template) ?? emailTemplateLabel(step.template)}” email to the customer`;
    case 'write_email':
      return `${verb('sends', 'send')} the customer the email “${step.subject.slice(0, 60)}”`;
    case 'move_campaign':
      return `${verb('moves', 'move')} the lead to another email sequence, which may email the customer`;
    case 'wait_until':
      return `${verb('waits for a date, then continues', 'wait for a date, then continue')}`;
    case 'wait_for':
      return `${verb('waits for a detail, then continues', 'wait for a detail, then continue')}`;
    case 'create_task':
      return `${verb('creates', 'create')} a task`;
    case 'assign_lead':
      return `${verb('assigns', 'assign')} the lead`;
    case 'update_lead':
      return step.change.kind === 'stage'
        ? `${verb('moves', 'move')} the lead to ${leadStageLabel(leadType, step.change.stage)}`
        : step.change.kind === 'property'
          ? `${verb('changes', 'change')} a lead property`
          : step.change.kind === 'add_tag'
            ? `${verb('adds', 'add')} the tag “${step.change.tag}”, which may start other automations`
            : `${verb('removes', 'remove')} the tag “${step.change.tag}”`;
    case 'notify_staff':
      return `${verb('emails', 'email')} staff`;
    case 'send_data':
      return `${verb('sends', 'send')} the lead’s details to another app`;
    case 'wait':
      return `${verb('waits, then continues', 'wait, then continue')}`;
  }
}

/** A flow's steps split into those that always run and those inside a branch, which may. */
function flowStepsByCertainty(steps: readonly FlowStep[]): {
  always: Exclude<FlowStep, { kind: 'if_else' }>[];
  maybe: Exclude<FlowStep, { kind: 'if_else' }>[];
} {
  const always: Exclude<FlowStep, { kind: 'if_else' }>[] = [];
  const maybe: Exclude<FlowStep, { kind: 'if_else' }>[] = [];
  const branchSteps = (entries: readonly FlowStep[]): void => {
    for (const entry of entries) {
      if (entry.kind === 'if_else') {
        branchSteps(entry.then);
        branchSteps(entry.else);
      } else maybe.push(entry);
    }
  };
  for (const step of steps) {
    if (step.kind === 'if_else') {
      branchSteps(step.then);
      branchSteps(step.else);
    } else always.push(step);
  }
  return { always, maybe };
}

/**
 * C3, T3: what one flow does when the move sets it off, in one sentence. The
 * steps that always run read as definite ("sends …"); a branch's steps read
 * as ones that may run, depending on its conditions, since the card cannot
 * know a condition's answer before the move. A flow whose trigger has
 * conditions says it runs only when they match.
 */
export function flowRunSentence(input: {
  name: string;
  conditional: boolean;
  steps: readonly FlowStep[] | undefined;
  templates: ReadonlyMap<string, string>;
  leadType: string;
}): string {
  const name = input.name.slice(0, 80);
  const when = input.conditional ? ' (when its conditions match)' : '';
  const { always, maybe } = flowStepsByCertainty(input.steps ?? []);
  const words = (
    steps: readonly Exclude<FlowStep, { kind: 'if_else' }>[],
    form: 'present' | 'base',
  ) => [...new Set(steps.map((step) => stepWords(step, input.templates, input.leadType, form)))];
  const definite = words(always, 'present');
  const possible = words(maybe, 'base');
  const sentence =
    definite.length === 0 && possible.length === 0
      ? `“${name}”${when} runs: its steps.`
      : definite.length === 0
        ? `“${name}”${when} runs and may, depending on its conditions: ${possible.join(', ')}.`
        : possible.length === 0
          ? `“${name}”${when} runs: ${definite.join(', ')}.`
          : `“${name}”${when} runs: ${definite.join(', ')}; and may, depending on its conditions: ${possible.join(', ')}.`;
  return sentence.slice(0, 300);
}

function stepsOf(definition: unknown): FlowStep[] | undefined {
  const raw = objectOf(definition)['steps'];
  if (!Array.isArray(raw)) return undefined;
  const steps: FlowStep[] = [];
  for (const entry of raw) {
    const parsed = flowStepSchema.safeParse(entry);
    if (!parsed.success) return undefined;
    steps.push(parsed.data);
  }
  return steps;
}

function templatesOf(steps: readonly FlowStep[]): string[] {
  return steps.flatMap((step) =>
    step.kind === 'send_email'
      ? [step.template]
      : step.kind === 'if_else'
        ? [...templatesOf(step.then), ...templatesOf(step.else)]
        : [],
  );
}

/** `flowRunSentence` for a live flow, its saved emails named as the site names them. */
async function runSentence(
  tx: TenantTransaction,
  workspaceId: string,
  names: Map<string, string>,
  flow: LiveFlow,
  leadType: string,
  conditional: boolean,
): Promise<string> {
  const steps = stepsOf(flow.definition);
  for (const key of steps ? templatesOf(steps) : []) {
    if (names.has(key)) continue;
    const stored = isSiteTemplateKey(key)
      ? await readEmailTemplate(tx, workspaceId, key)
      : undefined;
    names.set(key, emailTemplateLabel(key, stored?.name ?? null).slice(0, 80));
  }
  return flowRunSentence({ name: flow.name, conditional, steps, templates: names, leadType });
}

/**
 * C3 + B3: what a stage move sets off besides the move, in words, from the
 * site's live flows as they are now: the submission of a checkout the
 * customer never finished, each flow that fires for the stage entered (and,
 * for a submission, the submission's flows first) with what its steps do, and
 * each flow whose clock the move starts. A flow with conditions is said to run
 * "when its conditions match": the card cannot know a condition's answer
 * before the move.
 */
export async function stageMoveEffects(
  tx: TenantTransaction,
  workspaceId: string,
  lead: { leadType: string; status: string; stage: string; tags?: readonly string[] },
  to: string,
  /** The tags the same write leaves the lead with, when it changes them too. */
  tagsAfter: readonly string[] = lead.tags ?? [],
): Promise<string[]> {
  const effects: string[] = [];
  const toLabel = leadStageLabel(lead.leadType, to);
  if (lead.status === 'incomplete') {
    if (isClosingStage(lead.leadType, to)) {
      return [
        'The customer’s unfinished checkout stays unsubmitted, and no automation runs for this move.',
      ];
    }
    effects.push(
      'Submits the customer’s unfinished checkout: the plan is frozen and the customer can no longer finish it online.',
    );
  }
  const flows = await readLiveFlows(tx, workspaceId);
  const names = new Map<string, string>();
  const runs: string[] = [];
  const later: string[] = [];
  for (const flow of flows) {
    const trigger = storedTrigger(flow.definition);
    if (!trigger) continue;
    const fires =
      triggerMatchesEvent(trigger, {
        kind: 'stage_entered',
        leadType: lead.leadType,
        stage: to,
        previousStage: lead.stage,
        previousTags: lead.tags ?? [],
        leadTags: [...tagsAfter],
      }) ||
      (lead.status === 'incomplete' &&
        trigger.kind === 'lead_submitted' &&
        trigger.leadTypes.includes(lead.leadType));
    const timer =
      trigger.kind === 'time_in_stage' &&
      trigger.leadType === lead.leadType &&
      trigger.stage === to;
    if (!fires && !timer) continue;
    const name = flow.name.slice(0, 80);
    if (timer) {
      later.push(`“${name}” runs later if the lead stays at ${toLabel}.`);
      continue;
    }
    runs.push(
      await runSentence(tx, workspaceId, names, flow, lead.leadType, trigger.when !== null),
    );
  }
  effects.push(...runs, ...later);
  if (runs.length === 0 && later.length === 0) effects.push('No automation runs for this move.');
  return effects.slice(0, 20);
}

/** The details an edit changes, by catalogue key; `unknown` when only Confirm knows the value. */
function changedDetails(
  lead: LeadEditState & { leadType: string },
  asked: AiLeadEditChanges,
  catalog: PropertyCatalog,
): Map<string, { value: unknown; unknown: boolean }> {
  const details = new Map<string, { value: unknown; unknown: boolean }>();
  const properties = catalog.forType(lead.leadType);
  // As the save will store them (trimmed, checked), or a flow watching for a value is missed.
  // One the save would refuse is kept as asked: nothing is then written.
  const parsed = aiLeadEditChangesSchema.safeParse(asked);
  const changes = parsed.success ? parsed.data : asked;
  const savedValues = (after: Record<string, unknown>, keys: readonly string[]) =>
    Object.fromEntries(keys.map((key) => [key, after[key] ?? null]));
  const customValues = objectOf(lead.customValues);
  const custom = applyCustomValueEdits({
    properties,
    current: customValues,
    edits: changes.customValues ?? {},
  });
  const payload = formPayload(lead.payload);
  const form = applyLeadFormEdit(lead.leadType, payload, changes.form ?? {});
  const note = (storage: string, stored: Record<string, unknown>, edits: object | undefined) => {
    for (const [field, value] of Object.entries(edits ?? {})) {
      const property = properties.find(
        (entry) =>
          entry.storage === storage &&
          (entry.key === field || (entry.storageKey ?? entry.key) === field),
      );
      if (!property || value === undefined) continue;
      const before = stored[property.storageKey ?? property.key];
      if (canonical(before) !== canonical(value)) {
        details.set(property.key, { value, unknown: false });
      }
    }
  };
  note('form', payload, form.ok ? savedValues(form.payload, form.changed) : changes.form);
  note(
    'custom',
    customValues,
    custom.ok ? savedValues(custom.values, custom.changedKeys) : changes.customValues,
  );
  note('order', objectOf(lead.orderDetails), changes.order);
  if (changes.stage !== undefined && changes.stage !== lead.stage) {
    // The person may still type these on the card, after its effects were signed.
    const gates = stageGates(lead.leadType, changes.stage);
    for (const gate of ['dispatch', 'activation'] as const) {
      if (!gates.includes(gate)) continue;
      for (const { field } of GATE_INPUTS[gate]) {
        const property = properties.find(
          (entry) => entry.storage === 'order' && entry.key === field,
        );
        if (property) details.set(property.key, { value: null, unknown: true });
      }
    }
  }
  return details;
}

/** The keys of the date and detail steps a definition waits at, by step id. */
function waitedKeys(steps: readonly FlowStep[], stepId: string): readonly string[] {
  for (const step of steps) {
    if (step.kind === 'if_else') {
      const inside = [...waitedKeys(step.then, stepId), ...waitedKeys(step.else, stepId)];
      if (inside.length > 0) return inside;
    } else if (step.id === stepId) {
      if (step.kind === 'wait_until') return [step.key];
      if (step.kind === 'wait_for') return step.keys;
    }
  }
  return [];
}

/**
 * C3: what changed details set off: the flows that start on such a change,
 * those that count from a date that was set, and the runs of this lead
 * waiting for one of them.
 */
async function detailEffects(
  tx: TenantTransaction,
  workspaceId: string,
  lead: LeadEditState & { id: string; leadType: string },
  changes: AiLeadEditChanges,
  catalog: PropertyCatalog,
): Promise<string[]> {
  const details = changedDetails(lead, changes, catalog);
  // A checkout the customer never finished starts nothing until it is submitted.
  if (details.size === 0 || (lead.status === 'incomplete' && changes.stage === undefined)) {
    return [];
  }
  const names = new Map<string, string>();
  const runs: string[] = [];
  const later: string[] = [];
  const starts = (trigger: Extract<FlowTrigger, { kind: 'property_changed' }>): boolean => {
    const detail = details.get(trigger.key);
    if (!detail || !trigger.leadTypes.includes(lead.leadType)) return false;
    if (detail.unknown) return true;
    return isFilled(detail.value) && (trigger.value === null || trigger.value === detail.value);
  };
  for (const flow of await readLiveFlows(tx, workspaceId)) {
    const trigger = storedTrigger(flow.definition);
    if (trigger?.kind === 'property_changed' && starts(trigger)) {
      const conditional = trigger.when !== null || details.get(trigger.key)?.unknown === true;
      runs.push(await runSentence(tx, workspaceId, names, flow, lead.leadType, conditional));
    }
    if (trigger?.kind === 'date_near' && trigger.leadTypes.includes(lead.leadType)) {
      const detail = details.get(trigger.key);
      if (detail && (detail.unknown || isFilled(detail.value))) {
        later.push(`“${flow.name.slice(0, 80)}” may run later, at its time for the new date.`);
      }
    }
  }
  const waits = await tx.execute<{
    name: string;
    stepId: string;
    triggerKind: string | null;
    definition: unknown;
  }>(sql`
    select coalesce(a.name, a.key) as name, w.step_id as "stepId",
      r.trigger_kind as "triggerKind", v.definition
    from app.automation_waits w
    join app.automation_runs r on r.workspace_id = w.workspace_id and r.id = w.run_id
    join app.automation_versions v on v.workspace_id = r.workspace_id and v.id = r.version_id
    join app.automations a on a.workspace_id = w.workspace_id and a.id = w.automation_id
    where w.workspace_id = ${workspaceId} and w.lead_id = ${lead.id} and w.status = 'pending'
    order by w.id
  `);
  for (const wait of waits) {
    const steps = stepsOf(wait.definition) ?? [];
    const trigger = storedTrigger(wait.definition);
    // A mail held for the sending hours follows its date too.
    const byDate = wait.triggerKind === 'date_near' ? 'date_near' : 'campaign_picked';
    const held = trigger && mailDateOf({ trigger, steps }, wait.stepId, byDate);
    const keys = [...waitedKeys(steps, wait.stepId), ...(held ? [held.key] : [])];
    if (keys.some((key) => details.has(key))) {
      later.push(
        `“${wait.name.slice(0, 80)}” is waiting for this detail on the lead. It continues with the new value and may send the customer its next emails.`,
      );
    }
  }
  return [...runs, ...later];
}

/** What a card's tags start and stop, by the rules `applyLeadUpdate` saves them with. */
async function tagEffects(
  tx: TenantTransaction,
  workspaceId: string,
  lead: LeadEditState & { id: string; leadType: string },
  changes: AiLeadEditChanges,
): Promise<string[]> {
  const { added, removed } = editLeadTags(lead.tags, {
    add: changes.addTags,
    remove: changes.removeTags,
  });
  const effects: string[] = [];
  const after = editLeadTags(lead.tags, {
    add: changes.addTags,
    remove: changes.removeTags,
  }).tags;
  if (added.length > 0 || removed.length > 0) {
    const running = await tx.execute<{ name: string; tag: string | null; when: unknown }>(sql`
      select coalesce(a.name, a.key) as name,
        case when r.trigger_kind = 'tag_added' then v.definition #>> '{trigger,tag}' end as tag,
        v.definition #> '{trigger,when}' as "when"
      from app.campaign_leads c
      join app.automations a on a.workspace_id = c.workspace_id and a.id = c.automation_id
      join app.automation_runs r on r.workspace_id = c.workspace_id and r.id = c.run_id
      join app.automation_versions v on v.workspace_id = r.workspace_id and v.id = r.version_id
      where c.workspace_id = ${workspaceId} and c.lead_id = ${lead.id}
        and c.status in ('scheduled', 'active')
      order by c.id
    `);
    for (const { name, tag, when } of running) {
      const filter = conditionGroupSchema.safeParse(when);
      const filteredOut =
        filter.success &&
        conditionVerdict(filter.data, { tags: lead.tags }) !== false &&
        conditionVerdict(filter.data, { tags: after }) === false;
      if (filteredOut || (tag !== null && hasLeadTag(removed, tag))) {
        effects.push(`Stops “${name.slice(0, 80)}” for this lead: no more emails from it.`);
      }
    }
  }
  if (added.length > 0) {
    if (lead.status === 'incomplete' && changes.stage === undefined) {
      effects.push('No automation runs: the customer has not finished the form yet.');
      return effects;
    }
    const names = new Map<string, string>();
    let runs = 0;
    for (const flow of await readLiveFlows(tx, workspaceId)) {
      const trigger = storedTrigger(flow.definition);
      if (
        !trigger ||
        !triggerMatchesEvent(trigger, {
          kind: 'tag_added',
          leadType: lead.leadType,
          stage: changes.stage ?? lead.stage,
          tags: added,
          leadTags: after,
          ...(changes.stage === undefined ? { previousTags: lead.tags } : {}),
        })
      )
        continue;
      runs += 1;
      effects.push(
        await runSentence(tx, workspaceId, names, flow, lead.leadType, trigger.when !== null),
      );
    }
    if (runs === 0) effects.push('No automation runs for this tag.');
  }
  return effects;
}

/** An active plan's name for the lead's type, or undefined when there is none by that id. */
async function activePlanName(
  tx: TenantTransaction,
  workspaceId: string,
  leadType: string,
  planId: string,
): Promise<string | undefined> {
  const [plan] = await tx.execute<{ name: string }>(sql`
    select p.name from app.plans p
    where p.workspace_id = ${workspaceId} and p.id = ${planId}
      and p.lead_type = ${leadType} and p.active
  `);
  return plan?.name;
}

/**
 * C3 + B3: everything a lead edit sets off besides its own changes, in words:
 * a stage move's effects (`stageMoveEffects`), what the changed details start
 * or wake (`detailEffects`), then a plan change's re-freeze.
 * The one function the card's preview and its confirmation both call (R1),
 * so the digest signed at prepare is the one recomputed at Confirm. Undefined
 * when the card's plan is no longer an active plan of the lead's type.
 */
export async function leadEditEffects(
  tx: TenantTransaction,
  workspaceId: string,
  lead: LeadEditState & { id: string; leadType: string },
  changes: AiLeadEditChanges,
  catalog: PropertyCatalog,
): Promise<string[] | undefined> {
  const effects: string[] = [];
  if (changes.stage !== undefined && changes.stage !== lead.stage) {
    const { tags } = editLeadTags(lead.tags, {
      add: changes.addTags,
      remove: changes.removeTags,
    });
    effects.push(...(await stageMoveEffects(tx, workspaceId, lead, changes.stage, tags)));
  }
  effects.push(...(await detailEffects(tx, workspaceId, lead, changes, catalog)));
  effects.push(...(await tagEffects(tx, workspaceId, lead, changes)));
  const planId = changes.order?.planId;
  if (planId === null) effects.push('Clears the order’s plan and its frozen price.');
  else if (planId !== undefined) {
    const name = await activePlanName(tx, workspaceId, lead.leadType, planId);
    if (name === undefined) return undefined;
    effects.push(
      `Re-freezes the plan: the order takes “${name.slice(0, 80)}” at its current name and price.`,
    );
  }
  return effects.slice(0, 20);
}

const DAY_LABEL = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});

/** A calendar day as the card shows it ("20 Nov 2026"), "(today)" when it is today in Toronto. */
function dayShown(value: unknown, today: string): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return shown(undefined, value);
  const label = DAY_LABEL.format(new Date(`${value}T12:00:00Z`));
  return value === today ? `${label} (today)` : label;
}

/** The dispatch and activation details each gate's move carries on the card, in card order. */
const GATE_INPUTS: Readonly<
  Record<
    'dispatch' | 'activation',
    readonly { field: AiOrderDetailField; kind: 'text' | 'date'; required: boolean }[]
  >
> = {
  dispatch: [
    { field: 'courier', kind: 'text', required: true },
    { field: 'trackingNumber', kind: 'text', required: false },
    { field: 'dispatchedAt', kind: 'date', required: false },
  ],
  activation: [
    { field: 'activatedAt', kind: 'date', required: false },
    { field: 'activationNumber', kind: 'text', required: false },
    { field: 'activationAccount', kind: 'text', required: false },
  ],
};

/** What an archive or a restore sets off, in words (C3); the same every time. */
export function archiveEffects(archived: boolean): string[] {
  return archived
    ? [
        'Waiting automation runs and timers for this lead are cancelled. Restoring the lead does not bring them back.',
        'The lead leaves the inbox and can be restored from the archive.',
      ]
    : [
        'The lead returns to the inbox.',
        'Automation runs and timers cancelled when it was archived do not come back.',
      ];
}

/** What switching a flow off sets off, in words (C3). */
export function automationOffEffects(name: string): string[] {
  return [
    `Switches “${name.slice(0, 80)}” off: its waiting runs are cancelled and its timers voided.`,
    'No new runs start until someone switches it on again.',
  ];
}

/**
 * What switching a flow on sets off, in words (C3), read from the definition
 * that will be live: whether a draft is published, who starts, what the
 * customer gets and what ends it. Nobody is emailed because of the switch
 * itself: only what happens to a lead from then on starts a run.
 */
export function automationOnEffects(input: {
  name: string;
  definition: FlowDefinition;
  publishes: boolean;
  alreadyOn: boolean;
}): string[] {
  const { definition, publishes, alreadyOn } = input;
  const name = input.name.slice(0, 80);
  const { trigger, campaign } = definition;
  const emails = emailsInLongestPath(definition.steps);
  const types = triggerLeadTypes(trigger).map(leadTypeLabel).join(', ');
  const { always, maybe } = flowStepsByCertainty(definition.steps);
  const kinds = new Set([...always, ...maybe].map((step) => step.kind));
  const setsOff = [
    ...(kinds.has('move_campaign')
      ? ['It can move leads to another email sequence, which may then email the customer.']
      : []),
    ...(kinds.has('update_lead')
      ? ['It changes leads, which can start other automations that may email the customer.']
      : []),
  ];
  const effects = [
    alreadyOn
      ? `The saved changes to “${name}” become live.`
      : publishes
        ? `“${name}” is made live with its saved draft and switched on.`
        : `“${name}” is switched on.`,
    `Starts for: ${types}. Nothing is sent to leads because of the switch itself: a lead starts when something happens to it from now on.`.slice(
      0,
      300,
    ),
    emails > 0
      ? `Each lead’s customer gets up to ${emails} ${emails === 1 ? 'email' : 'emails'} from it.`
      : setsOff.length > 0
        ? 'It sends the customer no email itself.'
        : 'It sends the customer no email.',
    ...setsOff,
  ];
  if (campaign) {
    const ends = [
      ...(campaign.stopOnReply ? ['when the customer replies'] : []),
      'when they unsubscribe',
      ...(campaign.stopOnStatusChange ? ['when the lead’s status changes'] : []),
    ];
    effects.push(`It stops for a lead ${ends.join(', or ')}.`);
  }
  if (publishes) effects.push('Leads already inside an earlier version finish on that version.');
  return effects;
}

export type AiLeadEditPreview =
  | {
      status: 'ready';
      context: AiLeadEditContext;
      sideEffects: string[];
      version: string;
      /**
       * The changes the card signs: the ones asked for, with the date a gate
       * defaults to today written in (T2), so Confirm saves the day the card
       * showed even after midnight.
       */
      changes: AiLeadEditChanges;
    }
  | { status: 'not_found' }
  | { status: 'no_change' }
  | { status: 'invalid'; field: string }
  | { status: 'illegal_stage_move'; allowed: readonly string[] }
  | { status: 'documents'; missing: string[] };

export type AiLeadEditConfirmOutcome =
  | { status: 'saved'; recordId: string }
  | { status: 'not_found' | 'trashed' | 'conflict' }
  | { status: 'invalid'; field: string }
  | { status: 'refused'; refusal: Exclude<UpdateLeadWorkOutcome, { status: 'updated' }> };

class LeadEditRefused extends Error {
  constructor(readonly outcome: Exclude<UpdateLeadWorkOutcome, { status: 'updated' }>) {
    super('ai lead edit refused');
  }
}

export interface AiCardStore {
  previewLeadEdit(
    input: Scope & { leadId: string; changes: AiLeadEditChanges; catalog: PropertyCatalog },
  ): Promise<AiLeadEditPreview>;
  confirmLeadEdit(
    input: WriteScope & {
      leadId: string;
      changes: AiLeadEditChanges;
      catalog: PropertyCatalog;
      creationId: string;
      aiCardId?: string;
      version: string;
      /** The digest of the side effects the card showed, when it moves the stage. */
      sideEffects?: string;
    },
  ): Promise<AiLeadEditConfirmOutcome>;
  /** An archive card's lead as it is now, archived or not; undefined when restricted or gone. */
  archiveLead(input: Scope & { leadId: string }): Promise<ArchiveLead | undefined>;
  /** C3: what moving an active lead to `stage` sets off now; undefined when it is not available. */
  stageEffects(input: Scope & { leadId: string; stage: string }): Promise<string[] | undefined>;
  /** The active plans of the lead's type, as choices (names only, never prices). */
  planChoices(input: Scope & { leadType: string }): Promise<{ planId: string; name: string }[]>;
  tagChoices?(input: Scope): Promise<LeadTagSummary[]>;
}

type CardDatabase = Pick<DatabaseClient, 'withTenantTx'>;

export class DatabaseAiCardStore implements AiCardStore {
  constructor(
    private readonly database: CardDatabase = { withTenantTx },
    private readonly emailEnvironment: CustomerEmailEnvironment = customerEmailEnvironmentFromEnv(),
  ) {}

  planChoices(input: Scope & { leadType: string }): Promise<{ planId: string; name: string }[]> {
    return this.database.withTenantTx(input, async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      const rows = await tx.execute<{ id: string; name: string }>(sql`
        select p.id, p.name from app.plans p
        where p.workspace_id = ${input.workspaceId} and p.lead_type = ${input.leadType} and p.active
        order by p.position, p.name, p.id
        limit 50
      `);
      return rows.map((row) => ({ planId: row.id, name: row.name }));
    });
  }

  tagChoices(input: Scope): Promise<LeadTagSummary[]> {
    return this.database.withTenantTx(input, async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      return readLeadTags(tx, input.workspaceId);
    });
  }

  archiveLead(input: Scope & { leadId: string }): Promise<ArchiveLead | undefined> {
    return this.database.withTenantTx(input, async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      const [row] = await tx.execute<{
        [key: string]: unknown;
        leadType: string;
        stage: string;
        reference: string | null;
        name: string | null;
        createdAt: Date | string;
        archived: boolean;
      }>(sql`
        select l.lead_type as "leadType", l.stage, l.external_ref as reference,
          l.full_name as name, l.created_at as "createdAt", l.deleted_at is not null as archived
        from app.leads l
        where l.workspace_id = ${input.workspaceId} and l.id = ${input.leadId}
          and l.customer_data_restricted_at is null
      `);
      if (!row) return undefined;
      return {
        leadId: input.leadId,
        leadType: row.leadType,
        stage: row.stage,
        reference: row.reference,
        name: row.name,
        createdAt: new Date(row.createdAt),
        archived: row.archived,
      };
    });
  }

  stageEffects(input: Scope & { leadId: string; stage: string }): Promise<string[] | undefined> {
    return this.database.withTenantTx(input, async (tx) => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      const [lead] = await tx.execute<{
        [key: string]: unknown;
        leadType: string;
        status: string;
        stage: string;
        tags: string[];
      }>(sql`
        select l.lead_type as "leadType", l.status, l.stage, l.tags from app.leads l
        where l.workspace_id = ${input.workspaceId} and l.id = ${input.leadId}
          and l.deleted_at is null and l.customer_data_restricted_at is null
      `);
      if (!lead) return undefined;
      return stageMoveEffects(tx, input.workspaceId, lead, input.stage);
    });
  }

  previewLeadEdit(
    input: Scope & { leadId: string; changes: AiLeadEditChanges; catalog: PropertyCatalog },
  ): Promise<AiLeadEditPreview> {
    return this.database.withTenantTx(input, async (tx): Promise<AiLeadEditPreview> => {
      await tx.execute(sql`set local statement_timeout = '5s'`);
      const [lead] = await tx.execute<
        LeadEditState & { [key: string]: unknown; leadType: string; trashed: boolean }
      >(sql`
        select l.lead_type as "leadType", l.stage, l.status, l.payload,
          l.custom_values as "customValues", l.order_details as "orderDetails", l.tags,
          l.deleted_at is not null as trashed
        from app.leads l
        where l.workspace_id = ${input.workspaceId} and l.id = ${input.leadId}
          and l.customer_data_restricted_at is null
      `);
      if (!lead || lead.trashed) return { status: 'not_found' };
      const { changes } = input;
      // C2: what the card changes must be a body the staff route itself accepts.
      if (!updateWorkspaceLeadRequestSchema.safeParse(changes).success)
        return { status: 'invalid', field: 'changes' };
      if (changes.order && !isOrderLeadType(lead.leadType))
        return { status: 'invalid', field: 'order' };
      const properties = input.catalog.forType(lead.leadType);
      const propertyOf = (storage: string, field: string) =>
        properties.find(
          (property) =>
            property.storage === storage && (property.storageKey ?? property.key) === field,
        );
      const current = toLeadOrder(lead.orderDetails);
      const today = todayInToronto(new Date());
      const rows: AiLeadEditContext['rows'] = [];
      const inputs: AiLeadEditContext['inputs'] = [];
      /** Rows the card keeps although nothing changes: a detail the move requires. */
      const required = new Set<string>();
      let needs: AiStageMoveNeed | undefined;
      // What Confirm will save: the order edit as asked, with a gate's default date written in.
      let signed: AiLeadEditChanges = changes;

      if (changes.stage !== undefined && changes.stage !== lead.stage) {
        if (!isLeadStage(lead.leadType, changes.stage))
          return { status: 'invalid', field: 'stage' };
        const move = planStageMove({
          leadType: lead.leadType,
          from: lead.stage,
          to: changes.stage,
          current,
          edit: changes.order,
          today,
        });
        if (!move.ok) {
          if (move.refusal.status === 'illegal_stage_move')
            return { status: 'illegal_stage_move', allowed: move.refusal.allowed };
          needs =
            move.refusal.status === 'dispatch_details_required'
              ? 'dispatch_details'
              : 'activation_details';
        } else if (move.order !== undefined && move.order !== changes.order) {
          // T2: the date the move defaults to is the card's, signed and shown as that day.
          const withDefaults = aiLeadEditChangesSchema.safeParse({ ...changes, order: move.order });
          if (withDefaults.success) signed = withDefaults.data;
        }
        const gates = stageGates(lead.leadType, changes.stage);
        if (gates.includes('documents')) {
          const missing = await findMissingDocuments(tx, {
            workspaceId: input.workspaceId,
            leadId: input.leadId,
            required: requiredDocumentsFor(
              lead.leadType,
              { ...formPayload(lead.payload), ...changes.form },
              current.plan?.requiredDocuments ?? [],
            ),
          });
          // Never an override: the documents are approved on the lead page first.
          if (missing.length > 0) return { status: 'documents', missing };
        }
        for (const gate of ['dispatch', 'activation'] as const) {
          if (!gates.includes(gate)) continue;
          for (const { field, kind, required: needed } of GATE_INPUTS[gate]) {
            const value = current[field];
            inputs.push({
              field,
              label: ORDER_DETAIL_LABELS[field],
              kind,
              required: needed,
              current: value === null ? null : String(value).slice(0, 200),
            });
            if (needed) required.add(`order.${field}`);
          }
        }
        rows.push({
          key: 'stage',
          label: 'Stage',
          before: leadStageLabel(lead.leadType, lead.stage),
          after: leadStageLabel(lead.leadType, changes.stage),
        });
      }
      const sideEffects = await leadEditEffects(
        tx,
        input.workspaceId,
        { ...lead, id: input.leadId },
        signed,
        input.catalog,
      );
      if (sideEffects === undefined) return { status: 'invalid', field: 'plan' };

      const currentOrder: Record<string, unknown> = Object.fromEntries(Object.entries(current));
      const orderRow = (field: string, value: unknown) => {
        const property = propertyOf('order', field);
        const label = (property?.label ?? ORDER_FIELD_LABELS[field] ?? field).slice(0, 160);
        const date =
          field === 'dispatchedAt' || field === 'activatedAt' || property?.kind === 'date';
        const show = (entry: unknown) => (date ? dayShown(entry, today) : shown(property, entry));
        return {
          key: `order.${field}`,
          label,
          before: show(currentOrder[field]),
          after: show(value),
        };
      };
      for (const [field, value] of Object.entries(signed.order ?? {})) {
        if (value === undefined) continue;
        if (field === 'planId') {
          const label = (propertyOf('order', field)?.label ?? 'Plan').slice(0, 160);
          const after =
            typeof value === 'string'
              ? ((await activePlanName(tx, input.workspaceId, lead.leadType, value)) ?? null)
              : null;
          if (typeof value === 'string' && after === null)
            return { status: 'invalid', field: 'plan' };
          rows.push({
            key: 'order.planId',
            label,
            before: current.plan?.name ?? null,
            after: after?.slice(0, 1000) ?? null,
          });
          continue;
        }
        rows.push(orderRow(field, value));
      }
      // A detail the move requires and the card does not change is still shown, as it will be.
      for (const key of required) {
        const field = key.slice('order.'.length);
        if (!rows.some((row) => row.key === key)) rows.push(orderRow(field, currentOrder[field]));
      }
      const form = formPayload(lead.payload);
      for (const [key, value] of Object.entries(changes.form ?? {})) {
        const property = propertyOf('form', key);
        // Only a field the lead page lets staff edit; the store checks the value again.
        // A sensitive one is masked on the lead page, so it is never shown or edited here.
        if (!property?.editable || property.sensitive)
          return { status: 'invalid', field: `form.${key}` };
        rows.push({
          key: `form.${key}`,
          label: (property?.label ?? key).slice(0, 160),
          before: shown(property, form[key]),
          after: shown(property, value),
        });
      }
      const custom = objectOf(lead.customValues);
      for (const [key, value] of Object.entries(changes.customValues ?? {})) {
        const property = propertyOf('custom', key);
        // The site's catalogue decides the custom keys (a hidden one is not in `forType`);
        // a sensitive one is masked on the lead page, so it is never shown or edited here.
        if (!property || property.sensitive) return { status: 'invalid', field: `custom.${key}` };
        rows.push({
          key: `custom.${key}`,
          label: (property?.label ?? key).slice(0, 160),
          before: shown(property, custom[key]),
          after: shown(property, value),
        });
      }
      const tagEdit = editLeadTags(lead.tags, {
        add: changes.addTags,
        remove: changes.removeTags,
      });
      if (tagEdit.added.length > 0 && tagEdit.tags.length > LEAD_TAGS_MAX)
        return { status: 'invalid', field: 'tags' };
      // The card is not offered for a tag this person may not create.
      if (
        (await newLeadTags(tx, input.workspaceId, tagEdit.added)).length > 0 &&
        !(await mayManageTags(tx, input.workspaceId, input.actorId))
      )
        return { status: 'invalid', field: 'tags' };
      if (tagEdit.added.length > 0 || tagEdit.removed.length > 0) {
        rows.push({
          key: 'tags',
          label: 'Tags',
          before: lead.tags.join(', ').slice(0, 1000) || null,
          after: tagEdit.tags.join(', ').slice(0, 1000) || null,
        });
      }
      // T2: a row is on the card only when it changes, or when the move requires it.
      const shownRows = rows.filter(
        (row) => row.key === 'stage' || required.has(row.key) || row.before !== row.after,
      );
      if (shownRows.length === 0 && needs === undefined) return { status: 'no_change' };
      return {
        status: 'ready',
        context: { rows: shownRows.slice(0, 40), inputs, ...(needs ? { needs } : {}) },
        sideEffects,
        version: leadEditVersion(lead, signed),
        changes: signed,
      };
    });
  }

  confirmLeadEdit(
    input: WriteScope & {
      leadId: string;
      changes: AiLeadEditChanges;
      catalog: PropertyCatalog;
      creationId: string;
      aiCardId?: string;
      version: string;
      sideEffects?: string;
    },
  ): Promise<AiLeadEditConfirmOutcome> {
    const queued: string[] = [];
    return this.database
      .withTenantTx(input, async (tx): Promise<AiLeadEditConfirmOutcome> => {
        const lead: LockedLead | undefined = await lockLead(tx, input.workspaceId, input.leadId);
        if (!lead) return { status: 'not_found' };
        // A retry (a lost response, a second tab) finds the receipt under the lead lock.
        const [receipt] = await tx
          .select({ id: auditEvents.id })
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.workspaceId, input.workspaceId),
              eq(auditEvents.id, input.creationId),
              eq(auditEvents.actorId, input.actorId),
              eq(auditEvents.entityId, input.leadId),
              eq(auditEvents.action, 'ai.lead_edited'),
            ),
          );
        if (receipt) return { status: 'saved', recordId: input.leadId };
        if (lead.trashed) return { status: 'trashed' };
        // C4: anything the card touches changed since it was prepared.
        if (leadEditVersion(lead, input.changes) !== input.version) return { status: 'conflict' };
        // C3: the edit would now set off something the card did not show,
        // computed by the very function the card's preview used (R1).
        const effects = await leadEditEffects(
          tx,
          input.workspaceId,
          { ...lead, id: input.leadId },
          input.changes,
          input.catalog,
        );
        if (effects === undefined) return { status: 'conflict' };
        if (
          (effects.length > 0 || input.sideEffects !== undefined) &&
          (input.sideEffects === undefined || sideEffectsDigest(effects) !== input.sideEffects)
        )
          return { status: 'conflict' };
        // C2: the signed draft is parsed with the staff route's own request schema.
        const body = updateWorkspaceLeadRequestSchema.safeParse(input.changes);
        if (!body.success) return { status: 'invalid', field: 'changes' };
        if (body.data.documentsOverrideReason !== undefined || body.data.contact !== undefined)
          return { status: 'invalid', field: 'changes' };
        const outcome = await applyLeadUpdate(
          tx,
          { emailEnvironment: this.emailEnvironment, aiActionId: input.creationId, queued },
          {
            workspaceId: input.workspaceId,
            actorId: input.actorId,
            requestId: input.requestId,
            leadId: input.leadId,
            catalog: input.catalog,
            ...(body.data.stage === undefined ? {} : { stage: body.data.stage }),
            ...(body.data.order === undefined ? {} : { order: body.data.order }),
            ...(body.data.form === undefined ? {} : { form: body.data.form }),
            ...(body.data.customValues === undefined
              ? {}
              : { customValues: body.data.customValues }),
            ...(body.data.addTags === undefined ? {} : { addTags: body.data.addTags }),
            ...(body.data.removeTags === undefined ? {} : { removeTags: body.data.removeTags }),
          },
        );
        // Throwing rolls back any partial work (a rescue's freeze included).
        if (outcome.status !== 'updated') throw new LeadEditRefused(outcome);
        await tx.insert(auditEvents).values({
          id: input.creationId,
          workspaceId: input.workspaceId,
          actorId: input.actorId,
          actorLabel: 'staff actor',
          action: 'ai.lead_edited',
          entity: 'lead',
          entityId: input.leadId,
          requestId: input.requestId,
          // Which parts changed, never a value.
          after: {
            parts: Object.keys(input.changes).sort(),
            ...(input.aiCardId ? { aiCardId: input.aiCardId } : {}),
          },
        });
        return { status: 'saved', recordId: input.leadId };
      })
      .then(async (outcome) => {
        // ENG-5: the move's flows run once the confirmation has committed.
        if (outcome.status === 'saved' && queued.length > 0) {
          await runQueuedStarts(
            this.database,
            {
              workspaceId: input.workspaceId,
              actorId: input.actorId,
              requestId: input.requestId,
              environment: this.emailEnvironment,
              catalog: input.catalog,
            },
            queued,
          );
        }
        return outcome;
      })
      .catch((error: unknown): AiLeadEditConfirmOutcome => {
        if (error instanceof LeadEditRefused) return { status: 'refused', refusal: error.outcome };
        throw error;
      });
  }
}
