import { Router, type Request, type Response } from 'express';
import {
  automationKeySchema,
  campaignAudienceRequestSchema,
  campaignLeadsQuerySchema,
  campaignSettingsSchema,
  createLeadTagRequestSchema,
  deleteLeadTagRequestSchema,
  pickCampaignRequestSchema,
  type CampaignAudienceResponse,
  type CampaignLeadsResponse,
  type CampaignListResponse,
  type CampaignRefusal,
  type CampaignSettingsResponse,
  type CreateLeadTagResponse,
  type DeleteLeadTagResponse,
  type LeadCampaignResponse,
  type LeadTagsResponse,
} from '@gt-sales/contracts';
import { z } from 'zod';

import type { CampaignStore } from '../automations/campaign-store.js';
import { sendDomainError } from '../http/domain-errors.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import { decideAccess, denyReasonOf, type StaffAccessSnapshot } from '../staff/authorization.js';
import type { WriteScope } from '../tenant-scope.js';
import type { PlanRouteDependencies } from './plans.js';

export interface CampaignRouteDependencies {
  store: CampaignStore;
  decide: PlanRouteDependencies['decide'];
  reportFailure: PlanRouteDependencies['reportFailure'];
  canSeeContacts(access: StaffAccessSnapshot): boolean;
}

/**
 * Campaigns and the site's lead tags, under `/workspaces/:workspaceId`. Making
 * and deleting a tag needs `tag.manage`. Reading needs `workspace.read`;
 * putting one lead in or taking it out, `lead.manage`; adding many leads and
 * the sending rules, `integration.manage`.
 */
export function createCampaignRoutes(dependencies: CampaignRouteDependencies): Router {
  const router = Router();
  const { store } = dependencies;
  const site = '/workspaces/:workspaceId';

  type Action = 'workspace.read' | 'lead.manage' | 'integration.manage' | 'tag.manage';
  type Caller = { scope: WriteScope; access: StaffAccessSnapshot };

  /** One route: the site and the body or query, the permission, then `run`. */
  function route<Input>(
    method: 'get' | 'put' | 'post',
    path: string,
    action: Action,
    input: z.ZodType<Input>,
    run: (req: Request, res: Response, caller: Caller, input: Input) => Promise<void>,
  ): void {
    router[method](`${site}${path}`, async (req: Request, res: Response) => {
      const workspaceId = z.uuid().safeParse(req.params['workspaceId']);
      const parsed = input.safeParse(method === 'get' ? req.query : req.body);
      if (!workspaceId.success || !parsed.success) {
        sendStaffAuthError(res, req.id, 'invalid_request', 400);
        return;
      }
      try {
        const { actor, decision } = await dependencies.decide(req, workspaceId.data, action);
        if (!decision.allowed) {
          sendStaffAuthError(res, req.id, denyReasonOf(decision), 403);
          return;
        }
        const scope = { workspaceId: workspaceId.data, actorId: actor.actorId, requestId: req.id };
        await run(req, res, { scope, access: decision.access }, parsed.data);
      } catch (error) {
        dependencies.reportFailure(req, error);
        sendStaffAuthError(res, req.id, 'internal_error', 500);
      }
    });
  }

  const noCampaign = (req: Request, res: Response) =>
    sendDomainError(res, req.id, 'automation_not_found', 404);
  const noLead = (req: Request, res: Response) =>
    sendDomainError(res, req.id, 'lead_not_found', 404);
  const refused = (req: Request, res: Response, why: CampaignRefusal) =>
    sendDomainError(res, req.id, 'campaign_refused', 409, { why });
  const nothing = z.unknown();

  route('get', '/campaigns', 'workspace.read', nothing, async (req, res, { scope, access }) => {
    const answer: CampaignListResponse = {
      ...(await store.list(scope)),
      canManage: decideAccess(access, 'integration.manage').allowed,
      canPick: decideAccess(access, 'lead.manage').allowed,
      requestId: req.id,
    };
    res.status(200).json(answer);
  });

  route(
    'put',
    '/campaigns/settings',
    'integration.manage',
    campaignSettingsSchema,
    async (req, res, { scope }, body) => {
      const answer: CampaignSettingsResponse = {
        settings: await store.saveSettings(scope, body),
        requestId: req.id,
      };
      res.status(200).json(answer);
    },
  );

  route(
    'get',
    '/campaigns/:key/leads',
    'workspace.read',
    campaignLeadsQuerySchema,
    async (req, res, { scope, access }, query) => {
      const key = automationKeySchema.safeParse(req.params['key']);
      const page = key.success
        ? await store.leads(scope, key.data, query, {
            includeLeadNames: dependencies.canSeeContacts(access),
          })
        : undefined;
      if (!page) return noCampaign(req, res);
      const answer: CampaignLeadsResponse = { ...page, requestId: req.id };
      res.status(200).json(answer);
    },
  );

  route(
    'post',
    '/campaigns/:key/audience',
    'integration.manage',
    campaignAudienceRequestSchema,
    async (req, res, { scope }, body) => {
      const key = automationKeySchema.safeParse(req.params['key']);
      const outcome = key.success ? await store.addMany(scope, key.data, body) : undefined;
      if (!outcome || outcome.status === 'not_found') return noCampaign(req, res);
      if (outcome.status === 'refused') return refused(req, res, outcome.why);
      const answer: CampaignAudienceResponse = { ...outcome.value, requestId: req.id };
      res.status(200).json(answer);
    },
  );

  async function sendLeadCampaign(req: Request, res: Response, caller: Caller, leadId: string) {
    const found = await store.ofLead(caller.scope, leadId, {
      includeLeadNames: dependencies.canSeeContacts(caller.access),
    });
    if (!found) return noLead(req, res);
    const answer: LeadCampaignResponse = {
      ...found,
      canPick: decideAccess(caller.access, 'lead.manage').allowed,
      requestId: req.id,
    };
    res.status(200).json(answer);
  }

  route('get', '/lead-tags', 'workspace.read', nothing, async (req, res, { scope }) => {
    const answer: LeadTagsResponse = { tags: await store.tags(scope), requestId: req.id };
    res.status(200).json(answer);
  });

  route(
    'post',
    '/lead-tags',
    'tag.manage',
    createLeadTagRequestSchema,
    async (req, res, { scope }, body) => {
      const outcome = await store.createTag(scope, body.tag);
      if (outcome.status !== 'created') {
        sendDomainError(
          res,
          req.id,
          outcome.status === 'exists' ? 'lead_tag_exists' : 'lead_tag_limit',
          409,
        );
        return;
      }
      const answer: CreateLeadTagResponse = { tag: outcome.tag, requestId: req.id };
      res.status(201).json(answer);
    },
  );

  route(
    'post',
    '/lead-tags/delete',
    'tag.manage',
    deleteLeadTagRequestSchema,
    async (req, res, { scope }, body) => {
      const outcome = await store.deleteTag(scope, body.tag);
      if (outcome.status === 'in_use') {
        sendDomainError(res, req.id, 'lead_tag_in_use', 409, {
          automations: outcome.automations,
        });
        return;
      }
      const answer: DeleteLeadTagResponse = { leads: outcome.leads, requestId: req.id };
      res.status(200).json(answer);
    },
  );

  route('get', '/leads/:leadId/campaign', 'workspace.read', nothing, async (req, res, caller) => {
    const leadId = z.uuid().safeParse(req.params['leadId']);
    if (!leadId.success) return noLead(req, res);
    await sendLeadCampaign(req, res, caller, leadId.data);
  });

  route(
    'put',
    '/leads/:leadId/campaign',
    'lead.manage',
    pickCampaignRequestSchema,
    async (req, res, caller, body) => {
      const leadId = z.uuid().safeParse(req.params['leadId']);
      if (!leadId.success) return noLead(req, res);
      const outcome = await store.pick(caller.scope, leadId.data, body.campaign, body.from);
      if (outcome.status === 'not_found') return noLead(req, res);
      if (outcome.status === 'refused') return refused(req, res, outcome.why);
      await sendLeadCampaign(req, res, caller, leadId.data);
    },
  );

  return router;
}
