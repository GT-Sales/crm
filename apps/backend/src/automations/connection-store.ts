import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  auditEvents,
  automationConnections,
  uuidSql,
  withTenantTx,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  CONNECTION_MAX,
  connectionAuthSchema,
  connectionFormatSchema,
  type Connection,
  type ConnectionFormat,
  type SaveConnectionRequest,
} from '@gt-sales/contracts';

import { openSensitiveValue, sealSensitiveValue, sensitiveFieldsKey } from '../crypto/cipher.js';
import type { Scope, WriteScope } from '../tenant-scope.js';

/**
 * The apps a site's automations send leads to (`app.automation_connections`).
 * An app's key is sealed with `SENSITIVE_FIELDS_KEY`, bound to its own row,
 * and leaves this module only as the header of a send. An audit event names
 * the app and what changed, never the key.
 */

const READY_RECHECK_MS = 5 * 60_000;
let state: { ready: boolean; at: number } | undefined;

/**
 * Whether migrations 0070 and 0071 are applied. They are applied by hand, so
 * this backend may run before them; a site then has no connections and
 * everything else works as before. As `branding/schema-probe.ts`: present
 * stays present, absent is asked again after five minutes.
 */
export async function connectionsReady(tx: Pick<TenantTransaction, 'execute'>): Promise<boolean> {
  const now = Date.now();
  if (state && (state.ready || now - state.at < READY_RECHECK_MS)) return state.ready;
  // `has_table_privilege` raises for a missing table, so the name is resolved first.
  const [row] = await tx.execute<{ ready: boolean }>(sql`
    select case when to_regclass('app.automation_connections') is not null
      then has_table_privilege('app.automation_connections', 'SELECT')
        and has_table_privilege('app.automation_connections', 'INSERT')
        and has_table_privilege('app.automation_connections', 'UPDATE')
      else false end as ready
  `);
  state = { ready: row?.ready === true, at: now };
  return state.ready;
}

/** The site's live connections by name, for the step's list and the site check; empty before the migrations. */
export async function connectionChoices(
  tx: TenantTransaction,
  workspaceId: string,
): Promise<Pick<Connection, 'id' | 'name' | 'format' | 'lastErrorCode'>[]> {
  if (!(await connectionsReady(tx))) return [];
  const rows = await tx
    .select({
      id: automationConnections.id,
      name: automationConnections.name,
      format: automationConnections.format,
      lastErrorCode: automationConnections.lastErrorCode,
    })
    .from(automationConnections)
    .where(
      and(
        // No bind parameters, so it travels with the site's other reads (`loadFlowSite`).
        eq(automationConnections.workspaceId, uuidSql(workspaceId)),
        isNull(automationConnections.archivedAt),
      ),
    )
    .orderBy(sql`lower(${automationConnections.name})`, automationConnections.id);
  return rows.map((row) => ({ ...row, format: connectionFormatSchema.parse(row.format) }));
}

type ConnectionRow = typeof automationConnections.$inferSelect;

function toConnection(row: ConnectionRow): Connection {
  return {
    id: row.id,
    name: row.name,
    format: connectionFormatSchema.parse(row.format),
    url: row.url,
    auth: connectionAuthSchema.parse(row.auth),
    headerName: row.headerName,
    hasSecret: row.sealedSecret !== null,
    lastSentAt: row.lastSentAt?.toISOString() ?? null,
    lastErrorCode: row.lastErrorCode,
    lastErrorAt: row.lastErrorAt?.toISOString() ?? null,
  };
}

/** A live connection as a send needs it. */
export interface ConnectionTarget {
  id: string;
  name: string;
  format: ConnectionFormat;
  url: string;
  /** The header that signs in; empty when the app needs none. */
  authHeaders: Record<string, string>;
}

export type SaveConnectionOutcome =
  | { status: 'ok'; connection: Connection }
  | { status: 'not_ready' | 'not_found' | 'limit_reached' | 'secret_required' };

export interface ConnectionStore {
  list(ctx: Scope): Promise<Connection[]>;
  create(ctx: WriteScope, input: SaveConnectionRequest): Promise<SaveConnectionOutcome>;
  update(
    ctx: WriteScope,
    connectionId: string,
    input: SaveConnectionRequest,
  ): Promise<SaveConnectionOutcome>;
  /** False when the site has no such live connection. */
  archive(ctx: WriteScope, connectionId: string): Promise<boolean>;
  /** Undefined when it is gone; `secret_unreadable` when its key does not open. */
  target(
    ctx: Scope,
    connectionId: string,
  ): Promise<ConnectionTarget | 'secret_unreadable' | undefined>;
  /** Notes how a send went: null when it arrived, else its error code. */
  recordResult(ctx: Scope, connectionId: string, errorCode: string | null): Promise<void>;
}

const liveConnection = (ctx: Scope, connectionId: string) =>
  and(
    eq(automationConnections.workspaceId, ctx.workspaceId),
    eq(automationConnections.id, connectionId),
    isNull(automationConnections.archivedAt),
  );

async function audit(
  tx: TenantTransaction,
  ctx: WriteScope,
  action: string,
  connectionId: string,
  after: Record<string, unknown>,
): Promise<void> {
  await tx.insert(auditEvents).values({
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    actorLabel: 'staff actor',
    action,
    entity: 'automation_connection',
    entityId: connectionId,
    requestId: ctx.requestId,
    before: null,
    after,
  });
}

export class DatabaseConnectionStore implements ConnectionStore {
  constructor(
    private readonly database: Pick<DatabaseClient, 'withTenantTx'> = { withTenantTx },
    private readonly sealingKey: () => string | undefined = sensitiveFieldsKey,
  ) {}

  list(ctx: Scope): Promise<Connection[]> {
    return this.database.withTenantTx(ctx, async (tx) => {
      if (!(await connectionsReady(tx))) return [];
      const rows = await tx
        .select()
        .from(automationConnections)
        .where(
          and(
            eq(automationConnections.workspaceId, ctx.workspaceId),
            isNull(automationConnections.archivedAt),
          ),
        )
        .orderBy(sql`lower(${automationConnections.name})`, automationConnections.id);
      return rows.map(toConnection);
    });
  }

  private seal(ctx: Scope, connectionId: string, secret: string): string | undefined {
    const key = this.sealingKey();
    if (!key) return undefined;
    const binding = {
      workspaceId: ctx.workspaceId,
      recordId: connectionId,
      field: 'connection_secret',
    } as const;
    return sealSensitiveValue(key, binding, secret);
  }

  create(ctx: WriteScope, input: SaveConnectionRequest): Promise<SaveConnectionOutcome> {
    return this.database.withTenantTx(ctx, async (tx): Promise<SaveConnectionOutcome> => {
      if (!(await connectionsReady(tx))) return { status: 'not_ready' };
      if (input.auth !== 'none' && input.secret === undefined) return { status: 'secret_required' };
      // One create at a time per site, so two at once cannot pass the limit.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`automation_connections:${ctx.workspaceId}`}, 0))`,
      );
      if ((await connectionChoices(tx, ctx.workspaceId)).length >= CONNECTION_MAX) {
        return { status: 'limit_reached' };
      }
      const id = crypto.randomUUID();
      const sealedSecret = input.secret === undefined ? null : this.seal(ctx, id, input.secret);
      if (sealedSecret === undefined) return { status: 'not_ready' };
      const [saved] = await tx
        .insert(automationConnections)
        .values({
          id,
          workspaceId: ctx.workspaceId,
          name: input.name,
          format: input.format,
          url: input.url,
          auth: input.auth,
          headerName: input.headerName,
          sealedSecret,
          createdBy: ctx.actorId,
          updatedBy: ctx.actorId,
        })
        .returning();
      if (!saved) throw new Error('connection insert did not return a row');
      await audit(tx, ctx, 'automation_connection.created', id, {
        name: input.name,
        format: input.format,
        host: new URL(input.url).host,
      });
      return { status: 'ok', connection: toConnection(saved) };
    });
  }

  update(
    ctx: WriteScope,
    connectionId: string,
    input: SaveConnectionRequest,
  ): Promise<SaveConnectionOutcome> {
    return this.database.withTenantTx(ctx, async (tx): Promise<SaveConnectionOutcome> => {
      if (!(await connectionsReady(tx))) return { status: 'not_ready' };
      const [existing] = await tx
        .select()
        .from(automationConnections)
        .where(liveConnection(ctx, connectionId))
        .for('update');
      if (!existing) return { status: 'not_found' };
      const host = new URL(input.url).host;
      let sealedSecret: string | null | undefined = null;
      if (input.auth !== 'none') {
        if (input.secret !== undefined) {
          sealedSecret = this.seal(ctx, connectionId, input.secret);
          if (sealedSecret === undefined) return { status: 'not_ready' };
        } else if (existing.sealedSecret !== null && new URL(existing.url).host === host) {
          sealedSecret = existing.sealedSecret;
        } else {
          // The stored key goes only where it was typed for.
          return { status: 'secret_required' };
        }
      }
      const [saved] = await tx
        .update(automationConnections)
        .set({
          name: input.name,
          format: input.format,
          url: input.url,
          auth: input.auth,
          headerName: input.headerName,
          sealedSecret,
          // What went wrong with the old settings says nothing about the new ones.
          lastErrorCode: null,
          lastErrorAt: null,
          updatedBy: ctx.actorId,
          updatedAt: new Date(),
        })
        .where(liveConnection(ctx, connectionId))
        .returning();
      if (!saved) throw new Error('connection update did not return a row');
      await audit(tx, ctx, 'automation_connection.updated', connectionId, {
        name: input.name,
        format: input.format,
        host,
        secretChanged: input.secret !== undefined,
      });
      return { status: 'ok', connection: toConnection(saved) };
    });
  }

  archive(ctx: WriteScope, connectionId: string): Promise<boolean> {
    return this.database.withTenantTx(ctx, async (tx) => {
      if (!(await connectionsReady(tx))) return false;
      const now = new Date();
      const [archived] = await tx
        .update(automationConnections)
        .set({ archivedAt: now, sealedSecret: null, updatedBy: ctx.actorId, updatedAt: now })
        .where(liveConnection(ctx, connectionId))
        .returning({ name: automationConnections.name });
      if (!archived) return false;
      await audit(tx, ctx, 'automation_connection.archived', connectionId, { name: archived.name });
      return true;
    });
  }

  target(
    ctx: Scope,
    connectionId: string,
  ): Promise<ConnectionTarget | 'secret_unreadable' | undefined> {
    return this.database.withTenantTx(ctx, async (tx) => {
      if (!(await connectionsReady(tx))) return undefined;
      const [row] = await tx
        .select()
        .from(automationConnections)
        .where(liveConnection(ctx, connectionId));
      if (!row) return undefined;
      let authHeaders: Record<string, string> = {};
      if (row.auth !== 'none') {
        const key = this.sealingKey();
        const secret =
          key && row.sealedSecret
            ? openSensitiveValue(
                key,
                { workspaceId: ctx.workspaceId, recordId: row.id, field: 'connection_secret' },
                row.sealedSecret,
              )
            : undefined;
        if (secret === undefined) return 'secret_unreadable';
        authHeaders =
          row.auth === 'header' && row.headerName
            ? { [row.headerName]: secret }
            : { Authorization: `Bearer ${secret}` };
      }
      return {
        id: row.id,
        name: row.name,
        format: connectionFormatSchema.parse(row.format),
        url: row.url,
        authHeaders,
      };
    });
  }

  async recordResult(ctx: Scope, connectionId: string, errorCode: string | null): Promise<void> {
    const now = new Date();
    await this.database.withTenantTx(ctx, (tx) =>
      tx
        .update(automationConnections)
        .set(
          errorCode === null
            ? { lastSentAt: now, lastErrorCode: null, lastErrorAt: null }
            : { lastErrorCode: errorCode, lastErrorAt: now },
        )
        .where(liveConnection(ctx, connectionId)),
    );
  }
}
