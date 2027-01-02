import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '@gt-sales/db';
import {
  LEAD_TAG_LIST_MAX,
  flowDefinitionSchemaFor,
  leadStageLabel,
  leadTagKey,
  walkSteps,
  type Condition,
  type LeadTagSummary,
} from '@gt-sales/contracts';

import { readLiveFlows } from '../automations/engine.js';

interface AnyConditionGroup {
  readonly match: 'all' | 'any';
  readonly items: readonly (Condition | AnyConditionGroup)[];
}

/** The tags a filter asks for (`has`) or leaves out (`has_not`). */
function filterTags(group: AnyConditionGroup | null, op: 'has' | 'has_not'): string[] {
  return (group?.items ?? []).flatMap((item) => {
    if ('match' in item) return filterTags(item, op);
    return item.kind === 'tag' && item.op === op ? item.tags : [];
  });
}

/**
 * The tags in use on a site: those on its leads, and those a live automation
 * starts on or adds, each once in its most used spelling, by name.
 */
export async function readLeadTags(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<LeadTagSummary[]> {
  const rows = await tx.execute<{ tag: string; leads: number }>(sql`
    select mode() within group (order by tag) as tag,
      count(*) filter (where l.deleted_at is null)::int as leads
    from app.leads l cross join unnest(l.tags) as tag
    where l.workspace_id = ${workspaceId} and l.customer_data_restricted_at is null
    group by lower(tag)
    order by 2 desc, 1
    limit ${LEAD_TAG_LIST_MAX}
  `);
  const found = new Map<string, LeadTagSummary>(
    rows.map((row) => [leadTagKey(row.tag), { ...row, automations: [] }]),
  );
  const named = (tag: string): LeadTagSummary => {
    const summary = found.get(leadTagKey(tag)) ?? { tag, leads: 0, automations: [] };
    found.set(leadTagKey(tag), summary);
    return summary;
  };
  for (const flow of await readLiveFlows(tx, workspaceId)) {
    const definition = flowDefinitionSchemaFor(flow.origin).safeParse(flow.definition);
    if (!definition.success) continue;
    const { trigger } = definition.data;
    const starts = (tag: string, name: string) => {
      const summary = named(tag);
      if (summary.automations.length < 50 && !summary.automations.includes(name)) {
        summary.automations.push(name);
      }
    };
    if (trigger.kind === 'tag_added') starts(trigger.tag, flow.name);
    // A tag a status automation filters on starts it too, for a lead in that
    // status; from a named earlier status only the move itself does.
    const inStatus =
      trigger.kind === 'stage_entered' &&
      trigger.stage !== 'any' &&
      (trigger.fromStage === undefined || trigger.fromStage === 'any')
        ? `${flow.name} (if ${leadStageLabel(trigger.leadType, trigger.stage)})`.slice(0, 200)
        : undefined;
    // On a tag start, a further tag the filter asks for can be the last one needed.
    const alsoTagged =
      trigger.kind === 'tag_added' ? `${flow.name} (if tagged ${trigger.tag})`.slice(0, 200) : null;
    for (const tag of filterTags(trigger.when, 'has')) {
      const name = inStatus ?? alsoTagged;
      if (name) starts(tag, name);
      else named(tag);
    }
    for (const tag of filterTags(trigger.when, 'has_not')) named(tag);
    walkSteps(definition.data.steps, (step) => {
      if (step.kind === 'update_lead' && step.change.kind === 'add_tag') named(step.change.tag);
    });
  }
  return [...found.values()]
    .slice(0, LEAD_TAG_LIST_MAX)
    .sort((a, b) => a.tag.localeCompare(b.tag, 'en', { sensitivity: 'base' }));
}
