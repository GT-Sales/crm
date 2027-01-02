import { auditEvents, type TenantTransaction } from '@gt-sales/db';
import {
  hasLeadTag,
  initialLeadStage,
  statusDestinations,
  isStageMoveAllowed,
  leadTypeEntry,
  stageGates,
  triggerLeadTypes,
  type AutomationKey,
  type AutomationReason,
  type AutomationRunStatus,
  type Condition,
  type ConditionGroup,
  type FlowDefinition,
  type FlowSite,
  type FlowStep,
  type FlowStepRun,
  type LeadPropertyFilter,
  type LeadType,
  type PropertyCatalog,
} from '@gt-sales/contracts';

import { composeCustomerEmail } from '../email/compose.js';
import { queueComposedEmail } from '../email/queue.js';
import { resolveSiteSender, type CustomerEmailEnvironment } from '../email/senders.js';
import type { WriteScope } from '../tenant-scope.js';
import { mailLabel } from './actions.js';
import { loadFlowSite } from './site.js';
import { evaluateSyntheticConditionGroup } from './conditions.js';
import { resolvePropertyFor } from '../leads/lead-filters.js';

export interface SampleLeadState {
  leadType: LeadType;
  stage: string;
  planId: string | null;
  assignedActorId: string | null;
  /** The sample lead's tags; none unless a filter asks for one. */
  tags?: string[];
  properties: Map<string, string | number | boolean | null>;
}

interface AnyConditionGroup {
  readonly match: 'all' | 'any';
  readonly items: readonly (Condition | AnyConditionGroup)[];
}

const isGroup = (item: Condition | AnyConditionGroup): item is AnyConditionGroup => 'match' in item;

/** Picks a first plan id or member id referenced in `in`/`is` conditions so the primary path has sample data. */
function seedFromGroup(
  group: AnyConditionGroup | null,
  site: FlowSite,
  lead: SampleLeadState,
): void {
  if (!group) return;
  for (const item of group.items) {
    if (isGroup(item)) {
      seedFromGroup(item, site, lead);
      continue;
    }
    if (item.kind === 'tag' && item.op === 'has') {
      const tag = item.tags[0];
      if (tag !== undefined && !hasLeadTag(lead.tags ?? [], tag)) {
        lead.tags = [...(lead.tags ?? []), tag];
      }
    } else if (item.kind === 'plan' && item.op === 'in' && lead.planId === null) {
      const matching = item.planIds.find((id) => site.plans.has(id));
      if (matching) lead.planId = matching;
    } else if (
      item.kind === 'assignee' &&
      item.op === 'is' &&
      item.actorId &&
      !lead.assignedActorId
    ) {
      if (site.memberIds.has(item.actorId)) lead.assignedActorId = item.actorId;
    } else if (item.kind === 'property' && !lead.properties.has(item.filter.key)) {
      const val = item.filter.value;
      if (
        item.filter.op === 'eq' &&
        (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean')
      ) {
        lead.properties.set(item.filter.key, val);
      } else if (item.filter.op === 'in' && Array.isArray(val) && typeof val[0] === 'string') {
        lead.properties.set(item.filter.key, val[0]);
      }
    }
  }
}

/** Why the sample lead could not move to `to`, as the live engine would say; null when it could. */
function sampleStageRefusal(
  lead: SampleLeadState,
  to: string,
): { reason: AutomationReason; detail: string } | null {
  if (lead.stage === to) return null;
  if (!isStageMoveAllowed(lead.leadType, lead.stage, to)) {
    return { reason: 'illegal_stage_move', detail: `${lead.stage} to ${to}` };
  }
  for (const gate of stageGates(lead.leadType, to)) {
    if (gate === 'dispatch') {
      return { reason: 'dispatch_details_required', detail: 'the sample lead has no courier' };
    }
    if (gate === 'documents') {
      return {
        reason: 'documents_incomplete',
        detail: 'the sample lead has no approved documents',
      };
    }
    // `activation` dates itself today when a flow moves the lead.
  }
  return null;
}

function seedFromSteps(steps: readonly FlowStep[], site: FlowSite, lead: SampleLeadState): void {
  for (const step of steps) {
    if (step.kind === 'if_else') {
      seedFromGroup(step.condition, site, lead);
      seedFromSteps(step.then, site, lead);
      seedFromSteps(step.else, site, lead);
    }
  }
}

function sampleForTrigger(
  definition: FlowDefinition,
  site: FlowSite,
  sampleStage?: string,
): SampleLeadState {
  const types = triggerLeadTypes(definition.trigger);
  let first: SampleLeadState | undefined;
  for (const type of types) {
    const sample = initialSampleLead(definition, site, type, sampleStage);
    if (
      !definition.trigger.when ||
      evaluateSampleConditionGroup(definition.trigger.when, sample, site.catalog)
    )
      return sample;
    first ??= sample;
  }
  return first ?? initialSampleLead(definition, site, 'sim_order', sampleStage);
}

function initialSampleLead(
  definition: FlowDefinition,
  site: FlowSite,
  leadType: LeadType,
  sampleStage?: string,
): SampleLeadState {
  const stage =
    definition.trigger.kind === 'stage_entered' || definition.trigger.kind === 'time_in_stage'
      ? definition.trigger.kind === 'stage_entered' &&
        definition.trigger.stage === 'any' &&
        definition.trigger.fromStage !== undefined
        ? (statusDestinations(leadType, definition.trigger.fromStage)[0] ??
          initialLeadStage(leadType))
        : definition.trigger.stage
      : initialLeadStage(leadType);

  let defaultPlanId: string | null = null;
  for (const [planId, plan] of site.plans.entries()) {
    if (plan.leadType === leadType) {
      defaultPlanId = planId;
      break;
    }
  }
  const firstMember = site.memberIds.values().next().value ?? null;
  const sample: SampleLeadState = {
    leadType,
    stage: sampleStage ?? stage,
    planId: null,
    assignedActorId: null,
    tags: definition.trigger.kind === 'tag_added' ? [definition.trigger.tag] : [],
    properties: new Map(),
  };

  seedFromSteps(definition.steps, site, sample);
  if (sample.planId === null) sample.planId = defaultPlanId;
  if (sample.assignedActorId === null) sample.assignedActorId = firstMember;
  if (definition.trigger.when) fitTrigger(definition.trigger, site, sample, sampleStage);
  return sample;
}

function evaluatePropertyFilter(
  filter: LeadPropertyFilter,
  lead: SampleLeadState,
  catalog: PropertyCatalog,
): boolean {
  const property = resolvePropertyFor(catalog, filter.key, lead.leadType);
  if (!property || property.hidden || property.sensitive) return false;
  const raw = lead.properties.get(filter.key) ?? null;
  const val = filter.value;
  switch (filter.op) {
    case 'notEmpty':
      return raw !== null && (typeof raw !== 'string' || raw.replace(/^ +| +$/g, '') !== '');
    case 'empty':
      return raw === null || (typeof raw === 'string' && raw.replace(/^ +| +$/g, '') === '');
    case 'eq':
      if (
        ['text', 'longText', 'email', 'phone', 'url'].includes(property.kind) &&
        typeof raw === 'string' &&
        typeof val === 'string'
      )
        return (
          raw.replace(/^ +| +$/g, '').toLowerCase() === val.replace(/^ +| +$/g, '').toLowerCase()
        );
      return raw === val;
    case 'contains':
      return (
        typeof raw === 'string' &&
        typeof val === 'string' &&
        raw.toLowerCase().includes(val.toLowerCase())
      );
    case 'in':
      return typeof raw === 'string' && Array.isArray(val) && val.includes(raw);
    case 'gte':
      return (
        (typeof raw === 'number' && typeof val === 'number' && raw >= val) ||
        (typeof raw === 'string' && typeof val === 'string' && raw >= val)
      );
    case 'lte':
      return (
        (typeof raw === 'number' && typeof val === 'number' && raw <= val) ||
        (typeof raw === 'string' && typeof val === 'string' && raw <= val)
      );
  }
}

function evaluateCondition(
  condition: Condition,
  lead: SampleLeadState,
  catalog: PropertyCatalog,
): boolean {
  switch (condition.kind) {
    case 'lead_type':
      return condition.in.includes(lead.leadType);
    case 'stage':
      return condition.op === 'in'
        ? condition.stages.includes(lead.stage)
        : !condition.stages.includes(lead.stage);
    case 'plan':
      return condition.op === 'in'
        ? lead.planId !== null && condition.planIds.includes(lead.planId)
        : lead.planId === null || !condition.planIds.includes(lead.planId);
    case 'assignee':
      if (condition.op === 'none') return lead.assignedActorId === null;
      if (condition.op === 'any') return lead.assignedActorId !== null;
      return condition.actorId !== undefined && lead.assignedActorId === condition.actorId;
    case 'property':
      return evaluatePropertyFilter(condition.filter, lead, catalog);
    case 'tag':
      return (
        condition.tags.some((tag) => hasLeadTag(lead.tags ?? [], tag)) === (condition.op === 'has')
      );
  }
}

export function evaluateSampleConditionGroup(
  group: ConditionGroup,
  lead: SampleLeadState,
  catalog: PropertyCatalog,
): boolean {
  return checkGroup(group, (condition) => evaluateCondition(condition, lead, catalog));
}

function checkGroup(group: AnyConditionGroup, test: (condition: Condition) => boolean): boolean {
  const matches = (item: Condition | AnyConditionGroup): boolean =>
    isGroup(item) ? checkGroup(item, test) : test(item);
  return group.match === 'all' ? group.items.every(matches) : group.items.some(matches);
}

// Branch hints and defaults are only preferences. Try values from the entry
// filters before deciding the synthetic lead cannot enter the flow.
function fitTrigger(
  trigger: FlowDefinition['trigger'],
  site: FlowSite,
  lead: SampleLeadState,
  sampleStage?: string,
): void {
  if (!trigger.when) return;
  const group = trigger.when;
  const items = group.items.flatMap((item) => ('items' in item ? item.items : [item]));
  const matches = () => evaluateSampleConditionGroup(group, lead, site.catalog);
  if (matches()) return;
  const firstMember = site.memberIds.values().next().value ?? null;
  const filters = new Map<string, LeadPropertyFilter[]>();
  for (const item of items) {
    if (item.kind === 'property') {
      const list = filters.get(item.filter.key) ?? [];
      list.push(item.filter);
      filters.set(item.filter.key, list);
    }
  }
  const choices: { conditions: Condition[]; apply: (() => void)[] }[] = [];
  function choose<T>(conditions: Condition[], candidates: T[], set: (value: T) => void) {
    choices.push({ conditions, apply: [...new Set(candidates)].map((value) => () => set(value)) });
  }
  const stages = items.filter((item) => item.kind === 'stage');
  if (
    stages.length &&
    !sampleStage &&
    trigger.kind === 'stage_entered' &&
    trigger.fromStage !== undefined &&
    trigger.stage === 'any'
  ) {
    choose(stages, statusDestinations(lead.leadType, trigger.fromStage), (v) => {
      lead.stage = v;
    });
  } else if (
    stages.length &&
    (trigger.kind === 'task_overdue' || trigger.kind === 'after_submitted')
  ) {
    choose(
      stages,
      [lead.stage, ...(leadTypeEntry(lead.leadType)?.stages.map((s) => s.key) ?? [])],
      (v) => {
        lead.stage = v;
      },
    );
  }
  const tagged = items.filter((item) => item.kind === 'tag');
  if (tagged.length) {
    const held = lead.tags ?? [];
    const asked = tagged.flatMap((t) => (t.op === 'has' ? t.tags.slice(0, 1) : []));
    choose(
      tagged,
      [held, [...held, ...asked], [], ...tagged.flatMap((t) => t.tags.map((tag) => [tag]))],
      (v) => {
        lead.tags = v;
      },
    );
  }
  const assignments = items.filter((item) => item.kind === 'assignee');
  if (assignments.length)
    choose(
      assignments,
      [
        lead.assignedActorId,
        null,
        firstMember,
        ...assignments.flatMap((a) =>
          a.actorId && site.memberIds.has(a.actorId) ? [a.actorId] : [],
        ),
      ],
      (v) => {
        lead.assignedActorId = v;
      },
    );
  const plans = items.filter((item) => item.kind === 'plan');
  if (plans.length)
    choose(
      plans,
      [
        lead.planId,
        ...plans.flatMap((p) =>
          p.planIds.filter((id) => site.plans.get(id)?.leadType === lead.leadType),
        ),
        null,
      ],
      (v) => {
        lead.planId = v;
      },
    );
  for (const [key, rules] of filters) {
    const property = resolvePropertyFor(site.catalog, key, lead.leadType);
    if (!property || property.hidden || property.sensitive) continue;
    const examples: Partial<Record<typeof property.kind, string | number | boolean>> = {
      count: 1,
      number: 1,
      money: 1,
      yesNo: true,
      date: '2026-01-01',
      dateTime: '2026-01-01T00:00:00Z',
      choice: property.options?.[0]?.value ?? 'Sample',
      email: 'sample@example.test',
      phone: '+12025550123',
      url: 'https://example.test',
    };
    const values: (string | number | boolean | null)[] = [lead.properties.get(key) ?? null, null];
    for (const rule of rules) {
      if (Array.isArray(rule.value)) values.push(...rule.value);
      else if (rule.value !== undefined) values.push(rule.value);
    }
    const parts = rules.filter((r) => r.op === 'contains').map((r) => r.value);
    if (parts.length > 1) values.push(parts.join(' '));
    values.push(examples[property.kind] ?? 'Sample');
    choose(
      items.filter((item) => item.kind === 'property' && item.filter.key === key),
      values,
      (v) => lead.properties.set(key, v),
    );
  }

  // Treat unassigned fields as possible matches to prune impossible paths.
  // Bound the work for adversarial combinations of nested any/all groups.
  const remaining = new Set(choices.flatMap((choice) => choice.conditions));
  let budget = 512;
  function search(index: number): boolean {
    const choice = choices[index];
    if (!choice) return matches();
    for (const condition of choice.conditions) remaining.delete(condition);
    for (const apply of choice.apply) {
      if (--budget < 0) return false;
      apply();
      if (
        checkGroup(group, (c) => remaining.has(c) || evaluateCondition(c, lead, site.catalog)) &&
        search(index + 1)
      )
        return true;
    }
    for (const condition of choice.conditions) remaining.add(condition);
    return false;
  }
  search(0);
}

/**
 * Records that a member ran a flow test. A test can queue real mail from the
 * site's sender, so who ran it, which flow and how many mails it queued are
 * audited — never the address or any content.
 */
export async function recordFlowTest(
  tx: TenantTransaction,
  input: { scope: WriteScope; flowId: string; flowKey: AutomationKey; emailsQueued: number },
): Promise<void> {
  await tx.insert(auditEvents).values({
    workspaceId: input.scope.workspaceId,
    actorId: input.scope.actorId,
    actorLabel: 'staff actor',
    action: 'automation.tested',
    entity: 'automation',
    entityId: input.flowId,
    requestId: input.scope.requestId,
    after: { key: input.flowKey, emailsQueued: input.emailsQueued },
  });
}

export interface FlowTestRunResult {
  conditionsMatched?: boolean;
  status: AutomationRunStatus;
  reason: AutomationReason | null;
  detail: string | null;
  emailsQueued: number;
  steps: FlowStepRun[];
}

/**
 * Runs a flow definition against sample lead data without changing real leads.
 * Any `send_email` step reached is composed with sample fill-ins and queued to
 * `email` when provided. The route passes only the caller's own verified
 * sign-in address here, never a request value.
 */
export async function runFlowTest(
  tx: TenantTransaction,
  input: {
    scope: WriteScope;
    flowKey: AutomationKey;
    definition: FlowDefinition;
    email?: string;
    customerEmailEnvironment: CustomerEmailEnvironment | undefined;
    sampleStage?: string;
    simulation?: { sample: SampleLeadState };
  },
): Promise<FlowTestRunResult> {
  const { scope, flowKey, definition, email, customerEmailEnvironment } = input;
  const site = await loadFlowSite(tx, scope.workspaceId);
  const lead = input.simulation
    ? structuredClone(input.simulation.sample)
    : sampleForTrigger(definition, site, input.sampleStage);
  if (input.sampleStage) lead.stage = input.sampleStage;
  if (
    !input.simulation &&
    definition.trigger.when &&
    !evaluateSampleConditionGroup(definition.trigger.when, lead, site.catalog)
  ) {
    return {
      conditionsMatched: false,
      status: 'skipped',
      reason: null,
      detail: null,
      emailsQueued: 0,
      steps: [],
    };
  }
  const steps: FlowStepRun[] = [];
  let emailsQueued = 0;

  async function walk(list: readonly FlowStep[]): Promise<void> {
    for (const step of list) {
      const at = new Date().toISOString();
      switch (step.kind) {
        case 'if_else': {
          const holds = input.simulation
            ? await evaluateSyntheticConditionGroup(tx, step.condition, lead, site.catalog)
            : evaluateSampleConditionGroup(step.condition, lead, site.catalog);
          const branch = holds ? 'yes' : 'no';
          steps.push({
            stepId: step.id,
            stepKind: 'if_else',
            outcome: 'done',
            branch,
            reason: null,
            detail: null,
            at,
          });
          await walk(holds ? step.then : step.else);
          break;
        }
        case 'wait': {
          steps.push({
            stepId: step.id,
            stepKind: 'wait',
            outcome: 'done',
            branch: null,
            reason: null,
            detail: `${step.for.amount} ${step.for.unit}`,
            at,
          });
          break;
        }
        case 'wait_until':
        case 'wait_for':
        case 'move_campaign':
          // The sample has no dates and joins nothing: a test walks straight on.
          steps.push({
            stepId: step.id,
            stepKind: step.kind,
            outcome: 'done',
            branch: null,
            reason: null,
            detail:
              step.kind === 'wait_until'
                ? step.key
                : step.kind === 'wait_for'
                  ? step.keys.join(',').slice(0, 200)
                  : step.flowKey,
            at,
          });
          break;
        case 'create_task': {
          if (step.assignee.kind === 'member' && !site.memberIds.has(step.assignee.actorId)) {
            steps.push({
              stepId: step.id,
              stepKind: 'create_task',
              outcome: 'skipped',
              branch: null,
              reason: 'member_unavailable',
              detail: step.assignee.actorId,
              at,
            });
            break;
          }
          steps.push({
            stepId: step.id,
            stepKind: 'create_task',
            outcome: 'done',
            branch: null,
            reason: null,
            detail: step.title.slice(0, 200),
            at,
          });
          break;
        }
        case 'assign_lead': {
          // As live: an owned lead is only taken over with `reassign` (AUTH-2).
          if (lead.assignedActorId !== null && !step.reassign) {
            steps.push({
              stepId: step.id,
              stepKind: 'assign_lead',
              outcome: 'skipped',
              branch: null,
              reason: 'already_assigned',
              detail: null,
              at,
            });
            break;
          }
          if (!site.memberIds.has(step.actorId)) {
            steps.push({
              stepId: step.id,
              stepKind: 'assign_lead',
              outcome: 'skipped',
              branch: null,
              reason: 'member_unavailable',
              detail: step.actorId,
              at,
            });
            break;
          }
          lead.assignedActorId = step.actorId;
          steps.push({
            stepId: step.id,
            stepKind: 'assign_lead',
            outcome: 'done',
            branch: null,
            reason: null,
            detail: step.actorId,
            at,
          });
          break;
        }
        case 'update_lead': {
          if (step.change.kind === 'stage') {
            // As live (AUTH-2, ENG-L5): the type's allowed moves, then its
            // gates. The sample lead has no courier and no documents, so a
            // move gated on them is skipped for it, as it would be live.
            const refusal = sampleStageRefusal(lead, step.change.stage);
            if (refusal) {
              steps.push({
                stepId: step.id,
                stepKind: 'update_lead',
                outcome: 'skipped',
                branch: null,
                reason: refusal.reason,
                detail: refusal.detail,
                at,
              });
              break;
            }
            lead.stage = step.change.stage;
            steps.push({
              stepId: step.id,
              stepKind: 'update_lead',
              outcome: 'done',
              branch: null,
              reason: null,
              detail: step.change.stage,
              at,
            });
          } else if (step.change.kind !== 'property') {
            // The sample has no tags of its own; the step always goes through.
            steps.push({
              stepId: step.id,
              stepKind: 'update_lead',
              outcome: 'done',
              branch: null,
              reason: null,
              detail: step.change.tag,
              at,
            });
          } else {
            const prop = site.catalog.get(step.change.key);
            if (!prop || prop.sensitive) {
              steps.push({
                stepId: step.id,
                stepKind: 'update_lead',
                outcome: 'skipped',
                branch: null,
                reason: 'invalid_field',
                detail: step.change.key,
                at,
              });
            } else {
              lead.properties.set(step.change.key, step.change.value);
              steps.push({
                stepId: step.id,
                stepKind: 'update_lead',
                outcome: 'done',
                branch: null,
                reason: null,
                detail: step.change.key,
                at,
              });
            }
          }
          break;
        }
        case 'send_email':
        case 'write_email': {
          const template = mailLabel({ key: flowKey }, step);
          if (input.simulation || !email) {
            steps.push({
              stepId: step.id,
              stepKind: step.kind,
              outcome: 'done',
              branch: null,
              reason: null,
              detail: 'Simulated; no email queued',
              at,
            });
            break;
          }
          if (!customerEmailEnvironment) {
            steps.push({
              stepId: step.id,
              stepKind: step.kind,
              outcome: 'skipped',
              branch: null,
              reason: 'no_sender',
              detail: template,
              at,
            });
            break;
          }
          const composed = await composeCustomerEmail(tx, customerEmailEnvironment, {
            workspaceId: scope.workspaceId,
            template,
            ...(step.kind === 'write_email'
              ? {
                  written: {
                    subject: step.subject,
                    body: step.body,
                    name: step.subject.slice(0, 80),
                  },
                }
              : {}),
            recipient: { kind: 'staff_test', toAddress: email },
            catalog: site.catalog,
          });
          if (composed.kind === 'skipped') {
            steps.push({
              stepId: step.id,
              stepKind: step.kind,
              outcome: 'skipped',
              branch: null,
              reason: composed.reason,
              detail:
                composed.missing && composed.missing.length > 0
                  ? composed.missing.join(',')
                  : template,
              at,
            });
            break;
          }
          const dedupeKey = `test_flow:${flowKey}:${step.id}:${scope.actorId}:${scope.requestId}`;
          const queued = await queueComposedEmail(tx, {
            workspaceId: scope.workspaceId,
            actorId: scope.actorId,
            requestId: scope.requestId,
            leadId: null,
            dedupeKey,
            payload: composed.payload,
            automation: null,
          });
          if (queued.queued) emailsQueued += 1;
          steps.push({
            stepId: step.id,
            stepKind: step.kind,
            outcome: 'done',
            branch: null,
            reason: null,
            detail: template,
            at,
          });
          break;
        }
        case 'send_data':
          // A test sends nothing out; the connection has its own test.
          steps.push({
            stepId: step.id,
            stepKind: 'send_data',
            outcome: 'done',
            branch: null,
            reason: null,
            detail: null,
            at,
          });
          break;
        case 'notify_staff': {
          const sender = customerEmailEnvironment?.providerReady
            ? await resolveSiteSender(tx, scope.workspaceId)
            : undefined;
          const recipients = [
            ...(step.toAssignee && lead.assignedActorId ? [lead.assignedActorId] : []),
            ...step.actorIds,
            ...(step.emails ?? []),
          ];
          if (recipients.length === 0) {
            steps.push({
              stepId: step.id,
              stepKind: 'notify_staff',
              outcome: 'skipped',
              branch: null,
              reason: 'member_unavailable',
              detail: null,
              at,
            });
            break;
          }
          if (!input.simulation && !sender && !email) {
            steps.push({
              stepId: step.id,
              stepKind: 'notify_staff',
              outcome: 'skipped',
              branch: null,
              reason: 'no_staff_sender',
              detail: null,
              at,
            });
            break;
          }
          steps.push({
            stepId: step.id,
            stepKind: 'notify_staff',
            outcome: 'done',
            branch: null,
            reason: null,
            detail: step.note ? step.note.slice(0, 200) : null,
            at,
          });
          break;
        }
      }
    }
  }

  await walk(definition.steps);

  const actionSteps = steps.filter((step) => step.stepKind !== 'if_else');
  const anyDone = actionSteps.some((step) => step.outcome === 'done');
  const firstSkipped = actionSteps.find((step) => step.outcome === 'skipped');
  const status: AutomationRunStatus = anyDone || actionSteps.length === 0 ? 'completed' : 'skipped';

  return {
    status,
    reason: status === 'skipped' ? (firstSkipped?.reason ?? null) : null,
    detail: status === 'skipped' ? (firstSkipped?.detail ?? null) : null,
    emailsQueued,
    steps,
  };
}
