'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

import { BackendError } from './api';
import type { KeptAnswers } from './kept-answers';

/** The contract error code of a failed call, or `internal_error` for anything else. */
export function errorReason(error: unknown): string {
  return error instanceof BackendError ? error.code : 'internal_error';
}

/** The strings a failed call's `details[key]` lists (`missing` on `documents_incomplete`), or none. */
export function errorDetailList(error: unknown, key: string): readonly string[] {
  const value = error instanceof BackendError ? error.details?.[key] : undefined;
  return Array.isArray(value)
    ? value.filter((entry: unknown): entry is string => typeof entry === 'string')
    : [];
}

export interface Resource<T> {
  /** The newest answer, kept while a later load is on its way or after it fails. */
  data: T | undefined;
  /** The failed load's error code; cleared by the next load. */
  error: string | undefined;
  /**
   * The failed load's original error (a `BackendError`, a network `TypeError`,
   * a timeout), for `describeError`, which tells an outage from a refusal;
   * cleared by the next load.
   */
  failure: unknown;
  loading: boolean;
  reload(): Promise<void>;
  /** Replace the loaded value in place, for an optimistic or a server-confirmed change. */
  mutate(update: (current: T) => T): void;
}

/** Where a resource keeps its answers between visits, and the key for this one. */
export interface Kept<T> {
  store: KeptAnswers<T>;
  /** Undefined while the site is not known yet: nothing is shown or kept. */
  key: string | undefined;
}

interface Held<T> {
  /** The key the value answers, so a change is never kept under another. */
  key: string | undefined;
  value: T;
  /** The backend gave it during this visit; otherwise it is from an earlier one. */
  confirmed: boolean;
}

/** The signed-in person may not see this (any more). */
function accessRefused(error: unknown): boolean {
  return error instanceof BackendError && (error.status === 401 || error.status === 403);
}

/**
 * Loads `load()` whenever it changes (memoise it with `useCallback`), keeping
 * only the newest answer: a slow response to an earlier filter can never
 * overwrite a newer one. `undefined` (no session or site yet) loads nothing. `initial` is shown
 * until the first answer arrives.
 *
 * With `kept`, what was last shown under its key is on screen at once and the
 * answer replaces it; if the backend refuses instead, it is taken away. The
 * key must change with everything the answer depends on.
 */
export function useResource<T>(
  load: (() => Promise<T>) | undefined,
  initial?: T,
  kept?: Kept<T>,
): Resource<T> {
  const store = kept?.store;
  const key = kept?.key;
  const [held, setHeld] = useState<Held<T> | undefined>(() => {
    const value = initial ?? (key === undefined ? undefined : store?.peek(key));
    return value === undefined ? undefined : { key, value, confirmed: false };
  });
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<unknown>();
  const [loading, setLoading] = useState(false);
  const version = useRef(0);
  const changes = useRef(0);

  const read = useCallback(
    async (opening: boolean) => {
      if (!load) return;
      const current = ++version.current;
      setLoading(true);
      setError(undefined);
      setFailure(undefined);
      try {
        let ahead = opening && key !== undefined ? store?.takeAhead(key) : undefined;
        let result: T;
        let seen: number;
        do {
          seen = changes.current;
          result = ahead ? ((await ahead) ?? (await load())) : await load();
          ahead = undefined;
          if (version.current !== current) return;
          // Asked before something was changed on screen: it would undo the change.
        } while (store && changes.current !== seen);
        setHeld({ key, value: result, confirmed: true });
      } catch (caught) {
        if (version.current !== current) return;
        if (store && key !== undefined && accessRefused(caught)) {
          store.forget(key);
          // An answer from an earlier visit goes; a record this visit loaded
          // stays, with its unsaved drafts, as after any failed refresh.
          setHeld((shown) => (shown?.confirmed ? shown : undefined));
        }
        setError(errorReason(caught));
        setFailure(caught);
      } finally {
        if (version.current === current) setLoading(false);
      }
    },
    [load, store, key],
  );
  const reload = useCallback(() => read(false), [read]);

  useEffect(() => {
    const value = key === undefined ? undefined : store?.peek(key);
    if (value !== undefined) {
      setHeld((current) => (current?.key === key ? current : { key, value, confirmed: false }));
    }
    void read(true);
    return () => {
      version.current += 1;
    };
  }, [read, store, key]);

  // Loaded or changed in place: the next visit opens with it.
  useEffect(() => {
    if (store && held?.key !== undefined) store.keep(held.key, held.value);
  }, [store, held]);

  const mutate = useCallback(
    (update: (current: T) => T) => {
      changes.current += 1;
      store?.dropAhead();
      setHeld((current) =>
        current === undefined ? current : { ...current, value: update(current.value) },
      );
    },
    [store],
  );

  return { data: held?.value, error, failure, loading, reload, mutate };
}
