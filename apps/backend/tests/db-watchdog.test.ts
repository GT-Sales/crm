import { describe, expect, it, vi } from 'vitest';

import { startDbWatchdog } from '../src/db-watchdog.js';

function harness(results: Array<'ok' | 'fail'>) {
  const calls: number[] = [];
  const ping = vi.fn(async (timeoutMs: number) => {
    calls.push(timeoutMs);
    if (results.shift() === 'fail') throw new Error('database_ping_timeout');
  });
  const restart = vi.fn();
  const logs: string[] = [];
  const watchdog = startDbWatchdog({
    ping,
    restart,
    log: (line) => logs.push(line),
    setInterval: () => ({}),
    clearInterval: () => {},
  });
  return { watchdog, ping, restart, logs, calls };
}

describe('database watchdog', () => {
  it('restarts after three failed pings in a row', async () => {
    const h = harness(['fail', 'fail', 'fail']);
    await h.watchdog.check();
    await h.watchdog.check();
    expect(h.restart).not.toHaveBeenCalled();
    await h.watchdog.check();
    expect(h.restart).toHaveBeenCalledTimes(1);
    expect(h.logs.some((l) => l.includes('db_watchdog_restart'))).toBe(true);
  });

  it('a successful ping resets the count', async () => {
    const h = harness(['fail', 'fail', 'ok', 'fail', 'fail']);
    for (let i = 0; i < 5; i += 1) await h.watchdog.check();
    expect(h.restart).not.toHaveBeenCalled();
  });

  it('pings with the bounded timeout and restarts only once', async () => {
    const h = harness(['fail', 'fail', 'fail', 'fail', 'fail']);
    for (let i = 0; i < 5; i += 1) await h.watchdog.check();
    expect(h.restart).toHaveBeenCalledTimes(1);
    expect(h.ping).toHaveBeenCalledTimes(3);
    expect(h.calls.every((ms) => ms === 10_000)).toBe(true);
  });

  it('never logs anything but fixed fields', async () => {
    const h = harness(['fail']);
    await h.watchdog.check();
    expect(h.logs).toEqual([
      JSON.stringify({ level: 'warn', event: 'db_watchdog_ping_failed', failures: 1 }),
    ]);
  });
});
