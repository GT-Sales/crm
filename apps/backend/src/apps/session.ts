import type { AppPermission } from '@gt-sales/contracts';
import type { AppKeyResolution, RateLimitInput, RateLimitResult } from '@gt-sales/db';
import type { Request, RequestHandler, Response } from 'express';

import { sendDomainError } from '../http/domain-errors.js';
import type { WriteScope } from '../tenant-scope.js';
import { hashAppKey, knownPermissions, parseAppKey } from './keys.js';

/** The connected app behind a request, from its key alone: never a site the caller names. */
export interface AppContext {
  keyId: string;
  workspaceId: string;
  name: string;
  permissions: readonly AppPermission[];
}

export interface AppAuthDependencies {
  resolveKey(secretHash: string): Promise<AppKeyResolution | undefined>;
  rateLimit(input: RateLimitInput): Promise<RateLimitResult>;
  /** Notes the key's last use; its failure never fails the call. */
  noteUse(key: { workspaceId: string; keyId: string }): Promise<void>;
}

/** Calls one key may make in a minute. */
export const APP_CALLS_PER_MINUTE = 300;
/** Calls one address may make with one unknown key in a minute, before the database is asked. */
const BOOTSTRAP_PER_MINUTE = 1200;

export function appContext(req: Request): AppContext {
  if (!req.appContext) throw new Error('app key middleware did not run');
  return req.appContext;
}

export function appScope(req: Request): WriteScope {
  const { workspaceId, keyId, name } = appContext(req);
  return { workspaceId, actorId: keyId, requestId: req.id, app: { name } };
}

/** Admits a request with a working key. A limiter or a database that cannot be reached refuses it. */
export function requireAppKey(deps: AppAuthDependencies): RequestHandler {
  const within = async (res: Response, requestId: string, input: RateLimitInput) => {
    const limit = await deps.rateLimit(input);
    if (limit.allowed) return true;
    res.setHeader('retry-after', String(limit.retryAfterSeconds));
    sendDomainError(res, requestId, 'rate_limited', 429, { retryable: true });
    return false;
  };
  return async (req, res, next) => {
    const secret = parseAppKey(req.get('authorization'));
    if (!secret) {
      sendDomainError(res, req.id, 'app_key_invalid', 401);
      return;
    }
    try {
      const secretHash = hashAppKey(secret);
      const address = req.ip ?? req.socket.remoteAddress ?? 'unknown';
      // By address and key, so a junk key never spends a working one's budget.
      const bootstrap = {
        bucketKey: `app:ip:${address}:${secretHash.slice(0, 16)}`,
        windowSeconds: 60,
        maxCount: BOOTSTRAP_PER_MINUTE,
      };
      if (!(await within(res, req.id, bootstrap))) return;
      const key = await deps.resolveKey(secretHash);
      if (!key || key.revoked) {
        sendDomainError(res, req.id, 'app_key_invalid', 401);
        return;
      }
      const perKey = {
        bucketKey: `app:key:${key.keyId}`,
        windowSeconds: 60,
        maxCount: APP_CALLS_PER_MINUTE,
      };
      if (!(await within(res, req.id, perKey))) return;
      if (key.useDue) await deps.noteUse(key).catch(() => undefined);
      req.appContext = {
        keyId: key.keyId,
        workspaceId: key.workspaceId,
        name: key.name,
        permissions: knownPermissions(key.permissions),
      };
      next();
    } catch {
      res.setHeader('retry-after', '2');
      sendDomainError(res, req.id, 'persistence_unavailable', 503, { retryable: true });
    }
  };
}

export function requirePermission(permission: AppPermission): RequestHandler {
  return (req, res, next) => {
    if (!appContext(req).permissions.includes(permission)) {
      sendDomainError(res, req.id, 'app_permission_denied', 403, { permission });
      return;
    }
    next();
  };
}
