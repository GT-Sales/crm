import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GetWorkspaceLeadResponse } from '@gt-sales/contracts';

import { isBusy, resetActivityForTests } from './activity';
import { clearPrefetchedLead, prefetchLead, takePrefetchedLead } from './lead-prefetch';

// Only passed through, so an empty stand-in will do.
const record = (requestId: string): GetWorkspaceLeadResponse =>
  Object.assign(JSON.parse('{}'), { requestId });

beforeEach(() => {
  vi.useFakeTimers();
  clearPrefetchedLead();
  resetActivityForTests();
});
afterEach(() => vi.useRealTimers());

it('hands over the lead read ahead, once', async () => {
  prefetchLead('a', async () => record('ahead'));
  const load = vi.fn(async () => record('now'));
  expect(await takePrefetchedLead('a', load)).toEqual(record('ahead'));
  expect(load).not.toHaveBeenCalled();
  expect(await takePrefetchedLead('a', load)).toEqual(record('now'));
});

it('counts a read still on its way as loading only once it is wanted', async () => {
  let answer!: (value: GetWorkspaceLeadResponse) => void;
  prefetchLead('a', () => new Promise((resolve) => (answer = resolve)));
  expect(isBusy()).toBe(false);
  const taken = takePrefetchedLead('a', async () => record('now'));
  expect(isBusy()).toBe(true);
  answer(record('ahead'));
  expect(await taken).toEqual(record('ahead'));
  expect(isBusy()).toBe(false);
});

it('leaves the loading bar alone for a quiet click', async () => {
  let answer!: (value: GetWorkspaceLeadResponse) => void;
  prefetchLead('a', () => new Promise((resolve) => (answer = resolve)));
  const taken = takePrefetchedLead('a', async () => record('now'), { quiet: true });
  expect(isBusy()).toBe(false);
  answer(record('ahead'));
  expect(await taken).toEqual(record('ahead'));
});

it('reads again for another lead, after five seconds, after a change and after a failure', async () => {
  const now = async () => record('now');
  const ahead = async () => record('ahead');
  prefetchLead('a', ahead);
  expect(await takePrefetchedLead('b', now)).toEqual(record('now'));
  vi.advanceTimersByTime(5_000);
  expect(await takePrefetchedLead('a', now)).toEqual(record('now'));
  prefetchLead('a', ahead);
  clearPrefetchedLead();
  expect(await takePrefetchedLead('a', now)).toEqual(record('now'));
  prefetchLead('a', () => Promise.reject(new Error('offline')));
  expect(await takePrefetchedLead('a', now)).toEqual(record('now'));
});

it('runs one read at a time while the pointer moves down the list', async () => {
  let answer!: (value: GetWorkspaceLeadResponse) => void;
  prefetchLead('a', () => new Promise((resolve) => (answer = resolve)));
  const second = vi.fn(async () => record('b'));
  prefetchLead('b', second);
  expect(second).not.toHaveBeenCalled();
  answer(record('a'));
  await vi.advanceTimersByTimeAsync(0);
  prefetchLead('b', second);
  expect(second).toHaveBeenCalledOnce();
});

it('reads nothing ahead on a slow connection', async () => {
  const ahead = vi.fn(async () => record('ahead'));
  Object.defineProperty(navigator, 'connection', {
    configurable: true,
    value: { effectiveType: '3g' },
  });
  try {
    prefetchLead('a', ahead);
  } finally {
    Reflect.deleteProperty(navigator, 'connection');
  }
  expect(ahead).not.toHaveBeenCalled();
  prefetchLead('a', ahead);
  expect(ahead).toHaveBeenCalledTimes(1);
});
