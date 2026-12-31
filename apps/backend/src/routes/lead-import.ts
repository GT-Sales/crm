import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { previewLeadImportRequestSchema, startLeadImportRequestSchema } from '@gt-sales/contracts';

import { sendDomainError } from '../http/domain-errors.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import { LeadImportError, LeadImportStore } from '../leads/import/store.js';
import { denyReasonOf } from '../staff/authorization.js';
import type { WriteScope } from '../tenant-scope.js';
import type { StaffRouteContext } from './staff-context.js';

const workspace = z.object({ workspaceId: z.uuid() });
const batch = workspace.extend({ batchId: z.uuid() });
const empty = z.strictObject({});

export type LeadImportRouteStore = Pick<
  LeadImportStore,
  'preview' | 'start' | 'process' | 'list' | 'detail'
>;

interface Dependencies extends Pick<StaffRouteContext, 'decide' | 'reportFailure'> {
  store?: LeadImportRouteStore;
}

export function createLeadImportRoutes({
  decide,
  reportFailure,
  store = new LeadImportStore(),
}: Dependencies) {
  const router = Router();
  const path = '/workspaces/:workspaceId/leads/import';

  function route<T, Params extends { workspaceId: string }>(
    paramsSchema: z.ZodType<Params>,
    bodySchema: z.ZodType<T>,
    handle: (scope: WriteScope, body: T, params: Params) => Promise<object>,
  ): RequestHandler {
    return async (req, res) => {
      res.setHeader('cache-control', 'no-store');
      const params = paramsSchema.safeParse(req.params);
      if (!params.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      const { workspaceId } = params.data;
      try {
        const { actor, decision } = await decide(req, workspaceId, 'lead.import');
        if (!decision.allowed) {
          sendStaffAuthError(res, req.id, denyReasonOf(decision), 403);
          return;
        }
        const body = bodySchema.safeParse(req.body ?? {});
        if (!body.success) {
          sendStaffAuthError(res, req.id, 'invalid_request', 400);
          return;
        }
        const response = await handle(
          { workspaceId, actorId: actor.actorId, requestId: req.id },
          body.data,
          params.data,
        );
        res.json({ ...response, requestId: req.id });
      } catch (error) {
        if (error instanceof LeadImportError) {
          sendDomainError(res, req.id, error.code, error.status);
          return;
        }
        // Database error details include bound parameters, including customer data.
        reportFailure(req, new Error('Lead import request failed'));
        sendStaffAuthError(res, req.id, 'internal_error', 500);
      }
    };
  }

  router.post(
    path + '/preview',
    route(workspace, previewLeadImportRequestSchema, (scope, body) =>
      store.preview(scope, body.rows),
    ),
  );
  router.post(
    path,
    route(workspace, startLeadImportRequestSchema, async (scope, body) => ({
      batch: await store.start(scope, body),
    })),
  );
  router.post(
    path + '/:batchId/process',
    route(batch, empty, async (scope, _body, { batchId }) => ({
      batch: await store.process({ ...scope, batchId }),
    })),
  );
  router.get(
    path,
    route(workspace, empty, async (scope) => ({ batches: await store.list(scope) })),
  );
  router.get(
    path + '/:batchId',
    route(batch, empty, (scope, _body, { batchId }) => store.detail({ ...scope, batchId })),
  );

  return router;
}
