import { z } from 'zod';

import { BUILT_IN_AUTOMATIONS } from './automations';
import { SEND_DATA_MAX_FIELDS, SEND_DATA_NOTE_MAX } from './automation-connections';
import {
  AUTOMATION_MAX_FLOWS,
  automationKeySchema,
  type BuiltInAutomationKey,
} from './automation-keys';
import {
  NON_LEAD_TEMPLATES,
  PROPERTY_FILL_IN_PREFIX,
  emailBodySchema,
  emailSubjectSchema,
  emailTemplateKeySchema,
  normalizeFillInName,
  type EmailTemplateKey,
} from './customer-email';
import {
  allowedStageMoves,
  leadTypeEntry,
  isLeadStage,
  leadStageLabel,
  leadTypeCatalog,
  leadTypeLabel,
  submittedLeadStage,
} from './lead-types';
import { LEAD_TAGS_MAX, hasLeadTag, leadTagSchema } from './lead-tags';
import { leadTypeSchema, type LeadType } from './leads';
import { isOrderLeadType, propertyKeySchema, type PropertyCatalog } from './properties';
import { leadPropertyFilterSchema, leadStageSchema } from './workspace-leads';

export { AUTOMATION_MAX_FLOWS } from './automation-keys';

/**
 * Automation flows (phase 8 spec §3): a trigger and an ordered list of steps,
 * with if/else branches and waits. A flow has a draft (`flowDraftSchema`, what
 * the editor may save while it is being built) and an active version
 * (`flowDefinitionSchema`, what may be activated and run). Both check the same
 * structure; a site's own facts (its templates, members, plans and properties)
 * are checked separately by `checkFlowAgainstSite`, so a flow that names
 * something a site later removes still parses and is skipped with the key at
 * fault (ruling R6). Pure: no database, no environment.
 */

// ---------------------------------------------------------------------------
// Value lists

export const FLOW_TRIGGER_KINDS = [
  'lead_submitted',
  'stage_entered',
  'time_in_stage',
  'task_overdue',
  'after_submitted',
  // The four below came with campaigns (docs/ARCHITECTURE.md §6.8).
  'campaign_picked',
  'property_changed',
  'date_near',
  'customer_replied',
  'tag_added',
] as const;
export const flowTriggerKindSchema = z.enum(FLOW_TRIGGER_KINDS);
export type FlowTriggerKind = z.infer<typeof flowTriggerKindSchema>;

export const FLOW_STEP_KINDS = [
  'send_email',
  'create_task',
  'assign_lead',
  'update_lead',
  'notify_staff',
  'send_data',
  'if_else',
  'wait',
  'write_email',
  'wait_until',
  'wait_for',
  'move_campaign',
] as const;
export const flowStepKindSchema = z.enum(FLOW_STEP_KINDS);
export type FlowStepKind = z.infer<typeof flowStepKindSchema>;

export const AUTOMATION_RUN_STATUSES = [
  'waiting',
  'completed',
  'skipped',
  'failed',
  'cancelled',
] as const;
export const automationRunStatusSchema = z.enum(AUTOMATION_RUN_STATUSES);
export type AutomationRunStatus = z.infer<typeof automationRunStatusSchema>;

export const AUTOMATION_STEP_OUTCOMES = [
  'done',
  'skipped',
  'failed',
  'waiting',
  'cancelled',
] as const;
export const automationStepOutcomeSchema = z.enum(AUTOMATION_STEP_OUTCOMES);
export type AutomationStepOutcome = z.infer<typeof automationStepOutcomeSchema>;

export const AUTOMATION_VERSION_STATUSES = ['draft', 'active', 'retired', 'discarded'] as const;
export const automationVersionStatusSchema = z.enum(AUTOMATION_VERSION_STATUSES);

export const AUTOMATION_WAIT_STATUSES = ['pending', 'resumed', 'cancelled'] as const;
export const automationWaitStatusSchema = z.enum(AUTOMATION_WAIT_STATUSES);
export type AutomationWaitStatus = z.infer<typeof automationWaitStatusSchema>;

export const AUTOMATION_TIMER_STATUSES = ['pending', 'fired', 'void'] as const;
export const automationTimerStatusSchema = z.enum(AUTOMATION_TIMER_STATUSES);
export type AutomationTimerStatus = z.infer<typeof automationTimerStatusSchema>;

/** The time-based triggers, each of which waits as a row of `app.automation_timers`. */
export const AUTOMATION_TIMER_KINDS = [
  'time_in_stage',
  'task_overdue',
  'after_submitted',
  'date_near',
] as const;
export const automationTimerKindSchema = z.enum(AUTOMATION_TIMER_KINDS);
export type AutomationTimerKind = z.infer<typeof automationTimerKindSchema>;

/**
 * Why a run or a step did not do its work. The database stores only the
 * shape (`AUTOMATION_REASON_SHAPE`), so a new reason needs no migration; a
 * test ties every value here to that shape.
 */
export const AUTOMATION_REASONS = [
  'no_sender',
  'no_customer_email',
  'missing_fill_in',
  'already_sent',
  'compose_failed',
  'step_failed',
  'definition_invalid',
  'stage_unavailable',
  'template_unavailable',
  'property_unavailable',
  'plan_unavailable',
  'member_unavailable',
  'lead_type_unavailable',
  'invalid_variable',
  'chain_too_deep',
  'loop_prevented',
  'already_assigned',
  'activator_not_allowed',
  'illegal_stage_move',
  'dispatch_details_required',
  'activation_details_required',
  'documents_incomplete',
  'invalid_field',
  'no_staff_sender',
  'member_has_no_address',
  'lead_archived',
  'flow_switched_off',
  'resume_failed',
  // A flow that keeps re-firing itself on one lead (a timer or another flow's
  // move set it off) stops at `AUTOMATION_MAX_AUTOMATED_RUNS_PER_DAY`.
  'run_limit_reached',
  // The member who activated the version is no longer on the site: the flow
  // still runs (as the scheduler), but its lead-changing steps cannot.
  'activator_unavailable',
  // A wait or time trigger of the flow is two ticks past due: the scheduler
  // is behind or does not run this site.
  'work_overdue',
  // The app a `send_data` step names was removed from the site.
  'connection_unavailable',
  // Why a campaign ended early for a lead, or never began.
  'customer_replied',
  'status_changed',
  'goal_reached',
  'unsubscribed',
  'address_blocked',
  'removed_by_staff',
  'switched_campaign',
  'in_other_campaign',
  'already_in_campaign',
  'campaign_unavailable',
  'no_unsubscribe_link',
  // The moment a date step waits for was already gone, or the date never came.
  'date_passed',
  'date_missing',
] as const;
export const automationReasonSchema = z.enum(AUTOMATION_REASONS);
export type AutomationReason = z.infer<typeof automationReasonSchema>;

/** The shape of a stored reason (`automation_runs_reason_check`, `automation_step_runs_reason_check`). */
export const AUTOMATION_REASON_SHAPE = /^[a-z][a-z0-9_]{0,63}$/;

/** A step's id: unique in its flow; the admin makes `s_` and 8 random characters. */
export const STEP_ID_PATTERN = /^[a-z0-9_]{1,40}$/;
/** The one step of a built-in's default, whose mail keeps phase 4's dedupe key. */
export const BUILT_IN_STEP_ID = 'main';

// ---------------------------------------------------------------------------
// Limits (spec §3; checked on save and on activation)

export const AUTOMATION_MAX_STEPS = 30;
export const AUTOMATION_MAX_BRANCH_DEPTH = 3;
export const AUTOMATION_MAX_WAITS = 12;
export const AUTOMATION_MAX_CONDITIONS = 30;
export const AUTOMATION_MAX_GROUP_ITEMS = 10;
export const AUTOMATION_MAX_CHAIN_DEPTH = 3;
/**
 * Runs one flow may make for one lead in a rolling day when an automation,
 * not a person or the website, set it off (a `time_in_stage` timer, or another
 * flow's move). Two flows moving a lead back and forth stop here instead of
 * mailing the customer every hour; the run says `run_limit_reached`.
 */
export const AUTOMATION_MAX_AUTOMATED_RUNS_PER_DAY = 3;
export const AUTOMATION_RUN_PAGE = 50;
export const AUTOMATION_MAX_DEFINITION_BYTES = 65_536;
export const AUTOMATION_MAX_PATH_WAIT_DAYS = 90;
/** A wait: 1 to 720 hours or 1 to 60 days. A trigger's delay: 1 to 720 hours or 1 to 90 days. */
export const AUTOMATION_MAX_HOURS = 720;
export const AUTOMATION_MAX_WAIT_DAYS = 60;
export const AUTOMATION_MAX_TRIGGER_DAYS = 90;
/** How far from its date a date step or trigger may sit, either side. */
export const AUTOMATION_MAX_DATE_OFFSET_DAYS = 60;
/** How long a run waits for a date or a detail nobody has filled in. */
export const AUTOMATION_MAX_DETAIL_WAIT_DAYS = 90;
/**
 * How late the moment of a date step may be and still count: a delivery date
 * typed in at noon still gets that morning's mail, yesterday's does not.
 */
export const AUTOMATION_DATE_GRACE_MS = 12 * 3_600_000;
export const CAMPAIGN_MAX_GOAL_STAGES = 10;
const MAX_WAIT_DETAILS = 5;
const MAX_CONDITION_VALUES = 20;
const MAX_TRIGGER_TYPES = 5;
const MAX_NOTIFY_MEMBERS = 10;
/** The addresses outside the team one notification may go to. */
export const MAX_NOTIFY_EMAILS = 5;

// ---------------------------------------------------------------------------
// Shapes

export const durationSchema = z
  .object({ amount: z.int().min(1).max(AUTOMATION_MAX_HOURS), unit: z.enum(['hours', 'days']) })
  .strict();
export type Duration = z.infer<typeof durationSchema>;

const matchSchema = z.enum(['all', 'any']);

export const conditionSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('lead_type'),
      in: z.array(leadTypeSchema).min(1).max(MAX_CONDITION_VALUES),
    })
    .strict(),
  z
    .object({
      kind: z.literal('stage'),
      op: z.enum(['in', 'not_in']),
      stages: z.array(leadStageSchema).min(1).max(MAX_CONDITION_VALUES),
    })
    .strict(),
  z
    .object({
      kind: z.literal('plan'),
      op: z.enum(['in', 'not_in']),
      planIds: z.array(z.uuid()).min(1).max(MAX_CONDITION_VALUES),
    })
    .strict(),
  z
    .object({
      kind: z.literal('assignee'),
      op: z.enum(['none', 'any', 'is']),
      actorId: z.uuid().optional(),
    })
    .strict()
    .refine((condition) => (condition.op === 'is') === (condition.actorId !== undefined), {
      message: 'an assignee condition names a member with is, and only with is',
      path: ['actorId'],
    }),
  z.object({ kind: z.literal('property'), filter: leadPropertyFilterSchema }).strict(),
  z
    .object({
      /** `has`: the lead has at least one of these tags. `has_not`: it has none of them. */
      kind: z.literal('tag'),
      op: z.enum(['has', 'has_not']),
      /** A draft may still have none; activating needs one (`checkStructure`). */
      tags: z.array(leadTagSchema).max(LEAD_TAGS_MAX),
    })
    .strict(),
]);
export type Condition = z.infer<typeof conditionSchema>;

/** A group inside a group: groups go two levels deep, no further. */
const innerConditionGroupSchema = z
  .object({
    match: matchSchema,
    items: z.array(conditionSchema).min(1).max(AUTOMATION_MAX_GROUP_ITEMS),
  })
  .strict();

export const conditionGroupSchema = z
  .object({
    match: matchSchema,
    items: z
      .array(z.union([conditionSchema, innerConditionGroupSchema]))
      .min(1)
      .max(AUTOMATION_MAX_GROUP_ITEMS),
  })
  .strict();
export type ConditionGroup = z.infer<typeof conditionGroupSchema>;

/** A group at either level, for code that walks them. */
interface AnyConditionGroup {
  readonly match: 'all' | 'any';
  readonly items: readonly (Condition | AnyConditionGroup)[];
}

const isConditionGroup = (item: Condition | AnyConditionGroup): item is AnyConditionGroup =>
  'match' in item;

/** What is known about a lead for `conditionVerdict`: a fact left out decides nothing. */
export interface ConditionFacts {
  readonly stage?: string | undefined;
  readonly tags?: readonly string[] | undefined;
}

function itemVerdict(
  item: Condition | AnyConditionGroup,
  facts: ConditionFacts,
): boolean | undefined {
  if (isConditionGroup(item)) {
    const parts = item.items.map((inner) => itemVerdict(inner, facts));
    // The value that settles the group on its own: one "no" for all, one "yes" for any.
    const settles = item.match === 'any';
    if (parts.includes(settles)) return settles;
    return parts.includes(undefined) ? undefined : !settles;
  }
  if (item.kind === 'stage') {
    const { stage } = facts;
    if (stage === undefined) return undefined;
    return item.stages.some((entry) => entry === stage) === (item.op === 'in');
  }
  if (item.kind === 'tag') {
    const { tags } = facts;
    if (tags === undefined) return undefined;
    return item.tags.some((tag) => hasLeadTag(tags, tag)) === (item.op === 'has');
  }
  return undefined;
}

/**
 * What the statuses and tags alone say about a filter: true or false when they
 * settle it, undefined when it turns on something else (the plan, a detail).
 */
export function conditionVerdict(
  group: ConditionGroup | null,
  facts: ConditionFacts,
): boolean | undefined {
  return group === null ? true : itemVerdict(group, facts);
}

/** A filter the lead did not pass before this change, and may pass now. */
const newlyPasses = (
  group: ConditionGroup | null,
  before: ConditionFacts,
  after: ConditionFacts,
): boolean => conditionVerdict(group, before) === false && conditionVerdict(group, after) !== false;

const triggerLeadTypesSchema = (min: number) =>
  z
    .array(leadTypeSchema)
    .min(min)
    .max(MAX_TRIGGER_TYPES)
    .refine((types) => new Set(types).size === types.length, { message: 'a lead type twice' });

const whenSchema = conditionGroupSchema.nullable();

const changeValueSchema = z.union([z.string().max(200), z.number().finite(), z.boolean()]);
const dateOffsetSchema = z
  .int()
  .min(-AUTOMATION_MAX_DATE_OFFSET_DAYS)
  .max(AUTOMATION_MAX_DATE_OFFSET_DAYS);
const hourSchema = z.int().min(0).max(23);

/**
 * What makes a flow an email sequence (`campaign` in code and data): a series a
 * lead is *in*, one at a time unless a tag started it. Unsubscribing always
 * ends it; these say what else does.
 */
export const campaignRulesSchema = z
  .object({
    stopOnReply: z.boolean(),
    /** Ends when the lead leaves the status it joined in. */
    stopOnStatusChange: z.boolean(),
    /** Entering one of these ends it as a success. */
    goalStages: z.array(leadStageSchema).max(CAMPAIGN_MAX_GOAL_STAGES),
    /** Whether a lead that was in it before may join again. */
    allowAgain: z.boolean(),
  })
  .strict();
export type CampaignRules = z.infer<typeof campaignRulesSchema>;
export const DEFAULT_CAMPAIGN_RULES: CampaignRules = {
  stopOnReply: true,
  stopOnStatusChange: true,
  goalStages: [],
  allowAgain: false,
};

export const flowTriggerSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('lead_submitted'),
      leadTypes: triggerLeadTypesSchema(1),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('stage_entered'),
      // Absent for original entry triggers, including the initial submission.
      // A source (including 'any') requires a genuine transition.
      fromStage: leadStageSchema.optional(),
      leadType: leadTypeSchema,
      stage: leadStageSchema,
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('time_in_stage'),
      leadType: leadTypeSchema,
      stage: leadStageSchema,
      after: durationSchema,
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('task_overdue'),
      /** [] = every lead type. */
      leadTypes: triggerLeadTypesSchema(0),
      after: durationSchema.nullable(),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('after_submitted'),
      leadTypes: triggerLeadTypesSchema(1),
      after: durationSchema,
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      /** Staff (or Ask AI, or another flow) put the lead in; needs `campaign`. */
      kind: z.literal('campaign_picked'),
      leadTypes: triggerLeadTypesSchema(1),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('property_changed'),
      leadTypes: triggerLeadTypesSchema(1),
      key: propertyKeySchema,
      /** Null: any new value. Clearing a detail never fires. */
      value: changeValueSchema.nullable(),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('date_near'),
      leadTypes: triggerLeadTypesSchema(1),
      key: propertyKeySchema,
      /** Days from the date: -1 the day before, 0 the day itself. */
      days: dateOffsetSchema,
      hour: hourSchema,
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('customer_replied'),
      leadTypes: triggerLeadTypesSchema(1),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      /** The lead got this tag, by hand or from another flow. */
      kind: z.literal('tag_added'),
      leadTypes: triggerLeadTypesSchema(1),
      tag: leadTagSchema,
      when: whenSchema,
    })
    .strict(),
]);
export type FlowTrigger = z.infer<typeof flowTriggerSchema>;

const flowDraftTriggerSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('lead_submitted'),
      leadTypes: triggerLeadTypesSchema(0),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('stage_entered'),
      fromStage: leadStageSchema.optional(),
      leadType: leadTypeSchema.nullable(),
      stage: leadStageSchema.nullable(),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('time_in_stage'),
      leadType: leadTypeSchema.nullable(),
      stage: leadStageSchema.nullable(),
      after: durationSchema.nullable(),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('task_overdue'),
      leadTypes: triggerLeadTypesSchema(0),
      after: durationSchema.nullable(),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('after_submitted'),
      leadTypes: triggerLeadTypesSchema(0),
      after: durationSchema.nullable(),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      /** Staff (or Ask AI, or another flow) put the lead in; needs `campaign`. */
      kind: z.literal('campaign_picked'),
      leadTypes: triggerLeadTypesSchema(0),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('property_changed'),
      leadTypes: triggerLeadTypesSchema(0),
      key: propertyKeySchema.nullable(),
      /** Null: any new value. Clearing a detail never fires. */
      value: changeValueSchema.nullable(),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('date_near'),
      leadTypes: triggerLeadTypesSchema(0),
      key: propertyKeySchema.nullable(),
      /** Days from the date: -1 the day before, 0 the day itself. */
      days: dateOffsetSchema,
      hour: hourSchema,
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('customer_replied'),
      leadTypes: triggerLeadTypesSchema(0),
      when: whenSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('tag_added'),
      leadTypes: triggerLeadTypesSchema(0),
      tag: leadTagSchema.nullable(),
      when: whenSchema,
    })
    .strict(),
]);
export type FlowDraftTrigger = z.infer<typeof flowDraftTriggerSchema>;

const stepIdSchema = z.string().regex(STEP_ID_PATTERN);

const taskAssigneeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('lead_assignee') }).strict(),
  z.object({ kind: z.literal('member'), actorId: z.uuid() }).strict(),
  z.object({ kind: z.literal('none') }).strict(),
]);
export type FlowTaskAssignee = z.infer<typeof taskAssigneeSchema>;

const leadChangeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('stage'), stage: leadStageSchema }).strict(),
  z
    .object({
      kind: z.literal('property'),
      key: propertyKeySchema,
      value: z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()]),
    })
    .strict(),
  z.object({ kind: z.literal('add_tag'), tag: leadTagSchema }).strict(),
  z.object({ kind: z.literal('remove_tag'), tag: leadTagSchema }).strict(),
]);
export type FlowLeadChange = z.infer<typeof leadChangeSchema>;

const taskTitleSchema = z.string().min(1).max(200);
const dueInDaysSchema = z.int().min(0).max(365).nullable();
export const notifyEmailsSchema = z.array(z.email().max(254)).max(MAX_NOTIFY_EMAILS);
const notifyFields = {
  toAssignee: z.boolean(),
  actorIds: z.array(z.uuid()).max(MAX_NOTIFY_MEMBERS),
  note: z.string().max(300),
  // Both absent on the steps saved before they existed.
  emails: notifyEmailsSchema.optional(),
  includeDetails: z.boolean().optional(),
};

export interface NotifyStaffStep {
  id: string;
  kind: 'notify_staff';
  toAssignee: boolean;
  actorIds: string[];
  note: string;
  /** Addresses with no account here that get the mail too. */
  emails?: string[] | undefined;
  /** The mail shows what the customer submitted, not only the lead's link. */
  includeDetails?: boolean | undefined;
}

const sendDataFields = {
  // Absent: everything the customer submitted. A sensitive property is never sent.
  fields: z.array(propertyKeySchema).min(1).max(SEND_DATA_MAX_FIELDS).optional(),
  note: z.string().max(SEND_DATA_NOTE_MAX),
};

export interface SendDataStep {
  id: string;
  kind: 'send_data';
  connectionId: string;
  /** The details to send (`name`, `email`, `phone` or a property's key); absent, everything. */
  fields?: string[] | undefined;
  /** Goes along with the details: what the app, or Claude, should do with them. */
  note: string;
}

/** A mail written inside the flow, with the same fill-ins and formatting as a saved template. */
export interface WriteEmailStep {
  id: string;
  kind: 'write_email';
  subject: string;
  body: string;
}

/** Waits for a moment `days` from a date on the lead, at `hour` in the site's time zone. */
export interface WaitUntilStep {
  id: string;
  kind: 'wait_until';
  key: string;
  days: number;
  hour: number;
}

/** Waits until one of these details is filled in; the run ends after `maxDays` without any. */
export interface WaitForStep {
  id: string;
  kind: 'wait_for';
  keys: string[];
  maxDays: number;
}

export type FlowStep =
  | WriteEmailStep
  | WaitUntilStep
  | WaitForStep
  | { id: string; kind: 'move_campaign'; flowKey: string }
  | { id: string; kind: 'send_email'; template: EmailTemplateKey }
  | {
      id: string;
      kind: 'create_task';
      title: string;
      dueInDays: number | null;
      assignee: FlowTaskAssignee;
    }
  | { id: string; kind: 'assign_lead'; actorId: string; reassign: boolean }
  | { id: string; kind: 'update_lead'; change: FlowLeadChange }
  | NotifyStaffStep
  | SendDataStep
  | { id: string; kind: 'if_else'; condition: ConditionGroup; then: FlowStep[]; else: FlowStep[] }
  | { id: string; kind: 'wait'; for: Duration };

/** A step as a draft may hold it: the settings it still needs may be null. */
export type FlowDraftStep =
  | (Omit<WriteEmailStep, 'subject' | 'body'> & { subject: string | null; body: string | null })
  | (Omit<WaitUntilStep, 'key'> & { key: string | null })
  | WaitForStep
  | { id: string; kind: 'move_campaign'; flowKey: string | null }
  | { id: string; kind: 'send_email'; template: EmailTemplateKey | null }
  | {
      id: string;
      kind: 'create_task';
      title: string | null;
      dueInDays: number | null;
      assignee: FlowTaskAssignee;
    }
  | { id: string; kind: 'assign_lead'; actorId: string | null; reassign: boolean }
  | { id: string; kind: 'update_lead'; change: FlowLeadChange | null }
  | NotifyStaffStep
  | (Omit<SendDataStep, 'connectionId'> & { connectionId: string | null })
  | {
      id: string;
      kind: 'if_else';
      condition: ConditionGroup | null;
      then: FlowDraftStep[];
      else: FlowDraftStep[];
    }
  | { id: string; kind: 'wait'; for: Duration | null };

export const flowStepSchema: z.ZodType<FlowStep> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z
      .object({ id: stepIdSchema, kind: z.literal('send_email'), template: emailTemplateKeySchema })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('create_task'),
        title: taskTitleSchema,
        dueInDays: dueInDaysSchema,
        assignee: taskAssigneeSchema,
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('assign_lead'),
        actorId: z.uuid(),
        reassign: z.boolean(),
      })
      .strict(),
    z
      .object({ id: stepIdSchema, kind: z.literal('update_lead'), change: leadChangeSchema })
      .strict(),
    z.object({ id: stepIdSchema, kind: z.literal('notify_staff'), ...notifyFields }).strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('send_data'),
        connectionId: z.uuid(),
        ...sendDataFields,
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('if_else'),
        condition: conditionGroupSchema,
        then: z.array(flowStepSchema).max(AUTOMATION_MAX_STEPS),
        else: z.array(flowStepSchema).max(AUTOMATION_MAX_STEPS),
      })
      .strict(),
    z.object({ id: stepIdSchema, kind: z.literal('wait'), for: durationSchema }).strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('write_email'),
        subject: emailSubjectSchema,
        body: emailBodySchema,
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('wait_until'),
        key: propertyKeySchema,
        days: dateOffsetSchema,
        hour: hourSchema,
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('wait_for'),
        keys: z.array(propertyKeySchema).min(1).max(MAX_WAIT_DETAILS),
        maxDays: z.int().min(1).max(AUTOMATION_MAX_DETAIL_WAIT_DAYS),
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('move_campaign'),
        flowKey: automationKeySchema,
      })
      .strict(),
  ]),
);

export const flowDraftStepSchema: z.ZodType<FlowDraftStep> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('send_email'),
        template: emailTemplateKeySchema.nullable(),
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('create_task'),
        title: taskTitleSchema.nullable(),
        dueInDays: dueInDaysSchema,
        assignee: taskAssigneeSchema,
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('assign_lead'),
        actorId: z.uuid().nullable(),
        reassign: z.boolean(),
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('update_lead'),
        change: leadChangeSchema.nullable(),
      })
      .strict(),
    z.object({ id: stepIdSchema, kind: z.literal('notify_staff'), ...notifyFields }).strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('send_data'),
        connectionId: z.uuid().nullable(),
        ...sendDataFields,
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('if_else'),
        condition: conditionGroupSchema.nullable(),
        then: z.array(flowDraftStepSchema).max(AUTOMATION_MAX_STEPS),
        else: z.array(flowDraftStepSchema).max(AUTOMATION_MAX_STEPS),
      })
      .strict(),
    z
      .object({ id: stepIdSchema, kind: z.literal('wait'), for: durationSchema.nullable() })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('write_email'),
        subject: emailSubjectSchema.nullable(),
        body: emailBodySchema.nullable(),
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('wait_until'),
        key: propertyKeySchema.nullable(),
        days: dateOffsetSchema,
        hour: hourSchema,
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('wait_for'),
        keys: z.array(propertyKeySchema).min(0).max(MAX_WAIT_DETAILS),
        maxDays: z.int().min(1).max(AUTOMATION_MAX_DETAIL_WAIT_DAYS),
      })
      .strict(),
    z
      .object({
        id: stepIdSchema,
        kind: z.literal('move_campaign'),
        flowKey: automationKeySchema.nullable(),
      })
      .strict(),
  ]),
);

const flowDefinitionObjectSchema = z
  .object({
    schemaVersion: z.literal(1),
    trigger: flowTriggerSchema,
    /** Present: the flow is a campaign. Absent on every flow saved before campaigns. */
    campaign: campaignRulesSchema.optional(),
    steps: z.array(flowStepSchema).min(1).max(AUTOMATION_MAX_STEPS),
  })
  .strict();
export type FlowDefinition = z.infer<typeof flowDefinitionObjectSchema>;

const flowDraftObjectSchema = z
  .object({
    schemaVersion: z.literal(1),
    trigger: flowDraftTriggerSchema.nullable(),
    campaign: campaignRulesSchema.optional(),
    steps: z.array(flowDraftStepSchema).max(AUTOMATION_MAX_STEPS),
  })
  .strict();
export type FlowDraft = z.infer<typeof flowDraftObjectSchema>;

export type FlowOrigin = 'builtin' | 'custom';

const definitionSchemas = {
  builtin: flowDefinitionObjectSchema.superRefine((definition, ctx) =>
    checkStructure(definition, 'builtin', true, ctx),
  ),
  custom: flowDefinitionObjectSchema.superRefine((definition, ctx) =>
    checkStructure(definition, 'custom', true, ctx),
  ),
};
const draftSchemas = {
  builtin: flowDraftObjectSchema.superRefine((draft, ctx) =>
    checkStructure(draft, 'builtin', false, ctx),
  ),
  custom: flowDraftObjectSchema.superRefine((draft, ctx) =>
    checkStructure(draft, 'custom', false, ctx),
  ),
};

/** What may be activated and run, for a flow of `origin` (only a built-in may have the step `main`). */
export function flowDefinitionSchemaFor(origin: FlowOrigin) {
  return definitionSchemas[origin];
}

/** What a draft of a flow of `origin` may be while it is built (P10). */
export function flowDraftSchemaFor(origin: FlowOrigin) {
  return draftSchemas[origin];
}

/** A custom flow's definition. */
export const flowDefinitionSchema = definitionSchemas.custom;
/** A custom flow's draft; the empty draft is `{ schemaVersion: 1, trigger: null, steps: [] }`. */
export const flowDraftSchema = draftSchemas.custom;

/** The draft a new custom flow starts with. */
export const EMPTY_FLOW_DRAFT: FlowDraft = { schemaVersion: 1, trigger: null, steps: [] };

// ---------------------------------------------------------------------------
// Issues

export const FLOW_ISSUE_CODES = [
  'stage_unavailable',
  'template_unavailable',
  'property_unavailable',
  'plan_unavailable',
  'member_unavailable',
  'lead_type_unavailable',
  'invalid_variable',
  'definition_invalid',
  'activator_unavailable',
  'work_overdue',
  'connection_unavailable',
  'campaign_unavailable',
] as const;
export const flowIssueCodeSchema = z.enum(FLOW_ISSUE_CODES);
export type FlowIssueCode = z.infer<typeof flowIssueCodeSchema>;

/** One thing at fault in a flow: where (`steps.2.then.0.template`), what, and the key or id at fault, never a value. */
export const flowIssueSchema = z
  .object({ path: z.string().max(200), code: flowIssueCodeSchema, ref: z.string().max(200) })
  .strict();
export type FlowIssue = z.infer<typeof flowIssueSchema>;

// ---------------------------------------------------------------------------
// Built-ins

/** A built-in's version-1 definition: phase 4's trigger, no `when`, one step `main` sending its template. */
export function builtInFlowDefinition(key: BuiltInAutomationKey): FlowDefinition {
  const rule = BUILT_IN_AUTOMATIONS.find((entry) => entry.key === key);
  if (!rule) throw new Error(`unknown built-in automation ${key}`);
  const { trigger } = rule;
  return {
    schemaVersion: 1,
    trigger:
      trigger.kind === 'lead_submitted'
        ? { kind: 'lead_submitted', leadTypes: [...trigger.leadTypes], when: null }
        : {
            kind: 'stage_entered',
            leadType: trigger.leadType,
            stage: trigger.stage,
            when: null,
          },
    steps: [{ id: BUILT_IN_STEP_ID, kind: 'send_email', template: rule.action.template }],
  };
}

/** A built-in's default name: its label. */
export function builtInFlowName(key: BuiltInAutomationKey): string {
  const rule = BUILT_IN_AUTOMATIONS.find((entry) => entry.key === key);
  if (!rule) throw new Error(`unknown built-in automation ${key}`);
  return rule.label;
}

// ---------------------------------------------------------------------------
// Walking and matching

type WalkableStep = FlowStep | FlowDraftStep;

function walkSequence<S extends WalkableStep>(
  steps: readonly S[],
  prefix: string,
  depth: number,
  visit: (step: S, path: string, depth: number) => void,
  children: (step: S) => { then: readonly S[]; else: readonly S[] } | undefined,
): void {
  steps.forEach((step, index) => {
    const path = `${prefix}.${index}`;
    visit(step, path, depth);
    const branches = children(step);
    if (branches) {
      walkSequence(branches.then, `${path}.then`, depth + 1, visit, children);
      walkSequence(branches.else, `${path}.else`, depth + 1, visit, children);
    }
  });
}

/**
 * Visits every step in pre-order (`then` before `else`) with its path
 * (`steps.2.then.0`) and its depth (the if/else steps around it; 0 at the top).
 */
export function walkSteps(
  steps: readonly FlowStep[],
  visit: (step: FlowStep, path: string, depth: number) => void,
): void {
  walkSequence(steps, 'steps', 0, visit, (step) =>
    step.kind === 'if_else' ? { then: step.then, else: step.else } : undefined,
  );
}

/** `walkSteps` for a draft's steps. */
export function walkDraftSteps(
  steps: readonly FlowDraftStep[],
  visit: (step: FlowDraftStep, path: string, depth: number) => void,
): void {
  walkSequence(steps, 'steps', 0, visit, (step) =>
    step.kind === 'if_else' ? { then: step.then, else: step.else } : undefined,
  );
}

const ALL_LEAD_TYPES: readonly string[] = Object.keys(leadTypeCatalog);
const isKnownLeadType = (leadType: string) => ALL_LEAD_TYPES.includes(leadType);
const ALL_STAGES: ReadonlySet<string> = new Set(
  Object.values(leadTypeCatalog).flatMap((entry) => entry.stages.map((stage) => stage.key)),
);

/** The lead types a trigger can fire for; a `task_overdue` trigger with no type fires for every type. */
export function triggerLeadTypes(trigger: FlowTrigger): readonly LeadType[] {
  switch (trigger.kind) {
    case 'stage_entered':
    case 'time_in_stage':
      return [trigger.leadType];
    case 'task_overdue':
      return trigger.leadTypes.length === 0 ? ALL_LEAD_TYPES : trigger.leadTypes;
    case 'lead_submitted':
    case 'after_submitted':
    case 'campaign_picked':
    case 'property_changed':
    case 'date_near':
    case 'customer_replied':
    case 'tag_added':
      return trigger.leadTypes;
  }
}

/** The types a draft trigger names so far: null while it has none to check against. */
export function draftTriggerTypes(trigger: FlowDraftTrigger | null): readonly string[] | null {
  if (trigger === null) return null;
  switch (trigger.kind) {
    case 'stage_entered':
    case 'time_in_stage':
      return trigger.leadType === null ? null : [trigger.leadType];
    case 'task_overdue':
      return trigger.leadTypes.length === 0 ? ALL_LEAD_TYPES : trigger.leadTypes;
    case 'lead_submitted':
    case 'after_submitted':
    case 'campaign_picked':
    case 'property_changed':
    case 'date_near':
    case 'customer_replied':
    case 'tag_added':
      return trigger.leadTypes.length === 0 ? null : trigger.leadTypes;
  }
}

// Transitions offered by the editor and synthetic previews. Closing an
// unfinished checkout leaves it unsubmitted, so the engine will not run.
export function statusDestinations(type: string, from: string): string[] {
  const entry = leadTypeEntry(type);
  if (!entry) return [];
  const starts = entry.stages.filter((s) => from === 'any' || s.key === from);
  const targets = new Set(
    starts.flatMap((s) =>
      allowedStageMoves(type, s.key).filter(
        (to) =>
          to !== 'incomplete' &&
          !(s.key === 'incomplete' && entry.outcomes?.lost.stages.includes(to)),
      ),
    ),
  );
  return entry.stages.map((s) => s.key).filter((k) => targets.has(k));
}

/** Whether a stored detail holds something. */
export function isFilled(value: unknown): boolean {
  return (
    value !== undefined && value !== null && (typeof value !== 'string' || value.trim() !== '')
  );
}

/** Whether an event set off in a write (a submission or a stage entry) is this trigger's. */
export function triggerMatchesEvent(
  trigger: FlowTrigger,
  event: {
    kind:
      'lead_submitted' | 'stage_entered' | 'property_changed' | 'customer_replied' | 'tag_added';
    leadType: string;
    stage: string;
    previousStage?: string;
    /** For `property_changed`: the details this write set, by key, with their new values. */
    changed?: Readonly<Record<string, unknown>>;
    /** For `tag_added`: the tags this write added. */
    tags?: readonly string[];
    /**
     * The lead's tags before and after the write, for the filters of status and
     * tags that the later of the two completes. Left out of a `tag_added` event
     * whose write also changed the status: the `stage_entered` event has it.
     */
    previousTags?: readonly string[];
    leadTags?: readonly string[];
  },
): boolean {
  if (trigger.kind === 'lead_submitted') {
    return event.kind === 'lead_submitted' && trigger.leadTypes.includes(event.leadType);
  }
  if (trigger.kind === 'stage_entered') {
    if (trigger.leadType !== event.leadType) return false;
    // A lead already in the status gets a tag the filter was waiting for.
    if (event.kind === 'tag_added') {
      return (
        trigger.stage === event.stage &&
        (trigger.fromStage === undefined || trigger.fromStage === 'any') &&
        event.previousTags !== undefined &&
        newlyPasses(
          trigger.when,
          { stage: event.stage, tags: event.previousTags },
          { stage: event.stage, tags: event.leadTags },
        )
      );
    }
    if (event.kind !== 'stage_entered') return false;
    if (trigger.fromStage === undefined) return trigger.stage === event.stage;
    const from = event.previousStage;
    return (
      from !== undefined &&
      from !== event.stage &&
      (trigger.fromStage === 'any' || trigger.fromStage === from) &&
      (trigger.stage === 'any' || trigger.stage === event.stage)
    );
  }
  if (trigger.kind === 'customer_replied') {
    return event.kind === 'customer_replied' && trigger.leadTypes.includes(event.leadType);
  }
  if (trigger.kind === 'tag_added') {
    if (!trigger.leadTypes.includes(event.leadType)) return false;
    if (event.kind === 'tag_added') {
      if (hasLeadTag(event.tags ?? [], trigger.tag)) return true;
      // It has the start's tag already, and gets the last tag the filter asks for.
      return (
        event.previousTags !== undefined &&
        hasLeadTag(event.previousTags, trigger.tag) &&
        hasLeadTag(event.leadTags ?? [], trigger.tag) &&
        newlyPasses(
          trigger.when,
          { stage: event.stage, tags: event.previousTags },
          { stage: event.stage, tags: event.leadTags },
        )
      );
    }
    // A lead that already has the tag reaches the status the filter was waiting for.
    return (
      event.kind === 'stage_entered' &&
      event.previousStage !== undefined &&
      event.previousStage !== event.stage &&
      hasLeadTag(event.previousTags ?? [], trigger.tag) &&
      hasLeadTag(event.leadTags ?? [], trigger.tag) &&
      newlyPasses(
        trigger.when,
        { stage: event.previousStage, tags: event.previousTags },
        { stage: event.stage, tags: event.leadTags },
      )
    );
  }
  if (trigger.kind === 'property_changed') {
    if (event.kind !== 'property_changed' || !trigger.leadTypes.includes(event.leadType)) {
      return false;
    }
    const changed = event.changed ?? {};
    if (!Object.hasOwn(changed, trigger.key) || !isFilled(changed[trigger.key])) return false;
    return trigger.value === null || changed[trigger.key] === trigger.value;
  }
  return false;
}

/** Whether a notification has anyone to go to. */
export function hasNotifyRecipient(
  step: Pick<NotifyStaffStep, 'toAssignee' | 'actorIds' | 'emails'>,
): boolean {
  return step.toAssignee || step.actorIds.length > 0 || (step.emails ?? []).length > 0;
}

/**
 * Whether activating the steps needs `lead.manage` (R5): one changes the lead,
 * makes work for staff (assign, update, task), or sends out the customer's details.
 */
export function flowNeedsLeadManage(steps: readonly FlowStep[]): boolean {
  let found = false;
  walkSteps(steps, (step) => {
    if (
      step.kind === 'assign_lead' ||
      step.kind === 'update_lead' ||
      step.kind === 'create_task' ||
      step.kind === 'move_campaign'
    ) {
      found = true;
    }
    if (step.kind === 'notify_staff' && step.includeDetails) found = true;
    if (step.kind === 'send_data') found = true;
  });
  return found;
}

/** The zone sending hours and date steps read in until a site picks one. */
export const DEFAULT_CAMPAIGN_TIME_ZONE = 'America/Toronto';

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A duration in milliseconds; a day is 24 hours. */
export function durationMs(duration: Duration): number {
  return duration.amount * (duration.unit === 'hours' ? HOUR_MS : DAY_MS);
}

const zoneFormats = new Map<string, Intl.DateTimeFormat>();
function zoneFormat(timeZone: string): Intl.DateTimeFormat {
  let format = zoneFormats.get(timeZone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zoneFormats.set(timeZone, format);
  }
  return format;
}

/** The wall clock in `timeZone` at `at`. */
export function zonedClock(
  at: Date | number,
  timeZone: string,
): { year: number; month: number; day: number; hour: number; minute: number; second: number } {
  const parts = new Map(
    zoneFormat(timeZone)
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const field = (type: Intl.DateTimeFormatPartTypes) => Number(parts.get(type) ?? '0');
  return {
    year: field('year'),
    month: field('month'),
    day: field('day'),
    hour: field('hour'),
    minute: field('minute'),
    second: field('second'),
  };
}

/** The instant it is `hour` o'clock on a calendar day in `timeZone`; an hour a clock change skips is the next one. */
export function zonedInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  timeZone: string,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour);
  const offset = (at: number) => {
    const c = zonedClock(at, timeZone);
    return Date.UTC(c.year, c.month - 1, c.day, c.hour, c.minute, c.second) - (at - (at % 1000));
  };
  return new Date(wall - offset(wall - offset(wall)));
}

/** The moment `days` from a stored date, at `hour` in `timeZone`; null when it is not a date. */
export function dateMoment(
  value: unknown,
  input: { days: number; hour: number; timeZone: string },
): Date | null {
  if (typeof value !== 'string') return null;
  let year: number, month: number, day: number;
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (plain) {
    [year, month, day] = [Number(plain[1]), Number(plain[2]), Number(plain[3])];
  } else {
    const at = Date.parse(value);
    if (Number.isNaN(at)) return null;
    ({ year, month, day } = zonedClock(at, input.timeZone));
  }
  return zonedInstant(year, month, day + input.days, input.hour, input.timeZone);
}

const torontoParts = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Toronto',
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** How far Toronto's wall clock is ahead of UTC at `at`, in milliseconds (negative). */
function torontoOffsetMs(at: number): number {
  const parts = new Map(torontoParts.formatToParts(at).map((part) => [part.type, part.value]));
  const field = (type: Intl.DateTimeFormatPartTypes) => Number(parts.get(type) ?? '0');
  const wall = Date.UTC(
    field('year'),
    field('month') - 1,
    field('day'),
    field('hour'),
    field('minute'),
    field('second'),
  );
  return wall - (at - (at % 1000));
}

/** The instant a calendar day begins in America/Toronto. */
function torontoStartOfDay(year: number, monthIndex: number, day: number): number {
  const wall = Date.UTC(year, monthIndex, day);
  const first = wall - torontoOffsetMs(wall);
  return wall - torontoOffsetMs(first);
}

const CALENDAR_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** When a time trigger's timer is due; null for a trigger that is not time-based. `dueDay` (YYYY-MM-DD) is a task's due day, or a `date_near` trigger's date. */
export function timerDueAt(
  trigger: FlowTrigger,
  input: { eventAt: Date; dueDay?: string; timeZone?: string },
): Date | null {
  switch (trigger.kind) {
    case 'time_in_stage':
    case 'after_submitted':
      return new Date(input.eventAt.getTime() + durationMs(trigger.after));
    case 'task_overdue': {
      const match = CALENDAR_DAY.exec(input.dueDay ?? '');
      if (!match) return null;
      const start = torontoStartOfDay(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + 1);
      return new Date(start + (trigger.after ? durationMs(trigger.after) : 0));
    }
    case 'date_near':
      return dateMoment(input.dueDay, {
        days: trigger.days,
        hour: trigger.hour,
        timeZone: input.timeZone ?? DEFAULT_CAMPAIGN_TIME_ZONE,
      });
    case 'lead_submitted':
    case 'stage_entered':
    case 'campaign_picked':
    case 'property_changed':
    case 'customer_replied':
    case 'tag_added':
      return null;
  }
}

// ---------------------------------------------------------------------------
// Variables

/** What a task title may write in braces, besides `{prop:<key>}`. */
export const FLOW_TASK_VARIABLES = [
  'first name',
  'last name',
  'plan',
  'price',
  'SIM number',
  'courier',
  'tracking number',
  'order number',
] as const;

/** The allowed list entry that lets any `{prop:<key>}` through. */
export const ANY_PROPERTY_VARIABLE = 'prop:*';
const PROPERTY_VARIABLE = /^prop:\s*(.*)$/i;
const BRACED = /\{([^{}\n]*)\}/g;
const canonicalName = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The names written in braces in `text`, normalized (`{ First  Name }` is
 * `first name`, a property `prop:<key>`), each once in the order written; or
 * the first one `allowed` does not take, as typed. `prop:*` in `allowed` lets
 * any well-formed property key through. A `{` with no `}` on its line is text.
 */
export function parseTextVariables(
  text: string,
  allowed: readonly string[],
): { ok: true; names: string[] } | { ok: false; name: string } {
  const byCanonical = new Map(
    allowed
      .filter((name) => name !== ANY_PROPERTY_VARIABLE)
      .map((name) => [canonicalName(name), name]),
  );
  const anyProperty = allowed.includes(ANY_PROPERTY_VARIABLE);
  const names: string[] = [];
  for (const match of text.matchAll(BRACED)) {
    const typed = (match[1] ?? '').trim();
    const property = PROPERTY_VARIABLE.exec(typed);
    let name: string | undefined;
    if (property) {
      const key = (property[1] ?? '').trim();
      if (anyProperty && propertyKeySchema.safeParse(key).success) name = `prop:${key}`;
    } else {
      name = byCanonical.get(canonicalName(typed));
    }
    if (name === undefined) return { ok: false, name: typed };
    if (!names.includes(name)) names.push(name);
  }
  return { ok: true, names };
}

const TASK_TITLE_VARIABLES: readonly string[] = [...FLOW_TASK_VARIABLES, ANY_PROPERTY_VARIABLE];

/** The property keys a task title's `{prop:…}` names; [] when it does not parse. */
function titlePropertyKeys(title: string): string[] {
  const parsed = parseTextVariables(title, TASK_TITLE_VARIABLES);
  if (!parsed.ok) return [];
  return parsed.names.filter((name) => name.startsWith('prop:')).map((name) => name.slice(5));
}

/** The property keys a written mail names, or the first name in braces that is no fill-in. */
export function writtenEmailFillIns(
  text: string,
): { ok: true; propertyKeys: string[] } | { ok: false; name: string } {
  const keys = new Set<string>();
  for (const match of text.matchAll(BRACED)) {
    const typed = (match[1] ?? '').trim();
    const property = PROPERTY_VARIABLE.exec(typed);
    if (property) {
      const key = (property[1] ?? '').trim();
      if (!propertyKeySchema.safeParse(key).success) return { ok: false, name: typed };
      keys.add(key);
      continue;
    }
    const name = normalizeFillInName(typed);
    // The tracking code and an applicant's job never belong in a lead's mail.
    if (name === undefined || name === 'code' || name === 'job title') {
      return { ok: false, name: typed };
    }
  }
  return { ok: true, propertyKeys: [...keys] };
}

/** `{prop:<key>}` as a written mail spells it. */
export const propertyFillIn = (key: string): string => `{${PROPERTY_FILL_IN_PREFIX}${key}}`;

// ---------------------------------------------------------------------------
// Size

/** A value as Postgres writes a `jsonb` as text (`", "` and `": "` between items), so its length is `octet_length(definition::text)`'s. */
function jsonbText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(jsonbText).join(', ')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => `${JSON.stringify(key)}: ${jsonbText(entry)}`);
    return `{${entries.join(', ')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** The definition's size as the database's CHECK measures it, in bytes. */
export function flowDefinitionBytes(value: unknown): number {
  return new TextEncoder().encode(jsonbText(value)).length;
}

// ---------------------------------------------------------------------------
// Structure (both schemas)

type IssueSink = {
  addIssue(issue: { code: 'custom'; message: string; path: (string | number)[] }): void;
};

/**
 * A stage a type the trigger names does not list while some other type does:
 * a slip of the type, refused as structure. A stage no type lists (removed
 * from the catalogue since) is a site issue instead, so a stored flow that
 * names it still parses and is skipped with the key (R6).
 */
function isStageOfAnotherType(
  stage: string,
  types: readonly string[],
  need: 'some' | 'every',
): boolean {
  const known = types.filter(isKnownLeadType);
  if (known.length === 0 || !ALL_STAGES.has(stage)) return false;
  return need === 'some'
    ? !known.some((leadType) => isLeadStage(leadType, stage))
    : !known.every((leadType) => isLeadStage(leadType, stage));
}

function isWithin(duration: Duration, maxDays: number): boolean {
  return duration.unit === 'hours'
    ? duration.amount <= AUTOMATION_MAX_HOURS
    : duration.amount <= maxDays;
}

/** The longest sum of waits on any path through `steps`, in milliseconds. */
function longestWaitMs(steps: readonly FlowDraftStep[]): number {
  let total = 0;
  for (const step of steps) {
    if (step.kind === 'wait' && step.for) total += durationMs(step.for);
    if (step.kind === 'if_else')
      total += Math.max(longestWaitMs(step.then), longestWaitMs(step.else));
  }
  return total;
}

function checkStructure(
  flow: FlowDraft,
  origin: FlowOrigin,
  activatable: boolean,
  ctx: IssueSink,
): void {
  const issue = (message: string, path: (string | number)[]) =>
    ctx.addIssue({ code: 'custom', message, path });
  const { trigger } = flow;
  const types = draftTriggerTypes(trigger);
  let conditions = 0;

  const visitGroup = (group: AnyConditionGroup, path: (string | number)[]) => {
    group.items.forEach((item, index) => {
      const at = [...path, 'items', index];
      if (isConditionGroup(item)) {
        visitGroup(item, at);
        return;
      }
      conditions += 1;
      if (item.kind === 'stage' && types) {
        for (const stage of item.stages) {
          if (isStageOfAnotherType(stage, types, 'some')) issue('stage_unavailable', at);
        }
      }
      if (item.kind === 'plan' && types && !types.every(isOrderLeadType)) {
        issue('plan_unavailable', at);
      }
      if (item.kind === 'tag' && activatable && item.tags.length === 0) {
        issue('a tag filter needs a tag', at);
      }
    });
  };

  if (trigger) {
    if (trigger.kind === 'stage_entered' || trigger.kind === 'time_in_stage') {
      if (
        trigger.kind === 'stage_entered' &&
        trigger.fromStage !== undefined &&
        trigger.leadType !== null &&
        isKnownLeadType(trigger.leadType)
      ) {
        const destinations = statusDestinations(trigger.leadType, trigger.fromStage);
        if (!destinations.length) issue('stage_unavailable', ['trigger', 'fromStage']);
        else if (
          trigger.stage !== null &&
          trigger.stage !== 'any' &&
          !destinations.includes(trigger.stage)
        )
          issue('stage_unavailable', ['trigger', 'stage']);
      }
      if (trigger.stage !== null && trigger.leadType !== null) {
        if (
          trigger.stage === 'incomplete' ||
          isStageOfAnotherType(trigger.stage, [trigger.leadType], 'every')
        ) {
          issue('stage_unavailable', ['trigger', 'stage']);
        }
      }
    }
    if (
      (trigger.kind === 'time_in_stage' ||
        trigger.kind === 'task_overdue' ||
        trigger.kind === 'after_submitted') &&
      trigger.after &&
      !isWithin(trigger.after, AUTOMATION_MAX_TRIGGER_DAYS)
    ) {
      issue('a trigger waits 1 to 720 hours or 1 to 90 days', ['trigger', 'after']);
    }
    if (trigger.when) visitGroup(trigger.when, ['trigger', 'when']);
    if (activatable && trigger.kind === 'campaign_picked' && !flow.campaign) {
      issue('only a campaign can be picked for a lead', ['trigger']);
    }
  }
  if (flow.campaign && types) {
    for (const stage of flow.campaign.goalStages) {
      if (isStageOfAnotherType(stage, types, 'some')) {
        issue('stage_unavailable', ['campaign', 'goalStages']);
      }
    }
  }

  const ids = new Set<string>();
  let stepCount = 0;
  let waits = 0;
  const visitSequence = (
    steps: readonly FlowDraftStep[],
    path: (string | number)[],
    depth: number,
  ) => {
    steps.forEach((step, index) => {
      const at = [...path, index];
      stepCount += 1;
      if (ids.has(step.id)) issue('a step id twice', [...at, 'id']);
      ids.add(step.id);
      if (step.id === BUILT_IN_STEP_ID && origin !== 'builtin') {
        issue('the step id main is a built-in’s only', [...at, 'id']);
      }
      switch (step.kind) {
        case 'send_email':
          if (NON_LEAD_TEMPLATES.some((template) => template === step.template)) {
            issue('template_unavailable', [...at, 'template']);
          }
          break;
        case 'create_task':
          if (step.title !== null) {
            if (step.title.trim() === '') issue('a task needs a title', [...at, 'title']);
            if (!parseTextVariables(step.title, TASK_TITLE_VARIABLES).ok) {
              issue('invalid_variable', [...at, 'title']);
            }
          }
          break;
        case 'update_lead':
          if (step.change?.kind === 'stage' && types) {
            if (isStageOfAnotherType(step.change.stage, types, 'every')) {
              issue('stage_unavailable', [...at, 'change']);
            }
          }
          break;
        case 'notify_staff':
          if (activatable && !hasNotifyRecipient(step)) {
            issue('a notification needs at least one recipient', at);
          }
          if (
            new Set(step.emails?.map((email) => email.toLowerCase())).size !==
            (step.emails ?? []).length
          ) {
            issue('an address twice', [...at, 'emails']);
          }
          if (new Set(step.actorIds).size !== step.actorIds.length) {
            issue('a member twice', [...at, 'actorIds']);
          }
          break;
        case 'send_data':
          if (new Set(step.fields).size !== (step.fields ?? []).length) {
            issue('a detail twice', [...at, 'fields']);
          }
          break;
        case 'wait':
          waits += 1;
          if (step.for && !isWithin(step.for, AUTOMATION_MAX_WAIT_DAYS)) {
            issue('a wait is 1 to 720 hours or 1 to 60 days', [...at, 'for']);
          }
          break;
        case 'if_else':
          if (index !== steps.length - 1) issue('an if/else is the last step of its sequence', at);
          if (depth + 1 > AUTOMATION_MAX_BRANCH_DEPTH) {
            issue(`branches go ${AUTOMATION_MAX_BRANCH_DEPTH} deep at most`, at);
          }
          if (step.condition) visitGroup(step.condition, [...at, 'condition']);
          visitSequence(step.then, [...at, 'then'], depth + 1);
          visitSequence(step.else, [...at, 'else'], depth + 1);
          break;
        case 'write_email':
          for (const field of ['subject', 'body'] as const) {
            const text = step[field];
            if (text !== null && !writtenEmailFillIns(text).ok) {
              issue('invalid_variable', [...at, field]);
            }
          }
          break;
        case 'wait_until':
        case 'wait_for':
          waits += 1;
          break;
        case 'assign_lead':
        case 'move_campaign':
          break;
      }
    });
  };
  visitSequence(flow.steps, ['steps'], 0);

  if (stepCount > AUTOMATION_MAX_STEPS) {
    issue(`a flow has ${AUTOMATION_MAX_STEPS} steps at most`, ['steps']);
  }
  if (waits > AUTOMATION_MAX_WAITS)
    issue(`a flow has ${AUTOMATION_MAX_WAITS} waits at most`, ['steps']);
  if (longestWaitMs(flow.steps) > AUTOMATION_MAX_PATH_WAIT_DAYS * DAY_MS) {
    issue(`the waits on a path add up to ${AUTOMATION_MAX_PATH_WAIT_DAYS} days at most`, ['steps']);
  }
  if (conditions > AUTOMATION_MAX_CONDITIONS) {
    issue(`a flow has ${AUTOMATION_MAX_CONDITIONS} conditions at most`, []);
  }
  if (flowDefinitionBytes(flow) > AUTOMATION_MAX_DEFINITION_BYTES) {
    issue(`a flow is ${AUTOMATION_MAX_DEFINITION_BYTES} bytes at most`, []);
  }
}

// ---------------------------------------------------------------------------
// The site check

export interface FlowSiteTemplate {
  readonly archived: boolean;
  /** The `{prop:…}` keys the template's subject and body use. */
  readonly propertyKeys: readonly string[];
}

/** What a site has now, for `checkFlowAgainstSite`. */
export interface FlowSite {
  /** Every template the site can send: the nine built-ins and its own `tpl_` ones. */
  readonly templates: ReadonlyMap<string, FlowSiteTemplate>;
  /** The actor ids of its active staff members. */
  readonly memberIds: ReadonlySet<string>;
  /** Every plan of the site (inactive ones included), by id. */
  readonly plans: ReadonlyMap<string, { readonly leadType: string }>;
  readonly catalog: PropertyCatalog;
  /** The ids of the apps it can send to; absent, it has none. */
  readonly connectionIds?: ReadonlySet<string>;
  /** The keys of its campaigns that are not archived; absent, not checked. */
  readonly campaignKeys?: ReadonlySet<string>;
}

/**
 * What in `definition` the site cannot use now, in document order (the
 * trigger, then the steps in pre-order): a lead type or stage the catalogue
 * does not list, a template that is gone or archived (or one of its `{prop:…}`
 * a customer may not see for a trigger type), a property a condition, a
 * lead update or a task title may not use, a plan of another site or type,
 * a member who is not active, an app that was removed. Settings a draft has not set yet are skipped.
 * `ref` is the key or id at fault, never a value.
 */
export function checkFlowAgainstSite(
  definition: FlowDefinition | FlowDraft,
  site: FlowSite,
): FlowIssue[] {
  const issues: FlowIssue[] = [];
  const add = (path: string, code: FlowIssueCode, ref: string) => issues.push({ path, code, ref });
  const { trigger } = definition;
  const named = draftTriggerTypes(trigger);
  const types = named?.filter(isKnownLeadType) ?? null;
  const checkable = types !== null && types.length > 0 ? types : null;

  if (trigger) {
    if (trigger.kind === 'stage_entered' || trigger.kind === 'time_in_stage') {
      if (trigger.leadType !== null) {
        if (!isKnownLeadType(trigger.leadType)) {
          add('trigger.leadType', 'lead_type_unavailable', trigger.leadType);
        } else if (trigger.kind === 'stage_entered' && trigger.fromStage !== undefined) {
          const destinations = statusDestinations(trigger.leadType, trigger.fromStage);
          if (!destinations.length)
            add('trigger.fromStage', 'stage_unavailable', trigger.fromStage);
          else if (
            trigger.stage !== null &&
            trigger.stage !== 'any' &&
            !destinations.includes(trigger.stage)
          )
            add('trigger.stage', 'stage_unavailable', trigger.stage);
        } else if (trigger.stage !== null && !isLeadStage(trigger.leadType, trigger.stage)) {
          add('trigger.stage', 'stage_unavailable', trigger.stage);
        }
      }
    } else {
      trigger.leadTypes.forEach((leadType, index) => {
        if (!isKnownLeadType(leadType)) {
          add(`trigger.leadTypes.${index}`, 'lead_type_unavailable', leadType);
        }
      });
    }
  }

  const filterable = (key: string) =>
    checkable !== null &&
    checkable.some((leadType) => site.catalog.filterable(leadType).some((p) => p.key === key));
  const member = (path: string, actorId: string) => {
    if (!site.memberIds.has(actorId)) add(path, 'member_unavailable', actorId);
  };

  const visitGroup = (group: AnyConditionGroup, path: string) => {
    group.items.forEach((item, index) => {
      const at = `${path}.items.${index}`;
      if (isConditionGroup(item)) {
        visitGroup(item, at);
        return;
      }
      switch (item.kind) {
        case 'lead_type':
          for (const leadType of item.in) {
            if (!isKnownLeadType(leadType)) add(at, 'lead_type_unavailable', leadType);
          }
          break;
        case 'stage':
          if (checkable === null) break;
          for (const stage of item.stages) {
            if (!checkable.some((leadType) => isLeadStage(leadType, stage))) {
              add(at, 'stage_unavailable', stage);
            }
          }
          break;
        case 'plan':
          for (const planId of item.planIds) {
            const plan = site.plans.get(planId);
            if (!plan || (checkable !== null && !checkable.includes(plan.leadType))) {
              add(at, 'plan_unavailable', planId);
            }
          }
          break;
        case 'assignee':
          if (item.op === 'is' && item.actorId !== undefined) member(at, item.actorId);
          break;
        case 'property':
          if (checkable !== null && !filterable(item.filter.key)) {
            add(at, 'property_unavailable', item.filter.key);
          }
          break;
        case 'tag':
          // A tag is free text: nothing on the site can take it away.
          break;
      }
    });
  };
  if (trigger?.when) visitGroup(trigger.when, 'trigger.when');

  /** A detail staff can read here, on some type the trigger names; `date`, one that holds a day. */
  const detail = (path: string, key: string, date: boolean) => {
    const found =
      checkable === null
        ? site.catalog.get(key)
        : checkable
            .map((leadType) => site.catalog.forType(leadType).find((entry) => entry.key === key))
            .find((entry) => entry !== undefined);
    if (!found || found.sensitive || (date && found.kind !== 'date' && found.kind !== 'dateTime')) {
      add(path, 'property_unavailable', key);
    }
  };
  if (trigger?.kind === 'property_changed' && trigger.key !== null) {
    detail('trigger.key', trigger.key, false);
  }
  if (trigger?.kind === 'date_near' && trigger.key !== null) {
    detail('trigger.key', trigger.key, true);
  }
  definition.campaign?.goalStages.forEach((stage, index) => {
    if (checkable !== null && !checkable.some((leadType) => isLeadStage(leadType, stage))) {
      add(`campaign.goalStages.${index}`, 'stage_unavailable', stage);
    }
  });

  /** A property a customer email may show for every trigger type: visible, not sensitive, not staff-only. */
  const customerVisible = (key: string) =>
    checkable === null ||
    checkable.every((leadType) => {
      const property = site.catalog.forType(leadType).find((entry) => entry.key === key);
      return property !== undefined && !property.sensitive && !property.staffOnly;
    });
  const editable = (key: string) =>
    checkable === null ||
    checkable.every((leadType) => {
      const property = site.catalog.forType(leadType).find((entry) => entry.key === key);
      return property !== undefined && property.editable && !property.sensitive;
    });
  const titleUsable = (key: string) => {
    const property = site.catalog.get(key);
    return property !== undefined && !property.hidden && !property.sensitive;
  };

  walkDraftSteps(definition.steps, (step, path) => {
    switch (step.kind) {
      case 'send_email': {
        if (step.template === null) break;
        const template = site.templates.get(step.template);
        if (!template || template.archived) {
          add(`${path}.template`, 'template_unavailable', step.template);
          break;
        }
        for (const key of template.propertyKeys) {
          if (!customerVisible(key)) add(`${path}.template`, 'property_unavailable', key);
        }
        break;
      }
      case 'create_task':
        if (step.title !== null) {
          const parsed = parseTextVariables(step.title, TASK_TITLE_VARIABLES);
          if (!parsed.ok) {
            add(`${path}.title`, 'invalid_variable', parsed.name);
          } else {
            for (const key of titlePropertyKeys(step.title)) {
              if (!titleUsable(key)) add(`${path}.title`, 'property_unavailable', key);
            }
          }
        }
        if (step.assignee.kind === 'member') member(`${path}.assignee`, step.assignee.actorId);
        break;
      case 'assign_lead':
        if (step.actorId !== null) member(`${path}.actorId`, step.actorId);
        break;
      case 'update_lead':
        if (step.change === null || checkable === null) break;
        if (step.change.kind === 'stage') {
          const { stage } = step.change;
          if (!checkable.every((leadType) => isLeadStage(leadType, stage))) {
            add(`${path}.change`, 'stage_unavailable', stage);
          }
        } else if (step.change.kind === 'property' && !editable(step.change.key)) {
          add(`${path}.change`, 'property_unavailable', step.change.key);
        }
        break;
      case 'notify_staff':
        step.actorIds.forEach((actorId, index) => member(`${path}.actorIds.${index}`, actorId));
        break;
      case 'send_data':
        if (step.connectionId !== null && !site.connectionIds?.has(step.connectionId)) {
          add(`${path}.connectionId`, 'connection_unavailable', step.connectionId);
        }
        // A detail that is gone or may not be shown is left out when it sends.
        break;
      case 'if_else':
        if (step.condition) visitGroup(step.condition, `${path}.condition`);
        break;
      case 'write_email':
        for (const field of ['subject', 'body'] as const) {
          const text = step[field];
          if (text === null) continue;
          const named = writtenEmailFillIns(text);
          if (!named.ok) {
            add(`${path}.${field}`, 'invalid_variable', named.name.slice(0, 200));
            continue;
          }
          for (const key of named.propertyKeys) {
            if (!customerVisible(key)) add(`${path}.${field}`, 'property_unavailable', key);
          }
        }
        break;
      case 'wait_until':
        if (step.key !== null) detail(`${path}.key`, step.key, true);
        break;
      case 'wait_for':
        step.keys.forEach((key, index) => detail(`${path}.keys.${index}`, key, false));
        break;
      case 'move_campaign':
        if (step.flowKey !== null && site.campaignKeys && !site.campaignKeys.has(step.flowKey)) {
          add(`${path}.flowKey`, 'campaign_unavailable', step.flowKey);
        }
        break;
      case 'wait':
        break;
    }
  });
  return issues;
}

// ---------------------------------------------------------------------------
// Overlap warnings (O10)

export interface FlowForOverlap {
  readonly key: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly definition: FlowDefinition | null;
}

export const flowOverlapWarningSchema = z.object({
  event: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('lead_submitted'), leadType: leadTypeSchema }),
    z.object({
      kind: z.literal('stage_entered'),
      leadType: leadTypeSchema,
      stage: leadStageSchema,
    }),
  ]),
  flows: z
    .array(z.object({ key: automationKeySchema, name: z.string() }))
    .min(2)
    .max(AUTOMATION_MAX_FLOWS),
  message: z.string().max(2000),
});
export type FlowOverlapWarning = z.infer<typeof flowOverlapWarningSchema>;

/** Whether the flow mails the customer before its first wait (either branch of an if/else may run). */
function mailsBeforeWait(steps: readonly FlowStep[]): boolean {
  for (const step of steps) {
    if (step.kind === 'wait' || step.kind === 'wait_until' || step.kind === 'wait_for')
      return false;
    if (step.kind === 'send_email' || step.kind === 'write_email') return true;
    if (step.kind === 'if_else') return mailsBeforeWait(step.then) || mailsBeforeWait(step.else);
  }
  return false;
}

/** "a SIM order", "an internet": the label as it reads mid-sentence, an acronym kept. */
function typeInWords(leadType: string): string {
  const label = leadTypeLabel(leadType);
  const [first = '', ...rest] = label.split(' ');
  const word = first === first.toUpperCase() ? first : first.toLowerCase();
  const phrase = [word, ...rest].join(' ');
  return `${/^[aeiou]/i.test(phrase) ? 'an' : 'a'} ${phrase}`;
}

/**
 * One warning per event on which two or more flows that are on each mail the
 * customer before any wait: a submission of one lead type (which also counts
 * as entering the stage it stands in once submitted, R4), or a move of one
 * type into one stage. Both still send; the page says so.
 */
export function overlappingEmailFlows(flows: readonly FlowForOverlap[]): FlowOverlapWarning[] {
  type Bucket = {
    event: FlowOverlapWarning['event'];
    flows: { key: string; name: string }[];
    submissions: number;
  };
  const buckets = new Map<string, Bucket>();
  const put = (id: string, event: Bucket['event'], flow: FlowForOverlap, submission: boolean) => {
    const bucket = buckets.get(id) ?? { event, flows: [], submissions: 0 };
    buckets.set(id, bucket);
    if (bucket.flows.some((entry) => entry.key === flow.key)) return;
    bucket.flows.push({ key: flow.key, name: flow.name });
    if (submission) bucket.submissions += 1;
  };
  for (const flow of flows) {
    const { definition } = flow;
    if (!flow.enabled || !definition || !mailsBeforeWait(definition.steps)) continue;
    const { trigger } = definition;
    if (trigger.kind === 'lead_submitted') {
      for (const leadType of trigger.leadTypes) {
        put(`submitted:${leadType}`, { kind: 'lead_submitted', leadType }, flow, true);
      }
    } else if (trigger.kind === 'stage_entered') {
      const { leadType, stage } = trigger;
      const targets =
        trigger.fromStage !== undefined && stage === 'any'
          ? statusDestinations(leadType, trigger.fromStage)
          : [stage];
      for (const target of targets)
        put(
          `stage:${leadType}:${target}`,
          { kind: 'stage_entered', leadType, stage: target },
          flow,
          false,
        );
      if (trigger.fromStage === undefined && submittedLeadStage(leadType) === stage) {
        put(`submitted:${leadType}`, { kind: 'lead_submitted', leadType }, flow, false);
      }
    }
  }
  const warnings: FlowOverlapWarning[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.flows.length < 2) continue;
    // Stage flows alone on a submission are warned about on their stage's own event.
    if (bucket.event.kind === 'lead_submitted' && bucket.submissions === 0) continue;
    // Different exact origins cannot fire on the same move. Only warn about
    // potential overlaps when a source is shared or one rule accepts any.
    const origins = bucket.flows
      .map((f) => flows.find((v) => v.key === f.key)?.definition?.trigger)
      .map((t) => (t?.kind === 'stage_entered' ? t.fromStage : undefined));
    const filtered = origins.some((o) => o === undefined || o === 'any');
    if (!filtered)
      bucket.flows = bucket.flows.filter((_, i) =>
        origins.some((o, j) => i !== j && o === origins[i]),
      );
    if (bucket.flows.length < 2) continue;
    const words =
      bucket.event.kind === 'lead_submitted'
        ? `${typeInWords(bucket.event.leadType)} is submitted`
        : `${typeInWords(bucket.event.leadType)} moves to ${leadStageLabel(bucket.event.leadType, bucket.event.stage)}`;
    warnings.push({
      event: bucket.event,
      flows: bucket.flows,
      message: `${origins.some((o) => o !== undefined) ? 'Multiple flows may email customers' : `Customers get ${bucket.flows.length} emails`} when ${words}: ${bucket.flows
        .map((entry) => entry.name)
        .join(', ')}.`,
    });
  }
  return warnings;
}
