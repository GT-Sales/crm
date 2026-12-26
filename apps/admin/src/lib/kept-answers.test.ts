import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearKeptAnswers, KeptAnswers } from './kept-answers';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('KeptAnswers', () => {
  it('gives back what was kept, until it is too old or the person changes', () => {
    const store = new KeptAnswers<string>();
    store.keep('a', 'first');
    expect(store.peek('a')).toBe('first');
    expect(store.peek('b')).toBeUndefined();

    // Showing the same answer again does not make it newer.
    vi.advanceTimersByTime(9 * 60_000);
    store.keep('a', 'first');
    vi.advanceTimersByTime(60_000);
    expect(store.peek('a')).toBeUndefined();

    store.keep('a', 'second');
    clearKeptAnswers();
    expect(store.peek('a')).toBeUndefined();
  });

  it('keeps only the newest few', () => {
    const store = new KeptAnswers<number>(2);
    store.keep('a', 1);
    store.keep('b', 2);
    store.keep('c', 3);
    expect(store.peek('a')).toBeUndefined();
    expect(store.peek('c')).toBe(3);
  });

  it('reads one thing ahead at a time and hands it over once', async () => {
    const store = new KeptAnswers<string>();
    let answer: (value: string) => void = () => undefined;
    store.readAhead('a', () => new Promise<string>((resolve) => (answer = resolve)));
    const second = vi.fn(async () => 'b');
    store.readAhead('b', second);
    expect(second).not.toHaveBeenCalled();

    const taken = store.takeAhead('a');
    answer('lead a');
    await expect(taken).resolves.toBe('lead a');
    expect(store.takeAhead('a')).toBeUndefined();
  });

  it('drops an answer read ahead that is stale, or older than a change', () => {
    const store = new KeptAnswers<string>();
    store.readAhead('a', async () => 'a');
    vi.advanceTimersByTime(5_000);
    expect(store.takeAhead('a')).toBeUndefined();

    const other = new KeptAnswers<string>();
    other.readAhead('a', async () => 'a');
    other.dropAhead();
    expect(other.takeAhead('a')).toBeUndefined();
  });
});
