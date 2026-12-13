import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiErrorResponseSchema, joinCheckResponseSchema } from '@gt-sales/contracts';
import type { RateLimitInput, RateLimitResult } from '@gt-sales/db';

import { createApp } from '../src/app.js';
import { JOIN_RATE_LIMIT, type JoinRouteDependencies } from '../src/routes/join.js';

let server: Server;
let baseUrl: string;
let hits: RateLimitInput[];
let allowed: boolean;
let hasPendingInvitation: ReturnType<typeof vi.fn<(email: string) => Promise<boolean>>>;

const check = (email: unknown) =>
  fetch(`${baseUrl}/api/v1/join/check`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });

beforeEach(async () => {
  hits = [];
  allowed = true;
  hasPendingInvitation = vi.fn(async (email: string) => email === 'ana@example.test');
  const join: JoinRouteDependencies = {
    hasPendingInvitation,
    rateLimit: async (input): Promise<RateLimitResult> => {
      hits.push(input);
      return { allowed, retryAfterSeconds: allowed ? 0 : 120 };
    },
  };
  server = createApp({ join }).listen(0);
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('expected TCP server');
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the public join check', () => {
  it('answers invited true for an address with a pending invitation', async () => {
    const response = await check('ana@example.test');
    expect(response.status).toBe(200);
    expect(joinCheckResponseSchema.parse(await response.json())).toEqual({ invited: true });
  });

  it('normalises case and spaces before asking', async () => {
    await check('  ANA@Example.test ');
    expect(hasPendingInvitation).toHaveBeenCalledWith('ana@example.test');
  });

  it('answers invited false otherwise', async () => {
    const response = await check('someone@example.test');
    expect(await response.json()).toEqual({ invited: false });
  });

  it('rejects a malformed address with 400', async () => {
    const response = await check('not-an-email');
    expect(response.status).toBe(400);
    expect(apiErrorResponseSchema.parse(await response.json()).error.code).toBe('invalid_request');
    expect(hasPendingInvitation).not.toHaveBeenCalled();
  });

  it('limits each IP and answers 429 once over the limit', async () => {
    await check('ana@example.test');
    expect(hits[0]).toMatchObject({ ...JOIN_RATE_LIMIT });
    expect(hits[0]?.bucketKey).toMatch(/^join:ip:/);
    allowed = false;
    const response = await check('ana@example.test');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('120');
    expect(apiErrorResponseSchema.parse(await response.json()).error.code).toBe('rate_limited');
    expect(hasPendingInvitation).toHaveBeenCalledOnce();
  });

  it('needs no staff session', async () => {
    const response = await check('ana@example.test');
    expect(response.status).not.toBe(401);
  });
});
