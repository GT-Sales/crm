import { expect, it, vi } from 'vitest';
import { ReferenceReads } from './reference-reads';

it('shares only matching pending reads and forgets a settled result', async () => {
  const reads = new ReferenceReads<number>();
  const load = vi.fn(async () => 1);
  const first = reads.read('one', 'site', { type: 'lead' }, load);
  expect(reads.read('one', 'site', { type: 'lead' }, load)).toBe(first);
  expect(reads.read('two', 'site', { type: 'lead' }, load)).not.toBe(first);
  expect(reads.read('one', 'other', { type: 'lead' }, load)).not.toBe(first);
  expect(reads.read('one', 'site', { type: 'plan' }, load)).not.toBe(first);
  await first;
  await reads.read('one', 'site', { type: 'lead' }, load);
  expect(load).toHaveBeenCalledTimes(5);
});

it('invalidates on changes and allows retries after a refusal', async () => {
  const reads = new ReferenceReads<number>();
  const load = () => reads.read('one', 'site', null, async () => 1);
  const first = load();
  reads.clear();
  const next = load();
  expect(next).not.toBe(first);
  await next;
  const failure = reads.read('one', 'site', null, async () => {
    throw new Error('denied');
  });
  await expect(failure).rejects.toThrow('denied');
  await expect(load()).resolves.toBe(1);
});

it('bounds pending entries without dropping requests', async () => {
  const reads = new ReferenceReads<number>();
  const load = vi.fn(async () => 1);
  const all = Array.from({ length: 32 }, (_, i) => reads.read('one', 'site', i, load));
  const overflow = () => reads.read('one', 'site', 32, load);
  await Promise.all([...all, overflow(), overflow()]);
  expect(load).toHaveBeenCalledTimes(34);
});
