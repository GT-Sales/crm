import { sql } from 'drizzle-orm';
import { auditEvents, type TenantTransaction } from '@gt-sales/db';
import {
  LEAD_TAG_LIST_MAX,
  builtInFlowName,
  flowDefinitionSchemaFor,
  isBuiltInAutomationKey,
  leadStageLabel,
  leadTagKey,
  walkSteps,
  type Condition,
  type LeadTagSummary,
} from '@gt-sales/contracts';
import { staffRoleNames, type StaffRoleName } from '@gt-sales/types';

import { readLiveFlows } from '../automations/engine.js';
import { decideAccess } from '../staff/authorization.js';
import type { WriteScope } from '../tenant-scope.js';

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

/** The tags a stored definition names: its start, its filters and its steps. */
function definitionTags(node: unknown, found: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const item of node) definitionTags(item, found);
    return found;
  }
  if (typeof node !== 'object' || node === null) return found;
  const entry = new Map<string, unknown>(Object.entries(node));
  const kind = entry.get('kind');
  const tag = entry.get('tag');
  const tags = entry.get('tags');
  if (
    (kind === 'tag_added' || kind === 'add_tag' || kind === 'remove_tag') &&
    typeof tag === 'string'
  ) {
    found.push(tag);
  }
  if (kind === 'tag' && Array.isArray(tags)) {
    for (const item of tags) if (typeof item === 'string') found.push(item);
  }
  for (const value of entry.values()) definitionTags(value, found);
  return found;
}

interface NamedTag {
  /** As the first automation spells it. */
  readonly tag: string;
  readonly automations: string[];
}

/**
 * The tags automations name, by key, with the automations' names: every one not
 * archived, on or off, its live version and its draft, and any older version a
 * run still waits on. Deleting such a tag could widen who an automation takes
 * ("does not have VIP" would then be everyone), so it is refused.
 */
async function readAutomationTags(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<Map<string, NamedTag>> {
  const rows = await tx.execute<{ key: string; name: string | null; definition: unknown }>(sql`
    select a.key, a.name, v.definition
    from app.automations a
    join app.automation_versions v
      on v.workspace_id = a.workspace_id and v.automation_id = a.id
    where a.workspace_id = ${workspaceId} and a.archived_at is null
      and (
        v.status in ('draft', 'active')
        or v.id in (
          select r.version_id from app.automation_runs r
          where r.workspace_id = ${workspaceId} and r.status = 'waiting'
            and r.version_id is not null
        )
      )
    order by a.created_at, a.key, v.version
  `);
  const found = new Map<string, NamedTag>();
  for (const row of rows) {
    const name = row.name ?? (isBuiltInAutomationKey(row.key) ? builtInFlowName(row.key) : row.key);
    for (const tag of definitionTags(row.definition)) {
      const named = found.get(leadTagKey(tag)) ?? { tag, automations: [] };
      found.set(leadTagKey(tag), named);
      if (named.automations.length < 50 && !named.automations.includes(name)) {
        named.automations.push(name);
      }
    }
  }
  return found;
}

/**
 * A site's tags: its list, those on its leads and those its automations name,
 * each once, in the list's spelling, by name.
 */
export async function readLeadTags(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<LeadTagSummary[]> {
  const rows = await tx.execute<{ tag: string; leads: number }>(sql`
    with used as (
      select lower(tag) as key, mode() within group (order by tag) as tag,
        count(*) filter (where l.deleted_at is null)::int as leads
      from app.leads l cross join unnest(l.tags) as tag
      where l.workspace_id = ${workspaceId} and l.customer_data_restricted_at is null
      group by lower(tag)
    ),
    kept as (
      select key, name from app.lead_tags where workspace_id = ${workspaceId}
    )
    select coalesce(kept.name, used.tag) as tag, coalesce(used.leads, 0)::int as leads
    from used full join kept on kept.key = used.key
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
  for (const [key, { tag, automations }] of await readAutomationTags(tx, workspaceId)) {
    const summary = found.get(key) ?? named(tag);
    summary.usedBy = automations;
  }
  return [...found.values()]
    .slice(0, LEAD_TAG_LIST_MAX)
    .sort((a, b) => a.tag.localeCompare(b.tag, 'en', { sensitivity: 'base' }));
}

/** Whether this member may make and delete the site's tags (`tag.manage`). */
export async function mayManageTags(
  tx: TenantTransaction,
  workspaceId: string,
  actorId: string,
): Promise<boolean> {
  const rows = await tx.execute<{ name: string }>(sql`
    select r.name
    from app.memberships m
    join app.membership_roles mr on mr.workspace_id = m.workspace_id and mr.membership_id = m.id
    join app.roles r on r.workspace_id = mr.workspace_id and r.id = mr.role_id
    where m.workspace_id = ${workspaceId} and m.user_id = ${actorId}
      and m.membership_type = 'staff' and m.status = 'active'
  `);
  const roles: StaffRoleName[] = rows.flatMap(({ name }) =>
    staffRoleNames.filter((role) => role === name),
  );
  return decideAccess({ membershipId: '', status: 'active', roles, permissions: [] }, 'tag.manage')
    .allowed;
}

/** Those of `tags` the site does not have yet: not on its list, a lead or an automation. */
export async function newLeadTags(
  tx: TenantTransaction,
  workspaceId: string,
  tags: readonly string[],
): Promise<string[]> {
  let unknown: string[] = [];
  for (const tag of tags) {
    const key = leadTagKey(tag);
    const [row] = await tx.execute<{ known: boolean }>(sql`
      select exists (
        select 1 from app.lead_tags where workspace_id = ${workspaceId} and key = ${key}
      ) or exists (
        select 1 from app.leads l
        where l.workspace_id = ${workspaceId}
          and exists (select 1 from unnest(l.tags) as t where lower(t) = ${key})
      ) as known
    `);
    if (!row?.known) unknown.push(tag);
  }
  if (unknown.length > 0) {
    const automations = await readAutomationTags(tx, workspaceId);
    unknown = unknown.filter((tag) => !automations.has(leadTagKey(tag)));
  }
  return unknown;
}

/** Puts tags on the site's list; one already there keeps its spelling. */
export async function keepLeadTags(
  tx: TenantTransaction,
  workspaceId: string,
  actorId: string,
  tags: readonly string[],
): Promise<void> {
  for (const tag of tags) {
    await tx.execute(sql`
      insert into app.lead_tags (workspace_id, key, name, created_by)
      values (${workspaceId}, ${leadTagKey(tag)}, ${tag}, ${actorId})
      on conflict (workspace_id, key) do nothing
    `);
  }
}

/** One writer of a site's tag list at a time. */
const lockTagList = (tx: TenantTransaction, workspaceId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`lead-tags:${workspaceId}`}, 0))`);

export type CreateLeadTagOutcome =
  { status: 'created'; tag: string } | { status: 'exists' | 'limit_reached' };

export async function createSiteTag(
  tx: TenantTransaction,
  scope: WriteScope,
  tag: string,
): Promise<CreateLeadTagOutcome> {
  await lockTagList(tx, scope.workspaceId);
  if ((await newLeadTags(tx, scope.workspaceId, [tag])).length === 0) return { status: 'exists' };
  const [count] = await tx.execute<{ tags: number }>(sql`
    select count(*)::int as tags from app.lead_tags where workspace_id = ${scope.workspaceId}
  `);
  if ((count?.tags ?? 0) >= LEAD_TAG_LIST_MAX) return { status: 'limit_reached' };
  await keepLeadTags(tx, scope.workspaceId, scope.actorId, [tag]);
  await auditTags(tx, scope, 'lead_tag.created', {});
  return { status: 'created', tag };
}

export type DeleteLeadTagOutcome =
  { status: 'deleted'; leads: number } | { status: 'in_use'; automations: string[] };

/**
 * Takes a tag off the list and off every lead, with an entry on each lead's
 * timeline. Refused while an automation names it. It starts no automation and
 * leaves `updated_at` alone: nobody worked these leads.
 */
export async function deleteSiteTag(
  tx: TenantTransaction,
  scope: WriteScope,
  tag: string,
): Promise<DeleteLeadTagOutcome> {
  await lockTagList(tx, scope.workspaceId);
  const key = leadTagKey(tag);
  const named = (await readAutomationTags(tx, scope.workspaceId)).get(key);
  if (named) return { status: 'in_use', automations: named.automations };
  const changed = await tx.execute<{ id: string }>(sql`
    with gone as (
      update app.leads l
      set tags = array(
        select t from unnest(l.tags) with ordinality as u(t, position)
        where lower(t) <> ${key} order by position
      )
      where l.workspace_id = ${scope.workspaceId}
        and exists (select 1 from unnest(l.tags) as t where lower(t) = ${key})
      returning l.id
    ),
    noted as (
      insert into app.lead_activities (workspace_id, lead_id, actor_id, kind, data)
      select ${scope.workspaceId}, gone.id, ${scope.actorId}, 'system',
        ${JSON.stringify({ event: 'tags_changed', tagsRemoved: [tag] })}::jsonb
      from gone
    )
    select id from gone
  `);
  await tx.execute(sql`
    delete from app.lead_tags where workspace_id = ${scope.workspaceId} and key = ${key}
  `);
  await auditTags(tx, scope, 'lead_tag.deleted', { leads: changed.length });
  return { status: 'deleted', leads: changed.length };
}

/** Counts only: a tag is free text, and nothing scrubs an audit row. */
async function auditTags(
  tx: TenantTransaction,
  scope: WriteScope,
  action: string,
  after: Record<string, number>,
): Promise<void> {
  await tx.insert(auditEvents).values({
    workspaceId: scope.workspaceId,
    actorId: scope.actorId,
    actorLabel: 'staff actor',
    action,
    entity: 'lead_tag',
    entityId: scope.workspaceId,
    requestId: scope.requestId,
    after,
  });
}
