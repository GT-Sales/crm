import type { ErrorTracker } from '@gt-sales/adapters';

/**
 * Last-resort process handlers (audit L-6). Without them a stray rejection
 * outside a request exits Node, and after Railway's restart cap the service
 * stays down.
 *
 * - An unhandled rejection is logged by a fixed code and reported to the
 *   tracker (whose event scrubs the message); the process keeps serving,
 *   since the failed promise's work is already lost either way.
 * - An uncaught exception leaves the process in an unknown state: it is
 *   logged (with where it was thrown, never its message) and reported the same
 *   way, then the graceful shutdown runs and the process exits non-zero so the
 *   platform restarts it.
 */
export interface ProcessHandlerDependencies {
  tracker: ErrorTracker;
  shutdown: () => Promise<void>;
  exit: (code: number) => void;
  on?: (
    event: 'unhandledRejection' | 'uncaughtException',
    listener: (error: unknown) => void,
  ) => void;
}

/** How long a shutdown that must end in a restart may take before the process ends anyway. */
export const RESTART_DEADLINE_MS = 20_000;

/**
 * Runs a shutdown and then ends the process non-zero, whatever the shutdown
 * does. The deadline timer is deliberately not unref'd: a shutdown step that
 * never settles, with nothing else holding the event loop, would otherwise let
 * Node end by itself with code 0, which an on-failure restart policy leaves
 * down (incident 2027-01-02: the database restarted, the backend crashed and
 * stayed down for 26 minutes).
 */
export function exitAfterShutdown(
  shutdown: () => Promise<void>,
  exit: (code: number) => void,
  deadlineMs: number = RESTART_DEADLINE_MS,
): void {
  let done = false;
  const finish = (): void => {
    if (done) return;
    done = true;
    clearTimeout(deadline);
    exit(1);
  };
  const deadline = setTimeout(finish, deadlineMs);
  void shutdown().finally(finish);
}

/** The stack frames only: the message above them may hold personal data. */
function framesOf(error: unknown): string[] {
  if (!(error instanceof Error) || !error.stack) return [];
  const afterMessage = error.stack.indexOf(error.message) + error.message.length;
  return error.stack
    .slice(afterMessage)
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, 8);
}

function codeOf(error: unknown): string {
  return error instanceof Error && /^[A-Za-z0-9_]{1,64}$/.test(error.name) ? error.name : 'unknown';
}

export function registerProcessHandlers(dependencies: ProcessHandlerDependencies): void {
  const on =
    dependencies.on ??
    ((event: 'unhandledRejection' | 'uncaughtException', listener: (error: unknown) => void) => {
      process.on(event, listener);
    });
  const report = (event: string, error: unknown, at?: string[]) => {
    console.error(JSON.stringify({ event, code: codeOf(error), at }));
    try {
      dependencies.tracker.captureException(error, {
        requestId: event,
        route: 'process',
        release: process.env['RELEASE_SHA'] ?? 'unknown',
        environment: process.env['DEPLOYMENT_ENV'] ?? process.env['NODE_ENV'],
      });
    } catch {
      // Reporting must never be what takes the process down.
    }
  };
  on('unhandledRejection', (reason) => report('unhandled_rejection', reason));
  let crashing = false;
  on('uncaughtException', (error) => {
    report('uncaught_exception', error, framesOf(error));
    if (crashing) return;
    crashing = true;
    exitAfterShutdown(dependencies.shutdown, dependencies.exit);
  });
}
