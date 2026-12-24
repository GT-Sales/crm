import { Router, type Request, type Response } from 'express';
import {
  CONNECTION_TESTS_PER_MINUTE,
  saveConnectionRequestSchema,
  type ApiErrorCode,
} from '@gt-sales/contracts';
import type { RateLimitInput, RateLimitResult } from '@gt-sales/db';
import { z } from 'zod';

import type { ConnectionStore, SaveConnectionOutcome } from '../automations/connection-store.js';
import { sampleOutgoingLead, sendToConnection, type Post } from '../automations/send-data.js';
import { sendDomainError } from '../http/domain-errors.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import { denyReasonOf } from '../staff/authorization.js';
import type { WriteScope } from '../tenant-scope.js';
import type { PlanRouteDependencies } from './plans.js';

export interface AutomationConnectionRouteDependencies {
  store: ConnectionStore;
  /** The admin's address, for the made-up lead's link. */
  adminOrigin: string;
  decide: PlanRouteDependencies['decide'];
  reportFailure: PlanRouteDependencies['reportFailure'];
  /** The distributed limiter; one that cannot be reached refuses the test. */
  rateLimit?: (input: RateLimitInput) => Promise<RateLimitResult>;
  /** Tests only: the request that leaves. */
  post?: Post;
}

const REFUSALS = {
  not_ready: { code: 'feature_not_ready', status: 503 },
  not_found: { code: 'connection_not_found', status: 404 },
  limit_reached: { code: 'connection_limit_reached', status: 409 },
  secret_required: { code: 'connection_secret_required', status: 409 },
} as const satisfies Record<
  Exclude<SaveConnectionOutcome['status'], 'ok'>,
  { code: ApiErrorCode; status: number }
>;

/**
 * The apps a site's automations send leads to, under
 * `/workspaces/:workspaceId/automation-connections`. Every one of these needs
 * `integration.manage`, as changing an automation does. A key goes in and is
 * never answered.
 */
export function createAutomationConnectionRoutes(
  dependencies: AutomationConnectionRouteDependencies,
): Router {
  const router = Router();
  const { store } = dependencies;
  const base = '/workspaces/:workspaceId/automation-connections';

  /** Runs `handle` for a caller who may manage the site's automations. */
  const managed =
    (handle: (req: Request, res: Response, scope: WriteScope) => Promise<void>) =>
    async (req: Request, res: Response): Promise<void> => {
      const workspaceId = z.uuid().safeParse(req.params['workspaceId']);
      if (!workspaceId.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      try {
        const { actor, decision } = await dependencies.decide(
          req,
          workspaceId.data,
          'integration.manage',
        );
        if (!decision.allowed) {
          sendStaffAuthError(res, req.id, denyReasonOf(decision), 403);
          return;
        }
        await handle(req, res, {
          workspaceId: workspaceId.data,
          actorId: actor.actorId,
          requestId: req.id,
        });
      } catch (error) {
        dependencies.reportFailure(req, error);
        sendStaffAuthError(res, req.id, 'internal_error', 500);
      }
    };

  /** The connection the path names, or the 404 already sent. */
  function idOf(req: Request, res: Response): string | undefined {
    const id = z.uuid().safeParse(req.params['connectionId']);
    if (id.success) return id.data;
    sendDomainError(res, req.id, 'connection_not_found', 404);
    return undefined;
  }

  function answer(req: Request, res: Response, outcome: SaveConnectionOutcome, status = 200): void {
    if (outcome.status === 'ok') {
      res.status(status).json({ connection: outcome.connection, requestId: req.id });
      return;
    }
    const refusal = REFUSALS[outcome.status];
    sendDomainError(res, req.id, refusal.code, refusal.status);
  }

  router.get(
    base,
    managed(async (req, res, scope) => {
      res.json({ connections: await store.list(scope), requestId: req.id });
    }),
  );

  router.post(
    base,
    managed(async (req, res, scope) => {
      const body = saveConnectionRequestSchema.safeParse(req.body);
      if (!body.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      answer(req, res, await store.create(scope, body.data), 201);
    }),
  );

  router.put(
    `${base}/:connectionId`,
    managed(async (req, res, scope) => {
      const id = idOf(req, res);
      if (!id) return;
      const body = saveConnectionRequestSchema.safeParse(req.body);
      if (!body.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      answer(req, res, await store.update(scope, id, body.data));
    }),
  );

  router.post(
    `${base}/:connectionId/archive`,
    managed(async (req, res, scope) => {
      const id = idOf(req, res);
      if (!id) return;
      if (!(await store.archive(scope, id))) {
        sendDomainError(res, req.id, 'connection_not_found', 404);
        return;
      }
      res.json({ archived: true, requestId: req.id });
    }),
  );

  router.post(
    `${base}/:connectionId/test`,
    managed(async (req, res, scope) => {
      const id = idOf(req, res);
      if (!id) return;
      if (dependencies.rateLimit) {
        let limit: RateLimitResult;
        try {
          limit = await dependencies.rateLimit({
            bucketKey: `connection_test:${scope.actorId}:${scope.workspaceId}`,
            windowSeconds: 60,
            maxCount: CONNECTION_TESTS_PER_MINUTE,
          });
        } catch (error) {
          dependencies.reportFailure(req, error);
          sendDomainError(res, req.id, 'feature_not_ready', 503);
          return;
        }
        if (!limit.allowed) {
          res.setHeader('retry-after', String(limit.retryAfterSeconds));
          sendDomainError(res, req.id, 'rate_limited', 429);
          return;
        }
      }
      const target = await store.target(scope, id);
      if (!target) {
        sendDomainError(res, req.id, 'connection_not_found', 404);
        return;
      }
      const result =
        target === 'secret_unreadable'
          ? { errorCode: target }
          : await sendToConnection(
              target,
              {
                lead: sampleOutgoingLead(dependencies.adminOrigin),
                siteName: 'GT Sales CRM',
                flowName: 'Connection test',
                note: '',
                test: true,
              },
              {
                messageId: scope.requestId,
                ...(dependencies.post ? { post: dependencies.post } : {}),
              },
            );
      const errorCode = 'errorCode' in result ? result.errorCode : null;
      await store.recordResult(scope, id, errorCode);
      res.json({ delivered: errorCode === null, errorCode, requestId: req.id });
    }),
  );

  return router;
}
