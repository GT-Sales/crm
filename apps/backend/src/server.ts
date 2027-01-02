import { createErrorTrackerFromEnv, createOwnerAlertChannelFromEnv } from '@gt-sales/adapters';
import { closeDatabase, pingDatabase } from '@gt-sales/db';

import { createApp } from './app.js';
import { backgroundWork } from './background-work.js';
import { isConnectionLevelError, logRequestError } from './http/logger.js';
import {
  createBackendScheduler,
  createDefaultSchedulerDependencies,
  SchedulerConfigurationError,
  type Scheduler,
} from './scheduler.js';
import { createShutdownHandler, registerShutdownHandlers } from './shutdown.js';
import { abortActiveAssistantTurns } from './routes/ai-assistant.js';
import { exitAfterShutdown, registerProcessHandlers } from './process-handlers.js';
import { startDbWatchdog } from './db-watchdog.js';

const port = Number(process.env['PORT'] ?? 4000);

const server = createApp().listen(port, () => {
  console.info(`backend listening on http://localhost:${port}`);
});

/**
 * The scheduler is opt-in (`ENABLE_SCHEDULER=1`) and the HTTP routes must keep
 * serving even if it is misconfigured, so a configuration error is logged
 * through the PII-safe path and the process continues without it.
 */
function startScheduler(): Scheduler | undefined {
  if (process.env['ENABLE_SCHEDULER'] !== '1') return undefined;
  try {
    return createBackendScheduler(createDefaultSchedulerDependencies());
  } catch (error) {
    const code =
      error instanceof SchedulerConfigurationError ? error.code : 'scheduler_start_failed';
    logRequestError({
      requestId: 'scheduler',
      route: 'scheduler',
      code,
      flag: isConnectionLevelError(error) ? 'retryable' : 'not_retryable',
    });
    // The service stays healthy for HTTP while no emails send and no catalogue
    // syncs, so the owner is told directly (fire-and-forget; never blocks boot).
    void createOwnerAlertChannelFromEnv()
      .send({ kind: 'scheduler_not_started', detail: code, occurredAt: new Date().toISOString() })
      .catch(() => {});
    return undefined;
  }
}

const scheduler = startScheduler();
scheduler?.start();

const shutdown = createShutdownHandler({
  server,
  scheduler,
  closeDatabase,
  drainBackground: () => backgroundWork.drain(),
  abortInFlight: abortActiveAssistantTurns,
  exit: (code) => process.exit(code),
});
registerShutdownHandlers(shutdown);
// A frozen database link (every pooled connection hung) is not an exception,
// so nothing else ends the process; the watchdog exits non-zero and Railway
// restarts the service with fresh connections. Off without DATABASE_URL.
const stopForRestart = async () => {
  await Promise.race([
    new Promise<void>((resolve) => server.close(() => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 10_000).unref()),
  ]);
  await scheduler?.stop().catch(() => {});
  // The pool is the stuck part: do not wait on it.
  void closeDatabase().catch(() => {});
};
if (process.env['DATABASE_URL'] && process.env['DB_WATCHDOG'] !== 'off') {
  startDbWatchdog({
    ping: pingDatabase,
    restart: () => exitAfterShutdown(stopForRestart, (code) => process.exit(code)),
  });
}

registerProcessHandlers({
  tracker: createErrorTrackerFromEnv(),
  // The graceful shutdown exits 0 on its own; an uncaught exception must
  // still end non-zero so the platform restarts the service.
  shutdown: async () => {
    await Promise.race([
      new Promise<void>((resolve) => server.close(() => resolve())),
      new Promise<void>((resolve) => setTimeout(resolve, 10_000).unref()),
    ]);
    await scheduler?.stop().catch(() => {});
    await closeDatabase().catch(() => {});
  },
  exit: (code) => process.exit(code),
});
