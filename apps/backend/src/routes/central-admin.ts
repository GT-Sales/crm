import { Router, type Request } from 'express';
import type { CentralAdminSessionResponse } from '@gt-sales/contracts';

import { createCentralAuthorize, type CentralAdminStore } from '../central-admin/authorization.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import type { StaffAccessStore } from '../staff/authorization.js';
import { session } from './staff-context.js';

/** Mount only after the shared staff session middleware. */
export function createCentralAdminRouter(options: {
  grants: CentralAdminStore;
  access: StaffAccessStore;
  reportFailure: (req: Request, error: unknown) => void;
}): Router {
  const router = Router();
  const authorize = createCentralAuthorize(options.grants, options.access);

  router.get('/sites', async (req, res) => {
    try {
      const { actorId } = session(req);
      if (!(await authorize(actorId, req.id, { action: 'central.sites' }))) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      const workspaces = await options.grants.listSites(actorId);
      res.json({ workspaces, requestId: req.id });
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  router.get('/session', async (req, res) => {
    try {
      const actor = session(req);
      if (!(await authorize(actor.actorId, req.id, { action: 'central.session' }))) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      const body: CentralAdminSessionResponse = {
        capabilities: { centralAccess: true },
        requestId: req.id,
      };
      res.json(body);
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  return router;
}
