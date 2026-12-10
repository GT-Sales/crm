import { Router } from 'express';
import {
  analyticsQuerySchema,
  areValidLeadPropertyFilters,
  type PropertyCatalog,
} from '@gt-sales/contracts';
import { z } from 'zod';

import { withoutMoney, type AnalyticsStore } from '../analytics/store.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import { denyReasonOf } from '../staff/authorization.js';
import { moneyVisibilityOf } from '../staff/lead-visibility.js';
import type { PlanRouteDependencies } from './plans.js';
import { leadAccessOf } from './staff-context.js';

export interface AnalyticsRouteDependencies {
  store: AnalyticsStore;
  decide: PlanRouteDependencies['decide'];
  reportFailure: PlanRouteDependencies['reportFailure'];
  /** The site's property catalogue, for property filters (`where`). */
  loadCatalog?: (ctx: {
    workspaceId: string;
    actorId: string;
    requestId: string;
  }) => Promise<PropertyCatalog>;
}

/**
 * The analytics dashboard, `GET /workspaces/:workspaceId/analytics`. Counts
 * only for every role that reads the site; the money figures (commission
 * earned, expected and over time) go only to a caller with `revenue.view`,
 * and are left out of the response (the keys, not nulls) for anyone else.
 */
export function createAnalyticsRoutes(dependencies: AnalyticsRouteDependencies): Router {
  const router = Router();

  router.get('/workspaces/:workspaceId/analytics', async (req, res) => {
    const workspaceId = z.uuid().safeParse(req.params['workspaceId']);
    const query = analyticsQuerySchema.safeParse(req.query);
    if (!workspaceId.success || !query.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    try {
      const { actor, decision } = await dependencies.decide(
        req,
        workspaceId.data,
        'workspace.read',
      );
      if (!decision.allowed) {
        sendStaffAuthError(res, req.id, denyReasonOf(decision), 403);
        return;
      }
      // Property filters read form details, as on Leads: only for roles that
      // see contacts, and only on properties the site's catalogue knows.
      let catalog: PropertyCatalog | undefined;
      if (query.data.where !== undefined) {
        if (!leadAccessOf(decision.access).contacts || !dependencies.loadCatalog) {
          sendStaffAuthError(res, req.id, 'permission_denied', 403);
          return;
        }
        catalog = await dependencies.loadCatalog({
          workspaceId: workspaceId.data,
          actorId: actor.actorId,
          requestId: req.id,
        });
        if (!areValidLeadPropertyFilters(query.data.where, query.data.leadType, catalog)) {
          sendStaffAuthError(res, req.id, 'invalid_request', 400);
          return;
        }
      }
      const figures = await dependencies.store.analytics({
        workspaceId: workspaceId.data,
        actorId: actor.actorId,
        ...query.data,
        ...(catalog ? { catalog } : {}),
      });
      const revenue = moneyVisibilityOf(decision.access).revenue;
      res.json({ ...(revenue ? figures : withoutMoney(figures)), requestId: req.id });
    } catch (error) {
      dependencies.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  return router;
}
