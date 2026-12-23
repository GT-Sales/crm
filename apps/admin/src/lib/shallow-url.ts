/**
 * Changes the address without asking the server for the page again.
 *
 * `router.replace` waits for the admin's own server to render the page before
 * the new address applies, even when only the query changed. A screen that
 * reads all its choices from the query in the browser needs nothing from that
 * render, and waited on it (or never changed, when it failed) all the same.
 * Next.js keeps `useSearchParams` and `usePathname` in step with
 * `history.replaceState`, so the screen re-renders at once.
 */
export function replaceAddress(url: string): void {
  window.history.replaceState(null, '', url);
}
