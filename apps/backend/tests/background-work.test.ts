import { describe, expect, it, vi } from 'vitest';

import { createBackgroundWork } from '../src/background-work.js';

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe('createBackgroundWork', () => {
  it('drains only once the running work, and work started meanwhile, has finished', async () => {
    const background = createBackgroundWork();
    const first = deferred();
    const second = deferred();
    let drained = false;
    background.run(() => first.promise);
    const draining = background.drain().then(() => {
      drained = true;
    });
    background.run(() => second.promise);
    first.resolve();
    await new Promise((resolve) => setImmediate(resolve));
    expect(drained).toBe(false);
    second.resolve();
    await draining;
    expect(drained).toBe(true);
  });

  it('reports a failure, thrown or rejected, and never rejects', async () => {
    const onError = vi.fn();
    const background = createBackgroundWork(onError);
    background.run(() => {
      throw new Error('thrown');
    });
    background.run(() => Promise.reject(new Error('rejected')));
    await background.drain();
    expect(onError).toHaveBeenCalledTimes(2);
  });
});
