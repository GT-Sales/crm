import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { BackendError } from './api';
import { KeptAnswers } from './kept-answers';
import { useResource } from './use-resource';

/** A read answered by hand. */
function reads() {
  const waiting: { resolve(value: string): void; reject(error: unknown): void }[] = [];
  const load = vi.fn(
    () => new Promise<string>((resolve, reject) => waiting.push({ resolve, reject })),
  );
  return {
    load,
    answer: (value: string) => act(async () => waiting.shift()?.resolve(value)),
    refuse: (error: unknown) => act(async () => waiting.shift()?.reject(error)),
  };
}

describe('useResource with kept answers', () => {
  it('opens with what was last shown, asks again and shows the new answer', async () => {
    const store = new KeptAnswers<string>();
    const first = reads();
    const visit = renderHook(() => useResource(first.load, undefined, { store, key: 'site' }));
    expect(visit.result.current.data).toBeUndefined();
    await first.answer('old');
    visit.unmount();

    const second = reads();
    const { result } = renderHook(() =>
      useResource(second.load, undefined, { store, key: 'site' }),
    );
    expect(result.current.data).toBe('old');
    expect(second.load).toHaveBeenCalledTimes(1);
    await second.answer('new');
    expect(result.current.data).toBe('new');
    expect(store.peek('site')).toBe('new');
  });

  it('takes a kept answer off the screen when the backend refuses', async () => {
    const store = new KeptAnswers<string>();
    store.keep('site', 'secret');
    const { load, refuse } = reads();
    const { result } = renderHook(() => useResource(load, undefined, { store, key: 'site' }));
    expect(result.current.data).toBe('secret');
    await refuse(new BackendError('permission_denied', 403, 'req_1'));
    expect(result.current.data).toBeUndefined();
    expect(result.current.error).toBe('permission_denied');
    expect(store.peek('site')).toBeUndefined();
  });

  it('never keeps one key’s answer under another', async () => {
    const store = new KeptAnswers<string>();
    const a = reads();
    const b = reads();
    const { result, rerender } = renderHook(
      ({ key, load }) => useResource(load, undefined, { store, key }),
      { initialProps: { key: 'a', load: a.load } },
    );
    await a.answer('answer a');
    rerender({ key: 'b', load: b.load });
    // The last list stays until this one's is here, as before.
    expect(result.current.data).toBe('answer a');
    act(() => result.current.mutate((value) => `${value}, changed`));
    expect(store.peek('b')).toBeUndefined();
    expect(store.peek('a')).toBe('answer a, changed');
  });

  it('asks again rather than undo a change made while it was reading', async () => {
    const store = new KeptAnswers<string>();
    store.keep('site', 'before');
    const { load, answer } = reads();
    const { result } = renderHook(() => useResource(load, undefined, { store, key: 'site' }));
    act(() => result.current.mutate(() => 'changed'));
    await answer('before');
    expect(result.current.data).toBe('changed');
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await answer('changed, as saved');
    expect(result.current.data).toBe('changed, as saved');
  });

  it('uses an answer read ahead instead of asking twice', async () => {
    const store = new KeptAnswers<string>();
    store.readAhead('site', async () => 'read ahead');
    const { load } = reads();
    const { result } = renderHook(() => useResource(load, undefined, { store, key: 'site' }));
    await waitFor(() => expect(result.current.data).toBe('read ahead'));
    expect(load).not.toHaveBeenCalled();
  });
});
