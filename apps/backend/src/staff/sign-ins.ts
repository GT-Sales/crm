import { uuidSql, withActorTx, type TenantTransaction } from '@gt-sales/db';
import { sql } from 'drizzle-orm';

/**
 * Whether the database records sign-ins (migrations 0066 and 0067). The backend
 * may deploy before an owner applies them by hand (docs/RUNBOOKS/database.md).
 * Present stays present; absent is asked again after five minutes.
 */
const RECHECK_MS = 5 * 60_000;
let state: { ready: boolean; at: number } | undefined;

export async function signInsReady(tx: Pick<TenantTransaction, 'execute'>): Promise<boolean> {
  const now = Date.now();
  if (state && (state.ready || now - state.at < RECHECK_MS)) return state.ready;
  const [row] = await tx.execute<{ ready: boolean }>(sql`
    select to_regprocedure('app.record_staff_sign_in(uuid)') is not null
      and to_regprocedure('app.central_staff_sign_ins(uuid,bigint,uuid,integer)') is not null
      as ready
  `);
  state = { ready: row?.ready === true, at: now };
  return state.ready;
}

/** Sessions this process has already recorded, so a page load costs nothing more. */
const recorded = new Set<string>();
const RECORDED_MAX = 1_000;

/**
 * Records a sign-in the first time its Auth session is seen; the database keeps
 * one row per session. A person who stays signed in has one, however often they
 * open the CRM.
 */
export async function recordStaffSignIn(actorId: string, sessionId: string): Promise<void> {
  if (recorded.has(sessionId)) return;
  const saved = await withActorTx(actorId, async (tx) => {
    if (!(await signInsReady(tx))) return false;
    await tx.execute(sql`select app.record_staff_sign_in(${uuidSql(sessionId)})`);
    return true;
  });
  if (!saved) return;
  if (recorded.size >= RECORDED_MAX) recorded.clear();
  recorded.add(sessionId);
}
