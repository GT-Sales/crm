import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '@gt-sales/db';
import {
  AUTOMATION_DATE_GRACE_MS,
  isFilled,
  timerDueAt,
  triggerLeadTypes,
  type FlowTrigger,
} from '@gt-sales/contracts';

import { readCampaignSettings, storedDetail } from './campaigns.js';
import { readAutomationLead } from './run.js';
import { loadFlowSite } from './site.js';
import { dateOccurrence, occurrenceDate } from './occurrences.js';
import { readLiveFlows, storedTrigger, type LiveFlow } from './engine.js';

/**
 * Time triggers' timers (spec §5 "Waits and time triggers"): written in the
 * transaction of the event that starts the clock, one per flow that is on and
 * whose active version has the matching time trigger, and only for a lead the
 * customer submitted. A flow switched on later never sees an earlier event,
 * so timers never back-fill (R3). Each is unique per flow, lead and
 * occurrence, so an event replayed writes nothing new.
 */

export type TimerEvent =
  /** A submitted lead entered `stage`; `occurrence` is the entry's (a move's activity id). */
  | { kind: 'stage_entered'; stage: string; occurrence: string; at: Date }
  /** The lead was submitted (by the website, or rescued by staff). */
  | { kind: 'submitted'; at: Date }
  /** A task of the lead is open with a due day, set or changed now. */
  | { kind: 'task_due'; taskId: string; dueDay: string }
  /** Details of the lead were written now: every one that changed, with its new value. */
  | { kind: 'details_changed'; changed: Readonly<Record<string, unknown>> };

interface TimerRow {
  triggerKind: 'time_in_stage' | 'task_overdue' | 'after_submitted' | 'date_near';
  occurrence: string;
  subjectId: string | null;
  stage: string | null;
  eventAt: Date;
}

/** The timer an event starts for a trigger, or undefined when the trigger is not the event's. */
function timerFor(trigger: FlowTrigger, leadType: string, event: TimerEvent): TimerRow | undefined {
  if (event.kind === 'stage_entered') {
    if (trigger.kind !== 'time_in_stage') return undefined;
    if (trigger.leadType !== leadType || trigger.stage !== event.stage) return undefined;
    return {
      triggerKind: 'time_in_stage',
      occurrence: `stay:${event.occurrence}`,
      subjectId: null,
      stage: event.stage,
      eventAt: event.at,
    };
  }
  if (event.kind === 'submitted') {
    if (trigger.kind !== 'after_submitted' || !trigger.leadTypes.includes(leadType)) {
      return undefined;
    }
    return {
      triggerKind: 'after_submitted',
      occurrence: 'after_submitted',
      subjectId: null,
      stage: null,
      eventAt: event.at,
    };
  }
  if (event.kind === 'details_changed') {
    if (trigger.kind !== 'date_near' || !trigger.leadTypes.includes(leadType)) return undefined;
    const value = event.changed[trigger.key];
    if (typeof value !== 'string' || !isFilled(value)) return undefined;
    return {
      triggerKind: 'date_near',
      occurrence: dateOccurrence(trigger.key, value),
      subjectId: null,
      stage: null,
      eventAt: new Date(value),
    };
  }
  if (trigger.kind !== 'task_overdue' || !triggerLeadTypes(trigger).includes(leadType)) {
    return undefined;
  }
  return {
    triggerKind: 'task_overdue',
    occurrence: `task:${event.taskId}:${event.dueDay}`,
    subjectId: event.taskId,
    stage: null,
    // The day the task is due, as stored (noon UTC).
    eventAt: new Date(`${event.dueDay}T12:00:00.000Z`),
  };
}

/** Timers of dates that were just changed are void: the new date writes its own. */
async function voidMovedDates(
  tx: TenantTransaction,
  input: { workspaceId: string; leadId: string },
  keys: readonly string[],
): Promise<void> {
  for (const key of keys) {
    await tx.execute(sql`
      update app.automation_timers t set status = 'void', updated_at = now()
      where t.id in (
        select id from app.automation_timers
        where workspace_id = ${input.workspaceId} and lead_id = ${input.leadId}
          and status = 'pending' and trigger_kind = 'date_near'
          and starts_with(occurrence, ${dateOccurrence(key, '')})
        for update skip locked
      )
    `);
  }
}

/**
 * For each live flow whose active trigger is the event's time trigger: one
 * pending timer, `on conflict do nothing`. Submitted leads only. Returns the
 * timers written. A caller that already read the site's live flows passes them
 * (`liveFlows`); the lead is read only when a flow has a timer to write.
 */
export async function writeTimers(
  tx: TenantTransaction,
  input: { workspaceId: string; leadId: string; leadType: string; event: TimerEvent },
  liveFlows?: readonly LiveFlow[],
): Promise<number> {
  const flows = liveFlows ?? (await readLiveFlows(tx, input.workspaceId));
  const { event } = input;
  const dated = flows.some((flow) => storedTrigger(flow.definition)?.kind === 'date_near');
  if (event.kind === 'details_changed') {
    if (!dated) return 0;
    await voidMovedDates(tx, input, Object.keys(event.changed));
  }
  const timeZone = dated ? (await readCampaignSettings(tx, input.workspaceId)).timeZone : undefined;
  const due = flows.flatMap((flow) => {
    const trigger = storedTrigger(flow.definition);
    const timer = trigger && timerFor(trigger, input.leadType, input.event);
    if (!trigger || !timer) return [];
    const dueDay =
      event.kind === 'task_due' ? event.dueDay : occurrenceDate(timer.occurrence)?.value;
    const dueAt = timerDueAt(trigger, {
      eventAt: timer.eventAt,
      ...(dueDay ? { dueDay } : {}),
      ...(timeZone ? { timeZone } : {}),
    });
    // A date whose moment is already well gone starts nothing.
    if (
      timer.triggerKind === 'date_near' &&
      dueAt &&
      dueAt.getTime() < Date.now() - AUTOMATION_DATE_GRACE_MS
    ) {
      return [];
    }
    return dueAt ? [{ flow, timer, dueAt }] : [];
  });
  if (due.length === 0) return 0;
  const [lead] = await tx.execute<{ submitted: boolean }>(sql`
    select l.status <> 'incomplete' as submitted
    from app.leads l
    where l.workspace_id = ${input.workspaceId} and l.id = ${input.leadId}
      and l.deleted_at is null and l.customer_data_restricted_at is null
  `);
  if (!lead?.submitted) return 0;
  let written = 0;
  for (const { flow, timer, dueAt } of due) {
    const rows = await tx.execute<{ id: string }>(sql`
      insert into app.automation_timers (
        workspace_id, automation_id, lead_id, trigger_kind, occurrence, subject_id, stage,
        event_at, due_at
      ) values (
        ${input.workspaceId}, ${flow.id}, ${input.leadId}, ${timer.triggerKind},
        ${timer.occurrence}, ${timer.subjectId}, ${timer.stage},
        ${timer.eventAt.toISOString()}::timestamptz, ${dueAt.toISOString()}::timestamptz
      )
      on conflict (workspace_id, automation_id, lead_id, occurrence) do update
        set status = 'pending', due_at = excluded.due_at, updated_at = now()
        where automation_timers.trigger_kind = 'date_near' and automation_timers.status = 'void'
      returning id
    `);
    written += rows.length;
  }
  return written;
}

/** A submitted lead may come with the dates a date trigger counts from: they are written as if just set. */
export async function writeDateTimers(
  tx: TenantTransaction,
  input: { workspaceId: string; leadId: string; leadType: string },
  flows: readonly LiveFlow[],
): Promise<void> {
  const keys = flows.flatMap((flow) => {
    const trigger = storedTrigger(flow.definition);
    return trigger?.kind === 'date_near' ? [trigger.key] : [];
  });
  if (keys.length === 0) return;
  const { catalog } = await loadFlowSite(tx, input.workspaceId);
  const lead = await readAutomationLead(tx, input.workspaceId, input.leadId);
  const changed = Object.fromEntries(
    [...new Set(keys)].map((key) => [key, storedDetail(lead, catalog, key) ?? null]),
  );
  await writeTimers(tx, { ...input, event: { kind: 'details_changed', changed } }, flows);
}

/** The UTC calendar day of a stored task due time (tasks are stored at noon UTC). */
export function taskDueDay(dueAt: string | Date): string {
  return new Date(dueAt).toISOString().slice(0, 10);
}
