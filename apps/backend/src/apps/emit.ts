import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '@gt-sales/db';
import {
  APP_EVENT_JOB_TYPE,
  appEventSchema,
  appEventSourceSchema,
  type AppEvent,
  type AppEventSource,
} from '@gt-sales/contracts';
import { z } from 'zod';

/**
 * Tells the site's connected apps that something happened to a lead. The write
 * that caused it only queues one job per subscribed connection, in its own
 * transaction, so an event exists exactly when its change was saved and a slow
 * app never holds up a save. The job names what changed, never a value: the
 * handler (`events.ts`) reads the lead when it sends.
 */

const READY_RECHECK_MS = 5 * 60_000;
let state: { ready: boolean; at: number } | undefined;

/** Test helper: ask the database again. */
export function resetAppsReadyForTests(): void {
  state = undefined;
}

/**
 * Whether migrations 0074 and 0075 are applied. They are applied by hand, so
 * this backend may run before them; a site then tells no app anything and has
 * no keys. As `automations/connection-store.ts` asks for its own table.
 */
export async function appsReady(tx: Pick<TenantTransaction, 'execute'>): Promise<boolean> {
  const now = Date.now();
  if (state && (state.ready || now - state.at < READY_RECHECK_MS)) return state.ready;
  const [row] = await tx.execute<{ ready: boolean }>(sql`
    select case
      when to_regclass('app.app_subscriptions') is not null
        and to_regclass('app.app_keys') is not null
        and to_regprocedure('app.resolve_app_key(text)') is not null
      then has_table_privilege('app.app_subscriptions', 'INSERT')
        and has_table_privilege('app.app_keys', 'INSERT')
        and has_function_privilege('app.resolve_app_key(text)', 'EXECUTE')
      else false end as ready
  `);
  state = { ready: row?.ready === true, at: now };
  return state.ready;
}

export const appEventPayloadSchema = z
  .object({
    connectionId: z.uuid(),
    leadId: z.uuid(),
    event: appEventSchema,
    eventId: z.uuid(),
    occurredAt: z.iso.datetime(),
    by: z.object({ kind: appEventSourceSchema, name: z.string().min(1).max(80).nullable() }),
    /** Stage keys, for `lead.status_changed`. */
    status: z.object({ from: z.string(), to: z.string() }).optional(),
    /** Property and contact keys, for `lead.updated`. */
    fields: z.array(z.string()).optional(),
  })
  .strict();
export type AppEventPayload = z.infer<typeof appEventPayloadSchema>;

export interface AppEventInput {
  event: AppEvent;
  leadId: string;
  /** The row that records the event; the same event is told to one app once. */
  eventId: string;
  at: Date;
  by: { kind: AppEventSource; name: string | null };
  status?: { from: string; to: string };
  fields?: readonly string[];
}

/** Queues the event for every connection that asked for it; nothing before the migrations. */
export async function emitAppEvent(
  tx: TenantTransaction,
  workspaceId: string,
  input: AppEventInput,
): Promise<void> {
  if (!(await appsReady(tx))) return;
  const told = JSON.stringify({
    leadId: input.leadId,
    event: input.event,
    eventId: input.eventId,
    occurredAt: input.at.toISOString(),
    by: { kind: input.by.kind, name: input.by.name?.slice(0, 80) || null },
    ...(input.status ? { status: input.status } : {}),
    ...(input.fields ? { fields: input.fields } : {}),
  });
  await tx.execute(sql`
    insert into app.outbox_jobs (workspace_id, job_type, dedupe_key, payload)
    select s.workspace_id, ${APP_EVENT_JOB_TYPE},
      s.connection_id::text || ':' || ${`${input.event}:${input.eventId}`}::text,
      ${told}::jsonb || jsonb_build_object('connectionId', s.connection_id)
    from app.app_subscriptions s
    join app.automation_connections c
      on c.workspace_id = s.workspace_id and c.id = s.connection_id and c.archived_at is null
    where s.workspace_id = ${workspaceId}::uuid
      and ${input.event}::text = any(s.events)
    on conflict (workspace_id, job_type, dedupe_key) do nothing
  `);
}
