'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { StaffWorkspace } from '@gt-sales/contracts';

import { BackendError, getCentralSites } from '../lib/api';
import { useResource, type Resource } from '../lib/use-resource';

type Decision = 'allowed' | 'denied' | 'error';

interface CentralState {
  readonly result: Decision | 'loading';
  /** The assigned sites, present while access is allowed. */
  readonly sites: StaffWorkspace[] | undefined;
  readonly retry: () => void;
  /** Stands for this token's access: a new object for each token and after any loss of access. */
  readonly grant: object;
}

const CentralContext = createContext<CentralState | undefined>(undefined);

/**
 * The central admin's access check and its site list in one request: the
 * server refuses the list without a live grant. It runs again on every page
 * change, on focus and when the page is restored, behind what is on screen, so
 * a revoked grant hides everything. The list and the pages' answers belong to
 * one token and are dropped the moment it changes.
 */
export function CentralProvider({
  token,
  route,
  children,
}: {
  token: string | undefined;
  route: string;
  children: ReactNode;
}) {
  const [revision, setRevision] = useState(0);
  const [decision, setDecision] = useState<{
    token: string;
    route: string;
    revision: number;
    result: Decision;
    sites?: StaffWorkspace[];
  }>();
  useEffect(() => {
    if (!token) {
      setDecision(undefined);
      return;
    }
    let current = true;
    getCentralSites(token).then(
      ({ workspaces }) => {
        if (!current) return;
        setDecision((previous) => {
          // The same list keeps its identity, so pages do not load again for it.
          const same =
            previous?.token === token &&
            JSON.stringify(previous.sites) === JSON.stringify(workspaces);
          const sites = same && previous.sites ? previous.sites : workspaces;
          return { token, route, revision, result: 'allowed', sites };
        });
      },
      (error: unknown) => {
        if (!current) return;
        const denied = error instanceof BackendError && [401, 403].includes(error.status);
        setDecision({ token, route, revision, result: denied ? 'denied' : 'error' });
      },
    );
    const refresh = () => setRevision((value) => value + 1);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      current = false;
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [token, route, revision]);

  const settled =
    decision !== undefined &&
    decision.token === token &&
    (decision.result === 'allowed' || (decision.route === route && decision.revision === revision));
  const result: CentralState['result'] = settled ? decision.result : 'loading';
  const sites = result === 'allowed' ? decision?.sites : undefined;
  const allowed = result === 'allowed';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const grant = useMemo(() => ({}), [token, allowed]);
  const retry = useCallback(() => setRevision((value) => value + 1), []);
  const value = useMemo(() => ({ result, sites, retry, grant }), [result, sites, retry, grant]);
  return <CentralContext.Provider value={value}>{children}</CentralContext.Provider>;
}

export function useCentral(): CentralState {
  const value = useContext(CentralContext);
  if (!value) throw new Error('useCentral must be used inside CentralProvider');
  return value;
}

/** What a page last loaded, by access grant and then by key; gone with the grant. */
export type CentralAnswers<T> = WeakMap<object, Map<string, T>>;

/**
 * `useResource` that opens with what this page last showed and refreshes it in
 * the background. A component whose `key` can change must be remounted for it
 * (React `key`).
 */
export function useCentralResource<T>(
  answers: CentralAnswers<T>,
  key: string,
  load: (() => Promise<T>) | undefined,
): Resource<T> {
  const grant = useContext(CentralContext)?.grant;
  const resource = useResource(load, grant && answers.get(grant)?.get(key));
  const { data } = resource;
  useEffect(() => {
    if (!grant || data === undefined) return;
    const kept = answers.get(grant) ?? new Map<string, T>();
    answers.set(grant, kept.set(key, data));
  }, [answers, grant, key, data]);
  return resource;
}
