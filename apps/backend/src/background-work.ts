/**
 * Work a request starts and does not wait for. Only for work that is already
 * durable elsewhere: a submit's flows are queued in the database before the
 * submit commits, and the automations tick runs any that never finished here.
 * Shutdown waits for it (`drain`) before the database pool closes.
 */
export interface BackgroundWork {
  run(work: () => Promise<void>): void;
  /** Resolves once nothing is running, work started meanwhile included. */
  drain(): Promise<void>;
}

export function createBackgroundWork(
  onError: (error: unknown) => void = () => undefined,
): BackgroundWork {
  const running = new Set<Promise<void>>();
  return {
    run(work) {
      const task = Promise.resolve()
        .then(work)
        .catch(onError)
        .finally(() => running.delete(task));
      running.add(task);
    },
    async drain() {
      while (running.size > 0) await Promise.allSettled(running);
    },
  };
}

/** The process's own, shared by the website routes and the shutdown. */
export const backgroundWork = createBackgroundWork((error) => {
  // The name only: a message could carry a customer's data.
  console.warn(
    JSON.stringify({
      event: 'background_work_failed',
      code: error instanceof Error ? error.name : 'unknown',
    }),
  );
});
