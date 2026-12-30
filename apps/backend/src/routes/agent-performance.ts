import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  agentCommissionOverrideSchema,
  agentLeaderboardQuerySchema,
  agentPerformanceSettingsSchema,
  goalPaymentSchema,
  goalCreateSchema,
  goalEditSchema,
  manualConversionCreditSchema,
} from '@gt-sales/contracts';

import { sendDomainError } from '../http/domain-errors.js';
import { denyReasonOf } from '../staff/authorization.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import {
  AgentPerformanceError,
  AgentPerformanceStore,
} from '../reports/agent-performance-store.js';
import type { AuthorizationDecision, StaffAction } from '../staff/authorization.js';
import type { Scope } from '../tenant-scope.js';

interface Dependencies {
  store?: AgentPerformanceStore;
  decide(
    req: Request,
    workspaceId: string,
    action: StaffAction,
  ): Promise<{ actor: { actorId: string }; decision: AuthorizationDecision }>;
  reportFailure(req: Request, error: unknown): void;
}

const workspaceParams = z.object({ workspaceId: z.uuid() });
const goalParams = workspaceParams.extend({ goalId: z.uuid() });
const actorParams = workspaceParams.extend({ actorId: z.uuid() });
const conversionParams = workspaceParams.extend({ leadId: z.uuid() });
const empty = z.strictObject({});
type Access = Extract<AuthorizationDecision, { allowed: true }>['access'];

export function createAgentPerformanceRoutes({
  store = new AgentPerformanceStore(),
  decide,
  reportFailure,
}: Dependencies) {
  const router = Router();
  const path = '/workspaces/:workspaceId/reports/performance';

  function route<T, P extends { workspaceId: string }>(
    action: StaffAction,
    params: z.ZodType<P>,
    schema: z.ZodType<T>,
    source: 'query' | 'body',
    handler: (scope: Scope, input: T, params: P, access: Access) => Promise<object | void>,
  ): RequestHandler {
    return async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const parsedParams = params.safeParse(req.params);
      const value = schema.safeParse((source === 'query' ? req.query : req.body) ?? {});
      if (!parsedParams.success || !value.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      const { workspaceId } = parsedParams.data;
      try {
        const { actor, decision } = await decide(req, workspaceId, action);
        if (!decision.allowed) {
          sendStaffAuthError(res, req.id, denyReasonOf(decision), 403);
          return;
        }
        const data = await handler(
          { workspaceId, actorId: actor.actorId },
          value.data,
          parsedParams.data,
          decision.access,
        );
        res.json({ ...data, requestId: req.id });
      } catch (error) {
        if (error instanceof AgentPerformanceError) {
          sendDomainError(res, req.id, error.code, error.status);
          return;
        }
        reportFailure(req, new Error('Agent performance request failed'));
        sendStaffAuthError(res, req.id, 'internal_error', 500);
      }
    };
  }

  router.get(
    `${path}/leaderboard`,
    route(
      'agent_performance.leaderboard',
      workspaceParams,
      agentLeaderboardQuerySchema,
      'query',
      (scope, { period }) => store.getLeaderboard(scope, period),
    ),
  );
  router.get(
    `${path}/mine`,
    route('agent_performance.personal', workspaceParams, empty, 'query', (scope) =>
      store.getMyPerformance(scope),
    ),
  );
  router.get(
    `${path}/team`,
    route('agent_performance.goals', workspaceParams, empty, 'query', (scope) =>
      store.getTeamGoals(scope),
    ),
  );
  router.get(
    `${path}/administration`,
    route('agent_performance.admin', workspaceParams, empty, 'query', (scope) =>
      store.getAdministration(scope),
    ),
  );
  router.post(
    `${path}/goals`,
    route(
      'agent_performance.goals',
      workspaceParams,
      goalCreateSchema,
      'body',
      (scope, input, _params, access) => {
        const { commission, ...goal } = input;
        return store.createGoal(
          scope,
          access.roles.includes('owner') && commission ? { ...goal, commission } : goal,
        );
      },
    ),
  );
  router.patch(
    `${path}/goals/:goalId`,
    route(
      'agent_performance.admin',
      goalParams,
      goalEditSchema,
      'body',
      (scope, edit, { goalId }) => store.editGoal(scope, goalId, edit),
    ),
  );
  router.post(
    `${path}/goals/:goalId/stop-renewal`,
    route('agent_performance.goals', goalParams, empty, 'body', (scope, _body, { goalId }) =>
      store.stopRenewal(scope, goalId),
    ),
  );
  router.post(
    `${path}/goals/:goalId/mark-paid`,
    route(
      'agent_performance.admin',
      goalParams,
      goalPaymentSchema,
      'body',
      (scope, { expectedMinor }, { goalId }) => store.payGoal(scope, goalId, expectedMinor),
    ),
  );
  router.put(
    `${path}/settings`,
    route(
      'agent_performance.admin',
      workspaceParams,
      agentPerformanceSettingsSchema,
      'body',
      (scope, input) => store.saveSettings(scope, input),
    ),
  );
  router.put(
    `${path}/settings/agents/:actorId`,
    route(
      'agent_performance.admin',
      actorParams,
      agentCommissionOverrideSchema,
      'body',
      (scope, { commission }, { actorId }) => store.saveOverride(scope, actorId, commission),
    ),
  );
  router.post(
    `${path}/conversions/:leadId/credit`,
    route(
      'agent_performance.admin',
      conversionParams,
      manualConversionCreditSchema,
      'body',
      (scope, { actorId }, { leadId }) => store.assignCredit(scope, leadId, actorId),
    ),
  );
  return router;
}
