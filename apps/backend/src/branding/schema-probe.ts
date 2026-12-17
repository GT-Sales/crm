import { sql } from 'drizzle-orm';
import type { TenantTransaction } from '@gt-sales/db';

/**
 * Whether the database has site branding (migrations 0057 and 0058). The admin
 * may deploy before an owner applies them by hand (docs/RUNBOOKS/database.md):
 * until then the workspace list carries no branding and a save answers
 * `branding_not_ready`, instead of failing the sign-in or a 500. Like
 * `leads/submitted-at-schema.ts` it asks the catalogue and caches the answer:
 * present stays present (migrations are never rolled back), absent is asked
 * again after five minutes.
 */
export const BRANDING_RECHECK_MS = 5 * 60_000;
let state: { ready: boolean; at: number } | undefined;

export async function brandingReady(tx: Pick<TenantTransaction, 'execute'>): Promise<boolean> {
  const now = Date.now();
  if (state && (state.ready || now - state.at < BRANDING_RECHECK_MS)) return state.ready;
  const [row] = await tx.execute<{ ready: boolean }>(sql`
    select to_regprocedure('app.list_staff_workspace_branding()') is not null as ready
  `);
  state = { ready: row?.ready === true, at: now };
  return state.ready;
}
