import {
  AUTOMATION_MAX_BRANCH_DEPTH,
  automationReasonSchema,
  hasNotifyRecipient,
  type FlowDefinition,
  type FlowDraft,
  type FlowDraftStep,
  type FlowDraftTrigger,
  type FlowIssue,
  type FlowStatsResponse,
  type FlowStep,
  type FlowTrigger,
} from '@gt-sales/contracts';

import { reasonText } from './flow-words';

/** What is still missing in an automation, and which card says it. */

type AnyStep = FlowStep | FlowDraftStep;

/** The trigger's missing choice, in words; null when it is complete. */
export function triggerGap(trigger: FlowTrigger | FlowDraftTrigger | null): string | null {
  if (trigger === null) return 'Choose when it starts';
  switch (trigger.kind) {
    case 'lead_submitted':
      return trigger.leadTypes.length === 0 ? 'Choose which leads' : null;
    case 'stage_entered':
      if (trigger.leadType === null) return 'Choose which leads';
      return trigger.stage === null ? 'Choose a status' : null;
    case 'time_in_stage':
      if (trigger.leadType === null) return 'Choose which leads';
      if (trigger.stage === null) return 'Choose a status';
      return trigger.after === null ? 'Choose how long' : null;
    case 'task_overdue':
      return null;
    case 'after_submitted':
      if (trigger.leadTypes.length === 0) return 'Choose which leads';
      return trigger.after === null ? 'Choose how long' : null;
    case 'campaign_picked':
    case 'customer_replied':
      return trigger.leadTypes.length === 0 ? 'Choose which leads' : null;
    case 'tag_added':
      if (trigger.leadTypes.length === 0) return 'Choose which leads';
      return trigger.tag === null ? 'Choose a tag' : null;
    case 'property_changed':
      if (trigger.leadTypes.length === 0) return 'Choose which leads';
      return trigger.key === null ? 'Choose a detail' : null;
    case 'date_near':
      if (trigger.leadTypes.length === 0) return 'Choose which leads';
      return trigger.key === null ? 'Choose a date' : null;
  }
}

/** A step's missing choice, in words; null when it is complete. */
export function stepGap(step: AnyStep): string | null {
  switch (step.kind) {
    case 'write_email':
      if (step.subject === null || step.subject.trim() === '') return 'Write a subject';
      return step.body === null || step.body.trim() === '' ? 'Write the email' : null;
    case 'send_email':
      return step.template === null ? 'Choose an email' : null;
    case 'create_task':
      return step.title === null || step.title.trim() === '' ? 'Write what to do' : null;
    case 'assign_lead':
      return step.actorId === null ? 'Choose a person' : null;
    case 'update_lead':
      return step.change === null ? 'Choose what to change' : null;
    case 'notify_staff':
      return hasNotifyRecipient(step) ? null : 'Choose who gets it';
    case 'send_data':
      return step.connectionId === null ? 'Choose where to send it' : null;
    case 'if_else':
      return step.condition === null ? 'Choose what to check' : null;
    case 'wait':
      return step.for === null ? 'Choose how long' : null;
    case 'wait_until':
      return step.key === null ? 'Choose a date' : null;
    case 'wait_for':
      return step.keys.length === 0 ? 'Choose what to wait for' : null;
    case 'move_campaign':
      return step.flowKey === null ? 'Choose an email sequence' : null;
  }
}

/** A schema refusal as an issue the cards can show: its reason, or its own sentence. */
export interface CardIssue {
  readonly path: string;
  readonly text: string;
  /** From the definition's own rules, not the site: a card already asking for something hides it. */
  readonly local?: true;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

export function siteIssue(issue: FlowIssue): CardIssue {
  // A teammate's or plan's id says nothing to a person; a status or a word in braces does.
  const named = issue.code !== 'definition_invalid' && !UUID.test(issue.ref);
  const text = reasonText(automationReasonSchema.parse(issue.code), named ? issue.ref : null);
  return { path: issue.path, text: capitalized(text) };
}

/**
 * What the definition's own rules refuse. The rules' sentences ("a flow has 5
 * waits at most") and reasons read as they are; anything else is a missing or
 * misshapen value, said plainly.
 */
export function schemaIssue(issue: {
  code: string;
  message: string;
  path: readonly PropertyKey[];
}): CardIssue {
  const path = issue.path.map(String).join('.');
  if (issue.code !== 'custom') {
    return { path, text: 'Something here is not filled in yet.', local: true };
  }
  const reason = automationReasonSchema.safeParse(issue.message);
  const text = reason.success
    ? reasonText(reason.data, null)
    : issue.message.replace(/^a flow /, 'an automation ');
  return { path, text: capitalized(text), local: true };
}

const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The issues the trigger's card shows: its own and the ones about the whole automation. */
export function issuesForTrigger(issues: readonly CardIssue[]): CardIssue[] {
  return issues.filter(
    ({ path }) =>
      path === '' ||
      path === 'steps' ||
      path === 'definition' ||
      path === 'trigger' ||
      path.startsWith('trigger.'),
  );
}

/** The issues a step's card shows; a check leaves its branches' issues to their own cards. */
export function issuesForStep(issues: readonly CardIssue[], path: string): CardIssue[] {
  return issues.filter(
    (issue) =>
      issue.path === path ||
      (issue.path.startsWith(`${path}.`) &&
        !issue.path.startsWith(`${path}.then.`) &&
        !issue.path.startsWith(`${path}.else.`)),
  );
}

/** What one card has to say: its missing choice first, else what is wrong with it. */
export function cardProblems(gap: string | null, issues: readonly CardIssue[]): string[] {
  const texts = issues.filter((issue) => gap === null || !issue.local).map((issue) => issue.text);
  return [...new Set(gap === null ? texts : [gap, ...texts])];
}

/** The ids of every card with a problem, in reading order (`trigger` first). */
export function problemIds(
  flow: FlowDefinition | FlowDraft,
  issues: readonly CardIssue[],
): string[] {
  const ids: string[] = [];
  if (cardProblems(triggerGap(flow.trigger), issuesForTrigger(issues)).length > 0) {
    ids.push('trigger');
  }
  const visit = (steps: readonly AnyStep[], prefix: string) => {
    steps.forEach((step, index) => {
      const path = `${prefix}.${index}`;
      if (cardProblems(stepGap(step), issuesForStep(issues, path)).length > 0) ids.push(step.id);
      if (step.kind === 'if_else') {
        visit(step.then, `${path}.then`);
        visit(step.else, `${path}.else`);
      }
    });
  };
  visit(flow.steps, 'steps');
  return ids;
}

export function countSteps(steps: readonly AnyStep[]): number {
  return steps.reduce(
    (total, step) =>
      total + 1 + (step.kind === 'if_else' ? countSteps(step.then) + countSteps(step.else) : 0),
    0,
  );
}

function splitDepth(steps: readonly AnyStep[]): number {
  return steps.reduce(
    (deepest, step) =>
      step.kind === 'if_else'
        ? Math.max(deepest, 1 + Math.max(splitDepth(step.then), splitDepth(step.else)))
        : deepest,
    0,
  );
}

/** Whether a yes or no check fits here: the steps after it move into its Yes side. */
export function canSplitAt(steps: readonly AnyStep[], index: number, depth: number): boolean {
  return depth + 1 + splitDepth(steps.slice(index)) <= AUTOMATION_MAX_BRANCH_DEPTH;
}

/** The steps that email the customer. */
export const CUSTOMER_EMAIL_STEPS = ['send_email', 'write_email'] as const;

/** What a step that went well did, for its counts. */
function doneWord(kind: AnyStep['kind']): string {
  switch (kind) {
    case 'send_email':
    case 'write_email':
      return 'sent';
    case 'wait':
    case 'wait_until':
    case 'wait_for':
    case 'if_else':
      return 'passed';
    default:
      return 'done';
  }
}

/** What happened at a step so far, or at the start (null), in a few words; empty when nobody got there. */
export function stepCountsText(step: AnyStep | null, stats: FlowStatsResponse | undefined): string {
  if (!stats) return '';
  if (step === null) return stats.started === 0 ? '' : `${stats.started} started`;
  const count = stats.steps.find((entry) => entry.stepId === step.id);
  if (!count) return '';
  return [
    ...(count.waiting > 0 ? [`${count.waiting} waiting now`] : []),
    ...(count.done > 0 ? [`${count.done} ${doneWord(step.kind)}`] : []),
    ...(count.missed > 0 ? [`${count.missed} skipped`] : []),
  ].join(' · ');
}

/** Whether any step here (either side of a check included) is of one of these kinds. */
export function hasStep(steps: readonly AnyStep[], kinds: readonly AnyStep['kind'][]): boolean {
  return steps.some(
    (step) =>
      kinds.includes(step.kind) ||
      (step.kind === 'if_else' && (hasStep(step.then, kinds) || hasStep(step.else, kinds))),
  );
}
