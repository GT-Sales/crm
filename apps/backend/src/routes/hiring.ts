import { Router, type Request, type Response } from 'express';
import {
  addJobApplicationNoteRequestSchema,
  createJobPostingRequestSchema,
  jobApplicationFileLinkQuerySchema,
  listJobApplicationsQuerySchema,
  updateJobApplicationStageRequestSchema,
  updateJobPostingRequestSchema,
} from '@gt-sales/contracts';
import { z } from 'zod';

import type { VerifiedStaffSession } from '../auth/session.js';
import type { DocumentService } from '../documents/service.js';
import { sendDomainError } from '../http/domain-errors.js';
import { sendStaffAuthError } from '../http/staff-errors.js';
import type { HiringContext, HiringStore } from '../hiring/store.js';
import {
  denyReasonOf,
  type AuthorizationDecision,
  type StaffAction,
} from '../staff/authorization.js';
import { isHiringSchemaMissing } from './hiring-website.js';

export interface HiringRouteDependencies {
  store: HiringStore;
  documents?: Pick<DocumentService, 'issueDownload'> | undefined;
  decide: (
    req: Request,
    workspaceId: string,
    action: StaffAction,
  ) => Promise<{ actor: VerifiedStaffSession; decision: AuthorizationDecision }>;
  reportFailure: (req: Request, error: unknown) => void;
}

const BASE = '/workspaces/:workspaceId/hiring';

/**
 * Hiring, under `/workspaces/:workspaceId/hiring`: the site's job posts and
 * the applications its careers page sends. Every route needs
 * `hiring.manage`, which only the owner and Hiring roles hold and no
 * individual permission grants: applicants' CVs, voice notes and contact
 * details are seen by no one else.
 */
export function createHiringRoutes(dependencies: HiringRouteDependencies): Router {
  const router = Router();
  const { store } = dependencies;

  function failed(req: Request, res: Response, error: unknown): void {
    if (isHiringSchemaMissing(error)) {
      sendDomainError(res, req.id, 'hiring_unavailable', 503);
      return;
    }
    dependencies.reportFailure(req, error);
    sendStaffAuthError(res, req.id, 'internal_error', 500);
  }

  /** The owner's store context for this site, or the 400/403 already sent. */
  async function owner(req: Request, res: Response): Promise<HiringContext | undefined> {
    const workspaceId = z.uuid().safeParse(req.params['workspaceId']);
    if (!workspaceId.success) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return undefined;
    }
    const { actor, decision } = await dependencies.decide(req, workspaceId.data, 'hiring.manage');
    if (!decision.allowed) {
      sendStaffAuthError(res, req.id, denyReasonOf(decision), 403);
      return undefined;
    }
    return { workspaceId: workspaceId.data, actorId: actor.actorId, requestId: req.id };
  }

  const idParam = (req: Request, name: string) => {
    const parsed = z.uuid().safeParse(req.params[name]);
    return parsed.success ? parsed.data : undefined;
  };

  // ---- Job posts ------------------------------------------------------------

  router.get(`${BASE}/jobs`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      res.json({ jobs: await store.listJobs(ctx), requestId: req.id });
    } catch (error) {
      failed(req, res, error);
    }
  });

  router.post(`${BASE}/jobs`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const body = createJobPostingRequestSchema.safeParse(req.body);
      if (!body.success) {
        sendDomainError(res, req.id, 'validation_error', 400, {
          field: body.error.issues[0]?.path.join('.') ?? null,
        });
        return;
      }
      const outcome = await store.createJob(ctx, body.data);
      switch (outcome.kind) {
        case 'created':
          res.status(201).json({ job: outcome.job, requestId: req.id });
          return;
        case 'slug_taken':
          sendDomainError(res, req.id, 'job_posting_slug_taken', 409, { field: 'slug' });
          return;
        case 'limit_reached':
          sendDomainError(res, req.id, 'job_posting_limit', 409);
          return;
      }
    } catch (error) {
      failed(req, res, error);
    }
  });

  router.get(`${BASE}/jobs/:jobId`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const jobId = idParam(req, 'jobId');
      const job = jobId ? await store.getJob(ctx, jobId) : undefined;
      if (!job) {
        sendDomainError(res, req.id, 'job_posting_not_found', 404);
        return;
      }
      res.json({ job, requestId: req.id });
    } catch (error) {
      failed(req, res, error);
    }
  });

  router.patch(`${BASE}/jobs/:jobId`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const jobId = idParam(req, 'jobId');
      const body = updateJobPostingRequestSchema.safeParse(req.body);
      if (!jobId || !body.success) {
        sendDomainError(res, req.id, 'validation_error', 400, {
          field: body.error?.issues[0]?.path.join('.') ?? null,
        });
        return;
      }
      const outcome = await store.updateJob(ctx, jobId, body.data, new Date());
      switch (outcome.kind) {
        case 'updated':
          res.json({ job: outcome.job, requestId: req.id });
          return;
        case 'not_found':
          sendDomainError(res, req.id, 'job_posting_not_found', 404);
          return;
        case 'version_conflict':
          sendDomainError(res, req.id, 'version_conflict', 409);
          return;
        case 'slug_taken':
          sendDomainError(res, req.id, 'job_posting_slug_taken', 409, { field: 'slug' });
          return;
        case 'slug_locked':
          sendDomainError(res, req.id, 'job_posting_slug_locked', 409, { field: 'slug' });
          return;
        case 'invalid_status':
          sendDomainError(res, req.id, 'validation_error', 400, { field: 'status' });
          return;
      }
    } catch (error) {
      failed(req, res, error);
    }
  });

  // ---- Applications -----------------------------------------------------------

  router.get(`${BASE}/applications`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const query = listJobApplicationsQuerySchema.safeParse(req.query);
      if (!query.success) {
        sendDomainError(res, req.id, 'validation_error', 400);
        return;
      }
      const page = await store.listApplications(ctx, query.data);
      if (page === 'bad_cursor') {
        sendDomainError(res, req.id, 'validation_error', 400, { field: 'cursor' });
        return;
      }
      res.json({ ...page, requestId: req.id });
    } catch (error) {
      failed(req, res, error);
    }
  });

  router.get(`${BASE}/applications/:applicationId`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const applicationId = idParam(req, 'applicationId');
      const application = applicationId
        ? await store.getApplication(ctx, applicationId)
        : undefined;
      if (!application) {
        sendDomainError(res, req.id, 'application_not_found', 404);
        return;
      }
      res.json({ application, requestId: req.id });
    } catch (error) {
      failed(req, res, error);
    }
  });

  router.patch(`${BASE}/applications/:applicationId`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const applicationId = idParam(req, 'applicationId');
      const body = updateJobApplicationStageRequestSchema.safeParse(req.body);
      if (!applicationId || !body.success) {
        sendDomainError(res, req.id, 'validation_error', 400);
        return;
      }
      const outcome = await store.updateStage(ctx, applicationId, body.data);
      switch (outcome.kind) {
        case 'updated':
          res.json({ application: outcome.application, requestId: req.id });
          return;
        case 'not_found':
          sendDomainError(res, req.id, 'application_not_found', 404);
          return;
        case 'version_conflict':
          sendDomainError(res, req.id, 'version_conflict', 409);
          return;
      }
    } catch (error) {
      failed(req, res, error);
    }
  });

  // An applicant's erasure request (privacy notice). Owner-only, like every
  // hiring route; the store tombstones the files and cancels unsent mail.
  router.delete(`${BASE}/applications/:applicationId`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const applicationId = idParam(req, 'applicationId');
      if (!applicationId || !(await store.deleteApplication(ctx, applicationId, new Date()))) {
        sendDomainError(res, req.id, 'application_not_found', 404);
        return;
      }
      res.json({ applicationId, requestId: req.id });
    } catch (error) {
      failed(req, res, error);
    }
  });

  router.post(`${BASE}/applications/:applicationId/notes`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const applicationId = idParam(req, 'applicationId');
      const body = addJobApplicationNoteRequestSchema.safeParse(req.body);
      if (!applicationId || !body.success) {
        sendDomainError(res, req.id, 'validation_error', 400);
        return;
      }
      const application = await store.addNote(ctx, applicationId, body.data.body);
      if (!application) {
        sendDomainError(res, req.id, 'application_not_found', 404);
        return;
      }
      res.status(201).json({ application, requestId: req.id });
    } catch (error) {
      failed(req, res, error);
    }
  });

  router.post(`${BASE}/applications/:applicationId/files/:fileId/link`, async (req, res) => {
    try {
      const ctx = await owner(req, res);
      if (!ctx) return;
      const applicationId = idParam(req, 'applicationId');
      const fileId = idParam(req, 'fileId');
      const query = jobApplicationFileLinkQuerySchema.safeParse(req.query);
      if (!applicationId || !fileId || !query.success) {
        sendDomainError(res, req.id, 'validation_error', 400);
        return;
      }
      if (!dependencies.documents) {
        sendDomainError(res, req.id, 'feature_not_ready', 409);
        return;
      }
      // Only a submitted application's files: a started one is not staff's yet.
      if (!(await store.applicationExists(ctx, applicationId))) {
        sendDomainError(res, req.id, 'application_not_found', 404);
        return;
      }
      const outcome = await dependencies.documents.issueDownload({
        workspaceId: ctx.workspaceId,
        actorId: ctx.actorId,
        requestId: req.id,
        fileId,
        jobApplicationId: applicationId,
        disposition: query.data.disposition ?? 'inline',
      });
      switch (outcome.status) {
        case 'issued':
          res.json({
            url: outcome.url,
            expiresAt: outcome.expiresAt.toISOString(),
            requestId: req.id,
          });
          return;
        case 'not_available':
          sendDomainError(res, req.id, 'file_not_available', 409);
          return;
        case 'not_found':
          sendDomainError(res, req.id, 'file_not_found', 404);
          return;
      }
    } catch (error) {
      failed(req, res, error);
    }
  });

  return router;
}
