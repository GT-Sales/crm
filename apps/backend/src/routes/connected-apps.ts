import { Router, type Request, type Response } from 'express';
import { createAppKeyRequestSchema, saveAppSubscriptionRequestSchema } from '@gt-sales/contracts';
import { z } from 'zod';

import type { ConnectedAppStore } from '../apps/keys.js';
import { sendDomainError } from '../http/domain-errors.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import { denyReasonOf } from '../staff/authorization.js';
import type { WriteScope } from '../tenant-scope.js';
import type { PlanRouteDependencies } from './plans.js';

export interface ConnectedAppRouteDependencies {
  store: ConnectedAppStore;
  decide: PlanRouteDependencies['decide'];
  reportFailure: PlanRouteDependencies['reportFailure'];
}

/**
 * What a site's connected apps are told and the keys they work leads with,
 * under `/workspaces/:workspaceId/connected-apps`. Every one of these needs
 * `integration.manage`. The apps themselves are the automations' connections
 * (`automation-connections.ts`).
 */
export function createConnectedAppRoutes(dependencies: ConnectedAppRouteDependencies): Router {
  const router = Router();
  const { store } = dependencies;
  const base = '/workspaces/:workspaceId/connected-apps';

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

  router.get(
    base,
    managed(async (req, res, scope) => {
      res.json({ ...(await store.list(scope)), requestId: req.id });
    }),
  );

  router.get(
    `${base}/options`,
    managed(async (req, res, scope) => {
      res.json({ ...(await store.options(scope)), requestId: req.id });
    }),
  );

  router.get(
    `${base}/messages`,
    managed(async (req, res, scope) => {
      res.json({ messages: await store.messages(scope), requestId: req.id });
    }),
  );

  router.put(
    `${base}/subscriptions/:connectionId`,
    managed(async (req, res, scope) => {
      const id = z.uuid().safeParse(req.params['connectionId']);
      const body = saveAppSubscriptionRequestSchema.safeParse(req.body);
      if (!body.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      const outcome = id.success
        ? await store.saveSubscription(scope, id.data, body.data)
        : { status: 'not_found' as const };
      if (outcome.status === 'ok') {
        res.json({ subscription: outcome.subscription, requestId: req.id });
      } else if (outcome.status === 'not_ready') {
        sendDomainError(res, req.id, 'feature_not_ready', 503);
      } else {
        sendDomainError(res, req.id, 'connection_not_found', 404);
      }
    }),
  );

  router.post(
    `${base}/keys`,
    managed(async (req, res, scope) => {
      const body = createAppKeyRequestSchema.safeParse(req.body);
      if (!body.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      const outcome = await store.createKey(scope, body.data);
      if (outcome.status === 'ok') {
        res.status(201).json({ key: outcome.key, secret: outcome.secret, requestId: req.id });
      } else if (outcome.status === 'not_ready') {
        sendDomainError(res, req.id, 'feature_not_ready', 503);
      } else {
        sendDomainError(res, req.id, 'app_key_limit_reached', 409);
      }
    }),
  );

  router.post(
    `${base}/keys/:keyId/revoke`,
    managed(async (req, res, scope) => {
      const id = z.uuid().safeParse(req.params['keyId']);
      const key = id.success ? await store.revokeKey(scope, id.data) : undefined;
      if (!key) {
        sendDomainError(res, req.id, 'app_key_not_found', 404);
        return;
      }
      res.json({ key, requestId: req.id });
    }),
  );

  return router;
}
