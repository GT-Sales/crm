import { joinCheckRequestSchema } from '@gt-sales/contracts';
import {
  hasPendingStaffInvitation,
  rateLimitHit,
  type RateLimitInput,
  type RateLimitResult,
} from '@gt-sales/db';
import { Router } from 'express';

import { sendStaffAuthError } from '../http/staff-errors.js';

/**
 * The public /join check (docs/superpowers/specs/2026-12-13-staff-invitation-design.md):
 * before the admin asks Supabase to email a one-time code, it asks here
 * whether the address has a staff invitation it can still claim, so only
 * invited people get a code. The answer is yes/no only. Each client IP may ask
 * JOIN_RATE_LIMIT times per window, so the endpoint cannot be used to sweep
 * for invited addresses; a limiter fault fails closed. Never logs the address.
 */

export interface JoinRouteDependencies {
  hasPendingInvitation(email: string): Promise<boolean>;
  rateLimit(input: RateLimitInput): Promise<RateLimitResult>;
}

export const JOIN_RATE_LIMIT = { windowSeconds: 600, maxCount: 10 } as const;

export function createDefaultJoinRouteDependencies(): JoinRouteDependencies {
  return { hasPendingInvitation: hasPendingStaffInvitation, rateLimit: rateLimitHit };
}

export function createJoinRouter(dependencies: JoinRouteDependencies): Router {
  const router = Router();

  router.post('/check', async (req, res) => {
    let limit: RateLimitResult;
    try {
      limit = await dependencies.rateLimit({
        bucketKey: `join:ip:${req.ip ?? req.socket.remoteAddress ?? 'unknown'}`,
        ...JOIN_RATE_LIMIT,
      });
    } catch {
      sendStaffAuthError(res, req.id, 'internal_error', 503);
      return;
    }
    if (!limit.allowed) {
      res.setHeader('retry-after', String(limit.retryAfterSeconds));
      res.status(429).json({
        error: {
          code: 'rate_limited',
          message: 'Too many requests. Try again shortly.',
          requestId: req.id,
        },
      });
      return;
    }

    // Typed addresses often carry stray spaces or capitals; the invitation
    // stores the address trimmed and lower-cased.
    const raw: unknown = req.body?.email;
    const body = joinCheckRequestSchema.safeParse({
      email: typeof raw === 'string' ? raw.trim().toLowerCase() : raw,
    });
    if (!body.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }

    try {
      const invited = await dependencies.hasPendingInvitation(body.data.email);
      res.json({ invited });
    } catch {
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  return router;
}
