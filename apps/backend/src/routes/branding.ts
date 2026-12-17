import { Router } from 'express';
import { updateSiteBrandingRequestSchema } from '@gt-sales/contracts';
import { z } from 'zod';

import type { BrandingStore } from '../branding/store.js';
import { sendDomainError } from '../http/domain-errors.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import { denyReasonOf } from '../staff/authorization.js';
import type { PlanRouteDependencies } from './plans.js';

export interface BrandingRouteDependencies {
  store: BrandingStore;
  decide: PlanRouteDependencies['decide'];
  reportFailure: PlanRouteDependencies['reportFailure'];
}

/**
 * Settings → Branding, `PUT /workspaces/:workspaceId/branding`: the site's
 * accent colour and logo inside the admin. Needs `integration.manage` (owner),
 * as Settings → Email does. Every member reads it with the workspace list.
 */
export function createBrandingRoutes(dependencies: BrandingRouteDependencies): Router {
  const router = Router();

  router.put('/workspaces/:workspaceId/branding', async (req, res) => {
    const workspaceId = z.uuid().safeParse(req.params['workspaceId']);
    const body = updateSiteBrandingRequestSchema.safeParse(req.body);
    if (!workspaceId.success || !body.success) {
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
      const saved = await dependencies.store.save(
        { workspaceId: workspaceId.data, actorId: actor.actorId, requestId: req.id },
        body.data,
      );
      if (saved === 'not_ready') {
        sendDomainError(res, req.id, 'branding_not_ready', 409);
        return;
      }
      res.json({ branding: saved, requestId: req.id });
    } catch (error) {
      dependencies.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  return router;
}
