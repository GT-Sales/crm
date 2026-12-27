import { createHash } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import {
  addAppNoteRequestSchema,
  addAppTaskRequestSchema,
  listAppLeadsQuerySchema,
  sendAppEmailRequestSchema,
  updateAppLeadRequestSchema,
} from '@gt-sales/contracts';
import { rateLimitHit, resolveAppKey } from '@gt-sales/db';
import { z } from 'zod';

import { DatabaseAppStore, detailEdits, stageOf, type AppStore } from '../apps/store.js';
import {
  appContext,
  appScope,
  requireAppKey,
  requirePermission,
  type AppAuthDependencies,
} from '../apps/session.js';
import { staffNotificationEnvironmentFromEnv } from '../automations/staff-notification.js';
import { sendDomainError } from '../http/domain-errors.js';
import { sendLeadUpdateRefusal } from '../http/lead-update-errors.js';
import { DatabaseLeadWorkStore } from '../leads/work-store.js';
import type { LeadWorkStore } from '../leads/work-types.js';
import { failRequest } from './website.js';

export interface AppRouteDependencies {
  auth: Pick<AppAuthDependencies, 'resolveKey' | 'rateLimit'>;
  store: AppStore;
  work: Pick<LeadWorkStore, 'updateLead' | 'addNote' | 'createTask'>;
}

export function createDefaultAppRouteDependencies(): AppRouteDependencies {
  return {
    auth: { resolveKey: resolveAppKey, rateLimit: rateLimitHit },
    store: new DatabaseAppStore(staffNotificationEnvironmentFromEnv().adminOrigin),
    work: new DatabaseLeadWorkStore(),
  };
}

/** A UUID that is always the same for one key, lead, action and `Idempotency-Key`. */
function repeatableId(...parts: string[]): string {
  const hex = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`,
    `a${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join('-');
}

/**
 * What a connected app does with a site's leads: `/api/v1/apps`. The key alone
 * names the site; each action needs its own permission and follows the same
 * rules, timeline and audit trail as staff's, under the app's name. Nothing
 * here is about any one app.
 */
export function createAppRouter(dependencies: AppRouteDependencies): Router {
  const router = Router();
  const { store, work } = dependencies;
  router.use(requireAppKey({ ...dependencies.auth, noteUse: (key) => store.noteKeyUse(key) }));

  const handle =
    (route: string, action: (req: Request, res: Response) => Promise<void>) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        await action(req, res);
      } catch (error) {
        failRequest(req, res, `/api/v1/apps${route}`, error);
      }
    };

  /** The parsed input, or the 400 already sent, naming the fields and never their values. */
  function parsed<T>(req: Request, res: Response, schema: z.ZodType<T>, input: unknown) {
    const result = schema.safeParse(input);
    if (result.success) return { data: result.data };
    sendDomainError(res, req.id, 'validation_error', 400, {
      problems: result.error.issues
        .slice(0, 10)
        .map((issue) => ({ field: issue.path.join('.') || null, problem: issue.message })),
    });
    return undefined;
  }

  const invalid = (req: Request, res: Response, field: string) =>
    sendDomainError(res, req.id, 'validation_error', 400, { field });
  const noLead = (req: Request, res: Response) =>
    sendDomainError(res, req.id, 'lead_not_found', 404);

  function leadIdOf(req: Request, res: Response): string | undefined {
    const id = z.uuid().safeParse(req.params['leadId']);
    if (id.success) return id.data;
    noLead(req, res);
    return undefined;
  }

  /** The optional `Idempotency-Key`; a malformed one is a 400 rather than silently no protection. */
  function repeatKey(req: Request, res: Response): { key: string | undefined } | undefined {
    const key = req.get('idempotency-key')?.trim();
    if (key === undefined) return { key: undefined };
    if (key.length >= 1 && key.length <= 200) return { key };
    invalid(req, res, 'Idempotency-Key');
    return undefined;
  }

  router.get(
    '/options',
    handle('/options', async (req, res) => {
      res.json({
        ...(await store.options(appScope(req))),
        permissions: appContext(req).permissions,
        requestId: req.id,
      });
    }),
  );

  router.get(
    '/leads',
    requirePermission('leads:read'),
    handle('/leads', async (req, res) => {
      const query = parsed(req, res, listAppLeadsQuerySchema, req.query);
      if (!query) return;
      const outcome = await store.listLeads(appScope(req), query.data);
      if (outcome.status === 'invalid') {
        invalid(req, res, outcome.field);
        return;
      }
      res.json({ leads: outcome.leads, nextCursor: outcome.nextCursor, requestId: req.id });
    }),
  );

  router.get(
    '/leads/:leadId',
    requirePermission('leads:read'),
    handle('/leads/:leadId', async (req, res) => {
      const leadId = leadIdOf(req, res);
      if (!leadId) return;
      const found = await store.getLead(appScope(req), leadId);
      if (!found) {
        noLead(req, res);
        return;
      }
      res.json({ lead: found.lead, requestId: req.id });
    }),
  );

  router.patch(
    '/leads/:leadId',
    requirePermission('leads:write'),
    handle('/leads/:leadId', async (req, res) => {
      const leadId = leadIdOf(req, res);
      if (!leadId) return;
      const body = parsed(req, res, updateAppLeadRequestSchema, req.body);
      if (!body) return;
      const scope = appScope(req);
      const found = await store.getLead(scope, leadId);
      if (!found) {
        noLead(req, res);
        return;
      }
      const { lead, catalog } = found;
      const { status, details } = body.data;
      const stage = status === undefined ? undefined : stageOf(lead.typeKey, status);
      if (status !== undefined && stage === undefined) {
        invalid(req, res, 'status');
        return;
      }
      const edits = detailEdits(catalog, lead.typeKey, details ?? {});
      if (!edits.ok) {
        invalid(req, res, edits.field);
        return;
      }
      const outcome = await work.updateLead({
        ...scope,
        leadId,
        catalog,
        ...(stage === undefined ? {} : { stage }),
        form: edits.form,
        customValues: edits.customValues,
      });
      if (outcome.status !== 'updated') {
        sendLeadUpdateRefusal(res, req.id, outcome);
        return;
      }
      const after = await store.getLead(scope, leadId);
      if (!after) {
        noLead(req, res);
        return;
      }
      res.json({ lead: after.lead, requestId: req.id });
    }),
  );

  router.post(
    '/leads/:leadId/notes',
    requirePermission('notes:write'),
    handle('/leads/:leadId/notes', async (req, res) => {
      const leadId = leadIdOf(req, res);
      if (!leadId) return;
      const body = parsed(req, res, addAppNoteRequestSchema, req.body);
      if (!body) return;
      const repeat = repeatKey(req, res);
      if (!repeat) return;
      const scope = appScope(req);
      const outcome = await work.addNote({
        ...scope,
        leadId,
        body: body.data.text,
        ...(repeat.key
          ? { creationId: repeatableId('note', scope.actorId, leadId, repeat.key) }
          : {}),
      });
      if (outcome.status === 'created') {
        res.status(201).json({ id: outcome.activity.id, requestId: req.id });
        return;
      }
      if (outcome.status === 'trashed') sendDomainError(res, req.id, 'lead_trashed', 409);
      else noLead(req, res);
    }),
  );

  router.post(
    '/leads/:leadId/tasks',
    requirePermission('tasks:write'),
    handle('/leads/:leadId/tasks', async (req, res) => {
      const leadId = leadIdOf(req, res);
      if (!leadId) return;
      const body = parsed(req, res, addAppTaskRequestSchema, req.body);
      if (!body) return;
      const repeat = repeatKey(req, res);
      if (!repeat) return;
      const scope = appScope(req);
      const outcome = await work.createTask({
        ...scope,
        leadId,
        title: body.data.title,
        // A due day is stored at noon UTC, as the admin stores one.
        dueAt: body.data.dueOn ? `${body.data.dueOn}T12:00:00.000Z` : null,
        ...(repeat.key
          ? { creationId: repeatableId('task', scope.actorId, leadId, repeat.key) }
          : {}),
      });
      if (outcome.status === 'saved') {
        res.status(201).json({ id: outcome.task.id, requestId: req.id });
        return;
      }
      if (outcome.status === 'trashed') sendDomainError(res, req.id, 'lead_trashed', 409);
      else noLead(req, res);
    }),
  );

  router.post(
    '/leads/:leadId/emails',
    requirePermission('emails:send'),
    handle('/leads/:leadId/emails', async (req, res) => {
      const leadId = leadIdOf(req, res);
      if (!leadId) return;
      const body = parsed(req, res, sendAppEmailRequestSchema, req.body);
      if (!body) return;
      const repeat = repeatKey(req, res);
      if (!repeat) return;
      const outcome = await store.sendEmail(appScope(req), leadId, body.data, repeat.key);
      switch (outcome.status) {
        case 'sent':
          res.json({ sent: true, stop: false, reason: null, requestId: req.id });
          return;
        case 'stopped':
          res.json({ sent: false, stop: true, reason: outcome.reason, requestId: req.id });
          return;
        case 'not_found':
          noLead(req, res);
          return;
        case 'invalid':
          invalid(req, res, outcome.field);
          return;
        case 'missing':
          sendDomainError(res, req.id, 'conflict', 409, { missing: outcome.missing });
          return;
        case 'limit_reached':
          sendDomainError(res, req.id, 'app_email_limit_reached', 429);
          return;
        case 'no_sender':
          sendDomainError(res, req.id, 'feature_not_ready', 409);
          return;
        case 'no_unsubscribe_link':
          sendDomainError(res, req.id, 'unsubscribe_link_unavailable', 503);
          return;
      }
    }),
  );

  return router;
}
