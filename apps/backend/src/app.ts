import {
  createDefaultInboundMailDependencies,
  createInboundMailRouter,
  type InboundMailDependencies,
} from './email/inbound.js';
import express, { type ErrorRequestHandler, type Express, type RequestHandler } from 'express';
import { createErrorTrackerFromEnv, type ErrorTracker } from '@gt-sales/adapters';
import { pingDatabase } from '@gt-sales/db';

import { sendDomainError } from './http/domain-errors.js';
import { isConnectionLevelError } from './http/logger.js';
import { sendStaffAuthError } from './http/staff-errors.js';
import { sendWebsiteError } from './http/website-errors.js';
import { requestLog } from './http/requestLog.js';
import { requestId } from './requestId.js';
import { DatabasePlanStore } from './plans/store.js';
import { DatabasePropertyStore } from './properties/store.js';
import { createReadyHandler, getHealth } from './routes/health.js';
import {
  createDefaultJoinRouteDependencies,
  createJoinRouter,
  type JoinRouteDependencies,
} from './routes/join.js';
import {
  createDefaultStaffRouteDependencies,
  createStaffRouter,
  type StaffRouteDependencies,
} from './routes/staff.js';
import {
  createDefaultWebsiteRouteDependencies,
  createWebsiteRouter,
  type WebsiteRouteDependencies,
} from './routes/website.js';
import {
  createDefaultTrackingRouteDependencies,
  createTrackingRouter,
  type TrackingRouteDependencies,
} from './routes/tracking.js';
import {
  createDefaultJobsRouteDependencies,
  createJobsRouter,
  type JobsRouteDependencies,
} from './routes/jobs.js';
import {
  createDefaultIntakeCheckRouteDependencies,
  createIntakeCheckRouter,
  type IntakeCheckRouteDependencies,
} from './routes/intake-check.js';
import {
  createDefaultEmailRouteDependencies,
  createEmailRouter,
  createResendWebhookRouter,
  type EmailRouteDependencies,
} from './routes/email.js';

import {
  createAppRouter,
  createDefaultAppRouteDependencies,
  type AppRouteDependencies,
} from './routes/apps.js';

export interface CreateAppOptions {
  staff?: StaffRouteDependencies;
  website?: WebsiteRouteDependencies;
  /** Customer order tracking; by default the database stores with `TRACKING_HASH_SECRET`. */
  tracking?: TrackingRouteDependencies;
  jobs?: JobsRouteDependencies;
  /** What connected apps do with leads (`/api/v1/apps`); by default the database stores. */
  apps?: AppRouteDependencies;
  /** The manual intake check run; by default the database stores and `INTAKE_CHECK_WORKSPACE_ID`. */
  intakeCheck?: IntakeCheckRouteDependencies;
  email?: EmailRouteDependencies;
  /** Customer replies coming in; defaults to the environment's settings. */
  inboundMail?: InboundMailDependencies;
  errorTracker?: ErrorTracker;
  /** The public /join invitation check; by default the database lookup and limiter. */
  join?: JoinRouteDependencies;
  /** The readiness check's database round trip; by default the shared pool. */
  ping?: (timeoutMs: number) => Promise<void>;
}

function adminCors(): RequestHandler {
  const allowedOrigin = process.env.ADMIN_ORIGIN ?? 'http://localhost:3000';
  return (req, res, next) => {
    const origin = req.get('origin');
    if (origin === allowedOrigin) {
      res.setHeader('access-control-allow-origin', allowedOrigin);
      res.setHeader('vary', 'Origin');
      res.setHeader('access-control-allow-headers', 'authorization, content-type, x-request-id');
      res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      // The leads export's file name and row count, for the admin's download,
      // and a refusal's wait (Ask AI says it in words).
      res.setHeader(
        'access-control-expose-headers',
        'content-disposition, x-export-row-count, retry-after',
      );
      // The browser asks once per address instead of before every call: the
      // backend is a long way from staff, and each ask is a full round trip.
      // Two hours is the most Chrome keeps.
      if (req.method === 'OPTIONS') res.setHeader('access-control-max-age', '7200');
    }
    if (req.method === 'OPTIONS') {
      res.sendStatus(origin === allowedOrigin ? 204 : 403);
      return;
    }
    next();
  };
}

/**
 * Defaults for every `/api` response (audit L-11): staff and customer JSON
 * must not be written to a browser or intermediary cache, a body is never
 * sniffed into another type, and the API sends no referrer. A route that needs
 * more (`private, no-store`) sets its own header afterwards.
 */
const apiResponseHeaders: RequestHandler = (_req, res, next) => {
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  next();
};

function paramWorkspaceId(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

/**
 * The HTTP status a request-body error carries (body-parser and Node set a
 * 4xx `status` on a malformed, oversized or wrongly encoded body), or
 * undefined when the error is not the client's doing.
 */
function clientErrorStatus(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const status = Reflect.get(error, 'status');
  const value = typeof status === 'number' ? status : Reflect.get(error, 'statusCode');
  return typeof value === 'number' && Number.isInteger(value) && value >= 400 && value < 500
    ? value
    : undefined;
}

/**
 * Last-resort handler for anything reaching Express's error path (a JSON
 * parse failure, or any handler that throws or calls `next(error)`). The
 * error is always reported to the tracker with the request id before the
 * client ever sees a response, so an induced failure is diagnosable without
 * needing PII in the response body.
 *
 * What the client is told follows whose fault it was: a body the server could
 * not read is a 400 (413 when too large); a database that cannot be reached
 * is a retryable 503; anything else is a 500 with the generic message. Never
 * the error's own text, stack or type, and a read of a server fault as
 * "invalid request" would send staff and monitoring after the wrong cause
 * (audit L-9).
 */
export function createLastResortErrorHandler(errorTracker: ErrorTracker): ErrorRequestHandler {
  return (error, req, res, _next) => {
    errorTracker.captureException(error, {
      requestId: req.id,
      workspaceId:
        req.websiteContext?.workspaceId ??
        req.appContext?.workspaceId ??
        paramWorkspaceId(req.params?.workspaceId),
      actorId:
        req.staffSession?.actorId ?? req.websiteContext?.credentialId ?? req.appContext?.keyId,
      route: req.path,
      release: process.env['RELEASE_SHA'] ?? 'unknown',
      environment: process.env['DEPLOYMENT_ENV'] ?? process.env['NODE_ENV'],
    });
    if (res.headersSent) return;
    const clientStatus = clientErrorStatus(error);
    if (clientStatus === 413) {
      sendWebsiteError(res, req.id, 'payload_too_large', 413);
      return;
    }
    if (clientStatus !== undefined) {
      sendStaffAuthError(res, req.id, 'invalid_request', 400);
      return;
    }
    if (isConnectionLevelError(error)) {
      res.setHeader('retry-after', '2');
      sendDomainError(res, req.id, 'persistence_unavailable', 503, { retryable: true });
      return;
    }
    sendStaffAuthError(res, req.id, 'internal_error', 500);
  };
}

/**
 * Builds the Express app without starting a listener — reused by the local
 * dev server (src/server.ts) and tests. Protected staff routes are mounted as
 * one router so session verification cannot be omitted from an individual
 * handler.
 */
export function createApp(options: CreateAppOptions = {}): Express {
  const app = express();
  // Behind Railway's edge every socket carries the proxy address, so the
  // pre-auth IP limiter would otherwise share one bucket across all callers.
  // Only a deployment-declared hop count makes X-Forwarded-For trustworthy;
  // the default (0) keeps forwarded headers ignored.
  const trustProxyHops = Number(process.env['TRUST_PROXY_HOPS'] ?? 0);
  if (Number.isInteger(trustProxyHops) && trustProxyHops > 0) {
    app.set('trust proxy', trustProxyHops);
  }
  const errorTracker = options.errorTracker ?? createErrorTrackerFromEnv();

  // Not "Express": nothing to fingerprint (audit L-11).
  app.disable('x-powered-by');
  app.use(requestId);
  app.use(requestLog);
  app.use('/api', apiResponseHeaders);
  app.use(adminCors());
  const emailDependencies = options.email ?? createDefaultEmailRouteDependencies();
  app.use(
    '/api/v1/webhooks/resend',
    express.raw({ type: 'application/json', limit: '64kb' }),
    createResendWebhookRouter(emailDependencies),
  );
  // Customer replies to a lead's mail (email/inbound.ts).
  app.use(
    '/api/v1/webhooks/inbound-mail',
    express.raw({ type: 'application/json', limit: '64kb' }),
    createInboundMailRouter(options.inboundMail ?? createDefaultInboundMailDependencies()),
  );
  // A revision carries the existing 65 KiB maximum flow plus a small envelope.
  // Keep chat and every other endpoint at their existing 64 KiB limit.
  app.use(
    '/api/v1/staff/workspaces/:workspaceId/ai/automations/revise',
    express.json({ limit: '96kb' }),
  );
  // A site's logo is a data URL of up to 100,000 characters (SITE_LOGO_MAX_CHARS).
  app.use('/api/v1/staff/workspaces/:workspaceId/branding', express.json({ limit: '128kb' }));
  // A lead import carries up to 10,000 spreadsheet rows. Other request limits stay small.
  app.use('/api/v1/staff/workspaces/:workspaceId/leads/import', express.json({ limit: '8mb' }));
  app.use(express.json({ limit: '64kb' }));
  app.get('/api/v1/health', getHealth);
  app.get('/api/v1/ready', createReadyHandler(options.ping ?? pingDatabase));
  app.use(
    '/api/internal/jobs',
    createJobsRouter(options.jobs ?? createDefaultJobsRouteDependencies()),
  );
  app.use(
    '/api/internal/jobs',
    createIntakeCheckRouter(options.intakeCheck ?? createDefaultIntakeCheckRouteDependencies()),
  );
  // Public: the /join page asks before a one-time code is sent (routes/join.ts).
  app.use('/api/v1/join', createJoinRouter(options.join ?? createDefaultJoinRouteDependencies()));
  const staffDependencies = options.staff ?? createDefaultStaffRouteDependencies();
  const propertyStore = staffDependencies.propertyStore ?? new DatabasePropertyStore();
  const planStore = staffDependencies.planStore ?? new DatabasePlanStore();
  const websiteDependencies = options.website ?? createDefaultWebsiteRouteDependencies();
  const trackingDependencies =
    options.tracking ?? createDefaultTrackingRouteDependencies(websiteDependencies.auth);
  app.use(
    '/api/v1/staff',
    createStaffRouter({
      ...staffDependencies,
      propertyStore,
      planStore,
      // Saved views are cleaned against the site's own catalogue.
      loadPropertyCatalog:
        staffDependencies.loadPropertyCatalog ?? ((ctx) => propertyStore.catalog(ctx)),
      // Staff decide the change requests customers make through tracking.
      changeRequests: staffDependencies.changeRequests ?? trackingDependencies.changeRequests,
    }),
  );
  // Website intake surface. Server-to-server, so CORS does not apply and is
  // never treated as authentication; the service credential is the only proof.
  app.use(
    '/api/v1/website',
    createWebsiteRouter({
      ...websiteDependencies,
      plans: websiteDependencies.plans ?? { store: planStore },
    }),
  );
  app.use('/api/v1/website', createTrackingRouter(trackingDependencies));
  // Connected apps (n8n and the like), server to server: their key is the only proof.
  app.use('/api/v1/apps', createAppRouter(options.apps ?? createDefaultAppRouteDependencies()));
  app.use('/api/v1/email', createEmailRouter(emailDependencies));
  app.use(createLastResortErrorHandler(errorTracker));

  return app;
}
