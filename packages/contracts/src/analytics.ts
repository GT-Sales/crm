import { z } from 'zod';

import { requestIdSchema } from './common';
import { leadTypeSchema } from './leads';
import { leadTypeEntry } from './lead-types';
import { paymentStatusSchema, planCurrencySchema } from './plans';
import { leadAssigneeFilterSchema, leadStageSchema, leadWhereSchema } from './workspace-leads';

/**
 * The analytics dashboard (`GET /workspaces/:id/analytics`): one site's leads
 * over a date range, compared with another range, with optional filters.
 * Counts are for everyone who reads the site (`workspace.read`); every money
 * figure (`commission`, `commissionTrend`) is sent only to a caller with
 * `revenue.view` (the owner) and is left out, not nulled, for everyone else.
 *
 * Days are UTC calendar days, as the older stats endpoint's; `from` and `to`
 * are both inclusive.
 */

/** The longest range one request may cover: two years of days. */
export const ANALYTICS_MAX_RANGE_DAYS = 731;
/** How many sources, partners and plans each list shows. */
export const ANALYTICS_TOP_LIMIT = 10;

export const ANALYTICS_COMPARE_MODES = ['previous', 'last_year', 'none'] as const;
export const analyticsCompareSchema = z.enum(ANALYTICS_COMPARE_MODES);
export type AnalyticsCompare = z.infer<typeof analyticsCompareSchema>;

export const ANALYTICS_GROUPS = ['day', 'week', 'month'] as const;
export const analyticsGroupSchema = z.enum(ANALYTICS_GROUPS);
export type AnalyticsGroup = z.infer<typeof analyticsGroupSchema>;

export const ANALYTICS_DELIVERIES = ['esim', 'pickup'] as const;
export const analyticsDeliverySchema = z.enum(ANALYTICS_DELIVERIES);

/**
 * The stages a lead is won at, per type: a SIM order once activated or
 * completed, an internet lead once converted (`won` or `converted_t`) and on
 * through processed and installed, a mobility lead once won, a partner
 * application once approved. A type not named here has no won stage.
 */
export const ANALYTICS_WON_STAGES: Readonly<Record<string, readonly string[]>> = {
  sim_order: ['activated', 'completed'],
  internet: ['won', 'converted_t', 'processed', 'installed'],
  mobility: ['won'],
  partner_application: ['approved'],
};

/**
 * The stages a lead is lost at, per type (the closing stages of
 * `isClosingStage`, less a contact message's Closed, which is not a loss).
 */
export const ANALYTICS_LOST_STAGES: Readonly<Record<string, readonly string[]>> = {
  sim_order: ['cancelled'],
  internet: ['lost', 'non_serviceable_address'],
  mobility: ['lost'],
  partner_application: ['declined'],
};

/**
 * Every stage where a lead's story ended without a sale, per type: the lost
 * stages plus the ones that are nobody's loss (an internet customer already
 * on Shaw, with an old balance or with an old dealer, a contact message that
 * was closed). A lead at neither a won stage nor one of these is still open.
 */
export const ANALYTICS_NOT_SOLD_STAGES: Readonly<Record<string, readonly string[]>> = {
  ...ANALYTICS_LOST_STAGES,
  internet: ['lost', 'non_serviceable_address', 'existing_shaw', 'old_due', 'old_dealer'],
  contact_message: ['closed'],
};

/** How long open leads have waited: each bucket's key and its first day. */
export const ANALYTICS_OPEN_AGE_BUCKETS = [
  { key: 'under_1', fromDays: 0 },
  { key: '1_2', fromDays: 1 },
  { key: '3_6', fromDays: 3 },
  { key: '7_13', fromDays: 7 },
  { key: '14_29', fromDays: 14 },
  { key: 'over_30', fromDays: 30 },
] as const;
export type AnalyticsOpenAgeKey = (typeof ANALYTICS_OPEN_AGE_BUCKETS)[number]['key'];
/** The business's own time zone: when leads arrive is counted by its clock. */
export const ANALYTICS_ARRIVALS_TIME_ZONE = 'America/Toronto';

/**
 * The stages left out of New, as the older stats leave them out of the
 * volume: the type's dashboard `outcomes.lost` stages (a SIM order's
 * Cancelled), none for a type without outcome groups.
 */
export function analyticsExcludedFromNew(leadType: string): readonly string[] {
  return leadTypeEntry(leadType)?.outcomes?.lost.stages ?? [];
}

const isoDay = z.iso.date();

function dayNumber(day: string): number {
  return Date.parse(`${day}T00:00:00.000Z`) / 86_400_000;
}

/** Days from `from` to `to`, both counted. */
export function analyticsRangeDays(from: string, to: string): number {
  return dayNumber(to) - dayNumber(from) + 1;
}

export const analyticsQuerySchema = z
  .object({
    from: isoDay,
    to: isoDay,
    compare: analyticsCompareSchema.default('previous'),
    group: analyticsGroupSchema.default('day'),
    /** One lead type; absent, every type of the site. */
    leadType: leadTypeSchema.optional(),
    /** The attribution's `utmSource`, exactly. */
    source: z.string().trim().min(1).max(200).optional(),
    /** The attribution's `partnerCode`, exactly. */
    partner: z.string().trim().min(1).max(64).optional(),
    assignee: leadAssigneeFilterSchema.optional(),
    /**
     * A SIM order's `order_details.paymentStatus`; for internet and mobility
     * the custom property `custom_payment_status`, compared case-insensitively.
     */
    paymentStatus: paymentStatusSchema.optional(),
    /** The resolved plan (frozen, linked or matched by website slug). */
    planId: z.uuid().optional(),
    /** A SIM order's form `delivery`; `pickup` is the physical SIM. */
    delivery: analyticsDeliverySchema.optional(),
    /** Property filters, as the Leads page sends them (`?where=` JSON). */
    where: leadWhereSchema.optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    const days = analyticsRangeDays(value.from, value.to);
    if (!Number.isFinite(days) || days < 1) {
      ctx.addIssue({ code: 'custom', message: 'from must be on or before to', path: ['from'] });
    } else if (days > ANALYTICS_MAX_RANGE_DAYS) {
      ctx.addIssue({ code: 'custom', message: 'the range is at most two years', path: ['to'] });
    }
  });
export type AnalyticsQueryInput = z.input<typeof analyticsQuerySchema>;

const count = z.int().nonnegative();
const minor = z.int();

/** A number this range and in the comparison range (null with `compare=none`). */
const comparedCount = z.object({ current: count, previous: count.nullable() });
const comparedMinor = z.object({ current: minor, previous: minor.nullable() });
export type AnalyticsCompared = z.infer<typeof comparedCount>;

const rangeSchema = z.object({ from: isoDay, to: isoDay });

const labelledCount = z.object({ key: z.string().min(1).max(200), total: count });

export const analyticsResponseSchema = z.object({
  range: rangeSchema.extend({ days: z.int().positive() }),
  comparison: rangeSchema.nullable(),
  group: analyticsGroupSchema,
  leadType: leadTypeSchema.nullable(),
  kpis: z.object({
    /** Created in the range, not archived, the type's `analyticsExcludedFromNew` stages aside. */
    newLeads: comparedCount,
    /** At a won stage now, with the won date (see `wonDateBasis`) in the range. */
    won: comparedCount,
    /** Paid (a SIM order's payment status, or `custom_payment_status`), created in the range. */
    paid: comparedCount,
    /** Open tasks on the filtered leads due today or earlier, and those before today (UTC). */
    followUps: z.object({ due: count, overdue: count }),
    /** Current documents never reviewed on the site's active leads (the review queue's count). */
    documentsToReview: count,
  }),
  /** New leads per bucket; `previous` is the comparison range's bucket at the same offset. */
  trend: z.array(z.object({ bucket: isoDay, current: count, previous: count.nullable() })),
  /** Created in the range, by the stage they stand at now. */
  stages: z.array(z.object({ leadType: leadTypeSchema, stage: leadStageSchema, total: count })),
  sources: z.array(labelledCount).max(ANALYTICS_TOP_LIMIT),
  partners: z
    .array(
      z.object({
        code: z.string().min(1).max(64),
        name: z.string().min(1).max(200).nullable(),
        total: count,
      }),
    )
    .max(ANALYTICS_TOP_LIMIT),
  /**
   * The cities (the lead's address city, case-folded) with the most leads created
   * in the range, and how many of those are at a won stage now. Absent cities
   * are left out. Defaults to none for a backend that predates it.
   */
  cities: z
    .array(z.object({ key: z.string().min(1).max(200), total: count, won: count }))
    .max(ANALYTICS_TOP_LIMIT)
    .default([]),
  /** Per UTM source (top by leads): leads created in the range and how many are won now. */
  sourceSales: z
    .array(z.object({ key: z.string().min(1).max(200), total: count, won: count }))
    .max(ANALYTICS_TOP_LIMIT)
    .default([]),
  /** Days from creation to the won date, for leads won in the range. */
  timeToWin: z
    .object({
      won: count,
      medianDays: z.number().nonnegative().nullable(),
      buckets: z.array(z.object({ key: z.string(), total: count })),
    })
    .default({ won: 0, medianDays: null, buckets: [] }),
  /**
   * First response: the first note, stage change or edit by a person (not an
   * import or the mail robot) on leads created in the range.
   */
  firstResponse: z
    .object({
      leads: count,
      medianHours: z.number().nonnegative().nullable(),
      withinHour: count,
      withinDay: count,
      never: count,
    })
    .default({ leads: 0, medianHours: null, withinHour: 0, withinDay: 0, never: 0 }),
  /**
   * New leads in the range by weekday (1 = Monday) and hour in
   * `ANALYTICS_ARRIVALS_TIME_ZONE`; an hour with none is left out.
   */
  arrivals: z
    .array(z.object({ weekday: z.int().min(1).max(7), hour: z.int().min(0).max(23), total: count }))
    .default([]),
  /**
   * The filtered leads open right now, whenever they arrived (the range does
   * not apply), by days since they were created.
   */
  openAge: z
    .array(
      z.object({
        key: z.enum(ANALYTICS_OPEN_AGE_BUCKETS.map((bucket) => bucket.key)),
        total: count,
      }),
    )
    .default([]),
  mix: z.object({
    /** By resolved plan; a null `planId` is "no plan matched". */
    plans: z
      .array(z.object({ planId: z.uuid().nullable(), name: z.string().max(200), total: count }))
      .max(ANALYTICS_TOP_LIMIT + 1),
    /** SIM orders by form `delivery` (`esim`, `pickup`, or `unknown`). */
    delivery: z.array(labelledCount),
    leadTypes: z.array(z.object({ leadType: leadTypeSchema, total: count })),
  }),
  /** Created in the range, by payment status and by carrier commission status (raw values). */
  statuses: z.object({ payment: z.array(labelledCount), commission: z.array(labelledCount) }),
  /** Per assignee (null = nobody) of leads created in the range. */
  team: z.array(
    z.object({ actorId: z.uuid().nullable(), assigned: count, won: count, overdue: count }),
  ),
  /**
   * Owner only (`revenue.view`); absent for everyone else. Cents. Currencies
   * are never added together: `byCurrency` has each one's figures, and the two
   * plain amounts are the Canadian dollar ones.
   */
  commission: z
    .object({
      earnedMinor: comparedMinor,
      /** On open leads (neither won nor lost) created in the range. */
      expectedMinor: minor,
      /** One entry per currency with a commission in either range, by code. */
      byCurrency: z
        .array(
          z.object({
            currency: planCurrencySchema,
            earnedMinor: comparedMinor,
            expectedMinor: minor,
          }),
        )
        .default([]),
      /** Won in the range, with no commission resolved (no plan, or a plan with none). */
      wonWithoutCommission: count,
      /** Whether any plan of the selected type (or the site) has a commission set. */
      anyPlanHasCommission: z.boolean(),
      /** The won date: the first move into a won stage, else the creation date. */
      wonDateBasis: z.literal('status_change_else_created'),
    })
    .optional(),
  /** Owner only: commission earned per bucket; `earnedMinor` is Canadian dollars. */
  commissionTrend: z
    .array(
      z.object({
        bucket: isoDay,
        earnedMinor: minor,
        byCurrency: z
          .array(z.object({ currency: planCurrencySchema, earnedMinor: minor }))
          .default([]),
      }),
    )
    .optional(),
  requestId: requestIdSchema,
});
export type AnalyticsResponse = z.infer<typeof analyticsResponseSchema>;

/** One step of the funnel: leads that reached the stage, and the share of the step before. */
export interface FunnelStep {
  stage: string;
  reached: number;
  /** reached / the previous step's reached, 0–1; null for the first step or after a zero. */
  conversion: number | null;
}

/**
 * The funnel of one type from its stage counts: the type's stages in order,
 * lost stages and side stages (a SIM order's On hold) aside, each counting the
 * leads standing at it or at any later step. A lead at a lost or side stage is
 * counted only at the first step.
 */
export function analyticsFunnel(
  leadType: string,
  stages: readonly { stage: string; total: number }[],
): FunnelStep[] {
  const entry = leadTypeEntry(leadType);
  if (!entry) return [];
  const lost = new Set(ANALYTICS_LOST_STAGES[leadType] ?? []);
  const side = new Set(leadType === 'sim_order' ? ['on_hold'] : []);
  const path = entry.stages
    .map((stage) => stage.key)
    .filter((key) => !lost.has(key) && !side.has(key));
  const at = new Map(stages.map((entry) => [entry.stage, entry.total]));
  const all = stages.reduce((sum, entry) => sum + entry.total, 0);
  const steps: FunnelStep[] = [];
  for (let index = 0; index < path.length; index++) {
    const reached =
      index === 0 ? all : path.slice(index).reduce((sum, key) => sum + (at.get(key) ?? 0), 0);
    const before = steps[index - 1]?.reached;
    steps.push({
      stage: path[index] ?? '',
      reached,
      conversion: before === undefined || before === 0 ? null : reached / before,
    });
  }
  return steps;
}

/** The change from `previous` to `current` as a fraction (0.25 = +25 %); null when there is no base. */
export function analyticsDelta(current: number, previous: number | null): number | null {
  if (previous === null || previous === 0) return null;
  return (current - previous) / previous;
}
