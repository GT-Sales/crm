import { sql, type SQL } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

import { measurePhase, startPhase } from './timings.js';
import { schema } from './schema.js';
import { postgresSsl, sslModeFromEnv, type SslMode } from './ssl.js';

export * from './schema.js';
export { measurePhase, withStaffTimings } from './timings.js';
export { postgresSsl, sslModeFromEnv, type SslMode } from './ssl.js';

// Opt in explicitly. An extra field in a request body cannot change the limit.
export const statementTimeoutMs = Symbol('statementTimeoutMs');

export interface TenantContext {
  [statementTimeoutMs]?: number;
  workspaceId: string;
  actorId: string;
}

export interface DatabaseClientOptions {
  connectionString: string;
  ssl?: SslMode;
  maxConnections?: number;
}

export type Database = PostgresJsDatabase<typeof schema>;
export type TenantTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export interface WebsiteCredentialResolution {
  /** The credential's own row id — used as `actorId` for its tenant writes (no human actor exists). */
  credentialId: string;
  workspaceId: string;
  scopes: string[];
  revoked: boolean;
}

/** A connected app's key as the pre-tenant lookup answers it (migration 0075). */
export interface AppKeyResolution {
  /** The key's own row id, the actor of what is done with it. */
  keyId: string;
  workspaceId: string;
  name: string;
  permissions: string[];
  revoked: boolean;
  /** Its last use is not noted in the last five minutes. */
  useDue: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

export interface RateLimitInput {
  bucketKey: string;
  windowSeconds: number;
  maxCount: number;
}

/** A staff member's membership in one site, as `app.staff_access_snapshot` returns it (unvalidated). */
export interface StaffAccessRow {
  membershipId: string;
  status: string;
  roleNames: string[];
  permissionRows: Array<{ name: string; effect: string }>;
}

export interface DatabaseClient {
  db: Database;
  withActorTx<T>(actorId: string, fn: (tx: TenantTransaction) => Promise<T> | T): Promise<T>;
  withTenantTx<T>(ctx: TenantContext, fn: (tx: TenantTransaction) => Promise<T> | T): Promise<T>;
  resolveWebsiteCredential(secretHash: string): Promise<WebsiteCredentialResolution | undefined>;
  resolveAppKey(secretHash: string): Promise<AppKeyResolution | undefined>;
  rateLimitHit(input: RateLimitInput): Promise<RateLimitResult>;
  /**
   * Pre-sign-in: whether the address has a staff invitation still claimable
   * (pending, sent in the last 14 days). Yes/no only; migration 0055.
   */
  hasPendingStaffInvitation(email: string): Promise<boolean>;
  /** Whether the address already signs in as active staff somewhere (migration 0055). */
  staffHasAccount(email: string): Promise<boolean>;
  /** The actor's staff membership in the site, any status; undefined when there is none. */
  staffAccessSnapshot(ctx: TenantContext): Promise<StaffAccessRow | undefined>;
  /** One `select 1` round trip, refused after `timeoutMs` (the readiness check). */
  ping(timeoutMs: number): Promise<void>;
  close(): Promise<void>;
}

interface CredentialRow {
  [key: string]: unknown;
  id: string;
  workspaceId: string;
  scopes: string[];
  revoked: boolean;
}

interface RateLimitRow {
  [key: string]: unknown;
  allowed: boolean;
  retryAfterSeconds: number;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidLiteral(value: string): string {
  if (!UUID_PATTERN.test(value)) throw new Error('tenant context ids must be UUIDs');
  return `'${value}'`;
}

/**
 * The statement that opens every transaction's tenant context.
 * set_config(..., true) is PostgreSQL's equivalent of SET LOCAL: the values
 * vanish at transaction end.
 *
 * The ids are literals, not bind parameters. With prepared statements off
 * (see `createDatabaseClient`), postgres-js sends a statement that has bind
 * parameters in two round trips, describing the parameters first, and the
 * pooler is a long way off; a statement without them takes one. Only a UUID
 * gets through, and a UUID has no quote to end the literal with.
 */
/**
 * Every tenant transaction's default limits (audit L-8): one slow statement or
 * a transaction left open could otherwise hold one of the few pooled
 * connections until the pooler gives up, and stall intake. A read that needs
 * longer can still set its own `statement_timeout` with `set_config(…, true)`
 * after this, which wins for the rest of the transaction.
 */
export const TENANT_STATEMENT_TIMEOUT_MS = 15_000;
export const TENANT_IDLE_IN_TRANSACTION_TIMEOUT_MS = 30_000;

export function tenantContextStatement(ctx: {
  workspaceId?: string;
  actorId: string;
  [statementTimeoutMs]?: number;
}): string {
  const timeout = ctx[statementTimeoutMs] ?? TENANT_STATEMENT_TIMEOUT_MS;
  // Only a bounded positive integer can reach the unparameterized statement.
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > TENANT_STATEMENT_TIMEOUT_MS) {
    throw new Error('invalid tenant statement timeout');
  }
  const settings: string[] = [];
  if (ctx.workspaceId !== undefined) {
    settings.push(`set_config('app.workspace_id', ${uuidLiteral(ctx.workspaceId)}, true)`);
  }
  settings.push(`set_config('app.actor_id', ${uuidLiteral(ctx.actorId)}, true)`);
  settings.push(`set_config('statement_timeout', '${timeout}', true)`);
  settings.push(
    `set_config('idle_in_transaction_session_timeout', '${TENANT_IDLE_IN_TRANSACTION_TIMEOUT_MS}', true)`,
  );
  return `select ${settings.join(', ')}`;
}

/**
 * The open transaction's site id, read back from its tenant context, for a
 * statement whose only bind parameter would be that id: without it the
 * statement skips the describe round trip (see `tenantContextStatement`). RLS
 * reads the same setting, so the statement sees exactly the rows it would
 * have seen.
 */
export const contextWorkspaceId = sql.raw(
  `nullif(current_setting('app.workspace_id', true), '')::uuid`,
);

/**
 * A UUID as a literal, for a statement that then needs no bind parameters and
 * so no describe round trip (see `tenantContextStatement`); throws on anything else.
 */
export const uuidSql = (value: string): SQL => sql.raw(`${uuidLiteral(value)}::uuid`);

/** What a rate-limit key may hold to travel as a literal: no quote, no backslash, nothing else. */
const LITERAL_BUCKET_KEY = /^[A-Za-z0-9:._-]{1,200}$/;

/**
 * One hit on a rate-limit window. Every staff request starts with this
 * statement, so a key of plain characters (a prefix, an IP address, ids and
 * hashes) and integer limits travel as literals, one round trip instead of
 * two (see `tenantContextStatement`); any other key is bound as before.
 */
export function rateLimitStatement({ bucketKey, windowSeconds, maxCount }: RateLimitInput): SQL {
  const columns = 'allowed, retry_after_seconds as "retryAfterSeconds"';
  if (
    LITERAL_BUCKET_KEY.test(bucketKey) &&
    Number.isSafeInteger(windowSeconds) &&
    Number.isSafeInteger(maxCount)
  ) {
    return sql.raw(
      `select ${columns} from app.rate_limit_hit('${bucketKey}', ${windowSeconds}, ${maxCount})`,
    );
  }
  return sql`select ${sql.raw(columns)} from app.rate_limit_hit(${bucketKey}, ${windowSeconds}, ${maxCount})`;
}

/**
 * Connection hygiene for the pooled runtime (incident 2026-11-13: a network
 * blip between Railway and the Supabase pooler left all 8 pooled connections
 * half-open, each "idle in transaction" after its `begin`, and every request,
 * staff sign-in included, waited on them until someone ended them by hand).
 * Nothing here is allowed to wait forever: a connection that cannot connect in
 * 10 s fails, TCP keepalive starts probing a silent peer after 15 s, and every
 * connection is replaced after 30 minutes. The database side has the matching
 * guard: role `app_runtime` carries `idle_in_transaction_session_timeout = 30s`
 * (docs/RUNBOOKS/database.md).
 *
 * An idle connection is kept for 10 minutes. Opening one costs a request 600
 * to 900 ms, and with the earlier 20 s about one staff request in five paid it
 * (production, 2026-12-24). Supavisor does not close idle clients itself, and
 * an idle client in transaction mode holds no database connection.
 */
export const RUNTIME_CONNECTION_TIMEOUTS = {
  connect_timeout: 10,
  idle_timeout: 60 * 10,
  max_lifetime: 60 * 30,
  keep_alive: 15,
} as const;

/**
 * One statement in flight per connection. By default postgres.js writes the
 * next statement (often another request's `begin`) behind a parameterless one
 * that is still unanswered. Supavisor in transaction mode takes the server
 * connection back at the first answer, so that `begin` is left open on it
 * with its reply lost: the request hangs until the 30 s
 * idle-in-transaction timeout, and whoever gets the server connection next is
 * inside someone else's transaction (incidents 2026-12-21 to 2026-12-23).
 *
 * `0` needs patches/postgres@3.4.9.patch: unpatched, `begin` fails with
 * UNSAFE_TRANSACTION (porsager/postgres#1264), and `1` still lets one through.
 */
const NO_PIPELINING = { max_pipeline: 0 } as const;

function createClient(options: DatabaseClientOptions) {
  return postgres(options.connectionString, {
    max: options.maxConnections ?? 1,
    ...RUNTIME_CONNECTION_TIMEOUTS,
    ...NO_PIPELINING,
    prepare: false,
    ssl: postgresSsl(options.ssl, process.env.DATABASE_SSL_CA),
  });
}

/**
 * Creates the runtime client. The backend is a long-lived Railway process
 * (HTTP server plus the in-process scheduler) that shares one small
 * application-side pool, sized by `DATABASE_POOL_MAX` (see `runtimePoolMax`),
 * through the Supabase transaction-mode pooler. Supavisor transaction mode does
 * not support named prepared statements, so `prepare` is always disabled.
 */
export function createDatabaseClient(options: DatabaseClientOptions): DatabaseClient {
  const sqlClient = createClient(options);
  const db = drizzle(sqlClient, { schema });

  function transaction<T>(
    context: { actorId: string; workspaceId?: string },
    run: (tx: TenantTransaction) => Promise<T> | T,
  ): Promise<T> {
    // Drizzle enters this callback after checkout and BEGIN. The driver
    // does not expose a separate pool wait time here.
    const acquired = startPhase('poolAndBeginMs');
    return db.transaction(async (tx) => {
      acquired();
      await measurePhase('contextMs', () => tx.execute(sql.raw(tenantContextStatement(context))));
      return measurePhase('workMs', () => run(tx));
    });
  }

  return {
    db,
    withActorTx: (actorId, fn) => transaction({ actorId }, fn),
    withTenantTx: transaction,
    // Pre-tenant website bootstrap: resolve a credential
    // to its own workspace/scopes/revocation through the SECURITY DEFINER
    // function without any caller-supplied workspace and without tenant context.
    resolveWebsiteCredential: async (secretHash) => {
      const rows = await db.execute<CredentialRow>(sql`
        select
          id,
          workspace_id as "workspaceId",
          scopes,
          revoked
        from app.resolve_website_credential(${secretHash})
      `);
      const row = rows[0];
      return row
        ? {
            credentialId: row.id,
            workspaceId: row.workspaceId,
            scopes: row.scopes,
            revoked: row.revoked,
          }
        : undefined;
    },
    resolveAppKey: async (secretHash) => {
      const rows = await db.execute<{ [key: string]: unknown } & AppKeyResolution>(sql`
        select
          id as "keyId",
          workspace_id as "workspaceId",
          name,
          permissions,
          revoked,
          use_due as "useDue"
        from app.resolve_app_key(${secretHash})
      `);
      return rows[0];
    },
    rateLimitHit: async (input) => {
      const rows = await db.execute<RateLimitRow>(rateLimitStatement(input));
      const row = rows[0];
      if (!row) throw new Error('rate_limit_hit returned no row');
      return { allowed: row.allowed, retryAfterSeconds: row.retryAfterSeconds };
    },
    hasPendingStaffInvitation: async (email) => {
      const rows = await db.execute<{ [key: string]: unknown; invited: boolean }>(
        sql`select app.has_pending_staff_invitation(${email}) as invited`,
      );
      return rows[0]?.invited === true;
    },
    staffHasAccount: async (email) => {
      const rows = await db.execute<{ [key: string]: unknown; exists: boolean }>(
        sql`select app.staff_has_account(${email}) as exists`,
      );
      return rows[0]?.exists === true;
    },
    // Every staff request's authorization read: one autocommit call with the
    // ids as literals, so one round trip instead of a transaction's four.
    staffAccessSnapshot: (ctx) =>
      measurePhase('accessMs', async () => {
        const rows = await db.execute<StaffAccessRow & { [key: string]: unknown }>(
          sql.raw(`
            select
              membership_id as "membershipId",
              status,
              role_names as "roleNames",
              permission_rows as "permissionRows"
            from app.staff_access_snapshot(${uuidLiteral(ctx.workspaceId)}, ${uuidLiteral(ctx.actorId)})
          `),
        );
        return rows[0];
      }),
    ping: async (timeoutMs) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          sqlClient`select 1`,
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('database_ping_timeout')), timeoutMs);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
    close: () => sqlClient.end(),
  };
}

let defaultClient: DatabaseClient | undefined;

function runtimeSsl(): SslMode {
  return sslModeFromEnv('DATABASE_SSL_MODE', process.env.DATABASE_SSL_MODE);
}

const DEFAULT_POOL_MAX = 8;

/**
 * Shared-pool size for the long-lived backend. `DATABASE_POOL_MAX` must be an
 * integer from 1 to 50; anything else falls back to 8, which stays well below
 * the Supabase pooler's per-project client limit for one replica.
 */
export function runtimePoolMax(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.DATABASE_POOL_MAX?.trim();
  if (!raw) return DEFAULT_POOL_MAX;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 1 && value <= 50 ? value : DEFAULT_POOL_MAX;
}

function getDefaultClient(): DatabaseClient {
  if (defaultClient) return defaultClient;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  defaultClient = createDatabaseClient({
    connectionString,
    ssl: runtimeSsl(),
    maxConnections: runtimePoolMax(),
  });
  return defaultClient;
}

/**
 * Closes the shared runtime pool and clears the cached client. Intended for
 * graceful process shutdown (SIGTERM/SIGINT) on a long-lived host such as
 * Railway; a serverless instance simply lets the pool idle out. Safe to call
 * when no client was ever created. A later call recreates a fresh client.
 */
export async function closeDatabase(): Promise<void> {
  const client = defaultClient;
  defaultClient = undefined;
  if (client) await client.close();
}

/**
 * Runs exactly one tenant unit of work in a transaction on the pooled runtime
 * connection. Commit/rollback and tenant-context cleanup are automatic.
 */
export function withTenantTx<T>(
  ctx: TenantContext,
  fn: (tx: TenantTransaction) => Promise<T> | T,
): Promise<T> {
  return getDefaultClient().withTenantTx(ctx, fn);
}

/** Runs the narrow pre-tenant staff bootstrap functions as a verified actor. */
export function withActorTx<T>(
  actorId: string,
  fn: (tx: TenantTransaction) => Promise<T> | T,
): Promise<T> {
  return getDefaultClient().withActorTx(actorId, fn);
}

/** Website bootstrap: resolve a credential secret hash to its workspace/scopes/revocation. */
export function resolveWebsiteCredential(
  secretHash: string,
): Promise<WebsiteCredentialResolution | undefined> {
  return getDefaultClient().resolveWebsiteCredential(secretHash);
}

/** Connected apps: resolve a key's hash to its site, name and permissions. */
export function resolveAppKey(secretHash: string): Promise<AppKeyResolution | undefined> {
  return getDefaultClient().resolveAppKey(secretHash);
}

/** Records one hit against a bounded per-key rate-limit window and reports whether it is allowed. */
export function rateLimitHit(input: RateLimitInput): Promise<RateLimitResult> {
  return getDefaultClient().rateLimitHit(input);
}

/** Whether the address has a claimable staff invitation (the public /join check). */
export function hasPendingStaffInvitation(email: string): Promise<boolean> {
  return getDefaultClient().hasPendingStaffInvitation(email);
}

/** Whether the address already signs in as active staff somewhere. */
export function staffHasAccount(email: string): Promise<boolean> {
  return getDefaultClient().staffHasAccount(email);
}

/** Readiness: one round trip on the shared pool. Throws without `DATABASE_URL`. */
export function pingDatabase(timeoutMs: number): Promise<void> {
  return getDefaultClient().ping(timeoutMs);
}

/** Staff authorization read: the actor's membership in the site, in one call. */
export function staffAccessSnapshot(ctx: TenantContext): Promise<StaffAccessRow | undefined> {
  return getDefaultClient().staffAccessSnapshot(ctx);
}
