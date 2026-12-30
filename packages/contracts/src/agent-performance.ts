import { z } from 'zod';

import { requestIdSchema } from './common';
import { leadTypeCatalog } from './lead-types';

const countSchema = z.number().int().nonnegative();
const amountSchema = countSchema.max(10_000_000);
const dateSchema = z.iso.date();
const timestampSchema = z.iso.datetime();
const targetSchema = countSchema.min(1).max(100_000);
const idSchema = z.uuid();

export const commissionModelSchema = z.enum([
  'per_conversion',
  'unlock_all',
  'above_target',
  'fixed_bonus',
]);
export const commissionTermsSchema = z.strictObject({
  model: commissionModelSchema,
  amountMinor: amountSchema,
});

export const goalPeriodSchema = z.enum(['daily', 'weekly', 'monthly', 'custom']);
export const goalCreateSchema = z
  .strictObject({
    actorId: idSchema,
    target: targetSchema,
    period: goalPeriodSchema,
    startDay: dateSchema.optional(),
    throughDay: dateSchema.optional(),
    renew: z.boolean(),
    commission: commissionTermsSchema.optional(),
  })
  .refine(
    ({ period, startDay, throughDay }) =>
      period === 'custom'
        ? !!startDay && !!throughDay && startDay <= throughDay
        : startDay === undefined && throughDay === undefined,
    'Choose a start and end date for a custom goal.',
  );

export const goalEditSchema = z.strictObject({
  target: targetSchema,
  commission: commissionTermsSchema,
});

const stages = z.array(z.string().min(1).max(80)).max(32);
const leadTypes = new Map(Object.entries(leadTypeCatalog));
export const conversionStageRulesSchema = z
  .record(z.string(), z.strictObject({ qualifying: stages, reversals: stages }))
  .refine(
    (entries) =>
      Object.entries(entries).every(([type, { qualifying, reversals }]) => {
        const definition = leadTypes.get(type);
        if (!definition) return false;
        const known = definition.stages.map(({ key }) => String(key));
        const selected = [...qualifying, ...reversals];
        return (
          new Set(selected).size === selected.length && selected.every((key) => known.includes(key))
        );
      }),
    'Choose distinct qualifying and reversal stages for each lead type.',
  );

export const agentPerformanceSettingsSchema = z.strictObject({
  rules: conversionStageRulesSchema,
  defaultCommission: commissionTermsSchema,
});
export const agentCommissionOverrideSchema = z.strictObject({
  commission: commissionTermsSchema.nullable(),
});
export const manualConversionCreditSchema = z.strictObject({ actorId: idSchema });
export const goalPaymentSchema = z.strictObject({ expectedMinor: z.int().positive() });
export const goalMutationResponseSchema = z.object({ requestId: requestIdSchema });

export const leaderboardPeriodSchema = z.enum(['weekly', 'monthly', 'all_time']);
export const agentLeaderboardQuerySchema = z.strictObject({
  period: leaderboardPeriodSchema.default('monthly'),
});
const agentSchema = z.object({ actorId: idSchema, name: z.string().nullable() });
const rankSchema = agentSchema.extend({ rank: countSchema.min(1), conversions: countSchema });

export const agentLeaderboardResponseSchema = z.object({
  period: leaderboardPeriodSchema,
  entries: z.array(rankSchema),
  requestId: requestIdSchema,
});

const goalSchema = z.object({
  id: idSchema,
  actorId: idSchema,
  // Also set for someone who is no longer an agent, so a payment still shows whom it is for.
  agentName: z.string().nullable(),
  period: goalPeriodSchema,
  startDay: dateSchema,
  throughDay: dateSchema,
  startsAt: timestampSchema,
  endsAt: timestampSchema,
  target: targetSchema,
  conversions: countSchema,
  renew: z.boolean(),
  status: z.enum(['scheduled', 'active', 'ended']),
});

const goalWithCommissionSchema = goalSchema.extend({
  terms: commissionTermsSchema,
  earnedMinor: countSchema,
  paidAt: timestampSchema.nullable(),
  paidMinor: countSchema.nullable(),
});

export const agentTeamGoalsResponseSchema = z.object({
  agents: z.array(agentSchema),
  goals: z.array(goalSchema),
  requestId: requestIdSchema,
});

export const agentGoalAdministrationResponseSchema = z.object({
  agents: z.array(agentSchema.extend({ override: commissionTermsSchema.nullable() })),
  goals: z.array(goalWithCommissionSchema),
  settings: agentPerformanceSettingsSchema,
  uncredited: z.array(
    z.object({
      leadId: idSchema,
      leadType: z.string(),
      stage: z.string(),
      convertedAt: timestampSchema,
      reversed: z.boolean(),
    }),
  ),
  requestId: requestIdSchema,
});

export const agentPerformanceResponseSchema = z.object({
  goal: goalWithCommissionSchema.nullable(),
  estimatedMinor: countSchema,
  pendingMinor: countSchema,
  paidMinor: countSchema,
  rank: countSchema.min(1).nullable(),
  top: z.array(rankSchema).max(5),
  chart: z.object({
    points: z.array(z.object({ date: dateSchema, conversions: countSchema })),
    previous: countSchema,
    current: countSchema,
    startDay: dateSchema,
    throughDay: dateSchema,
    previousStartDay: dateSchema,
    previousThroughDay: dateSchema,
  }),
  requestId: requestIdSchema,
});

export type CommissionTerms = z.infer<typeof commissionTermsSchema>;
export type GoalPeriod = z.infer<typeof goalPeriodSchema>;
export type AgentGoal = z.infer<typeof goalSchema>;
export type AgentGoalWithCommission = z.infer<typeof goalWithCommissionSchema>;
export type GoalCreate = z.input<typeof goalCreateSchema>;
export type GoalEdit = z.infer<typeof goalEditSchema>;
export type LeaderboardPeriod = z.infer<typeof leaderboardPeriodSchema>;
export type LeaderboardEntry = z.infer<typeof rankSchema>;
export type AgentPerformanceSettings = z.infer<typeof agentPerformanceSettingsSchema>;
export type AgentCommissionOverride = z.infer<typeof agentCommissionOverrideSchema>;
export type ManualConversionCredit = z.infer<typeof manualConversionCreditSchema>;
export type GoalMutationResponse = z.infer<typeof goalMutationResponseSchema>;
export type AgentGoalAdministrationResponse = z.infer<typeof agentGoalAdministrationResponseSchema>;
export type AgentTeamGoalsResponse = z.infer<typeof agentTeamGoalsResponseSchema>;
export type AgentPerformanceResponse = z.infer<typeof agentPerformanceResponseSchema>;
export type AgentLeaderboardResponse = z.infer<typeof agentLeaderboardResponseSchema>;
export type AgentLeaderboardQuery = z.input<typeof agentLeaderboardQuerySchema>;
