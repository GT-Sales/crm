'use client';

import { useEffect, useState } from 'react';
import { BackendError, getCentralSession } from '../lib/api';

type Result = 'allowed' | 'denied' | 'error';

/** The last answer, so a menu mounted again (the phone sidebar) starts from it. */
let known: { token: string; result: Result } | undefined;

/**
 * Whether this sign-in may open central admin; asks nothing without a token.
 * It only decides if the link shows: /central checks access itself every time.
 */
export function useCentralAccess(token: string | undefined): Result | 'loading' {
  const [answer, setAnswer] = useState(known);
  useEffect(() => {
    if (!token || (known?.token === token && known.result !== 'error')) return;
    let current = true;
    const complete = (result: Result) => {
      known = { token, result };
      if (current) setAnswer(known);
    };
    void getCentralSession(token).then(
      ({ capabilities }) => complete(capabilities.centralAccess === true ? 'allowed' : 'denied'),
      (error: unknown) =>
        complete(
          error instanceof BackendError && [401, 403].includes(error.status) ? 'denied' : 'error',
        ),
    );
    return () => {
      current = false;
    };
  }, [token]);
  return token && answer?.token === token ? answer.result : 'loading';
}
