import { centralStaffRequestSchema } from '@gt-sales/contracts';
import { manageCentralStaff } from '../central-admin/staff.js';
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

  router.post('/staff', async (req, res) => {
    const body = centralStaffRequestSchema.safeParse(req.body);
    if (!body.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    const input = body.data;
    const { actorId } = session(req);
    const action =
      input.operation === 'revoke'
        ? 'staff.remove'
        : input.operation === 'update'
          ? 'staff.roles.manage'
          : 'staff.invite';
    try {
      if (!(await authorize(actorId, req.id, { workspaceId: input.workspaceId, action }))) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      const result = await manageCentralStaff(actorId, req.id, input);
      if (result === 'forbidden') {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      if (result === 'conflict') {
        sendStaffAuthError(res, req.id, 'membership_conflict', 409);
        return;
      }
      res.json({ requestId: req.id, membership: result });
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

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
