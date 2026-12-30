import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '@gt-sales/db';
import {
  AUTOMATION_MAX_FLOWS,
  FLOW_LEAD_COUNT_DAYS,
  automationKeySchema,
  zonedClock,
  zonedInstant,
  type FlowLeadCounts,
  type FlowLeadCountsResponse,
} from '@gt-sales/contracts';

import { readCampaignSettings } from './campaigns.js';

/** The last days in a time zone, oldest first and today last: their dates and when each began. */
export function lastDays(now: Date, timeZone: string): { date: string; from: Date }[] {
  const today = zonedClock(now, timeZone);
  return Array.from({ length: FLOW_LEAD_COUNT_DAYS }, (_, index) => {
    const day = today.day - (FLOW_LEAD_COUNT_DAYS - 1 - index);
    return {
      date: new Date(Date.UTC(today.year, today.month - 1, day)).toISOString().slice(0, 10),
      from: zonedInstant(today.year, today.month, day, 0, timeZone),
    };
  });
}

/** Steps that only pass time or choose a side: a run of nothing else did nothing for its lead. */
const QUIET_STEPS = sql`('if_else', 'wait', 'wait_until', 'wait_for')`;

type CountRow = {
  id: string;
  key: string;
  inside: number;
  startingLater: number;
  total: number;
  waiting: number;
  finished: number;
  nothingDone: number;
  switchedOff: number;
  leftEarly: number;
  failed: number;
};

/**
 * How many leads each flow holds now and took in on each of the last days.
 * Read from its runs, so plain automations and campaigns count alike. A
 * `skipped` run never took its lead in. Finished runs are kept for 90 days,
 * well past the days shown.
 */
export async function readLeadCounts(
  tx: TenantTransaction,
  workspaceId: string,
  now: Date = new Date(),
): Promise<Omit<FlowLeadCountsResponse, 'requestId'>> {
  const { timeZone } = await readCampaignSettings(tx, workspaceId);
  const days = lastDays(now, timeZone);
  const starts = sql`array[${sql.join(
    days.map(({ from }) => sql`${from.toISOString()}::timestamptz`),
    sql`, `,
  )}]`;
  const entries = sql`
    select a.id as automation_id, r.id, r.lead_id, r.created_at, r.status, r.reason, r.outcome
    from app.automations a
    join app.automation_runs r
      on r.workspace_id = a.workspace_id and r.automation_key = a.key
    where a.workspace_id = ${workspaceId} and a.archived_at is null
      and r.created_at >= (${starts})[1]
      and r.status <> 'skipped' and r.outcome is distinct from 'skipped'`;

  const perDay = await tx.execute<{ id: string; day: number; leads: number }>(sql`
    select e.automation_id as id, width_bucket(e.created_at, ${starts}) as day,
      count(distinct e.lead_id)::int as leads
    from (${entries}) e
    group by 1, 2
  `);
  const rows = await tx.execute<CountRow>(sql`
    with newest as (
      select distinct on (e.automation_id, e.lead_id) e.*
      from (${entries}) e
      order by e.automation_id, e.lead_id, e.created_at desc, e.id desc
    ),
    ended as (
      select n.automation_id, case
        when n.status = 'waiting' then 'inside'
        when n.status = 'failed' then 'failed'
        when n.status = 'cancelled' and n.reason = 'goal_reached' then 'finished'
        when n.status = 'cancelled' and n.reason = 'flow_switched_off' then 'switched_off'
        when n.status = 'cancelled' then 'left_early'
        when n.outcome = 'queued' or exists (
          select 1 from app.automation_step_runs s
          where s.workspace_id = ${workspaceId} and s.run_id = n.id and s.outcome = 'done'
            and s.step_kind not in ${QUIET_STEPS}
        ) then 'finished'
        else 'nothing_done' end as how
      from newest n
    ),
    outcomes as (
      select automation_id, count(*)::int as total,
        count(*) filter (where how = 'inside')::int as waiting,
        count(*) filter (where how = 'finished')::int as finished,
        count(*) filter (where how = 'nothing_done')::int as nothing_done,
        count(*) filter (where how = 'switched_off')::int as switched_off,
        count(*) filter (where how = 'left_early')::int as left_early,
        count(*) filter (where how = 'failed')::int as failed
      from ended group by automation_id
    ),
    inside as (
      select automation_id, count(distinct lead_id)::int as leads
      from app.automation_waits
      where workspace_id = ${workspaceId} and status = 'pending'
      group by automation_id
    ),
    later as (
      select automation_id, count(*)::int as leads
      from app.campaign_leads
      where workspace_id = ${workspaceId} and status = 'scheduled'
      group by automation_id
    )
    select a.id, a.key, coalesce(i.leads, 0) as inside, coalesce(l.leads, 0) as "startingLater",
      coalesce(o.total, 0) as total, coalesce(o.waiting, 0) as waiting,
      coalesce(o.finished, 0) as finished, coalesce(o.nothing_done, 0) as "nothingDone",
      coalesce(o.switched_off, 0) as "switchedOff", coalesce(o.left_early, 0) as "leftEarly",
      coalesce(o.failed, 0) as failed
    from app.automations a
    left join outcomes o on o.automation_id = a.id
    left join inside i on i.automation_id = a.id
    left join later l on l.automation_id = a.id
    where a.workspace_id = ${workspaceId} and a.archived_at is null
    order by a.key
    limit ${AUTOMATION_MAX_FLOWS}
  `);

  const cameIn = new Map<string, number[]>();
  for (const { id, day, leads } of perDay) {
    const counts = cameIn.get(id) ?? days.map(() => 0);
    counts[day - 1] = leads;
    cameIn.set(id, counts);
  }
  return {
    timeZone,
    days: days.map(({ date }) => date),
    flows: rows.map((row): FlowLeadCounts => ({
      key: automationKeySchema.parse(row.key),
      inside: row.inside,
      startingLater: row.startingLater,
      cameIn: cameIn.get(row.id) ?? days.map(() => 0),
      total: row.total,
      outcomes: {
        inside: row.waiting,
        finished: row.finished,
        nothingDone: row.nothingDone,
        switchedOff: row.switchedOff,
        leftEarly: row.leftEarly,
        failed: row.failed,
      },
    })),
  };
}
