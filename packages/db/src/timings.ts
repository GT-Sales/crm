import { AsyncLocalStorage } from 'node:async_hooks';

/** Fixed keys only. The context holds numbers, never SQL, tokens or identities. */
type Phase = 'authMs' | 'limitMs' | 'poolAndBeginMs' | 'contextMs' | 'workMs' | 'accessMs';
type Timings = Partial<Record<Phase, number>>;
const timings = new AsyncLocalStorage<Timings>();

export function withStaffTimings<T>(values: Timings, run: () => T): T {
  return timings.run(values, run);
}

/** Add elapsed time across a request's transactions, including rejected calls. */
export function startPhase(phase: Phase): () => void {
  const values = timings.getStore();
  if (!values) return noop;
  const start = performance.now();
  return () => {
    values[phase] = (values[phase] ?? 0) + Math.round(performance.now() - start);
  };
}

const noop = () => undefined;

export async function measurePhase<T>(phase: Phase, run: () => Promise<T> | T): Promise<T> {
  const end = startPhase(phase);
  try {
    return await run();
  } finally {
    end();
  }
}
