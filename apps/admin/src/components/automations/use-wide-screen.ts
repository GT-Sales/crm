'use client';

import { useSyncExternalStore } from 'react';

/** Room for the picture of an automation beside the menu and its settings. */
const WIDE = '(min-width: 1180px)';

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia?.(WIDE);
  media?.addEventListener('change', onChange);
  return () => media?.removeEventListener('change', onChange);
}

/** Whether the window is wide enough for the picture; false on the server and on phones. */
export function useWideScreen(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia?.(WIDE).matches ?? false,
    () => false,
  );
}
