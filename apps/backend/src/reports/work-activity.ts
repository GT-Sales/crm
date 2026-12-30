import { sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  dailyReportActivitySchema,
  dailyReportTotalsSchema,
  type DailyReportActivity,
  type DailyReportTotals,
} from '@gt-sales/contracts';
import type { TenantTransaction } from '@gt-sales/db';
import type { Scope } from '../tenant-scope.js';

export const workSummarySchema = z.object({
  totals: dailyReportTotalsSchema,
  // Retained to deduplicate leads across separate shifts on the same day.
  leadIds: z.array(z.uuid()),
});

export type WorkSummary = z.infer<typeof workSummarySchema>;
type Kind = DailyReportActivity['kind'];
type CountKey = Exclude<keyof DailyReportTotals, 'stages' | 'leadsWorked' | 'actions'>;

const countKeys: Partial<Record<Kind, CountKey>> = {
  stage_move: 'stageMoves',
  lead_created: 'leadsCreated',
  lead_updated: 'leadUpdates',
  note: 'notes',
  task_created: 'tasksCreated',
  task_completed: 'tasksCompleted',
  email: 'emails',
  call: 'calls',
};

export function emptyWorkTotals(): DailyReportTotals {
  return {
    leadsWorked: 0,
    stageMoves: 0,
    leadsCreated: 0,
    leadUpdates: 0,
    notes: 0,
    tasksCreated: 0,
    tasksCompleted: 0,
    emails: 0,
    calls: 0,
    actions: 0,
    stages: [],
  };
}

type StageTotal = DailyReportTotals['stages'][number];

function addStage(stages: Map<string, StageTotal>, stage: StageTotal) {
  const key = JSON.stringify([stage.leadType, stage.from, stage.to]);
  const current = stages.get(key);
  stages.set(key, { ...stage, count: stage.count + (current?.count ?? 0) });
}

function stageOrder(stages: Map<string, StageTotal>) {
  return [...stages.values()].sort(
    (a, b) =>
      b.count - a.count ||
      a.leadType.localeCompare(b.leadType) ||
      a.from.localeCompare(b.from) ||
      a.to.localeCompare(b.to),
  );
}

export function summarizeWorkActivity(activity: readonly DailyReportActivity[]): WorkSummary {
  const totals = emptyWorkTotals();
  const leadIds = new Set<string>();
  const stages = new Map<string, StageTotal>();
  for (const item of activity) {
    totals.actions += 1;
    if (item.leadId) leadIds.add(item.leadId);
    const counter = countKeys[item.kind];
    if (counter) totals[counter] += 1;
    if (item.transition) addStage(stages, { ...item.transition, count: 1 });
  }
  return {
    totals: { ...totals, leadsWorked: leadIds.size, stages: stageOrder(stages) },
    leadIds: [...leadIds],
  };
}

export function combineWorkSummaries(summaries: readonly WorkSummary[]): DailyReportTotals {
  const totals = emptyWorkTotals();
  const leadIds = new Set<string>();
  const stages = new Map<string, StageTotal>();
  const keys = Object.values(countKeys);
  for (const summary of summaries) {
    for (const key of keys) totals[key] += summary.totals[key];
    totals.actions += summary.totals.actions;
    for (const id of summary.leadIds) leadIds.add(id);
    for (const stage of summary.totals.stages) addStage(stages, stage);
  }
  return { ...totals, leadsWorked: leadIds.size, stages: stageOrder(stages) };
}

const activityRows = z.array(
  z.object({
    id: z.uuid(),
    at: z.string().transform((value) => new Date(value).toISOString()),
    leadId: z.uuid().nullable(),
    kind: dailyReportActivitySchema.shape.kind,
    leadType: z.string().nullable(),
    from: z.string().nullable(),
    to: z.string().nullable(),
  }),
);

/**
 * Recorded CRM writes performed by one employee during [from, to).
 * The lead timeline is canonical for lead actions and the audit trail for tasks
 * and lead creation. The two sets are disjoint. Customer values, note text,
 * mail body, task title and raw JSON never leave their original tables.
 */
export async function loadWorkActivity(
  tx: TenantTransaction,
  input: Scope & { from: Date; to: Date },
): Promise<DailyReportActivity[]> {
  const from = input.from.toISOString();
  const to = input.to.toISOString();
  const result = await tx.execute(sql`
    with timeline_kinds(kind, event, report_kind) as (
      values
        ('status_change', '', 'stage_move'),
        ('note', '', 'note'),
        ('edit', '', 'lead_updated'),
        ('assignment', '', 'assignment'),
        ('call', '', 'call'),
        ('email', '', 'email'),
        ('document', '', 'document'),
        ('merge', '', 'lead_updated'),
        ('system', 'customer_emailed', 'email'),
        ('system', 'tags_changed', 'lead_updated'),
        ('system', 'trashed', 'lead_archived'),
        ('system', 'restored', 'lead_restored'),
        ('system', 'change_approved', 'change_request'),
        ('system', 'change_rejected', 'change_request')
    ),
    activity as (
      select a.id, a.created_at, a.lead_id::text as lead_id, k.report_kind as kind,
        case when k.report_kind = 'stage_move' then l.lead_type end as lead_type,
        case when k.report_kind = 'stage_move' then a.data ->> 'from' end as from_stage,
        case when k.report_kind = 'stage_move' then a.data ->> 'to' end as to_stage
      from app.lead_activities a
      inner join timeline_kinds k
        on k.kind = a.kind and k.event = case when a.kind = 'system' then a.data ->> 'event' else '' end
      inner join app.leads l on l.workspace_id = a.workspace_id and l.id = a.lead_id
      where a.workspace_id = ${input.workspaceId} and a.actor_id = ${input.actorId}
        and a.created_at >= ${from}::timestamptz and a.created_at < ${to}::timestamptz
        and not (coalesce(a.data, '{}'::jsonb) ?| array['automation', 'automationName', 'appName', 'migration'])
      union all
      select a.id, a.created_at,
        case when a.action = 'lead.created' then a.entity_id::text
          else coalesce(t.lead_id::text, a.after ->> 'leadId') end as lead_id,
        case when a.action = 'lead.created' then 'lead_created'
          when a.action = 'lead.task_created' then 'task_created'
          when a.after ->> 'status' = 'done' and a.before ->> 'status' <> 'done' then 'task_completed'
          else 'task_updated'
        end as kind,
        null as lead_type, null as from_stage, null as to_stage
      from app.audit_events a
      left join app.lead_tasks t on a.entity = 'lead_task' and t.workspace_id = a.workspace_id
        and t.id = a.entity_id
      where a.workspace_id = ${input.workspaceId} and a.actor_id = ${input.actorId}
        and a.created_at >= ${from}::timestamptz and a.created_at < ${to}::timestamptz
        and a.actor_label = 'staff actor'
        and a.action in ('lead.created', 'lead.task_created', 'lead.task_updated')
    )
    select id, created_at::text as at, lead_id as "leadId", kind,
      lead_type as "leadType", from_stage as "from", to_stage as "to"
    from activity
    order by created_at desc, id desc
  `);
  return activityRows.parse(result).map(({ id, at, leadId, kind, leadType, from, to }) => {
    const transition = dailyReportActivitySchema.shape.transition.safeParse({ leadType, from, to });
    return { id, at, leadId, kind, transition: transition.success ? transition.data : null };
  });
}
