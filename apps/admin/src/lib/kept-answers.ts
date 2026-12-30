import { slowConnection } from './slow-connection';

/** How long an answer may stand in for the next one while that is on its way. */
const KEEP_MS = 10 * 60_000;
/** How long an answer read ahead of its click counts as the click's own read. */
const AHEAD_FRESH_MS = 5_000;

interface ReadAhead<T> {
  key: string;
  startedAt: number;
  settled: boolean;
  /** Undefined when the read failed: the click then asks again and shows the error. */
  answer: Promise<T | undefined>;
}

const stores = new Set<{ clear(): void }>();

/** Anything else held in memory for the signed-in person, emptied with the kept answers. */
export function clearWithKeptAnswers(store: { clear(): void }): void {
  stores.add(store);
}

/**
 * What one kind of screen last showed, by key, so opening it again draws at
 * once while the CRM is asked again behind it (`useResource`). A backend read
 * takes half a second to a second, and most clicks go back to something seen a
 * moment ago.
 *
 * It never decides what someone may see: every visit still asks the backend,
 * and a refusal takes the kept answer off the screen. Answers live in memory
 * only, a few per kind, and go when the signed-in person changes
 * (`clearKeptAnswers`). A key must name the site and everything the answer
 * depends on.
 */
export class KeptAnswers<T> {
  private readonly answers = new Map<string, { value: T; at: number }>();
  private ahead: ReadAhead<T> | undefined;

  constructor(private readonly limit = 20) {
    stores.add(this);
  }

  peek(key: string): T | undefined {
    const entry = this.answers.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.at < KEEP_MS) return entry.value;
    this.answers.delete(key);
    return undefined;
  }

  keep(key: string, value: T): void {
    // The same answer shown again is not a newer one.
    if (this.answers.get(key)?.value === value) return;
    this.answers.delete(key);
    this.answers.set(key, { value, at: Date.now() });
    while (this.answers.size > this.limit) {
      const oldest = this.answers.keys().next().value;
      if (oldest === undefined) break;
      this.answers.delete(oldest);
    }
  }

  forget(key: string): void {
    this.answers.delete(key);
    if (this.ahead?.key === key) this.ahead = undefined;
  }

  /**
   * Reads what the pointer is resting on. Only the last one is kept and one
   * runs at a time: moving down a list never queues a read per row. A slow
   * connection reads nothing ahead.
   */
  readAhead(key: string, load: () => Promise<T>): void {
    if (slowConnection()) return;
    const latest = this.ahead;
    if (latest && (!latest.settled || this.usable(latest, key))) return;
    const entry: ReadAhead<T> = {
      key,
      startedAt: Date.now(),
      settled: false,
      answer: load().then(
        (value) => {
          entry.settled = true;
          return value;
        },
        () => {
          entry.settled = true;
          return undefined;
        },
      ),
    };
    this.ahead = entry;
  }

  /** The answer read ahead under `key`, once. */
  takeAhead(key: string): Promise<T | undefined> | undefined {
    const entry = this.ahead;
    if (!entry || !this.usable(entry, key)) return undefined;
    this.ahead = undefined;
    return entry.answer;
  }

  /** Forgets what was read ahead: something was changed since. */
  dropAhead(): void {
    this.ahead = undefined;
  }

  clear(): void {
    this.answers.clear();
    this.ahead = undefined;
  }

  private usable(entry: ReadAhead<T>, key: string): boolean {
    return entry.key === key && Date.now() - entry.startedAt < AHEAD_FRESH_MS;
  }
}

/** On sign-out and before another sign-in: nobody sees what the last person read. */
export function clearKeptAnswers(): void {
  for (const store of stores) store.clear();
}
