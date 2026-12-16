import { expect, it } from 'vitest';
import { measurePhase, withStaffTimings } from '../src/timings.js';

it('keeps overlapping requests separate and records failures without their contents', async () => {
  const first = {};
  const second = {};
  const error = new Error('private detail');
  const read = withStaffTimings(first, () => measurePhase('authMs', () => Promise.resolve(7)));
  const failed = withStaffTimings(second, () =>
    measurePhase('workMs', () => Promise.reject(error)),
  );
  await expect(read).resolves.toBe(7);
  await expect(failed).rejects.toBe(error);
  await measurePhase('accessMs', () => Promise.resolve());
  expect(first).toEqual({ authMs: expect.any(Number) });
  expect(second).toEqual({ workMs: expect.any(Number) });
});
