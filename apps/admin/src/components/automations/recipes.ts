import type { FlowCatalogResponse, FlowDraft, FlowDraftStep } from '@gt-sales/contracts';
import {
  ArrowRightLeftIcon,
  BellIcon,
  CalendarClockIcon,
  HourglassIcon,
  ListTodoIcon,
  MailIcon,
  PhoneIcon,
  SendIcon,
  UserPlusIcon,
  type LucideIcon,
} from 'lucide-react';

import { createBlankDraftStep, generateStepId } from './draft-mutations';
import { catalogLeadTypes, usedLeadTypes } from './lead-type-choices';

/**
 * Ready-made starting points. Each makes a draft with everything filled in
 * except the choice only the person can make (who, which status, which email),
 * and a name that says what it does.
 */
export interface Recipe {
  readonly id: string;
  readonly icon: LucideIcon;
  readonly title: string;
  readonly hint: string;
  /** Whether the idea makes sense on this website; absent, it always does. */
  fits?(catalog: FlowCatalogResponse | undefined): boolean;
  build(catalog: FlowCatalogResponse | undefined): FlowDraft;
}

/** Applications and messages are not sales leads: an idea names them only when a site gets nothing else. */
const NOT_SALES: readonly string[] = ['partner_application', 'contact_message'];

/** The lead types an idea is filled in with: the ones this website gets, else none (the person chooses). */
function salesTypes(catalog: FlowCatalogResponse | undefined): string[] {
  const used = usedLeadTypes(catalog) ?? [];
  const sales = used.filter((type) => !NOT_SALES.includes(type));
  return [...(sales.length > 0 ? sales : used)];
}

const QUALIFIED = 'qualified';

/** The lead types that go through "Qualified": the ones this website gets, else (none yet) any. */
function qualifyingTypes(catalog: FlowCatalogResponse | undefined): string[] {
  const used = usedLeadTypes(catalog);
  return catalogLeadTypes(catalog)
    .filter((type) => !used || used.includes(type.key))
    .filter((type) => type.stages.some((stage) => stage.key === QUALIFIED))
    .map((type) => type.key);
}

/**
 * The statuses a lead has before "Qualified". They are named one by one
 * instead of "is not Qualified", which would also mail leads won, installed
 * or lost.
 */
function statusesBeforeQualified(catalog: FlowCatalogResponse | undefined): string[] {
  const types = qualifyingTypes(catalog);
  const before = catalogLeadTypes(catalog)
    .filter((type) => types.includes(type.key))
    .flatMap((type) =>
      type.stages.slice(
        0,
        type.stages.findIndex((stage) => stage.key === QUALIFIED),
      ),
    );
  return [...new Set(before.map((stage) => stage.key))];
}

const blank = (kind: FlowDraftStep['kind']) => createBlankDraftStep(kind, generateStepId());

const task = (title: string, dueInDays: number): FlowDraftStep => ({
  id: generateStepId(),
  kind: 'create_task',
  title,
  dueInDays,
  assignee: { kind: 'lead_assignee' },
});

const draft = (trigger: FlowDraft['trigger'], ...steps: FlowDraftStep[]): FlowDraft => ({
  schemaVersion: 1,
  trigger,
  steps,
});

export const RECIPES: readonly Recipe[] = [
  {
    id: 'notify-new',
    icon: BellIcon,
    title: 'Email the team about new leads',
    hint: 'So nobody misses a new order.',
    build: (catalog) =>
      draft(
        { kind: 'lead_submitted', leadTypes: salesTypes(catalog), when: null },
        // Nobody owns a new lead yet, so the person picks who hears of it.
        { id: generateStepId(), kind: 'notify_staff', toAssignee: false, actorIds: [], note: '' },
      ),
  },
  {
    id: 'assign-new',
    icon: UserPlusIcon,
    title: 'Give new leads to a teammate',
    hint: 'Every new lead gets an owner right away.',
    build: (catalog) =>
      draft(
        { kind: 'lead_submitted', leadTypes: salesTypes(catalog), when: null },
        blank('assign_lead'),
      ),
  },
  {
    id: 'task-new',
    icon: PhoneIcon,
    title: 'Create a call task for new leads',
    hint: 'A to-do for each new lead, due the next day.',
    build: (catalog) =>
      draft(
        { kind: 'lead_submitted', leadTypes: salesTypes(catalog), when: null },
        task('Call {first name}', 1),
      ),
  },
  {
    id: 'send-new',
    icon: SendIcon,
    title: 'Send new leads to Claude or another app',
    hint: 'So your own tools can work with them.',
    // Null: this CRM cannot keep an app's key yet. Absent: an older backend.
    fits: (catalog) => Array.isArray(catalog?.connections),
    build: (catalog) =>
      draft(
        { kind: 'lead_submitted', leadTypes: salesTypes(catalog), when: null },
        blank('send_data'),
      ),
  },
  {
    id: 'email-status',
    icon: ArrowRightLeftIcon,
    title: 'Email the customer when a status changes',
    hint: 'For example, when an order is on hold.',
    build: (catalog) =>
      draft(
        {
          kind: 'stage_entered',
          leadType: salesTypes(catalog)[0] ?? null,
          fromStage: 'any',
          stage: null,
          when: null,
        },
        blank('send_email'),
      ),
  },
  {
    id: 'email-not-qualified',
    icon: MailIcon,
    title: 'Email leads that aren’t qualified yet',
    hint: '2 days after they come in. You write the email.',
    fits: (catalog) => statusesBeforeQualified(catalog).length > 0,
    build: (catalog) =>
      draft(
        {
          kind: 'after_submitted',
          leadTypes: qualifyingTypes(catalog),
          after: { amount: 2, unit: 'days' },
          when: {
            match: 'all',
            items: [{ kind: 'stage', op: 'in', stages: statusesBeforeQualified(catalog) }],
          },
        },
        blank('send_email'),
      ),
  },
  {
    id: 'stuck',
    icon: HourglassIcon,
    title: 'Remind the owner when a lead is stuck',
    hint: 'After 2 days in the same status.',
    build: (catalog) =>
      draft(
        {
          kind: 'time_in_stage',
          leadType: salesTypes(catalog)[0] ?? null,
          stage: null,
          after: { amount: 2, unit: 'days' },
          when: null,
        },
        blank('notify_staff'),
      ),
  },
  {
    id: 'follow-up',
    icon: CalendarClockIcon,
    title: 'Follow up after a few days',
    hint: 'A task 3 days after a lead comes in.',
    build: (catalog) =>
      draft(
        {
          kind: 'after_submitted',
          leadTypes: salesTypes(catalog),
          after: { amount: 3, unit: 'days' },
          when: null,
        },
        task('Follow up with {first name}', 0),
      ),
  },
  {
    id: 'overdue',
    icon: ListTodoIcon,
    title: 'Remind the owner about overdue tasks',
    hint: 'One day after the due date.',
    build: () =>
      draft(
        { kind: 'task_overdue', leadTypes: [], after: { amount: 1, unit: 'days' }, when: null },
        blank('notify_staff'),
      ),
  },
];
