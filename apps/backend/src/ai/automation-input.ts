import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  aiAutomationProposalInputSchema,
  aiAutomationTargetSchema,
  campaignRulesSchema,
  conditionSchema,
  STEP_ID_PATTERN,
  walkDraftSteps,
  type AiAutomationProposalInput,
  type FlowDraft,
  type FlowDraftStep,
  type NotifyStaffStep,
} from '@gt-sales/contracts';

const duration = z.object({ amount: z.int().positive(), unit: z.enum(['hours', 'days']) }).strict();
const reference = z
  .string()
  .min(1)
  .max(160)
  .describe(
    'Use me for the signed-in person, a catalog member ID, or an exact staff display name. Never ask the user for an ID.',
  );
// The stored condition names a member by UUID; the model names them the way a
// person would ("Sarah", "me") and the server resolves it (AUTH-1).
const modelAssigneeCondition = z
  .object({
    kind: z.literal('assignee'),
    op: z.enum(['none', 'any', 'is']),
    actorId: reference.optional(),
  })
  .strict();
const modelCondition = z.union([modelAssigneeCondition, conditionSchema]);
const modelMatch = z.enum(['all', 'any']);
const modelInnerConditionGroup = z
  .object({ match: modelMatch, items: z.array(modelCondition).min(1).max(10) })
  .strict();
const modelConditionGroup = z
  .object({
    match: modelMatch,
    items: z
      .array(z.union([modelCondition, modelInnerConditionGroup]))
      .min(1)
      .max(10),
  })
  .strict();
type ModelConditionGroup = z.infer<typeof modelConditionGroup>;

const step: z.ZodType<Record<string, unknown>> = z.lazy(() =>
  z
    .object({
      kind: z.enum([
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
      ]),
      id: z
        .string()
        .optional()
        .describe(
          'Preserve existing IDs when editing. Omit for new steps; the server creates IDs.',
        ),
      template: z.string().nullable().optional(),
      subject: z.string().optional().describe('write_email: the subject line.'),
      body: z
        .string()
        .optional()
        .describe(
          'write_email: the whole email as plain text, written for the customer. Fill-ins: {first name}, {full name}, {address}, {plan}, {site name}, and {prop:<property key>} for a lead detail. A line whose fill-in is empty is left out. An unsubscribe link is added by itself.',
        ),
      key: z
        .string()
        .nullable()
        .optional()
        .describe('wait_until: the key of a date property from the catalog.'),
      days: z
        .int()
        .optional()
        .describe('wait_until: days from that date; -1 is the day before, 0 the day itself.'),
      hour: z.int().optional().describe('wait_until: the hour, 0 to 23, in the site’s time zone.'),
      keys: z
        .array(z.string())
        .optional()
        .describe('wait_for: go on once any of these properties is filled in.'),
      maxDays: z.int().optional().describe('wait_for: stop after this many days without it.'),
      flowKey: z
        .string()
        .nullable()
        .optional()
        .describe('move_campaign: the key of the campaign to move the lead to.'),
      title: z.string().nullable().optional(),
      dueInDays: z.int().nullable().optional(),
      assignee: z
        .object({
          kind: z.enum(['lead_assignee', 'member', 'none']),
          actorId: reference.optional(),
        })
        .strict()
        .optional(),
      actorId: reference.nullable().optional(),
      reassign: z.boolean().optional(),
      toAssignee: z.boolean().optional(),
      actorIds: z.array(reference).optional(),
      includeDetails: z
        .boolean()
        .optional()
        .describe(
          'notify_staff, read only: the email shows the customer’s details. Kept as it is.',
        ),
      otherAddresses: z
        .int()
        .optional()
        .describe('notify_staff, read only: how many addresses outside the team also get it.'),
      note: z.string().optional(),
      connectionId: z
        .string()
        .nullable()
        .optional()
        .describe(
          'send_data, read only: the app a person chose. An existing send_data step is kept as it is; on a new one the person chooses the app in the editor.',
        ),
      fields: z.array(z.string()).optional().describe('send_data, read only.'),
      condition: modelConditionGroup.nullable().optional(),
      then: z.array(step).optional(),
      else: z.array(step).optional(),
      for: duration.nullable().optional(),
      change: z
        .object({
          kind: z.enum(['stage', 'property', 'add_tag', 'remove_tag']),
          stage: z.string().optional(),
          key: z.string().optional(),
          tag: z.string().optional().describe('add_tag and remove_tag: the tag, any short words.'),
          value: z.union([z.string(), z.number().finite(), z.boolean(), z.null()]).optional(),
        })
        .strict()
        .nullable()
        .optional(),
    })
    .strict(),
);
export const automationModelProposalSchema = z
  .object({
    draft: z
      .object({
        name: z.string().min(1).max(80),
        description: z.string().max(500).optional(),
        definition: z
          .object({
            schemaVersion: z.literal(1).optional(),
            trigger: z
              .object({
                kind: z.enum([
                  'lead_submitted',
                  'stage_entered',
                  'time_in_stage',
                  'task_overdue',
                  'after_submitted',
                  'tag_added',
                  'campaign_picked',
                  'property_changed',
                  'date_near',
                  'customer_replied',
                ]),
                key: z
                  .string()
                  .nullable()
                  .optional()
                  .describe('property_changed and date_near: the property key.'),
                tag: z
                  .string()
                  .nullable()
                  .optional()
                  .describe('tag_added: the tag that starts it. A new tag is made by naming it.'),
                value: z
                  .union([z.string(), z.number().finite(), z.boolean(), z.null()])
                  .optional()
                  .describe('property_changed: only this new value; null is any value.'),
                days: z.int().optional().describe('date_near: days from the date; -1 is before.'),
                hour: z.int().optional().describe('date_near: the hour, 0 to 23.'),
                leadTypes: z.array(z.string()).optional(),
                leadType: z.string().nullable().optional(),
                stage: z.string().nullable().optional(),
                fromStage: z.string().optional(),
                after: duration.nullable().optional(),
                when: modelConditionGroup.nullable().optional(),
              })
              .strict()
              .nullable(),
            steps: z.array(step).max(30),
            campaign: campaignRulesSchema
              .optional()
              .describe(
                'Makes this an email sequence: staff see who is in it, and it stops by these rules. Use it for a series of customer emails.',
              ),
          })
          .strict(),
      })
      .strict(),
    target: aiAutomationTargetSchema.optional(),
  })
  .strict();
const record = z.record(z.string(), z.unknown());

/**
 * A stored definition as the model reads it: a notification's addresses
 * outside the team are counted, never named (an address never goes to the AI
 * provider). The model cannot change them or `includeDetails`;
 * `keepStaffSettings` puts both back on the steps an edit keeps.
 */
export function definitionForModel(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(definitionForModel);
  if (value === null || typeof value !== 'object') return value;
  const entries = Object.entries(value).map(([key, item]): [string, unknown] =>
    key === 'emails' && Array.isArray(item)
      ? ['otherAddresses', item.length]
      : [key, definitionForModel(item)],
  );
  return Object.fromEntries(entries);
}

/**
 * What only a person sets, put back on the steps an edit keeps: who outside
 * the team is mailed and what they see, and a `send_data` step whole (which
 * app gets which details).
 */
export function keepStaffSettings(definition: FlowDraft, before: FlowDraft): FlowDraft {
  const kept = new Map<string, Pick<NotifyStaffStep, 'emails' | 'includeDetails'>>();
  const sends = new Map<string, FlowDraftStep & { kind: 'send_data' }>();
  walkDraftSteps(before.steps, (item) => {
    if (item.kind === 'send_data') sends.set(item.id, item);
    if (item.kind !== 'notify_staff') return;
    kept.set(item.id, {
      ...(item.emails ? { emails: item.emails } : {}),
      ...(item.includeDetails === undefined ? {} : { includeDetails: item.includeDetails }),
    });
  });
  const copy = structuredClone(definition);
  walkDraftSteps(copy.steps, (item) => {
    if (item.kind === 'notify_staff') Object.assign(item, kept.get(item.id));
    if (item.kind === 'send_data') Object.assign(item, structuredClone(sends.get(item.id)));
  });
  return copy;
}
function comparableName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}
export class MemberChoiceError extends Error {
  constructor(readonly choices: readonly string[]) {
    super('Choose one available staff member by name. No UUID is needed.');
  }
}
export function normalizeAutomationProposal(
  raw: unknown,
  actorId: string,
  members: readonly { actorId: string; displayName: string | null }[],
): AiAutomationProposalInput {
  const input = automationModelProposalSchema.parse(raw);
  function member(value: unknown): unknown {
    if (value === null || value === undefined) return value;
    if (typeof value !== 'string') return value;
    if (['me', 'myself', 'current_user'].includes(value.toLowerCase())) {
      if (members.some((m) => m.actorId === actorId)) return actorId;
      throw new MemberChoiceError(members.map((m) => m.displayName ?? 'Unnamed member'));
    }
    // AUTH-10: names compare as people read them: compatibility-normalised,
    // case-folded, inner whitespace collapsed.
    const wanted = comparableName(value);
    const matches = members.filter(
      (m) =>
        m.actorId === value || (m.displayName !== null && comparableName(m.displayName) === wanted),
    );
    if (matches.length !== 1)
      throw new MemberChoiceError(
        matches.length
          ? matches.map((m) => m.displayName ?? 'Unnamed member')
          : members.map((m) => m.displayName ?? 'Unnamed member'),
      );
    return matches[0]?.actorId;
  }
  // `assignee is` names a member: resolve it like any other member reference.
  function conditions(group: ModelConditionGroup | null | undefined): unknown {
    if (!group) return group ?? null;
    return {
      match: group.match,
      items: group.items.map((item) => {
        if ('match' in item) return conditions(item);
        if (item.kind === 'assignee' && item.op === 'is') {
          return { ...item, actorId: member(item.actorId) };
        }
        return item;
      }),
    };
  }
  function normalizeStep(rawStep: Record<string, unknown>): Record<string, unknown> {
    const s: Record<string, unknown> = {
      ...rawStep,
      id:
        input.target && typeof rawStep.id === 'string' && STEP_ID_PATTERN.test(rawStep.id)
          ? rawStep.id
          : 's_' + randomUUID().replaceAll('-', '').slice(0, 20),
    };
    const base = { kind: s.kind, id: s.id };
    switch (s.kind) {
      case 'assign_lead':
        return { ...base, actorId: member(s.actorId ?? null), reassign: s.reassign ?? false };
      case 'create_task': {
        const assignee = s.assignee === undefined ? { kind: 'none' } : record.parse(s.assignee);
        return {
          ...base,
          title: s.title ?? null,
          dueInDays: s.dueInDays ?? null,
          assignee:
            assignee.kind === 'member'
              ? { ...assignee, actorId: member(assignee.actorId) }
              : assignee,
        };
      }
      case 'send_email':
        return { ...base, template: s.template ?? null };
      case 'notify_staff':
        return {
          ...base,
          toAssignee: s.toAssignee ?? false,
          actorIds: Array.isArray(s.actorIds) ? s.actorIds.map(member) : [],
          note: s.note ?? '',
        };
      case 'send_data':
        return { ...base, connectionId: null, note: s.note ?? '' };
      case 'if_else':
        return {
          ...base,
          condition: conditions(modelConditionGroup.nullable().optional().parse(s.condition)),
          then: Array.isArray(s.then) ? s.then.map((x) => normalizeStep(record.parse(x))) : [],
          else: Array.isArray(s.else) ? s.else.map((x) => normalizeStep(record.parse(x))) : [],
        };
      case 'wait':
        return { ...base, for: s.for ?? null };
      case 'write_email':
        return { ...base, subject: s.subject ?? '', body: s.body ?? '' };
      case 'wait_until':
        return { ...base, key: s.key ?? null, days: s.days ?? 0, hour: s.hour ?? 9 };
      case 'wait_for':
        return { ...base, keys: s.keys ?? [], maxDays: s.maxDays ?? 30 };
      case 'move_campaign':
        return { ...base, flowKey: s.flowKey ?? null };
      case 'update_lead':
        return { ...base, change: s.change ?? null };
      default:
        return s;
    }
  }
  const definition = input.draft.definition;
  const t = definition.trigger;
  const when = conditions(t?.when);
  const trigger = !t
    ? null
    : t.kind === 'lead_submitted'
      ? { kind: t.kind, leadTypes: t.leadTypes ?? [], when }
      : t.kind === 'stage_entered'
        ? {
            kind: t.kind,
            leadType: t.leadType ?? null,
            stage: t.stage ?? null,
            ...(t.fromStage !== undefined ? { fromStage: t.fromStage } : {}),
            when,
          }
        : t.kind === 'time_in_stage'
          ? {
              kind: t.kind,
              leadType: t.leadType ?? null,
              stage: t.stage ?? null,
              after: t.after ?? null,
              when,
            }
          : t.kind === 'campaign_picked' || t.kind === 'customer_replied'
            ? { kind: t.kind, leadTypes: t.leadTypes ?? [], when }
            : t.kind === 'tag_added'
              ? { kind: t.kind, leadTypes: t.leadTypes ?? [], tag: t.tag ?? null, when }
              : t.kind === 'property_changed'
                ? {
                    kind: t.kind,
                    leadTypes: t.leadTypes ?? [],
                    key: t.key ?? null,
                    value: t.value ?? null,
                    when,
                  }
                : t.kind === 'date_near'
                  ? {
                      kind: t.kind,
                      leadTypes: t.leadTypes ?? [],
                      key: t.key ?? null,
                      days: t.days ?? 0,
                      hour: t.hour ?? 9,
                      when,
                    }
                  : { kind: t.kind, leadTypes: t.leadTypes ?? [], after: t.after ?? null, when };
  return aiAutomationProposalInputSchema.parse({
    ...input,
    draft: {
      ...input.draft,
      description: input.draft.description ?? '',
      definition: {
        ...definition,
        schemaVersion: definition.schemaVersion ?? 1,
        trigger,
        steps: definition.steps.map(normalizeStep),
      },
    },
  });
}
