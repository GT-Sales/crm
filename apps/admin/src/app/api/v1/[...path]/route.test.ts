import { afterEach, describe, expect, it, vi } from 'vitest';

import { GET, POST } from './route';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('review-only staff transport', () => {
  it('rejects production builds, unconfigured origins and unrelated paths', async () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://api.example.test');
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_ENV', 'production');
    const staff = new Request('https://review.example.test/api/v1/staff/workspaces');
    expect((await GET(staff)).status).toBe(404);
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_ENV', 'preview');
    for (const path of ['website/leads', 'staff/a%2Fb', 'email/events', 'ready']) {
      expect((await GET(new Request('https://review.example.test/api/v1/' + path))).status).toBe(
        404,
      );
    }
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'http://example.test');
    expect((await GET(staff)).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('relays the bearer, request body, safe metadata and upstream status without cookies', async () => {
    vi.stubEnv('NEXT_PUBLIC_DEPLOYMENT_ENV', 'preview');
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://api.example.test');
    const upstream = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('https://api.example.test/api/v1/staff/leads/search?limit=10');
      expect(init.redirect).toBe('error');
      const headers = new Headers(init.headers);
      expect(headers.get('authorization')).toBe('Bearer sample');
      expect(headers.get('idempotency-key')).toBe('example');
      expect(headers.has('cookie')).toBe(false);
      expect(await new Response(init.body).text()).toBe('{}');
      return new Response('denied', {
        status: 403,
        headers: { 'set-cookie': 'test=value', 'x-request-id': 'example' },
      });
    });
    vi.stubGlobal('fetch', upstream);
    const result = await POST(
      new Request('https://review.example.test/api/v1/staff/leads/search?limit=10', {
        method: 'POST',
        body: '{}',
        headers: {
          authorization: 'Bearer sample',
          cookie: 'private=value',
          'idempotency-key': 'example',
        },
      }),
    );
    expect(result.status).toBe(403);
    expect(result.headers.get('x-request-id')).toBe('example');
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(result.headers.get('cache-control')).toContain('no-store');
    expect(await result.text()).toBe('denied');
  });
});
