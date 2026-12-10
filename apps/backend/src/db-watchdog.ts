/**
 * Restarts the process when the database link stays frozen (incident
 * 2026-12-10: from 15:43 UTC every pooled connection to the Supabase pooler
 * hung mid-statement, waiting on a peer that never answered. Statement
 * timeouts never fire for a statement the server is still waiting to receive,
 * so staff sign-in, website intake and careers all hung for two hours until
 * the service was restarted by hand; a restart's fresh connections worked at
 * once).
 *
 * Every `intervalMs` the watchdog runs one bounded ping on the shared pool.
 * After `maxFailures` failures in a row it logs `db_watchdog_restart` and calls
 * `restart`, which shuts down and exits non-zero so Railway restarts the
 * service with new connections. One failed ping (a deploy, a short blip) does
 * nothing; a success resets the count.
 */
/** A timer handle: Node's, or a test's stand-in. */
export type IntervalHandle = NodeJS.Timeout | { unref?: () => void };

export interface DbWatchdogOptions {
  ping: (timeoutMs: number) => Promise<void>;
  restart: () => void;
  intervalMs?: number;
  pingTimeoutMs?: number;
  maxFailures?: number;
  log?: (line: string) => void;
  setInterval?: (fn: () => void, ms: number) => IntervalHandle;
  clearInterval?: (handle: IntervalHandle) => void;
}

export const DB_WATCHDOG_DEFAULTS = {
  intervalMs: 30_000,
  pingTimeoutMs: 10_000,
  maxFailures: 3,
} as const;

export interface DbWatchdog {
  /** Runs one check now; resolves once it has been counted. */
  check(): Promise<void>;
  stop(): void;
}

export function startDbWatchdog(options: DbWatchdogOptions): DbWatchdog {
  const intervalMs = options.intervalMs ?? DB_WATCHDOG_DEFAULTS.intervalMs;
  const pingTimeoutMs = options.pingTimeoutMs ?? DB_WATCHDOG_DEFAULTS.pingTimeoutMs;
  const maxFailures = options.maxFailures ?? DB_WATCHDOG_DEFAULTS.maxFailures;
  const log = options.log ?? ((line: string) => console.error(line));
  const every = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const clear =
    options.clearInterval ??
    ((handle: IntervalHandle) => {
      if (typeof handle === 'object' && 'ref' in handle) clearInterval(handle);
    });
  let failures = 0;
  let running = false;
  let restarted = false;

  const check = async () => {
    if (running || restarted) return;
    running = true;
    try {
      await options.ping(pingTimeoutMs);
      failures = 0;
    } catch {
      failures += 1;
      log(JSON.stringify({ level: 'warn', event: 'db_watchdog_ping_failed', failures }));
      if (failures >= maxFailures) {
        restarted = true;
        log(JSON.stringify({ level: 'error', event: 'db_watchdog_restart', failures }));
        options.restart();
      }
    } finally {
      running = false;
    }
  };

  const handle = every(() => {
    void check();
  }, intervalMs);
  handle.unref?.();

  return {
    check,
    stop: () => clear(handle),
  };
}
