import { orderLeadTypes } from '@gt-sales/types';
import type { CentralSalesRequest } from '@gt-sales/contracts';
import { sql, type SQL } from 'drizzle-orm';
import {
  ANALYTICS_ARRIVALS_TIME_ZONE,
  ANALYTICS_LOST_STAGES,
  ANALYTICS_NOT_SOLD_STAGES,
  ANALYTICS_OPEN_AGE_BUCKETS,
  ANALYTICS_TOP_LIMIT,
  ANALYTICS_WON_STAGES,
  analyticsExcludedFromNew,
  analyticsRangeDays,
  CUSTOMER_MAIL_ACTOR_ID,
  LEGACY_IMPORT_ACTOR_ID,
  leadStageSchema,
  leadTypeCatalog,
  leadTypeSchema,
  type AnalyticsCompare,
  type AnalyticsGroup,
  type AnalyticsOpenAgeKey,
  type AnalyticsResponse,
  type LeadAssigneeFilter,
  type LeadPropertyFilter,
  type PropertyCatalog,
  planCurrencySchema,
} from '@gt-sales/contracts';
import {
  contextWorkspaceId,
  statementTimeoutMs,
  withTenantTx,
  type DatabaseClient,
} from '@gt-sales/db';
import { z } from 'zod';

import { QUEUE_ROWS } from '../documents/review-queue.js';
import { propertyFilterCondition, resolvePropertyFor } from '../leads/lead-filters.js';
import type { Scope } from '../tenant-scope.js';

/**
 * The analytics dashboard's numbers: one read-only tenant transaction, one
 * aggregate statement over the site's leads (not archived, not restricted),
 * the filters applied once in `filtered`, then each figure counted over the
 * current range and the comparison range. UTC calendar days, as the older
 * stats. Every value is bound; the JSON keys and stage lists are constants.
 *
 * How a lead's plan is found (`resolved`): the frozen plan's `planId`, else
 * the order's `planId`, else the form's `planId` matched against a plan of the
 * same site and type whose `custom_website_slug` value equals it (CanadaWide
 * leads and Get Canada Sim's imported orders). None of those: no plan matched.
 *
 * Its commission: the frozen plan's `commission` when the copy has one (so a
 * historical order keeps the commission in force when it was taken), else the
 * plan's current one; fixed × quantity, or rate × price × quantity rounded
 * half up (`commissionMinorOf` in contracts). The price is the frozen one,
 * else the plan's.
 *
 * The won date is the lead's first `status_change` into a won stage of its
 * type, else its creation (an imported lead has no such entry).
 */

export type AnalyticsFigures = Omit<AnalyticsResponse, 'requestId'>;

export interface AnalyticsInput extends Scope {
  from: string;
  to: string;
  compare: AnalyticsCompare;
  group: AnalyticsGroup;
  leadType?: string;
  source?: string;
  partner?: string;
  assignee?: LeadAssigneeFilter;
  paymentStatus?: string;
  planId?: string;
  delivery?: string;
  /** Property filters, already checked against `catalog` by the route. */
  where?: readonly LeadPropertyFilter[];
  catalog?: PropertyCatalog;
  /** The caller's UTC today, for follow-ups due and overdue; defaults to now. */
  today?: string;
  queryTimeoutMs?: number;
}

export interface AnalyticsStore {
  analytics(input: AnalyticsInput): Promise<AnalyticsFigures>;
}

type AnalyticsDatabase = Pick<DatabaseClient, 'withTenantTx'>;

const DAY_MS = 86_400_000;

/** One decimal place, for days and hours. */
const round1 = (value: number) => Math.round(value * 10) / 10;

/** The start of a UTC calendar day (plus `days`), whatever the session's time zone. */
function utc(day: string, days = 0): SQL {
  return sql`((${day}::date + ${days}::int)::timestamp at time zone 'UTC')`;
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function addYears(day: string, years: number): string {
  const date = new Date(`${day}T00:00:00.000Z`);
  date.setUTCFullYear(date.getUTCFullYear() + years);
  return date.toISOString().slice(0, 10);
}

/** The comparison range: the same length just before, or the same days a year earlier. */
export function comparisonRange(
  from: string,
  to: string,
  compare: AnalyticsCompare,
): { from: string; to: string } | null {
  if (compare === 'none') return null;
  if (compare === 'last_year') return { from: addYears(from, -1), to: addYears(to, -1) };
  const days = analyticsRangeDays(from, to);
  return { from: addDays(from, -days), to: addDays(from, -1) };
}

/** `(type, stage) in (…)` over a per-type stage list, or false when it names none. */
function stagePairs(table: Record<string, readonly string[]>, type: SQL, stage: SQL): SQL {
  const pairs = Object.entries(table).flatMap(([leadType, stages]) =>
    stages.map((key) => sql`(${leadType}, ${key})`),
  );
  return pairs.length === 0
    ? sql`false`
    : sql`(${type}, ${stage}) in (${sql.join(pairs, sql`, `)})`;
}

/** Stages a lead of each type is not counted as new in. */
export const EXCLUDED_FROM_NEW: Record<string, readonly string[]> = Object.fromEntries(
  Object.keys(leadTypeCatalog).map((leadType) => [leadType, analyticsExcludedFromNew(leadType)]),
);

const count = z.coerce.number().int().nonnegative();
const money = z.coerce.number().int();
const keyed = z.array(z.object({ key: z.string(), total: count }));

const rowSchema = z.object({
  new_current: count,
  new_previous: count,
  won_current: count,
  won_previous: count,
  paid_current: count,
  paid_previous: count,
  commission_by_currency: z.array(
    z.object({ currency: planCurrencySchema, earned: money, previous: money, expected: money }),
  ),
  won_without_commission: count,
  any_plan_commission: z.boolean(),
  follow_ups_due: count,
  follow_ups_overdue: count,
  documents_to_review: count,
  trend: z.array(z.object({ bucket: z.string(), current: count, previous: count })),
  commission_trend: z.array(
    z.object({
      bucket: z.string(),
      earned: z.array(z.object({ currency: planCurrencySchema, earnedMinor: money })),
    }),
  ),
  stages: z.array(z.object({ leadType: leadTypeSchema, stage: leadStageSchema, total: count })),
  sources: keyed,
  cities: z.array(z.object({ key: z.string(), total: count, won: count })),
  source_sales: z.array(z.object({ key: z.string(), total: count, won: count })),
  time_to_win: z.object({
    won: count,
    median: z.number().nullable(),
    buckets: z.array(z.object({ key: z.string(), total: count })),
  }),
  first_response: z.object({
    leads: count,
    median: z.number().nullable(),
    withinHour: count,
    withinDay: count,
    never: count,
  }),
  arrivals: z.array(z.object({ weekday: count, hour: count, total: count })),
  open_age: z.array(z.object({ key: z.string(), total: count })),
  partners: z.array(z.object({ code: z.string(), name: z.string().nullable(), total: count })),
  plans: z.array(
    z.object({ planId: z.string().nullable(), name: z.string().nullable(), total: count }),
  ),
  delivery: keyed,
  lead_types: z.array(z.object({ leadType: leadTypeSchema, total: count })),
  payment: keyed,
  commission_status: keyed,
  team: z.array(
    z.object({ actorId: z.string().nullable(), assigned: count, won: count, overdue: count }),
  ),
});

export class DatabaseAnalyticsStore implements AnalyticsStore {
  constructor(private readonly database: AnalyticsDatabase = { withTenantTx }) {}

  /** The same query is used by the disposable database plan check. */
  static buildQuery(input: AnalyticsInput) {
    const comparison = comparisonRange(input.from, input.to, input.compare);
    const today = input.today ?? new Date().toISOString().slice(0, 10);
    // An empty range when there is no comparison, so its sums are zero.
    const compFrom = comparison?.from ?? input.from;
    const compToExclusive = comparison ? addDays(comparison.to, 1) : input.from;
    const toExclusive = addDays(input.to, 1);
    const shift =
      input.compare === 'last_year' ? '1 year' : `${analyticsRangeDays(input.from, input.to)} days`;
    const unit = input.group;

    const won = stagePairs(ANALYTICS_WON_STAGES, sql`l.lead_type`, sql`l.stage`);
    const wonEntry = stagePairs(ANALYTICS_WON_STAGES, sql`l.lead_type`, sql`a.data ->> 'to'`);
    const lost = stagePairs(ANALYTICS_LOST_STAGES, sql`l.lead_type`, sql`l.stage`);
    const excluded = stagePairs(EXCLUDED_FROM_NEW, sql`l.lead_type`, sql`l.stage`);
    const notSold = stagePairs(ANALYTICS_NOT_SOLD_STAGES, sql`l.lead_type`, sql`l.stage`);
    // Oldest first, so the first bucket whose start has passed is the lead's.
    const ageKey = sql.join(
      [...ANALYTICS_OPEN_AGE_BUCKETS]
        .reverse()
        .map(
          (bucket) =>
            sql`when created_at <= now() - make_interval(days => ${bucket.fromDays}::int) then ${bucket.key}`,
        ),
      sql` `,
    );

    const filters: SQL[] = [];
    if (input.leadType !== undefined) filters.push(sql`b.lead_type = ${input.leadType}`);
    if (input.source !== undefined) filters.push(sql`b.utm_source = ${input.source}`);
    if (input.partner !== undefined) filters.push(sql`b.partner_code = ${input.partner}`);
    if (input.assignee === 'none') filters.push(sql`b.assigned_actor_id is null`);
    else if (input.assignee === 'me') filters.push(sql`b.assigned_actor_id = ${input.actorId}`);
    else if (input.assignee !== undefined)
      filters.push(sql`b.assigned_actor_id = ${input.assignee}`);
    if (input.paymentStatus !== undefined)
      filters.push(sql`b.payment_status = ${input.paymentStatus}`);
    if (input.planId !== undefined) filters.push(sql`b.plan_id = ${input.planId}`);
    if (input.delivery !== undefined) filters.push(sql`b.delivery = ${input.delivery}`);
    const where = filters.length === 0 ? sql`true` : sql.join(filters, sql` and `);
    // A filter on a property the catalogue does not know matches nothing, as on Leads.
    const propertyConditions = (input.where ?? []).map((filter) => {
      const property = input.catalog
        ? resolvePropertyFor(input.catalog, filter.key, input.leadType)
        : undefined;
      return property ? propertyFilterCondition(filter, property) : sql`false`;
    });
    const propertyWhere =
      propertyConditions.length === 0 ? sql`true` : sql.join(propertyConditions, sql` and `);
    const planType =
      input.leadType === undefined ? sql`true` : sql`p.lead_type = ${input.leadType}`;

    const statement = sql`
      with base as (
        select
          l.id, l.lead_type, l.stage, l.created_at, l.assigned_actor_id,
          nullif(btrim(l.attribution ->> 'utmSource'), '') as utm_source,
          nullif(btrim(l.attribution ->> 'partnerCode'), '') as partner_code,
          initcap(lower(nullif(btrim(l.payload -> 'payload' ->> 'city'), ''))) as city,
          l.payload -> 'payload' ->> 'delivery' as delivery,
          (${won}) as won,
          (${lost}) as lost,
          (${excluded}) as excluded,
          (${won} or ${notSold}) as closed,
          case when ${won} then coalesce((
            select min(a.created_at) from app.lead_activities a
            where a.workspace_id = l.workspace_id and a.lead_id = l.id
              and a.kind = 'status_change' and ${wonEntry}
          ), l.created_at) end as won_at,
          case when l.lead_type = 'sim_order'
            then coalesce(l.order_details ->> 'paymentStatus', 'not_needed')
            else lower(nullif(btrim(l.custom_values ->> 'custom_payment_status'), ''))
          end as payment_status,
          case when l.lead_type = 'sim_order'
            then coalesce(l.order_details ->> 'carrierCommission', 'not_yet')
            else lower(nullif(btrim(l.custom_values ->> 'custom_commission'), ''))
          end as commission_status,
          l.lead_type in ('sim_order', 'internet', 'mobility') as is_order,
          case when jsonb_typeof(l.order_details -> 'plan') = 'object'
            then l.order_details -> 'plan' end as snapshot,
          case when jsonb_typeof(l.order_details -> 'quantity') = 'number'
            then (l.order_details ->> 'quantity')::int else 1 end as quantity,
          coalesce(
            nullif(l.order_details -> 'plan' ->> 'planId', ''),
            nullif(l.order_details ->> 'planId', ''),
            (
              select s.id::text from app.plans s
              where s.workspace_id = l.workspace_id and s.lead_type = l.lead_type
                and s.custom_values ->> 'custom_website_slug' = l.payload -> 'payload' ->> 'planId'
              order by s.active desc, s.position, s.id
              limit 1
            )
          ) as plan_ref
        from app.leads l
        where l.workspace_id = ${contextWorkspaceId}
          and l.deleted_at is null
          and l.customer_data_restricted_at is null
          and ${propertyWhere}
      ),
      priced as (
        select b.*,
          p.id::text as plan_id,
          coalesce(b.snapshot ->> 'name', p.name) as plan_name,
          coalesce((b.snapshot ->> 'priceMinor')::bigint, p.price_minor) as price_minor,
          -- The currency of whichever copy the commission is worked out from: a
          -- fixed amount read from the plan is in the plan's, everything else in
          -- the frozen price's.
          coalesce(
            case when b.snapshot is not null and not b.snapshot ? 'commission'
              and p.commission_type = 'fixed' then p.currency end,
            b.snapshot ->> 'currency', p.currency, 'CAD'
          ) as currency,
          case when b.snapshot ? 'commission' then b.snapshot -> 'commission' ->> 'type'
            else p.commission_type end as c_type,
          case when b.snapshot ? 'commission' then (b.snapshot -> 'commission' ->> 'rateBps')::int
            else p.commission_rate_bps end as c_bps,
          case when b.snapshot ? 'commission' then (b.snapshot -> 'commission' ->> 'amountMinor')::bigint
            else p.commission_minor end as c_fixed
        from base b
        left join app.plans p on p.workspace_id = ${contextWorkspaceId} and p.id::text = b.plan_ref
      ),
      filtered as (
        select b.*,
          case b.c_type
            when 'fixed' then b.c_fixed * b.quantity
            when 'percent' then round(b.price_minor::numeric * b.c_bps * b.quantity / 10000)::bigint
          end as commission_minor,
          b.created_at >= ${utc(input.from)} and b.created_at < ${utc(toExclusive)} as in_current,
          b.created_at >= ${utc(compFrom)} and b.created_at < ${utc(compToExclusive)} as in_previous,
          b.won_at >= ${utc(input.from)} and b.won_at < ${utc(toExclusive)} as won_current,
          b.won_at >= ${utc(compFrom)} and b.won_at < ${utc(compToExclusive)} as won_previous
        from priced b
        where ${where}
      ),
      buckets as (
        select g::date as bucket
        from generate_series(
          date_trunc(${unit}, ${input.from}::timestamp),
          ${input.to}::timestamp,
          ('1 ' || ${unit})::interval
        ) g
      ),
      open_tasks as (
        select t.assigned_actor_id, t.due_at
        from app.lead_tasks t
        join filtered f on f.id = t.lead_id
        where t.workspace_id = ${contextWorkspaceId} and t.status in ('backlog', 'open', 'in_progress', 'in_review') and t.due_at is not null
      )
      select
        (select count(*) from filtered where in_current and not excluded) as new_current,
        (select count(*) from filtered where in_previous and not excluded) as new_previous,
        (select count(*) from filtered where won_current) as won_current,
        (select count(*) from filtered where won_previous) as won_previous,
        (select count(*) from filtered where in_current and payment_status = 'paid') as paid_current,
        (select count(*) from filtered where in_previous and payment_status = 'paid') as paid_previous,
        (
          select coalesce(json_agg(json_build_object(
            'currency', c.currency, 'earned', c.earned, 'previous', c.previous, 'expected', c.expected
          ) order by c.currency), '[]'::json)
          from (
            select currency,
              coalesce(sum(commission_minor) filter (where won_current), 0) as earned,
              coalesce(sum(commission_minor) filter (where won_previous), 0) as previous,
              coalesce(sum(commission_minor) filter (where in_current and not won and not lost), 0)
                as expected
            from filtered
            where commission_minor is not null
              and (won_current or won_previous or (in_current and not won and not lost))
            group by currency
          ) c
        ) as commission_by_currency,
        (
          select count(*) from filtered where won_current and commission_minor is null
        ) as won_without_commission,
        exists (
          select 1 from app.plans p
          where p.workspace_id = ${contextWorkspaceId} and p.commission_type <> 'none' and ${planType}
        ) as any_plan_commission,
        (select count(*) from open_tasks where due_at < ${utc(today, 1)}) as follow_ups_due,
        (select count(*) from open_tasks where due_at < ${utc(today)}) as follow_ups_overdue,
        (select count(*) from (${QUEUE_ROWS}) q where q.decision is null) as documents_to_review,
        (
          select coalesce(json_agg(json_build_object(
            'bucket', to_char(k.bucket, 'YYYY-MM-DD'),
            'current', (
              select count(*) from filtered f
              where f.in_current and not f.excluded
                and date_trunc(${unit}, f.created_at at time zone 'UTC')::date = k.bucket
            ),
            'previous', (
              select count(*) from filtered f
              where f.in_previous and not f.excluded
                and date_trunc(${unit}, (f.created_at at time zone 'UTC') + ${shift}::interval)::date
                  = k.bucket
            )
          ) order by k.bucket), '[]'::json)
          from buckets k
        ) as trend,
        (
          select coalesce(json_agg(json_build_object(
            'bucket', to_char(k.bucket, 'YYYY-MM-DD'),
            'earned', (
              select coalesce(json_agg(json_build_object(
                'currency', c.currency, 'earnedMinor', c.earned
              ) order by c.currency), '[]'::json)
              from (
                select f.currency, sum(f.commission_minor) as earned from filtered f
                where f.won_current and f.commission_minor is not null
                  and date_trunc(${unit}, f.won_at at time zone 'UTC')::date = k.bucket
                group by f.currency
              ) c
            )
          ) order by k.bucket), '[]'::json)
          from buckets k
        ) as commission_trend,
        (
          select coalesce(json_agg(json_build_object(
            'leadType', s.lead_type, 'stage', s.stage, 'total', s.total
          ) order by s.lead_type, s.stage), '[]'::json)
          from (
            select lead_type, stage, count(*) as total from filtered
            where in_current group by lead_type, stage
          ) s
        ) as stages,
        (
          select coalesce(json_agg(json_build_object('key', s.key, 'total', s.total)
            order by s.total desc, s.key), '[]'::json)
          from (
            select coalesce(left(utm_source, 200), '(none)') as key, count(*) as total
            from filtered where in_current and not excluded
            group by 1 order by 2 desc, 1 limit ${ANALYTICS_TOP_LIMIT}
          ) s
        ) as sources,
        (
          select coalesce(json_agg(json_build_object('key', c.key, 'total', c.total, 'won', c.won)
            order by c.total desc, c.key), '[]'::json)
          from (
            select left(city, 200) as key, count(*) as total, count(*) filter (where won) as won
            from filtered where in_current and not excluded and city is not null
            group by 1 order by 2 desc, 1 limit ${ANALYTICS_TOP_LIMIT}
          ) c
        ) as cities,
        (
          select coalesce(json_agg(json_build_object('key', c.key, 'total', c.total, 'won', c.won)
            order by c.total desc, c.key), '[]'::json)
          from (
            select coalesce(left(utm_source, 200), '(none)') as key, count(*) as total,
              count(*) filter (where won) as won
            from filtered where in_current and not excluded
            group by 1 order by 2 desc, 1 limit ${ANALYTICS_TOP_LIMIT}
          ) c
        ) as source_sales,
        (
          select json_build_object(
            'won', count(*),
            'median', percentile_cont(0.5) within group (order by w.days),
            'buckets', json_build_array(
              json_build_object('key', 'same_day', 'total', count(*) filter (where w.days < 1)),
              json_build_object('key', '1_3', 'total', count(*) filter (where w.days >= 1 and w.days < 4)),
              json_build_object('key', '4_7', 'total', count(*) filter (where w.days >= 4 and w.days < 8)),
              json_build_object('key', '8_14', 'total', count(*) filter (where w.days >= 8 and w.days < 15)),
              json_build_object('key', '15_30', 'total', count(*) filter (where w.days >= 15 and w.days < 31)),
              json_build_object('key', 'over_30', 'total', count(*) filter (where w.days >= 31))
            )
          )
          from (
            select greatest(extract(epoch from (won_at - created_at)) / 86400, 0)::float8 as days
            from filtered where won_current
          ) w
        ) as time_to_win,
        (
          select json_build_object(
            'leads', count(*),
            'median', percentile_cont(0.5) within group (order by r.hours) filter (where r.hours is not null),
            'withinHour', count(*) filter (where r.hours < 1),
            'withinDay', count(*) filter (where r.hours < 24),
            'never', count(*) filter (where r.hours is null)
          )
          from (
            select (
              -- greatest() skips nulls: without the case, a lead nobody worked would read as 0 hours.
              select case when min(a.created_at) is not null then
                greatest(extract(epoch from (min(a.created_at) - f.created_at)) / 3600, 0)::float8 end
              from app.lead_activities a
              where a.workspace_id = ${contextWorkspaceId} and a.lead_id = f.id
                and a.kind in ('note', 'status_change', 'edit')
                and a.actor_id not in (${LEGACY_IMPORT_ACTOR_ID}::uuid, ${CUSTOMER_MAIL_ACTOR_ID}::uuid)
            ) as hours
            from filtered f where f.in_current and not f.excluded
          ) r
        ) as first_response,
        (
          select coalesce(json_agg(json_build_object(
            'weekday', h.weekday, 'hour', h.hour, 'total', h.total
          ) order by h.weekday, h.hour), '[]'::json)
          from (
            select extract(isodow from f.created_at at time zone ${ANALYTICS_ARRIVALS_TIME_ZONE})::int as weekday,
              extract(hour from f.created_at at time zone ${ANALYTICS_ARRIVALS_TIME_ZONE})::int as hour,
              count(*) as total
            from filtered f where f.in_current and not f.excluded
            group by 1, 2
          ) h
        ) as arrivals,
        (
          select coalesce(json_agg(json_build_object('key', o.key, 'total', o.total)), '[]'::json)
          from (
            select case ${ageKey} else 'under_1' end as key, count(*) as total
            from filtered where not closed group by 1
          ) o
        ) as open_age,
        (
          select coalesce(json_agg(json_build_object('code', p.code, 'name', p.name, 'total', p.total)
            order by p.total desc, p.code), '[]'::json)
          from (
            select left(f.partner_code, 64) as code, count(*) as total,
              (
                select left(nullif(btrim(a.payload -> 'payload' ->> 'company'), ''), 200)
                from app.leads a
                where a.workspace_id = ${contextWorkspaceId}
                  and a.lead_type = 'partner_application'
                  and a.external_ref = f.partner_code
                  and a.customer_data_restricted_at is null
                order by a.created_at desc
                limit 1
              ) as name
            from filtered f
            where f.in_current and not f.excluded and f.partner_code is not null
            group by f.partner_code
            order by total desc, f.partner_code
            limit ${ANALYTICS_TOP_LIMIT}
          ) p
        ) as partners,
        (
          select coalesce(json_agg(json_build_object('planId', m.plan_id, 'name', m.name, 'total', m.total)
            order by m.total desc, m.name), '[]'::json)
          from (
            (
              select plan_id, left(min(plan_name), 200) as name, count(*) as total
              from filtered where in_current and not excluded and is_order and plan_id is not null
              group by plan_id order by 3 desc, 2 limit ${ANALYTICS_TOP_LIMIT}
            )
            union all
            (
              select null, null, count(*)
              from filtered where in_current and not excluded and is_order and plan_id is null
              having count(*) > 0
            )
          ) m
        ) as plans,
        (
          select coalesce(json_agg(json_build_object('key', d.key, 'total', d.total)
            order by d.total desc, d.key), '[]'::json)
          from (
            select case when delivery in ('esim', 'pickup') then delivery else 'unknown' end as key,
              count(*) as total
            from filtered where in_current and not excluded and lead_type = 'sim_order'
            group by 1
          ) d
        ) as delivery,
        (
          select coalesce(json_agg(json_build_object('leadType', t.lead_type, 'total', t.total)
            order by t.total desc, t.lead_type), '[]'::json)
          from (
            select lead_type, count(*) as total from filtered
            where in_current and not excluded group by lead_type
          ) t
        ) as lead_types,
        (
          select coalesce(json_agg(json_build_object('key', s.key, 'total', s.total)
            order by s.total desc, s.key), '[]'::json)
          from (
            select coalesce(left(payment_status, 200), '(not set)') as key, count(*) as total
            from filtered where in_current and is_order group by 1
          ) s
        ) as payment,
        (
          select coalesce(json_agg(json_build_object('key', s.key, 'total', s.total)
            order by s.total desc, s.key), '[]'::json)
          from (
            select coalesce(left(commission_status, 200), '(not set)') as key, count(*) as total
            from filtered where in_current and is_order group by 1
          ) s
        ) as commission_status,
        (
          select coalesce(json_agg(json_build_object(
            'actorId', m.actor_id, 'assigned', m.assigned, 'won', m.won, 'overdue', m.overdue
          ) order by m.assigned desc, m.actor_id nulls last), '[]'::json)
          from (
            select actor_id, sum(assigned)::int as assigned, sum(won)::int as won,
              sum(overdue)::int as overdue
            from (
              select assigned_actor_id as actor_id, 1 as assigned,
                case when won then 1 else 0 end as won, 0 as overdue
              from filtered where in_current
              union all
              select assigned_actor_id, 0, 0, 1 from open_tasks
              where due_at < ${utc(today)} and assigned_actor_id is not null
            ) u
            group by actor_id
          ) m
        ) as team
    `;

    return { statement, comparison };
  }

  analytics(input: AnalyticsInput): Promise<AnalyticsFigures> {
    const { statement, comparison } = DatabaseAnalyticsStore.buildQuery(input);
    const scope = {
      workspaceId: input.workspaceId,
      actorId: input.actorId,
      [statementTimeoutMs]: input.queryTimeoutMs ?? 10_000,
    };
    return this.database.withTenantTx(scope, async (tx) => {
      await tx.execute(sql`set transaction read only`);
      const [raw] = await tx.execute<{ [key: string]: unknown }>(statement);
      const row = rowSchema.parse(raw);
      const previous = <T>(value: T): T | null => (comparison ? value : null);
      const cad = row.commission_by_currency.find(({ currency }) => currency === 'CAD');
      return {
        range: { from: input.from, to: input.to, days: analyticsRangeDays(input.from, input.to) },
        comparison,
        group: input.group,
        leadType: leadTypeSchema.nullable().parse(input.leadType ?? null),
        kpis: {
          newLeads: { current: row.new_current, previous: previous(row.new_previous) },
          won: { current: row.won_current, previous: previous(row.won_previous) },
          paid: { current: row.paid_current, previous: previous(row.paid_previous) },
          followUps: { due: row.follow_ups_due, overdue: row.follow_ups_overdue },
          documentsToReview: row.documents_to_review,
        },
        trend: row.trend.map((entry) => ({
          bucket: entry.bucket,
          current: entry.current,
          previous: previous(entry.previous),
        })),
        stages: row.stages,
        sources: row.sources,
        cities: row.cities,
        sourceSales: row.source_sales,
        timeToWin: {
          won: row.time_to_win.won,
          medianDays: row.time_to_win.median === null ? null : round1(row.time_to_win.median),
          buckets: row.time_to_win.buckets,
        },
        firstResponse: {
          leads: row.first_response.leads,
          medianHours:
            row.first_response.median === null ? null : round1(row.first_response.median),
          withinHour: row.first_response.withinHour,
          withinDay: row.first_response.withinDay,
          never: row.first_response.never,
        },
        arrivals: row.arrivals,
        // Every bucket, in order, so an empty one shows as a gap and not a jump.
        openAge: ANALYTICS_OPEN_AGE_BUCKETS.map(
          ({ key }): { key: AnalyticsOpenAgeKey; total: number } => ({
            key,
            total: row.open_age.find((entry) => entry.key === key)?.total ?? 0,
          }),
        ),
        partners: row.partners,
        mix: {
          plans: row.plans.map((entry) => ({
            planId: entry.planId,
            name: entry.planId === null ? 'No plan matched' : (entry.name ?? 'Unnamed plan'),
            total: entry.total,
          })),
          delivery: row.delivery,
          leadTypes: row.lead_types,
        },
        statuses: { payment: row.payment, commission: row.commission_status },
        team: row.team,
        commission: {
          earnedMinor: { current: cad?.earned ?? 0, previous: previous(cad?.previous ?? 0) },
          expectedMinor: cad?.expected ?? 0,
          byCurrency: row.commission_by_currency.map((entry) => ({
            currency: entry.currency,
            earnedMinor: { current: entry.earned, previous: previous(entry.previous) },
            expectedMinor: entry.expected,
          })),
          wonWithoutCommission: row.won_without_commission,
          anyPlanHasCommission: row.any_plan_commission,
          wonDateBasis: 'status_change_else_created',
        },
        commissionTrend: row.commission_trend.map((entry) => ({
          bucket: entry.bucket,
          earnedMinor: entry.earned.find(({ currency }) => currency === 'CAD')?.earnedMinor ?? 0,
          byCurrency: entry.earned,
        })),
      };
    });
  }
}

/** The figures as a caller without `revenue.view` sees them: no money keys at all. */
export function withoutMoney(figures: AnalyticsFigures): AnalyticsFigures {
  const { commission: _commission, commissionTrend: _trend, ...rest } = figures;
  return rest;
}

// Same UTC window, excluded stages and first-win fallback as buildQuery above.
// Aggregate counts only. No contacts, commissions or order values leave Postgres.
export function readSiteCounts(actorId: string, workspaceId: string, filter: CentralSalesRequest) {
  const won = stagePairs(ANALYTICS_WON_STAGES, sql`l.lead_type`, sql`l.stage`);
  const entry = stagePairs(ANALYTICS_WON_STAGES, sql`l.lead_type`, sql`a.data ->> 'to'`);
  const excluded = stagePairs(EXCLUDED_FROM_NEW, sql`l.lead_type`, sql`l.stage`);
  const from = utc(filter.from);
  const end = utc(filter.to, 1);
  const orders = sql.join(
    orderLeadTypes.map((t) => sql`${t}`),
    sql`, `,
  );
  return withTenantTx({ actorId, workspaceId, [statementTimeoutMs]: 10000 }, async (tx) => {
    await tx.execute(sql`set transaction read only`);
    const [row] = await tx.execute(sql`
     with metrics as materialized (
       select l.lead_type in (${orders}) as is_order,
         (l.created_at>=${from} and l.created_at<${end} and not (${excluded})) as is_new,
         case when ${won} then coalesce((
           select min(a.created_at) from app.lead_activities a
           where a.workspace_id=l.workspace_id and a.lead_id=l.id
             and a.kind='status_change' and ${entry}
         ),l.created_at) end as won_at
       from app.leads l
       where l.workspace_id=${contextWorkspaceId} and l.deleted_at is null and l.customer_data_restricted_at is null
         and ${filter.status === 'all' ? sql`true` : sql`l.status=${filter.status}`}
         and (l.created_at>=${from} and l.created_at<${end} or ${won})
     )
     select count(*) filter(where is_new) as leads,
       count(*) filter(where is_new and is_order) as orders,
       count(*) filter(where won_at>=${from} and won_at<${end}) as won,
       count(*) filter(where is_order and won_at>=${from} and won_at<${end}) as sales
     from metrics
   `);
    return {
      workspaceId,
      ...z.object({ leads: count, orders: count, won: count, sales: count }).parse(row),
    };
  });
}
