import { createHash, randomBytes } from 'node:crypto';
import { and, asc, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  appKeys,
  appSubscriptions,
  auditEvents,
  automationConnections,
  outboxJobs,
  withTenantTx,
  type DatabaseClient,
  type TenantTransaction,
} from '@gt-sales/db';
import {
  APP_EVENT_JOB_TYPE,
  APP_KEY_MAX,
  APP_MESSAGES_MAX,
  APP_PERMISSIONS,
  appEventSchema,
  type AppKey,
  type AppMessage,
  type AppOptionsResponse,
  type AppPermission,
  type AppSubscription,
  type CreateAppKeyRequest,
  type SaveAppSubscriptionRequest,
} from '@gt-sales/contracts';
import { z } from 'zod';

import { connectionsReady } from '../automations/connection-store.js';
import type { Scope, WriteScope } from '../tenant-scope.js';
import { appEventPayloadSchema, appsReady } from './emit.js';
import { readAppOptions } from './store.js';

/**
 * What a site's owner manages of its connected apps: the events each one is
 * told and the keys apps work leads with. A key is shown once, when it is made;
 * only its SHA-256 is stored.
 */

/** Greppable, so a leaked key is found and known for ours. */
const KEY_PREFIX = 'gtak_';

/** The key is 256 random bits, so a fast hash is enough. */
export const hashAppKey = (secret: string): string =>
  createHash('sha256').update(secret, 'utf8').digest('hex');

export function generateAppKey(): { secret: string; secretHash: string } {
  const secret = `${KEY_PREFIX}${randomBytes(32).toString('base64url')}`;
  return { secret, secretHash: hashAppKey(secret) };
}

/** A well-formed key from an Authorization header, or undefined. */
export function parseAppKey(authorization: string | undefined): string | undefined {
  if (!authorization || authorization.length > 200) return undefined;
  return /^[Bb]earer (gtak_[A-Za-z0-9_-]{43})$/.exec(authorization)?.[1];
}

/** The permissions of a stored key this version knows. */
export const knownPermissions = (stored: readonly string[]): AppPermission[] =>
  APP_PERMISSIONS.filter((permission) => stored.includes(permission));

export type CreateAppKeyOutcome =
  { status: 'ok'; key: AppKey; secret: string } | { status: 'not_ready' | 'limit_reached' };

export interface ConnectedAppStore {
  list(ctx: Scope): Promise<{ ready: boolean; subscriptions: AppSubscription[]; keys: AppKey[] }>;
  options(ctx: Scope): Promise<Pick<AppOptionsResponse, 'website' | 'leadTypes' | 'emails'>>;
  /** The newest events told to apps, whatever became of them. */
  messages(ctx: Scope): Promise<AppMessage[]>;
  saveSubscription(
    ctx: WriteScope,
    connectionId: string,
    input: SaveAppSubscriptionRequest,
  ): Promise<
    { status: 'ok'; subscription: AppSubscription } | { status: 'not_ready' | 'not_found' }
  >;
  createKey(ctx: WriteScope, input: CreateAppKeyRequest): Promise<CreateAppKeyOutcome>;
  /** Revoking a revoked key answers it as it is; undefined when the site has no such key. */
  revokeKey(ctx: WriteScope, keyId: string): Promise<AppKey | undefined>;
}

function messageStatus(status: string, providerId: string | null): AppMessage['status'] {
  if (status === 'completed') return providerId?.startsWith('skipped:') ? 'skipped' : 'sent';
  return status === 'pending' || status === 'processing' ? 'waiting' : 'failed';
}

type KeyRow = typeof appKeys.$inferSelect;

function toKey(row: KeyRow): AppKey {
  return {
    id: row.id,
    name: row.name,
    permissions: knownPermissions(row.permissions),
    createdAt: row.createdAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
  };
}

async function audit(
  tx: TenantTransaction,
  ctx: WriteScope,
  action: string,
  entity: string,
  entityId: string,
  after: Record<string, unknown>,
): Promise<void> {
  await tx.insert(auditEvents).values({
    workspaceId: ctx.workspaceId,
    actorId: ctx.actorId,
    actorLabel: 'staff actor',
    action,
    entity,
    entityId,
    requestId: ctx.requestId,
    before: null,
    after,
  });
}

export class DatabaseConnectedAppStore implements ConnectedAppStore {
  constructor(private readonly database: Pick<DatabaseClient, 'withTenantTx'> = { withTenantTx }) {}

  list(ctx: Scope) {
    return this.database.withTenantTx(ctx, async (tx) => {
      if (!(await appsReady(tx))) return { ready: false, subscriptions: [], keys: [] };
      const subscriptions = await tx
        .select({ connectionId: appSubscriptions.connectionId, events: appSubscriptions.events })
        .from(appSubscriptions)
        .innerJoin(
          automationConnections,
          and(
            eq(automationConnections.workspaceId, appSubscriptions.workspaceId),
            eq(automationConnections.id, appSubscriptions.connectionId),
            isNull(automationConnections.archivedAt),
          ),
        )
        .where(eq(appSubscriptions.workspaceId, ctx.workspaceId));
      // Working keys first, then the ones revoked lately.
      const keys = await tx
        .select()
        .from(appKeys)
        .where(eq(appKeys.workspaceId, ctx.workspaceId))
        .orderBy(
          sql`${appKeys.revokedAt} desc nulls first`,
          asc(appKeys.createdAt),
          asc(appKeys.id),
        )
        .limit(APP_KEY_MAX * 2);
      return {
        ready: true,
        subscriptions: subscriptions.map((row) => ({
          connectionId: row.connectionId,
          events: z.array(appEventSchema).parse(row.events),
        })),
        keys: keys.map(toKey),
      };
    });
  }

  options(ctx: Scope) {
    return this.database.withTenantTx(ctx, (tx) => readAppOptions(tx, ctx.workspaceId));
  }

  messages(ctx: Scope): Promise<AppMessage[]> {
    return this.database.withTenantTx(ctx, async (tx) => {
      const rows = await tx
        .select({
          id: outboxJobs.id,
          payload: outboxJobs.payload,
          status: outboxJobs.status,
          providerId: outboxJobs.providerId,
          attempts: outboxJobs.attempts,
          errorCode: outboxJobs.lastErrorCode,
          createdAt: outboxJobs.createdAt,
          lastAttemptAt: outboxJobs.lastAttemptAt,
          completedAt: outboxJobs.completedAt,
        })
        .from(outboxJobs)
        .where(
          and(
            eq(outboxJobs.workspaceId, ctx.workspaceId),
            eq(outboxJobs.jobType, APP_EVENT_JOB_TYPE),
          ),
        )
        .orderBy(desc(outboxJobs.createdAt), desc(outboxJobs.id))
        .limit(APP_MESSAGES_MAX);
      if (rows.length === 0) return [];
      const connections = await tx
        .select({ id: automationConnections.id, name: automationConnections.name })
        .from(automationConnections)
        .where(
          and(
            eq(automationConnections.workspaceId, ctx.workspaceId),
            isNull(automationConnections.archivedAt),
          ),
        );
      const names = new Map(connections.map((row) => [row.id, row.name]));
      return rows.flatMap((row): AppMessage[] => {
        const payload = appEventPayloadSchema.safeParse(row.payload);
        if (!payload.success) return [];
        return [
          {
            id: row.id,
            app: names.get(payload.data.connectionId) ?? null,
            event: payload.data.event,
            leadId: payload.data.leadId,
            status: messageStatus(row.status, row.providerId),
            attempts: row.attempts,
            errorCode: row.status === 'completed' ? null : row.errorCode,
            createdAt: row.createdAt.toISOString(),
            lastTriedAt: (row.completedAt ?? row.lastAttemptAt)?.toISOString() ?? null,
          },
        ];
      });
    });
  }

  saveSubscription(ctx: WriteScope, connectionId: string, input: SaveAppSubscriptionRequest) {
    return this.database.withTenantTx(ctx, async (tx) => {
      if (!(await connectionsReady(tx)) || !(await appsReady(tx))) {
        return { status: 'not_ready' as const };
      }
      const [connection] = await tx
        .select({ id: automationConnections.id })
        .from(automationConnections)
        .where(
          and(
            eq(automationConnections.workspaceId, ctx.workspaceId),
            eq(automationConnections.id, connectionId),
            isNull(automationConnections.archivedAt),
          ),
        )
        .for('update');
      if (!connection) return { status: 'not_found' as const };
      const values = { events: input.events, updatedBy: ctx.actorId, updatedAt: new Date() };
      await tx
        .insert(appSubscriptions)
        .values({ workspaceId: ctx.workspaceId, connectionId, ...values })
        .onConflictDoUpdate({ target: appSubscriptions.connectionId, set: values });
      await audit(tx, ctx, 'connected_app.events_changed', 'automation_connection', connectionId, {
        events: input.events,
      });
      return { status: 'ok' as const, subscription: { connectionId, events: input.events } };
    });
  }

  createKey(ctx: WriteScope, input: CreateAppKeyRequest): Promise<CreateAppKeyOutcome> {
    return this.database.withTenantTx(ctx, async (tx): Promise<CreateAppKeyOutcome> => {
      if (!(await appsReady(tx))) return { status: 'not_ready' };
      // One create at a time per site, so two at once cannot pass the limit.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`app_keys:${ctx.workspaceId}`}, 0))`,
      );
      const [working] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(appKeys)
        .where(and(eq(appKeys.workspaceId, ctx.workspaceId), isNull(appKeys.revokedAt)));
      if ((working?.count ?? 0) >= APP_KEY_MAX) return { status: 'limit_reached' };
      const { secret, secretHash } = generateAppKey();
      const [saved] = await tx
        .insert(appKeys)
        .values({
          workspaceId: ctx.workspaceId,
          name: input.name,
          secretHash,
          permissions: input.permissions,
          createdBy: ctx.actorId,
        })
        .returning();
      if (!saved) throw new Error('app key insert did not return a row');
      await audit(tx, ctx, 'connected_app.key_created', 'app_key', saved.id, {
        name: input.name,
        permissions: input.permissions,
      });
      return { status: 'ok', key: toKey(saved), secret };
    });
  }

  revokeKey(ctx: WriteScope, keyId: string): Promise<AppKey | undefined> {
    return this.database.withTenantTx(ctx, async (tx) => {
      if (!(await appsReady(tx))) return undefined;
      const [existing] = await tx
        .select()
        .from(appKeys)
        .where(and(eq(appKeys.workspaceId, ctx.workspaceId), eq(appKeys.id, keyId)))
        .for('update');
      if (!existing || existing.revokedAt) return existing && toKey(existing);
      const [revoked] = await tx
        .update(appKeys)
        .set({ revokedAt: new Date() })
        .where(and(eq(appKeys.workspaceId, ctx.workspaceId), eq(appKeys.id, keyId)))
        .returning();
      if (!revoked) throw new Error('app key update did not return a row');
      await audit(tx, ctx, 'connected_app.key_revoked', 'app_key', keyId, { name: revoked.name });
      return toKey(revoked);
    });
  }
}
