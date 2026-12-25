import { originOf } from '../../../../lib/csp';

/**
 * Only the review build needs a same-origin transport. The live API allows
 * the production browser origin. Forward just the typed staff client's
 * headers, never cookies, host or forwarding headers. Auth stays at the API.
 */
async function forward(request: Request) {
  const origin = originOf(process.env.NEXT_PUBLIC_API_BASE_URL);
  const { pathname, search } = new URL(request.url);
  if (
    process.env.NEXT_PUBLIC_DEPLOYMENT_ENV !== 'preview' ||
    !origin?.startsWith('https://') ||
    !/^\/api\/v1\/(?:health|join\/check|staff\/[a-zA-Z0-9_/-]+)$/.test(pathname)
  ) {
    return new Response(null, { status: 404 });
  }
  const headers = new Headers();
  for (const name of [
    'authorization',
    'accept',
    'content-type',
    'x-request-id',
    'idempotency-key',
  ]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const init: RequestInit & { duplex: 'half' } = {
    method: request.method,
    headers,
    body: request.body,
    duplex: 'half',
    signal: request.signal,
    redirect: 'error',
    cache: 'no-store',
  };
  try {
    const result = await fetch(origin + pathname + search, init);
    const outgoing = new Headers({
      'cache-control': 'private, no-store',
      'x-robots-tag': 'noindex',
    });
    for (const name of ['content-type', 'content-disposition', 'x-request-id', 'retry-after']) {
      const value = result.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    // Preserve streaming AI responses and export files, including cancellation.
    return new Response(result.body, { status: result.status, headers: outgoing });
  } catch {
    return new Response(null, { status: 502 });
  }
}

export { forward as GET, forward as POST, forward as PUT, forward as PATCH, forward as DELETE };
