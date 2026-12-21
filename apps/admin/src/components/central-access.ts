'use client';

import { useEffect, useState } from 'react';
import { BackendError, getCentralSession } from '../lib/api';

type Result = 'allowed' | 'denied' | 'error';

/** Only keep a confirmed grant visible during same-token revalidation. */
export function useCentralAccess(token: string | undefined, route: string) {
  const [revision, setRevision] = useState(0);
  const [decision, setDecision] = useState<{
    token: string;
    route: string;
    revision: number;
    result: Result;
  }>();
  useEffect(() => {
    if (!token) {
      setDecision(undefined);
      return;
    }
    let current = true;
    const complete = (result: Result) => {
      if (current) setDecision({ token, route, revision, result });
    };
    void getCentralSession(token).then(
      ({ capabilities }) => complete(capabilities.centralAccess === true ? 'allowed' : 'denied'),
      (error: unknown) =>
        complete(
          error instanceof BackendError && [401, 403].includes(error.status) ? 'denied' : 'error',
        ),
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
  return {
    result:
      token &&
      decision?.token === token &&
      (decision.result === 'allowed' ||
        (decision.route === route && decision.revision === revision))
        ? decision.result
        : 'loading',
    retry: () => setRevision((value) => value + 1),
  };
}
