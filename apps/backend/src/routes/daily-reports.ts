import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  dailyReportDateQuerySchema,
  dailyReportDetailQuerySchema,
  dailyReportNotesSchema,
} from '@gt-sales/contracts';

import { sendDomainError } from '../http/domain-errors.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import { DailyReportStateError, type DailyWorkReportsStore } from '../reports/work-sessions.js';
import { denyReasonOf, type StaffAction } from '../staff/authorization.js';
import type { Scope } from '../tenant-scope.js';
import type { StaffRouteContext } from './staff-context.js';

export type DailyReportRouteStore = Pick<
  DailyWorkReportsStore,
  'mine' | 'checkIn' | 'saveDraft' | 'checkout' | 'team' | 'member'
>;

interface Dependencies extends Pick<StaffRouteContext, 'decide' | 'reportFailure'> {
  store: DailyReportRouteStore;
}

const workspaceParams = z.object({ workspaceId: z.uuid() });
const sessionParams = workspaceParams.extend({ sessionId: z.uuid() });
const memberParams = workspaceParams.extend({ actorId: z.uuid() });

export function createDailyReportRoutes({ store, decide, reportFailure }: Dependencies): Router {
  const router = Router();
  const path = '/workspaces/:workspaceId/reports/daily';

  function route<T, Params extends { workspaceId: string }>(
    action: StaffAction,
    paramsSchema: z.ZodType<Params>,
    parse: (req: Request) => z.ZodSafeParseResult<T>,
    handle: (scope: Scope, input: T, params: Params) => Promise<object>,
  ): RequestHandler {
    return async (req, res) => {
      const params = paramsSchema.safeParse(req.params);
      const input = parse(req);
      if (!params.success || !input.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      const { workspaceId } = params.data;
      res.set('Cache-Control', 'no-store');
      try {
        const { actor, decision } = await decide(req, workspaceId, action);
        if (!decision.allowed) {
          sendStaffAuthError(res, req.id, denyReasonOf(decision), 403);
          return;
        }
        const result = await handle(
          { workspaceId, actorId: actor.actorId },
          input.data,
          params.data,
        );
        res.json({ ...result, requestId: req.id });
      } catch (error) {
        if (error instanceof DailyReportStateError) {
          sendDomainError(res, req.id, error.code, error.status);
          return;
        }
        // Drizzle errors may contain SQL parameters. Keep report text out of the tracker.
        reportFailure(req, new Error('Daily report request failed'));
        sendStaffAuthError(res, req.id, 'internal_error', 500);
      }
    };
  }

  router.get(
    `${path}/mine`,
    route(
      'daily_reports.own',
      workspaceParams,
      (req) => dailyReportDateQuerySchema.safeParse(req.query),
      (scope, query) => store.mine({ ...scope, ...(query.date ? { date: query.date } : {}) }),
    ),
  );
  router.post(
    `${path}/check-in`,
    route(
      'daily_reports.own',
      workspaceParams,
      (req) => z.strictObject({}).safeParse(req.body ?? {}),
      (scope) => store.checkIn(scope),
    ),
  );
  router.patch(
    `${path}/sessions/:sessionId/draft`,
    route(
      'daily_reports.own',
      sessionParams,
      (req) => dailyReportNotesSchema.safeParse(req.body),
      async (scope, notes, params) => ({
        notes: await store.saveDraft({ ...scope, ...notes, sessionId: params.sessionId }),
      }),
    ),
  );
  router.post(
    `${path}/sessions/:sessionId/checkout`,
    route(
      'daily_reports.own',
      sessionParams,
      (req) => dailyReportNotesSchema.safeParse(req.body),
      async (scope, notes, params) => ({
        session: await store.checkout({ ...scope, ...notes, sessionId: params.sessionId }),
      }),
    ),
  );
  router.get(
    `${path}/team`,
    route(
      'daily_reports.team',
      workspaceParams,
      (req) => dailyReportDateQuerySchema.safeParse(req.query),
      (scope, query) => store.team({ ...scope, ...(query.date ? { date: query.date } : {}) }),
    ),
  );
  router.get(
    `${path}/team/:actorId`,
    route(
      'daily_reports.team',
      memberParams,
      (req) => dailyReportDetailQuerySchema.safeParse(req.query),
      (scope, query, params) =>
        store.member({ ...scope, date: query.date, memberId: params.actorId }),
    ),
  );
  return router;
}
