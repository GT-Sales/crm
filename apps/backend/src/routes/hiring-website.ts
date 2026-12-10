import type { Request, Response, Router } from 'express';
import {
  APPLICATION_GRANT_HEADER,
  applicationUploadIntentRequestSchema,
  createApplicationRequestSchema,
  finalizeUploadRequestSchema,
  jobSlugSchema,
  type WebsiteBotAction,
} from '@gt-sales/contracts';
import type { RequestHandler } from 'express';
import { z } from 'zod';

import type { DocumentService } from '../documents/service.js';
import { toFileSummary } from '../documents/summary.js';
import { sendDomainError } from '../http/domain-errors.js';
import { sendWebsiteError } from '../http/website-errors.js';
import type { HiringStore } from '../hiring/store.js';
import { requestFingerprint } from '../leads/idempotency.js';
import { parseCredentialSecret } from '../website/credential.js';
import { parseApplicationGrant, retryApplicationGrant } from '../hiring/token.js';
import {
  requireEndpointRateLimit,
  requireScope,
  websiteContext,
  type EndpointRateLimit,
  type WebsiteAuthDependencies,
} from '../website/session.js';

export interface WebsiteHiringDependencies {
  hiring?: { store: HiringStore };
  documents?: { service: Pick<DocumentService, 'createIntent' | 'finalize'> } | undefined;
}

/**
 * Postgres' "relation does not exist": the hiring migration (0052) is not
 * applied yet. Hiring then answers 503 `hiring_unavailable` instead of a 500.
 */
export function isHiringSchemaMissing(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 3; depth += 1) {
    if (typeof current !== 'object' || current === null) return false;
    if ('code' in current && current.code === '42P01') return true;
    current = 'cause' in current ? current.cause : undefined;
  }
  return false;
}

/**
 * The careers page's routes on the website router: open jobs (reads, no bot
 * check), and the apply steps (start, upload the CV and voice note, submit),
 * each a write that proves a human like a lead save. Started applications are
 * proved between steps by their grant (`X-Application-Grant`), never by an id
 * alone. Uses the key's existing scopes: `leads:write` for jobs and
 * applications, `uploads:customer` for the files.
 */
export function addWebsiteHiringRoutes(
  router: Router,
  options: {
    dependencies: WebsiteHiringDependencies;
    auth: WebsiteAuthDependencies;
    authenticate: RequestHandler;
    admit: (action: WebsiteBotAction) => RequestHandler[];
    limits: { leads: EndpointRateLimit; uploads: EndpointRateLimit };
    fail: (req: Request, res: Response, route: string, error: unknown) => void;
  },
): void {
  const { dependencies, auth, authenticate, admit, limits } = options;

  function failed(req: Request, res: Response, route: string, error: unknown): void {
    if (isHiringSchemaMissing(error)) {
      res.setHeader('retry-after', '60');
      sendDomainError(res, req.id, 'hiring_unavailable', 503);
      return;
    }
    options.fail(req, res, route, error);
  }

  function store(req: Request, res: Response): HiringStore | undefined {
    const hiring = dependencies.hiring;
    if (!hiring) sendDomainError(res, req.id, 'hiring_unavailable', 503);
    return hiring?.store;
  }

  function context(req: Request) {
    const ctx = websiteContext(req);
    return { workspaceId: ctx.workspaceId, actorId: ctx.credentialId, requestId: req.id };
  }

  /** The started application the grant proves, when it names `applicationId`. */
  async function provenApplication(
    req: Request,
    res: Response,
    hiring: HiringStore,
    applicationId: string,
  ) {
    const token = parseApplicationGrant(req.get(APPLICATION_GRANT_HEADER));
    const found = token ? await hiring.verifyGrant(context(req), token, new Date()) : undefined;
    if (!found || found.id !== applicationId) {
      sendDomainError(res, req.id, 'application_expired', 401);
      return undefined;
    }
    return found;
  }

  router.get('/jobs', authenticate, requireScope('leads:write'), async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const hiring = store(req, res);
    if (!hiring) return;
    try {
      res.json({ jobs: await hiring.listOpenJobs(context(req)), requestId: req.id });
    } catch (error) {
      failed(req, res, '/api/v1/website/jobs', error);
    }
  });

  router.get('/jobs/:slug', authenticate, requireScope('leads:write'), async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    const slug = jobSlugSchema.safeParse(req.params['slug']);
    if (!slug.success) {
      sendDomainError(res, req.id, 'job_posting_not_found', 404);
      return;
    }
    const hiring = store(req, res);
    if (!hiring) return;
    try {
      const found = await hiring.jobBySlug(context(req), slug.data);
      if (!found) {
        sendDomainError(res, req.id, 'job_posting_not_found', 404);
        return;
      }
      res.json({ ...found, requestId: req.id });
    } catch (error) {
      failed(req, res, '/api/v1/website/jobs/:slug', error);
    }
  });

  router.post(
    '/applications',
    ...admit('lead-save'),
    requireScope('leads:write'),
    requireEndpointRateLimit(auth, 'leads', limits.leads),
    async (req, res) => {
      const body = createApplicationRequestSchema.safeParse(req.body);
      if (!body.success) {
        sendDomainError(res, req.id, 'validation_error', 400);
        return;
      }
      const hiring = store(req, res);
      if (!hiring) return;
      try {
        const attempt = req.get('Idempotency-Key');
        const secret = parseCredentialSecret(req.get('authorization'));
        if (attempt !== undefined && (!z.uuid().safeParse(attempt).success || !secret)) {
          sendDomainError(res, req.id, 'validation_error', 400);
          return;
        }
        const grant =
          attempt && secret
            ? retryApplicationGrant(secret, attempt, requestFingerprint(body.data))
            : undefined;
        const outcome = await hiring.createApplication(context(req), body.data, new Date(), grant);
        switch (outcome.kind) {
          case 'created':
            res.status(201).json({
              application: { id: outcome.id },
              grant: outcome.grant,
              voiceNote: outcome.voiceNote,
              expiresAt: outcome.expiresAt.toISOString(),
              requestId: req.id,
            });
            return;
          case 'job_not_open':
            sendDomainError(res, req.id, 'job_not_open', 409);
            return;
          case 'application_expired':
            sendDomainError(res, req.id, 'application_expired', 401);
            return;
          case 'screening_mismatch':
            sendDomainError(res, req.id, 'validation_error', 400, { field: 'screeningAnswer' });
            return;
          case 'screening_question_changed':
            sendDomainError(res, req.id, 'screening_question_changed', 409, {
              question: outcome.question,
            });
            return;
        }
      } catch (error) {
        failed(req, res, '/api/v1/website/applications', error);
      }
    },
  );

  router.post(
    '/applications/:applicationId/uploads/intents',
    ...admit('upload-intent'),
    requireScope('uploads:customer'),
    requireEndpointRateLimit(auth, 'uploads', limits.uploads),
    async (req, res) => {
      const applicationId = z.uuid().safeParse(req.params['applicationId']);
      const body = applicationUploadIntentRequestSchema.safeParse(req.body);
      if (!applicationId.success || !body.success) {
        sendDomainError(res, req.id, 'validation_error', 400);
        return;
      }
      const documents = dependencies.documents;
      if (!documents) {
        sendDomainError(res, req.id, 'feature_not_ready', 409);
        return;
      }
      const hiring = store(req, res);
      if (!hiring) return;
      try {
        const application = await provenApplication(req, res, hiring, applicationId.data);
        if (!application) return;
        if (application.status !== 'draft') {
          sendDomainError(res, req.id, 'application_submitted', 409);
          return;
        }
        const ctx = context(req);
        const outcome = await documents.service.createIntent({
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          requestId: req.id,
          recordType: 'job_application',
          recordId: application.id,
          documentType: body.data.documentType,
          declaredContentType: body.data.contentType,
          declaredSizeBytes: body.data.sizeBytes,
        });
        switch (outcome.status) {
          case 'created':
            res.status(201).json({
              uploadId: outcome.uploadId,
              url: outcome.url,
              method: 'PUT',
              headers: outcome.headers,
              expiresAt: outcome.expiresAt.toISOString(),
              requestId: req.id,
            });
            return;
          case 'parent_not_found':
            sendDomainError(res, req.id, 'application_expired', 409);
            return;
          case 'too_large':
            sendDomainError(res, req.id, 'document_too_large', 413);
            return;
          case 'too_many_open':
            sendWebsiteError(res, req.id, 'rate_limited', 429, { 'retry-after': '60' });
            return;
          case 'checklist_mismatch':
          case 'unsupported_type':
            sendDomainError(res, req.id, 'validation_error', 400, { field: 'contentType' });
            return;
        }
      } catch (error) {
        failed(req, res, '/api/v1/website/applications/:applicationId/uploads/intents', error);
      }
    },
  );

  router.post(
    '/applications/:applicationId/uploads/:uploadId/finalize',
    ...admit('upload-finalize'),
    requireScope('uploads:customer'),
    requireEndpointRateLimit(auth, 'uploads', limits.uploads),
    async (req, res) => {
      const applicationId = z.uuid().safeParse(req.params['applicationId']);
      const uploadId = z.uuid().safeParse(req.params['uploadId']);
      const body = finalizeUploadRequestSchema.safeParse(req.body);
      if (!applicationId.success || !uploadId.success || !body.success) {
        sendDomainError(res, req.id, 'validation_error', 400);
        return;
      }
      const documents = dependencies.documents;
      if (!documents) {
        sendDomainError(res, req.id, 'feature_not_ready', 409);
        return;
      }
      const hiring = store(req, res);
      if (!hiring) return;
      try {
        const application = await provenApplication(req, res, hiring, applicationId.data);
        if (!application) return;
        const ctx = context(req);
        const outcome = await documents.service.finalize({
          workspaceId: ctx.workspaceId,
          actorId: ctx.actorId,
          requestId: req.id,
          fileId: uploadId.data,
          checksumSha256: body.data.checksumSha256,
          ownedApplicationId: application.id,
        });
        switch (outcome.status) {
          case 'available':
            res.json({ file: toFileSummary(outcome.file), requestId: req.id });
            return;
          case 'rejected':
            sendDomainError(res, req.id, 'document_verification_failed', 422, {
              reason: outcome.reason,
            });
            return;
          case 'in_progress':
            res.setHeader('retry-after', '2');
            sendDomainError(res, req.id, 'verification_in_progress', 409, { retryable: true });
            return;
          case 'expired':
            sendDomainError(res, req.id, 'upload_expired', 410);
            return;
          case 'not_found':
            sendDomainError(res, req.id, 'upload_not_found', 404);
            return;
          case 'parent_closed':
            sendDomainError(res, req.id, 'application_submitted', 409);
            return;
        }
      } catch (error) {
        failed(
          req,
          res,
          '/api/v1/website/applications/:applicationId/uploads/:uploadId/finalize',
          error,
        );
      }
    },
  );

  router.post(
    '/applications/:applicationId/submit',
    ...admit('lead-save'),
    requireScope('leads:write'),
    requireEndpointRateLimit(auth, 'leads', limits.leads),
    async (req, res) => {
      const applicationId = z.uuid().safeParse(req.params['applicationId']);
      if (!applicationId.success) {
        sendDomainError(res, req.id, 'validation_error', 400);
        return;
      }
      const hiring = store(req, res);
      if (!hiring) return;
      try {
        const application = await provenApplication(req, res, hiring, applicationId.data);
        if (!application) return;
        const outcome = await hiring.submitApplication(context(req), application.id, new Date());
        switch (outcome.kind) {
          case 'submitted':
            res.json({
              application: { id: outcome.id, submittedAt: outcome.submittedAt.toISOString() },
              replayed: outcome.replayed,
              confirmationEmail: outcome.emailQueued ? 'queued' : 'not_sent',
              requestId: req.id,
            });
            return;
          case 'job_not_open':
            sendDomainError(res, req.id, 'job_not_open', 409);
            return;
          case 'incomplete':
            sendDomainError(res, req.id, 'application_incomplete', 409, {
              missing: outcome.missing,
            });
            return;
          case 'not_found':
            sendDomainError(res, req.id, 'application_expired', 401);
            return;
        }
      } catch (error) {
        failed(req, res, '/api/v1/website/applications/:applicationId/submit', error);
      }
    },
  );
}
