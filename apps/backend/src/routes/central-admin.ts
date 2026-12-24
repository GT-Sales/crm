import { centralInviteRequestSchema, centralStaffRequestSchema } from '@gt-sales/contracts';
import {
  centralStaffAction,
  inviteToCentralSites,
  manageCentralStaff,
} from '../central-admin/staff.js';
import { centralSalesRequestSchema, centralSalesResponseSchema } from '@gt-sales/contracts';
import {
  activityCursor,
  compareActivity,
  readSiteActivity,
  readStaffSignIns,
} from '../central-admin/activity.js';
import { readSiteOverview } from '../central-admin/overview.js';
import { readSitePeople } from '../central-admin/people.js';
import { readSiteCounts } from '../analytics/store.js';
import { centralSettingsRequestSchema } from '@gt-sales/contracts';
import { reportDefaults } from '../central-admin/settings.js';
import { Router, type Request } from 'express';
import {
  CENTRAL_ACTIVITY_PAGE,
  CENTRAL_OVERVIEW_DAYS,
  centralActivityQuerySchema,
  type CentralActivityResponse,
  type CentralAdminSessionResponse,
  type CentralOverviewResponse,
  type CentralPeopleResponse,
} from '@gt-sales/contracts';

import { createCentralAuthorize, type CentralAdminStore } from '../central-admin/authorization.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import type { StaffStore } from '../staff/store.js';
import { z } from 'zod';
import { createAiModelRoutes } from './ai-models.js';
import { session } from './staff-context.js';

/** Half the shared connection pool. */
const SITES_AT_ONCE = 4;

/** Mount only after the shared staff session middleware. */
export function createCentralAdminRouter(options: {
  grants: CentralAdminStore;
  access: StaffStore;
  ai: Pick<Parameters<typeof createAiModelRoutes>[0], 'config' | 'models'>;
  reportFailure: (req: Request, error: unknown) => void;
}): Router {
  const router = Router();
  const authorize = createCentralAuthorize(options.grants, options.access);

  router.use(
    createAiModelRoutes(
      {
        ...options.ai,
        loadAccess: (actorId, id) => options.access.loadStaffAccess(actorId, id),
        reportFailure: options.reportFailure,
      },
      authorize,
    ),
  );
  router.get('/workspaces/:workspaceId/members', async (req, res) => {
    const id = z.uuid().safeParse(req.params['workspaceId']);
    if (!id.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    try {
      const { actorId } = session(req);
      if (!(await authorize(actorId, req.id, { workspaceId: id.data, action: 'staff.invite' }))) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      const members = await options.access.listAssignableMembers(id.data, actorId);
      res.json({ members, requestId: req.id });
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });
  router.post('/report-settings', async (req, res) => {
    const parsed = centralSettingsRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    const { actorId } = session(req);
    try {
      const action = parsed.data.operation === 'save' ? 'settings.save' : 'settings.read';
      if (!(await authorize(actorId, req.id, { action }))) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      const result = await reportDefaults(actorId, req.id, parsed.data);
      if (result === 'denied') {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      if (result === 'conflict') {
        res.status(409).json({
          error: {
            code: 'revision_conflict',
            message: 'Reload the current settings.',
            requestId: req.id,
          },
        });
        return;
      }
      res.json(result);
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  router.post('/sales', async (req, res) => {
    const body = centralSalesRequestSchema.safeParse(req.body);
    if (!body.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    try {
      const { actorId } = session(req);
      const sites = [];
      const totals = { leads: 0, orders: 0, won: 0, sales: 0 };
      // At most four sites in flight, half the shared connection pool. Fail the entire request on any denied scope.
      const ids = body.data.workspaceIds;
      for (let i = 0; i < ids.length; i += SITES_AT_ONCE) {
        const batch = ids.slice(i, i + SITES_AT_ONCE);
        const allowed = await Promise.all(
          batch.map((workspaceId) =>
            authorize(actorId, req.id, { workspaceId, action: 'workspace.read' }),
          ),
        );
        if (allowed.includes(false)) {
          sendStaffAuthError(res, req.id, 'permission_denied', 403);
          return;
        }
        if (body.data.exportCsv) {
          const canExport = await Promise.all(
            batch.map((workspaceId) =>
              authorize(actorId, req.id, { workspaceId, action: 'export.bulk' }),
            ),
          );
          if (canExport.includes(false)) {
            sendStaffAuthError(res, req.id, 'permission_denied', 403);
            return;
          }
        }
        const rows = await Promise.all(
          batch.map((workspaceId) => readSiteCounts(actorId, workspaceId, body.data)),
        );
        for (const row of rows) {
          sites.push(row);
          totals.leads += row.leads;
          totals.orders += row.orders;
          totals.won += row.won;
          totals.sales += row.sales;
        }
      }
      if (
        !(await options.grants.confirmReport(actorId, req.id, ids, body.data.exportCsv === true))
      ) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      res.json(
        centralSalesResponseSchema.parse({
          sites,
          totals,
          timeZone: 'UTC',
          requestId: req.id,
          ...(body.data.exportCsv
            ? {
                csv:
                  [
                    'site_id,from_utc,through_utc,status,new_leads,new_orders,won_leads,sales',
                    ...[...sites, { workspaceId: 'TOTAL', ...totals }].map((row) =>
                      [
                        row.workspaceId,
                        body.data.from,
                        body.data.to,
                        body.data.status,
                        row.leads,
                        row.orders,
                        row.won,
                        row.sales,
                      ].join(','),
                    ),
                  ].join('\r\n') + '\r\n',
              }
            : {}),
        }),
      );
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  router.post('/staff', async (req, res) => {
    const body = centralStaffRequestSchema.safeParse(req.body);
    if (!body.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    const input = body.data;
    const { actorId } = session(req);
    const action = centralStaffAction(input);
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

  router.post('/invitations', async (req, res) => {
    const body = centralInviteRequestSchema.safeParse(req.body);
    if (!body.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    const { actorId } = session(req);
    try {
      const ids = body.data.workspaceIds;
      for (let i = 0; i < ids.length; i += SITES_AT_ONCE) {
        const allowed = await Promise.all(
          ids
            .slice(i, i + SITES_AT_ONCE)
            .map((workspaceId) =>
              authorize(actorId, req.id, { workspaceId, action: 'staff.invite' }),
            ),
        );
        if (allowed.includes(false)) {
          sendStaffAuthError(res, req.id, 'permission_denied', 403);
          return;
        }
      }
      res.json({
        requestId: req.id,
        sites: await inviteToCentralSites(actorId, req.id, body.data),
      });
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  router.get('/sites', async (req, res) => {
    try {
      const { actorId } = session(req);
      // Side by side: the list itself is empty without a live grant, and it is
      // sent only once the audited decision allows it.
      const [allowed, workspaces] = await Promise.all([
        authorize(actorId, req.id, { action: 'central.sites' }),
        options.grants.listSites(actorId),
      ]);
      if (!allowed) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      res.json({ workspaces, requestId: req.id });
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  router.get('/overview', async (req, res) => {
    try {
      const { actorId } = session(req);
      const [allowed, workspaces] = await Promise.all([
        authorize(actorId, req.id, { action: 'central.overview' }),
        options.grants.listSites(actorId),
      ]);
      if (!allowed) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      const sites: CentralOverviewResponse['sites'] = [];
      for (let i = 0; i < workspaces.length; i += SITES_AT_ONCE) {
        const batch = workspaces.slice(i, i + SITES_AT_ONCE);
        const rows = await Promise.all(batch.map((site) => readSiteOverview(actorId, site.id)));
        // A site lost since the list was read is left out, as the list would.
        for (const row of rows) if (row) sites.push(row);
      }
      const body: CentralOverviewResponse = {
        sites,
        days: CENTRAL_OVERVIEW_DAYS,
        requestId: req.id,
      };
      res.json(body);
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  router.get('/people', async (req, res) => {
    try {
      const { actorId } = session(req);
      const [allowed, workspaces] = await Promise.all([
        authorize(actorId, req.id, { action: 'central.people' }),
        options.grants.listSites(actorId),
      ]);
      if (!allowed) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      const sites: CentralPeopleResponse['sites'] = [];
      for (let i = 0; i < workspaces.length; i += SITES_AT_ONCE) {
        const batch = workspaces.slice(i, i + SITES_AT_ONCE);
        const rows = await Promise.all(batch.map((site) => readSitePeople(actorId, site.id)));
        // Sites where this person may not manage staff are left out.
        for (const row of rows) if (row) sites.push(row);
      }
      const body: CentralPeopleResponse = { sites, requestId: req.id };
      res.json(body);
    } catch (error) {
      options.reportFailure(req, error);
      sendStaffAuthError(res, req.id, 'internal_error', 500);
    }
  });

  router.get('/activity', async (req, res) => {
    try {
      const { actorId } = session(req);
      const query = centralActivityQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      const { kind, workspaceId, actorId: person, cursor } = query.data;
      const [allowed, workspaces] = await Promise.all([
        authorize(actorId, req.id, { action: 'central.activity' }),
        options.grants.listSites(actorId),
      ]);
      if (!allowed) {
        sendStaffAuthError(res, req.id, 'permission_denied', 403);
        return;
      }
      // A site that is not theirs, or that they do not own, simply has no entries.
      const chosen = workspaces.filter((site) => !workspaceId || site.id === workspaceId);
      const found = [];
      // A sign-in is to the whole CRM, so it is not one site's activity.
      if ((kind === 'staff' || kind === 'sign_ins') && !workspaceId)
        found.push(...(await readStaffSignIns(actorId, cursor, person)));
      if (kind !== 'sign_ins')
        for (let i = 0; i < chosen.length; i += SITES_AT_ONCE) {
          const batch = chosen.slice(i, i + SITES_AT_ONCE);
          const rows = await Promise.all(
            batch.map((site) => readSiteActivity(actorId, site.id, kind, cursor, person)),
          );
          for (const row of rows) if (row) found.push(...row);
        }
      found.sort(compareActivity);
      const page = found.slice(0, CENTRAL_ACTIVITY_PAGE);
      const last = page.at(-1);
      const body: CentralActivityResponse = {
        entries: page.map((row) => row.entry),
        nextCursor: last && found.length > page.length ? activityCursor(last) : null,
        requestId: req.id,
      };
      res.json(body);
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
