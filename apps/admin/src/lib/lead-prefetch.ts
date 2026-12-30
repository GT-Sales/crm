import type { GetWorkspaceLeadResponse } from '@gt-sales/contracts';

import { beginActivity } from './activity';
import { slowConnection } from './slow-connection';

/** How long a lead read ahead of its click may still be shown. */
const FRESH_MS = 5_000;

interface Prefetched {
  key: string;
  startedAt: number;
  settled: boolean;
  /** Undefined when the read failed: the click then asks again and shows the error. */
  record: Promise<GetWorkspaceLeadResponse | undefined>;
}

let latest: Prefetched | undefined;

function usable(entry: Prefetched, key: string): boolean {
  return entry.key === key && Date.now() - entry.startedAt < FRESH_MS;
}

/**
 * Reads a lead the pointer is resting on, so its panel opens filled in. Only
 * the last one is kept, in memory, and one read runs at a time: moving down
 * the list never queues a read per row. A slow connection reads nothing ahead.
 */
export function prefetchLead(key: string, load: () => Promise<GetWorkspaceLeadResponse>): void {
  if (slowConnection()) return;
  if (latest && (!latest.settled || usable(latest, key))) return;
  const entry: Prefetched = {
    key,
    startedAt: Date.now(),
    settled: false,
    record: load().then(
      (record) => {
        entry.settled = true;
        return record;
      },
      () => {
        entry.settled = true;
        return undefined;
      },
    ),
  };
  latest = entry;
}

/**
 * The lead read ahead under `key`, once; otherwise `load()`. A read still on
 * its way counts as loading from here on, so the top bar shows it, unless
 * the click is `quiet`.
 */
export async function takePrefetchedLead(
  key: string,
  load: () => Promise<GetWorkspaceLeadResponse>,
  options: { quiet?: boolean } = {},
): Promise<GetWorkspaceLeadResponse> {
  const entry = latest;
  if (!entry || !usable(entry, key)) return load();
  latest = undefined;
  const end = options.quiet ? undefined : beginActivity();
  try {
    return (await entry.record) ?? (await load());
  } finally {
    end?.();
  }
}

/** Forgets what was read ahead: a lead was changed since. */
export function clearPrefetchedLead(): void {
  latest = undefined;
}
