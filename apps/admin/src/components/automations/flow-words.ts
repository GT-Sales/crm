import {
  type CampaignRules,
  automationReasonSchema,
  builtInFlowName,
  emailTemplateLabel,
  leadTypeCatalog,
  isBuiltInAutomationKey,
  isSiteTemplateKey,
  runDidNothing,
  type AutomationReason,
  type BuiltInAutomationKey,
  type Condition,
  type ConditionGroup,
  type Duration,
  type FlowCatalogResponse,
  type FlowDraftStep,
  type FlowDraftTrigger,
  type FlowIssue,
  type FlowOverlapWarning,
  type FlowRun,
  type FlowStep,
  type FlowStepKind,
  type FlowStepRun,
  type FlowSummary,
  type FlowTrigger,
} from '@gt-sales/contracts';

/**
 * Automations in words, for the list, an automation's page and Ask AI's card:
 * when it runs, what it checks, each step, how a run went and why a run or an
 * automation stopped. The screens say "automation"; the code and the API say
 * "flow". Every key is named through `FlowNames`,
 * which reads the site's catalogue; anything it no longer knows reads as its
 * key, so a removed stage or template still shows what the flow names.
 */

export interface FlowNames {
  leadType(key: string): string;
  /** `type` may be '' when the step does not know it (an Update lead step): any type's label. */
  stage(type: string, key: string): string;
  template(key: string): string;
  member(actorId: string): string;
  plan(id: string): string;
  /** An app leads are sent to. */
  connection(id: string): string;
  campaign(key: string): string;
  property(key: string): string;
  /** A choice property's option label, else the value. */
  option(key: string, value: string): string;
  /** Whether the property's number is an amount in cents. */
  isMoney(key: string): boolean;
}

/** How a lead type reads mid-sentence: "SIM order", "internet lead". */
const TYPE_NOUNS: Readonly<Record<string, string>> = {
  sim_order: 'SIM order',
  internet: 'internet lead',
  mobility: 'mobility order',
  partner_application: 'partner application',
  contact_message: 'contact message',
};

export function namesFromCatalog(
  catalog: Pick<
    FlowCatalogResponse,
    'leadTypes' | 'templates' | 'members' | 'plans' | 'properties' | 'connections' | 'campaigns'
  >,
): FlowNames {
  const types = new Map(catalog.leadTypes.map((type) => [type.key, type]));
  const templates = new Map(catalog.templates.map((template) => [template.key, template.name]));
  const members = new Map(catalog.members.map((member) => [member.actorId, member.displayName]));
  const plans = new Map(catalog.plans.map((plan) => [plan.id, plan.name]));
  const connections = new Map((catalog.connections ?? []).map((app) => [app.id, app.name]));
  const campaigns = new Map((catalog.campaigns ?? []).map((entry) => [entry.key, entry.name]));
  const properties = new Map(catalog.properties.map((property) => [property.key, property]));
  return {
    leadType: (key) => types.get(key)?.label ?? key,
    stage: (type, key) => {
      const own = types.get(type)?.stages.find((stage) => stage.key === key);
      if (own) return own.label;
      for (const entry of catalog.leadTypes) {
        const stage = entry.stages.find((candidate) => candidate.key === key);
        if (stage) return stage.label;
      }
      return key;
    },
    template: (key) => templates.get(key) ?? emailTemplateLabel(key),
    member: (actorId) => members.get(actorId) ?? 'a former teammate',
    plan: (id) => plans.get(id) ?? 'a plan no longer on this site',
    connection: (id) => connections.get(id) ?? 'an app no longer connected',
    campaign: (key) => campaigns.get(key) ?? 'a sequence no longer on this site',
    property: (key) => properties.get(key)?.label ?? key,
    option: (key, value) =>
      properties.get(key)?.options?.find((option) => option.value === value)?.label ?? value,
    isMoney: (key) => properties.get(key)?.kind === 'money',
  };
}

/**
 * Names from code alone (lead types, stages, built-in email labels), for the
 * Automations list, which shows triggers only and reads no catalogue.
 */
export function namesFromCode(): FlowNames {
  return namesFromCatalog({
    leadTypes: Object.entries(leadTypeCatalog).map(([key, entry]) => ({
      key,
      label: entry.label,
      stages: entry.stages.map((stage) => ({ key: stage.key, label: stage.label })),
    })),
    templates: [],
    members: [],
    plans: [],
    properties: [],
  });
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** `a`, `a or b`, `a, b or c` (or `and`). */
function joined(items: readonly string[], word: 'or' | 'and'): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${word} ${items.at(-1) ?? ''}`;
}

/** "a SIM order", "an internet lead". */
function withArticle(noun: string): string {
  return `${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}`;
}

function typeNoun(leadType: string, names: FlowNames): string {
  return TYPE_NOUNS[leadType] ?? names.leadType(leadType).toLowerCase();
}

/** A lead type as a choice names it: "SIM orders", "Internet leads". */
export function leadTypePlural(leadType: string, names: FlowNames): string {
  return `${capitalize(typeNoun(leadType, names))}s`;
}

/** "a SIM order", "a SIM order or an internet lead", "a lead" for none. */
function typesInWords(leadTypes: readonly string[], names: FlowNames): string {
  if (leadTypes.length === 0) return 'a lead';
  return joined(
    leadTypes.map((leadType) => withArticle(typeNoun(leadType, names))),
    'or',
  );
}

/** "3 days", "1 hour". */
export function durationText(duration: Duration): string {
  const unit = duration.unit === 'days' ? 'day' : 'hour';
  return `${duration.amount} ${unit}${duration.amount === 1 ? '' : 's'}`;
}

/** "9 AM", "2 PM", "midnight". */
export function hourText(hour: number): string {
  if (hour === 0 || hour === 24) return 'midnight';
  if (hour === 12) return 'noon';
  return hour < 12 ? `${hour} AM` : `${hour - 12} PM`;
}

/** "the day before the Delivery date", "on the Delivery date", "3 days after the Delivery date". */
export function dateOffsetText(days: number, label: string): string {
  if (days === 0) return `on the ${label}`;
  const amount = Math.abs(days);
  const when = days < 0 ? 'before' : 'after';
  return amount === 1 ? `the day ${when} the ${label}` : `${amount} days ${when} the ${label}`;
}

/** When the automation runs, as the start of a sentence: "When a SIM order moves to Delivered". */
export function describeTrigger(trigger: FlowTrigger | FlowDraftTrigger, names: FlowNames): string {
  switch (trigger.kind) {
    case 'lead_submitted':
      return `When ${typesInWords(trigger.leadTypes, names)} comes in`;
    case 'stage_entered': {
      const { leadType, fromStage, stage } = trigger;
      const lead = leadType === null ? 'a lead' : typesInWords([leadType], names);
      const to =
        stage === null
          ? 'a status'
          : stage === 'any'
            ? 'any other status'
            : names.stage(leadType ?? '', stage);
      if (fromStage === undefined || fromStage === 'any') {
        return stage === 'any' ? `When ${lead} changes status` : `When ${lead} moves to ${to}`;
      }
      return `When ${lead} moves from ${names.stage(leadType ?? '', fromStage)} to ${to}`;
    }
    case 'time_in_stage': {
      const { leadType, stage, after } = trigger;
      const lead = leadType === null ? 'a lead' : typesInWords([leadType], names);
      const where = stage === null ? 'one status' : names.stage(leadType ?? '', stage);
      return `When ${lead} stays in ${where} for ${after === null ? 'a while' : durationText(after)}`;
    }
    case 'task_overdue': {
      const on =
        trigger.leadTypes.length === 0 ? '' : ` for ${typesInWords(trigger.leadTypes, names)}`;
      const after = trigger.after === null ? '' : ` by ${durationText(trigger.after)}`;
      return `When a task${on} is overdue${after}`;
    }
    case 'after_submitted': {
      const after = trigger.after === null ? 'Some time' : capitalize(durationText(trigger.after));
      return `${after} after ${typesInWords(trigger.leadTypes, names)} comes in`;
    }
    case 'tag_added':
      return `When ${typesInWords(trigger.leadTypes, names)} gets ${
        trigger.tag === null ? 'a tag' : `the tag “${trigger.tag}”`
      }`;
    case 'campaign_picked':
      return `When another automation moves ${typesInWords(trigger.leadTypes, names)} into it`;
    case 'customer_replied':
      return `When the customer of ${typesInWords(trigger.leadTypes, names)} replies to an email`;
    case 'property_changed': {
      const label = trigger.key === null ? 'a detail' : names.property(trigger.key);
      const lead = typesInWords(trigger.leadTypes, names);
      return trigger.key === null || trigger.value === null
        ? `When ${label} is filled in or changed on ${lead}`
        : `When ${label} becomes ${propertyValueText(trigger.key, trigger.value, names)} on ${lead}`;
    }
    case 'date_near': {
      const label = trigger.key === null ? 'date you choose' : names.property(trigger.key);
      return `${capitalize(dateOffsetText(trigger.days, label))} of ${typesInWords(
        trigger.leadTypes,
        names,
      )}, at ${hourText(trigger.hour)}`;
    }
  }
}

/** Cents as dollars: "$45", "$45.50". */
export function moneyText(cents: number): string {
  const dollars = cents / 100;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
}

function propertyValueText(key: string, value: unknown, names: FlowNames): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return names.isMoney(key) ? moneyText(value) : String(value);
  if (typeof value === 'string') return names.option(key, value);
  if (Array.isArray(value)) {
    return joined(
      value.map((entry) => propertyValueText(key, entry, names)),
      'or',
    );
  }
  return 'nothing';
}

function conditionText(condition: Condition, names: FlowNames): string {
  switch (condition.kind) {
    case 'lead_type':
      return `the lead type is ${joined(condition.in.map(names.leadType), 'or')}`;
    case 'stage': {
      const stages = joined(
        condition.stages.map((stage) => names.stage('', stage)),
        'or',
      );
      return condition.op === 'in' ? `the status is ${stages}` : `the status is not ${stages}`;
    }
    case 'plan': {
      const plans = joined(condition.planIds.map(names.plan), 'or');
      return condition.op === 'in' ? `the plan is ${plans}` : `the plan is not ${plans}`;
    }
    case 'tag': {
      const tags = joined(
        condition.tags.map((tag) => `“${tag}”`),
        'or',
      );
      if (condition.tags.length === 0) return 'the tags are not chosen yet';
      return condition.op === 'has'
        ? `the lead has the tag ${tags}`
        : `the lead does not have the tag ${tags}`;
    }
    case 'assignee':
      if (condition.op === 'none') return 'no one owns the lead';
      if (condition.op === 'any') return 'someone owns the lead';
      return `${names.member(condition.actorId ?? '')} owns the lead`;
    case 'property': {
      const { key, op, value } = condition.filter;
      const label = names.property(key);
      switch (op) {
        case 'eq':
        case 'in':
          return `${label} is ${propertyValueText(key, value, names)}`;
        case 'contains':
          return `${label} contains ${propertyValueText(key, value, names)}`;
        case 'lte':
          return `${label} is at most ${propertyValueText(key, value, names)}`;
        case 'gte':
          return `${label} is at least ${propertyValueText(key, value, names)}`;
        case 'empty':
          return `${label} is empty`;
        case 'notEmpty':
          return `${label} is filled in`;
      }
    }
  }
}

interface AnyGroup {
  readonly match: 'all' | 'any';
  readonly items: readonly (Condition | AnyGroup)[];
}

function groupText(group: AnyGroup, names: FlowNames, nested: boolean): string {
  const parts = group.items.map((item) =>
    'match' in item ? groupText(item, names, true) : conditionText(item, names),
  );
  if (parts.length === 1) return parts[0] ?? '';
  const text = parts.join(group.match === 'all' ? ' and ' : ' or ');
  return nested ? `(${text})` : text;
}

/** A condition group in words: "the plan is Student or Visitor", "… and (… or …)". */
export function describeCondition(group: ConditionGroup, names: FlowNames): string {
  return groupText(group, names, false);
}

function dueText(dueInDays: number | null): string {
  if (dueInDays === null) return '';
  if (dueInDays === 0) return ' due today';
  return ` due in ${dueInDays} day${dueInDays === 1 ? '' : 's'}`;
}

/** One step as a sentence: "Send the Dispatched email", "Wait 2 days". */
export function describeStep(step: FlowStep | FlowDraftStep, names: FlowNames): string {
  switch (step.kind) {
    case 'write_email':
      return step.subject ? `Send the email “${step.subject}”` : 'Send the customer an email';
    case 'wait_until':
      return `Wait until ${dateOffsetText(
        step.days,
        step.key === null ? 'date you choose' : names.property(step.key),
      )}, ${hourText(step.hour)}`;
    case 'wait_for':
      return step.keys.length === 0
        ? 'Wait until a detail is filled in'
        : `Wait until ${joined(step.keys.map(names.property), 'or')} is filled in, ${durationText({
            amount: step.maxDays,
            unit: 'days',
          })} at most`;
    case 'move_campaign':
      return step.flowKey === null
        ? 'Move the lead to another email sequence'
        : `Move the lead to the email sequence “${names.campaign(step.flowKey)}”`;
    case 'send_email':
      if (step.template === null) return 'Send the customer an email';
      return isSiteTemplateKey(step.template)
        ? `Send the customer the email “${names.template(step.template)}”`
        : `Send the customer the ${names.template(step.template)} email`;
    case 'wait':
      return step.for === null ? 'Wait' : `Wait ${durationText(step.for)}`;
    case 'if_else':
      return step.condition === null
        ? 'Check something, then do one of two things'
        : `Check if ${describeCondition(step.condition, names)}`;
    case 'create_task': {
      const title = step.title === null ? 'a task' : `the task “${step.title}”`;
      const assignee =
        step.assignee.kind === 'lead_assignee'
          ? ' for the lead’s owner'
          : step.assignee.kind === 'member'
            ? ` for ${names.member(step.assignee.actorId)}`
            : '';
      return `Create ${title}${dueText(step.dueInDays)}${assignee}`;
    }
    case 'assign_lead': {
      if (step.actorId === null) return 'Give the lead to someone';
      const member = names.member(step.actorId);
      return step.reassign
        ? `Give the lead to ${member}`
        : `Give the lead to ${member}, if no one owns it`;
    }
    case 'update_lead':
      if (step.change === null) return 'Change something on the lead';
      if (step.change.kind === 'stage')
        return `Move the lead to ${names.stage('', step.change.stage)}`;
      if (step.change.kind === 'add_tag') return `Add the tag “${step.change.tag}”`;
      if (step.change.kind === 'remove_tag') return `Remove the tag “${step.change.tag}”`;
      return step.change.value === null
        ? `Clear ${names.property(step.change.key)}`
        : `Set ${names.property(step.change.key)} to ${propertyValueText(
            step.change.key,
            step.change.value,
            names,
          )}`;
    case 'notify_staff': {
      const people = [
        ...step.actorIds.map(names.member),
        ...(step.toAssignee ? ['the lead’s owner'] : []),
        ...(step.emails ?? []),
      ];
      if (people.length === 0) return 'Send your team an email';
      return step.includeDetails
        ? `Email the lead’s details to ${joined(people, 'and')}`
        : `Email ${joined(people, 'and')}`;
    }
    case 'send_data':
      return step.connectionId === null
        ? 'Send the lead to another app'
        : `Send the lead to ${names.connection(step.connectionId)}`;
  }
}

/** What each step does, as the step picker and each step's card name it. */
const STEP_KIND_NAMES: Readonly<Record<FlowStepKind, string>> = {
  write_email: 'Write an email',
  send_email: 'Send a saved email',
  notify_staff: 'Email the team',
  create_task: 'Create a task',
  assign_lead: 'Assign the lead',
  update_lead: 'Update the lead',
  send_data: 'Send to another app',
  wait: 'Wait',
  wait_until: 'Wait for a date',
  wait_for: 'Wait for a detail',
  move_campaign: 'Move to another email sequence',
  if_else: 'Yes or no check',
};

export function stepKindLabel(kind: FlowStepKind): string {
  return STEP_KIND_NAMES[kind];
}

const REASONS: Readonly<Record<AutomationReason, string>> = {
  no_sender: 'this website has no sender address yet',
  no_customer_email: 'the customer has no email address',
  missing_fill_in: 'the email needs details this lead does not have',
  already_sent: 'the email was already sent',
  compose_failed: 'the email could not be made',
  step_failed: 'a step failed',
  definition_invalid: 'this automation can no longer be read',
  stage_unavailable: 'uses a status that does not fit this lead type',
  template_unavailable: 'uses an email that no longer exists',
  property_unavailable: 'uses a lead detail it may not use',
  plan_unavailable: 'uses a plan this website does not have',
  member_unavailable: 'uses a teammate who is no longer on this website',
  connection_unavailable: 'sends to an app that is no longer connected',
  lead_type_unavailable: 'uses a lead type that no longer exists',
  invalid_variable: 'has a word in {brackets} the CRM does not know',
  chain_too_deep: 'too many automations ran one after another',
  loop_prevented: 'it would have run again in the same chain',
  already_assigned: 'the lead already has an owner',
  activator_not_allowed: 'the person who made it live may no longer change leads',
  illegal_stage_move: 'that status change is not allowed',
  dispatch_details_required: 'the move needs the dispatch details',
  activation_details_required: 'the move needs the activation details',
  documents_incomplete: 'the required documents are not approved',
  invalid_field: 'a value does not fit its field',
  no_staff_sender: 'staff email is not set up',
  member_has_no_address: 'a teammate has no email address on file',
  lead_archived: 'the lead was archived',
  flow_switched_off: 'the automation was turned off',
  resume_failed: 'it could not carry on after the wait',
  run_limit_reached: 'it already ran several times for this lead today',
  activator_unavailable: 'the person who made it live has left this website; make it live again',
  work_overdue: 'it is running late',
  customer_replied: 'the customer replied',
  status_changed: 'the lead’s status changed',
  goal_reached: 'the lead reached the goal',
  unsubscribed: 'the customer no longer wants these emails',
  address_blocked: 'the customer’s address does not accept email',
  removed_by_staff: 'someone took the lead out',
  switched_campaign: 'the lead moved to another email sequence',
  in_other_campaign: 'the lead is already in another email sequence',
  already_in_campaign: 'the lead was in this email sequence before',
  campaign_unavailable: 'uses an email sequence that is not on this website',
  no_unsubscribe_link: 'the CRM could not add an unsubscribe link',
  date_passed: 'the date had already passed',
  date_missing: 'the date is not filled in',
};

/** Why a run or a step stopped: "uses a status that does not fit this lead type (paid)". */
export function reasonText(reason: AutomationReason, detail: string | null): string {
  const words = REASONS[reason];
  return detail === null || detail === '' ? words : `${words} (${detail})`;
}

/** A flow issue in the same words (its `ref` as the detail). */
export function issueText(issue: FlowIssue): string {
  if (issue.code === 'definition_invalid' && issue.path !== 'definition') {
    return 'Something here is not filled in yet.';
  }
  const reason = automationReasonSchema.parse(issue.code);
  return reasonText(reason, issue.code === 'definition_invalid' ? null : issue.ref);
}

const RESUME_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'America/Toronto',
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "3 Nov 14:00" in Toronto. */
export function resumeLabel(iso: string): string {
  return RESUME_FORMAT.format(new Date(iso)).replace(',', '');
}

const SENDING_STEPS: ReadonlySet<FlowStepKind> = new Set([
  'send_email',
  'write_email',
  'notify_staff',
  'send_data',
]);

/**
 * A run's status in words: "Completed", "Nothing was sent: …", "Waiting until
 * 3 Nov 14:00", "Skipped: …".
 */
export function runStatusText(run: FlowRun): string {
  const why = run.reason === null ? '' : `: ${reasonText(run.reason, run.detail)}`;
  switch (run.status) {
    case 'completed': {
      const missed = runDidNothing(run);
      if (!missed) return 'Completed';
      const what = SENDING_STEPS.has(missed.stepKind) ? 'Nothing was sent' : 'Nothing was done';
      if (missed.reason === null) return what;
      // Other details are ids, which only the step's own line shows.
      const detail = missed.reason === 'missing_fill_in' ? missed.detail : null;
      return `${what}: ${reasonText(missed.reason, detail)}`;
    }
    case 'waiting':
      return run.resumeAt === null ? 'Waiting' : `Waiting until ${resumeLabel(run.resumeAt)}`;
    case 'skipped':
      return `Skipped${why}`;
    case 'failed':
      return `Failed${why}`;
    case 'cancelled':
      return `Cancelled${why}`;
  }
}

/** One step's outcome in a run, in plain words. */
export function stepOutcomeText(step: FlowStepRun): string {
  const why = step.reason === null ? '' : `: ${reasonText(step.reason, step.detail)}`;
  switch (step.outcome) {
    case 'done':
      if (step.stepKind === 'if_else' && step.branch) {
        return step.branch === 'yes' ? 'The answer was yes' : 'The answer was no';
      }
      return 'Done';
    case 'waiting':
      return 'Waiting';
    case 'skipped':
      return `Skipped${why}`;
    case 'failed':
      return `Failed${why}`;
    case 'cancelled':
      return `Cancelled${why}`;
  }
}

/** The list's status chip: a problem, else not finished, else changes not live yet, else none. */
export function flowStatusChip(
  flow: FlowSummary,
): { label: string; tone: 'warning' | 'neutral' } | null {
  if (flow.needsAttention) {
    return { label: `Needs attention: ${issueText(flow.needsAttention)}`, tone: 'warning' };
  }
  if (flow.activeVersion === null) return { label: 'Not finished', tone: 'neutral' };
  if (flow.hasDraft) return { label: 'Changes not live yet', tone: 'neutral' };
  return null;
}

/** Short names for the ready-made automations, whose stored names are whole sentences. */
const BUILT_IN_TITLES: Readonly<Record<BuiltInAutomationKey, string>> = {
  order_received: 'Order received email',
  sim_order_information_needed: 'Information needed email',
  sim_order_dispatched: 'Order dispatched email',
  sim_order_activated: 'SIM activated email',
  sim_order_cancelled: 'Order cancelled email',
  mobility_activated: 'Mobility activated email',
};

/** What the screens call an automation: its own name, or a ready-made one's short title until it is renamed. */
export function flowTitle(flow: { key: string; name: string }): string {
  return isBuiltInAutomationKey(flow.key) && flow.name === builtInFlowName(flow.key)
    ? BUILT_IN_TITLES[flow.key]
    : flow.name;
}

/** What it does in one line: the first step, then how many follow. */
export function describeSteps(
  steps: readonly (FlowStep | FlowDraftStep)[],
  names: FlowNames,
): string {
  const [first, ...rest] = steps;
  if (!first) return 'Nothing yet';
  const text = describeStep(first, names);
  if (rest.length === 0) return text;
  return `${text}, then ${rest.length} more step${rest.length === 1 ? '' : 's'}`;
}

/** The names of every email a customer can get from it, those behind a check included. */
export function customerEmails(
  steps: readonly (FlowStep | FlowDraftStep)[],
  names: FlowNames,
): string[] {
  const found = steps.flatMap((step) =>
    step.kind === 'write_email'
      ? step.subject
        ? [step.subject]
        : []
      : step.kind === 'send_email'
        ? step.template
          ? [names.template(step.template)]
          : []
        : step.kind === 'if_else'
          ? customerEmails([...step.then, ...step.else], names)
          : [],
  );
  return [...new Set(found)];
}

/** Two or more automations that are on email the customer at the same moment. */
export function overlapText(warning: FlowOverlapWarning, names: FlowNames): string {
  const { event } = warning;
  const when = describeTrigger(
    event.kind === 'lead_submitted'
      ? { kind: 'lead_submitted', leadTypes: [event.leadType], when: null }
      : { kind: 'stage_entered', leadType: event.leadType, stage: event.stage, when: null },
    names,
  );
  return `${when}, more than one automation emails the customer: ${joined(
    warning.flows.map(flowTitle),
    'and',
  )}. Turn one off if they should get a single email.`;
}

/** Sample outcomes describe simulation, never claim real lead changes or delivery. */
export function testStepOutcomeText(step: FlowStepRun): string {
  if (step.outcome !== 'done') return stepOutcomeText(step);
  if (step.stepKind === 'if_else')
    return step.branch === null ? 'Checked' : `The answer was ${step.branch}`;
  if (step.stepKind === 'send_email' || step.stepKind === 'write_email')
    return step.detail === 'Simulated; no email queued'
      ? 'Would be sent'
      : 'Test email on its way to you';
  return step.stepKind === 'wait' || step.stepKind === 'wait_until' || step.stepKind === 'wait_for'
    ? 'Would wait'
    : 'Would happen';
}

/** When a campaign ends by itself for a lead, in one sentence. */
export function campaignRulesText(
  rules: CampaignRules,
  names: FlowNames,
  leadType: string | undefined,
): string {
  const ends = [
    ...(rules.stopOnReply ? ['the customer replies'] : []),
    'they unsubscribe',
    ...(rules.stopOnStatusChange ? ['the status changes'] : []),
    ...(rules.goalStages.length > 0 && !rules.stopOnStatusChange
      ? [
          `the lead is ${joined(
            rules.goalStages.map((stage) => names.stage(leadType ?? '', stage)),
            'or',
          )}`,
        ]
      : []),
  ];
  return `Email sequence: stops when ${joined(ends, 'or')}`;
}
