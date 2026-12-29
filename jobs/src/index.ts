import {
  EMAIL_IDEMPOTENCY_MS,
  type AnalyticsSink,
  type EmailAdapter,
  type EmailDeliveryResult,
  type EmailMessage,
  type EmailTemplate,
} from '@gt-sales/adapters';
import {
  CUSTOMER_EMAIL_JOB_TYPE,
  TRACKING_CODE_JOB_TYPE,
  customerEmailJobPayloadSchema,
  customerEmailTemplateSchema,
  isSiteTemplateKey,
  type CustomerEmailJobPayload,
  type SiteTemplateKey,
} from '@gt-sales/contracts';
import { z } from 'zod';

export const outboxJobTypes = [
  'order_acknowledgement_email',
  'order_status_email',
  'order_awaiting_customer_email',
  'order_dispatch_email',
  'order_activation_email',
  'abandoned_form_marketing_email',
  // A site-content mail rendered when it was queued; this job only sends it.
  CUSTOMER_EMAIL_JOB_TYPE,
  // A customer's tracking code, rendered only when it is sent (the backend's handler).
  TRACKING_CODE_JOB_TYPE,
  'analytics_order_submitted',
  'analytics_lead_saved',
  // Composed in the backend, which holds the document store.
  'legacy_document_import',
] as const;

const emailJobTypeToTemplate: Record<string, EmailTemplate> = {
  order_acknowledgement_email: 'order_acknowledgement',
  order_status_email: 'order_status',
  order_awaiting_customer_email: 'order_awaiting_customer',
  order_dispatch_email: 'order_dispatch',
  order_activation_email: 'order_activation',
  abandoned_form_marketing_email: 'abandoned_form_marketing',
};

/**
 * Re-checked immediately before every send: transactional sends only ever consult deliverability
 * suppression; marketing sends additionally require recorded opt-in and
 * re-verify the lead/order hasn't completed, cancelled, or been unsubscribed
 * since the follow-up was scheduled.
 */
export interface EmailEligibilityChecker {
  checkTransactional(input: {
    workspaceId: string;
    actorId: string;
    contactHash: string;
    orderId?: string;
    leadId?: string;
    /** Mail with an unsubscribe link: an address that said no since it was queued gets nothing. */
    honorOptOut?: boolean;
    /** The mail's own job: one whose campaign ended for the lead since it was queued is not sent. */
    jobId?: string;
  }): Promise<{ eligible: boolean; reason?: string }>;
  checkMarketing(input: {
    workspaceId: string;
    actorId: string;
    contactHash: string;
    leadId?: string;
    orderId?: string;
  }): Promise<{ eligible: boolean; reason?: string }>;
}

export interface EmailDeliveryRecorder {
  prepare(input: {
    workspaceId: string;
    actorId: string;
    messageId: string;
    contactHash: string;
    template: EmailTemplate | SiteTemplateKey;
    /** The site template version the mail was rendered from; absent for built-in copy. */
    templateVersion?: number;
    messageClass: 'transactional' | 'marketing';
    leadId?: string;
    orderId?: string;
    // `firstTriedAt`: when this message was first prepared, however often it is tried.
  }): Promise<{ firstTriedAt: Date } | void>;
  recordResult(input: {
    workspaceId: string;
    actorId: string;
    messageId: string;
    result: EmailDeliveryResult;
  }): Promise<void>;
}

function emailActor(job: ClaimedJob): string {
  const actor = z.uuid().safeParse(job.actorId);
  if (!actor.success) throw new JobHandlerError('email_actor_missing', false);
  return actor.data;
}

export interface ClaimedJob {
  id: string;
  workspaceId: string;
  jobType: string;
  messageId: string;
  payloadVersion: number;
  payload: unknown;
  /** Attempt number after the atomic claim increment. */
  attempts: number;
  leaseOwnerId: string;
  /** Set by the runner from its verified scheduler identity, never job payload. */
  actorId?: string;
}

export type JobOutcome =
  | { status: 'completed'; providerId: string; detail?: Record<string, unknown> }
  | {
      status: 'retry';
      errorCode: string;
      availableAt: Date;
      /** Nonfailure wait before execution: undo this claim's attempt increment. */
      preserveAttempt?: true;
    }
  | { status: 'failed'; errorCode: string }
  | { status: 'uncertain'; errorCode: string };

export interface OutboxStore {
  claim(input: {
    workspaceId: string;
    actorId: string;
    leaseOwnerId: string;
    limit: number;
    leaseExpiresAt: Date;
    now: Date;
    maxAttempts: number;
  }): Promise<ClaimedJob[]>;
  recordOutcome(input: {
    workspaceId: string;
    actorId: string;
    jobId: string;
    leaseOwnerId: string;
    outcome: JobOutcome;
    now: Date;
  }): Promise<'recorded' | 'lease_lost'>;
}

export type JobHandlerResult =
  | { status: 'completed'; providerId: string; detail?: Record<string, unknown> }
  | Extract<JobOutcome, { status: 'retry' }>
  | { status: 'uncertain'; errorCode: string };
/**
 * Handlers receive an abort signal for the runner's per-handler timeout. It is
 * optional so existing handlers stay valid; providers that accept an
 * `AbortSignal` should forward it so a timed-out call is actually cancelled.
 */
export type JobHandler = (job: ClaimedJob, signal?: AbortSignal) => Promise<JobHandlerResult>;
export type JobHandlerRegistry = ReadonlyMap<string, JobHandler>;

export class JobHandlerError extends Error {
  constructor(
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(code);
    this.name = 'JobHandlerError';
  }
}

/** Raised internally when the runner's per-handler timeout fires. */
class HandlerTimeoutError extends Error {
  constructor() {
    super('handler_timeout');
    this.name = 'HandlerTimeoutError';
  }
}

const acknowledgementPayloadSchema = z
  .object({
    orderId: z.uuid(),
    reference: z.string().min(1).max(32),
    toAddress: z.string().email(),
    contactHash: z.string().min(1),
  })
  .strict();
const orderSubmittedPayloadSchema = z.object({ orderId: z.uuid() }).strict();
const leadSavedPayloadSchema = z.object({ leadId: z.uuid() }).strict();

const orderEmailPayloadSchema = z
  .object({
    orderId: z.uuid(),
    reference: z.string().min(1).max(32),
    toAddress: z.string().email(),
    contactHash: z.string().min(1),
    variables: z.record(z.string(), z.string()).optional(),
  })
  .strict();

const marketingPayloadSchema = z
  .object({
    leadId: z.uuid(),
    toAddress: z.string().email(),
    contactHash: z.string().min(1),
    unsubscribeUrl: z.string().min(1),
  })
  .strict();

function safeErrorCode(value: string, fallback: string): string {
  return /^[a-z0-9_]{1,64}$/.test(value) ? value : fallback;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === 'string')
  );
}

/**
 * How long a mail the provider did not answer waits before each next try, in
 * minutes: about two and a half hours in all. One entry fewer than the
 * runner's attempts, so the last try ends `uncertain` and not as `failed`.
 */
export const EMAIL_OUTAGE_WAITS_MIN = [1, 2, 5, 10, 20, 45, 60] as const;

/**
 * Prepares, sends and records one mail, and answers the runner. Delivered
 * completes the job. Refused (a 429) throws a retryable error, so the runner's
 * backoff applies. Unanswered (the provider is down, or the connection broke)
 * may have been sent: it is tried again under the same key while the provider
 * remembers that key, and then waits for staff as `uncertain`, like any other
 * unclear answer.
 */
export async function sendEmailJob(
  dependencies: { email: EmailAdapter; delivery?: EmailDeliveryRecorder; now?: () => Date },
  job: ClaimedJob,
  record: Omit<
    Parameters<EmailDeliveryRecorder['prepare']>[0],
    'workspaceId' | 'actorId' | 'messageId'
  >,
  message: Omit<EmailMessage, 'workspaceId' | 'messageId'>,
): Promise<JobHandlerResult> {
  const now = dependencies.now?.() ?? new Date();
  const ids = {
    workspaceId: job.workspaceId,
    actorId: emailActor(job),
    messageId: job.messageId,
  };
  const prepared = await dependencies.delivery?.prepare({ ...record, ...ids });
  // A server that stood still for a day: the provider no longer knows the key,
  // so sending again could reach the customer twice. Staff's own Retry starts
  // at attempt 1 and is their decision.
  const forgotten =
    job.attempts > 1 &&
    prepared !== undefined &&
    now.getTime() - prepared.firstTriedAt.getTime() > EMAIL_IDEMPOTENCY_MS;
  const sent: EmailDeliveryResult = forgotten
    ? { status: 'uncertain', errorCode: 'retry_window_passed' }
    : await dependencies.email.send({
        ...message,
        workspaceId: job.workspaceId,
        messageId: job.messageId,
      });
  const waitMin = EMAIL_OUTAGE_WAITS_MIN[job.attempts - 1];
  const result: EmailDeliveryResult =
    sent.status === 'unanswered' && waitMin === undefined
      ? { status: 'uncertain', errorCode: sent.errorCode }
      : sent;
  await dependencies.delivery?.recordResult({ ...ids, result });
  switch (result.status) {
    case 'delivered':
      return { status: 'completed', providerId: result.providerId };
    case 'refused':
      throw new JobHandlerError(safeErrorCode(result.errorCode, 'provider_refused'), true);
    case 'unanswered':
      return {
        status: 'retry',
        errorCode: 'provider_unavailable',
        availableAt: new Date(now.getTime() + (waitMin ?? 0) * 60_000),
      };
    case 'uncertain':
      return {
        status: 'uncertain',
        errorCode: safeErrorCode(result.errorCode, 'provider_uncertain'),
      };
  }
}

function transactionalEmailHandler(
  email: EmailAdapter,
  eligibility: EmailEligibilityChecker,
  delivery?: EmailDeliveryRecorder,
): JobHandler {
  return async (job) => {
    if (job.payloadVersion !== 1) throw new JobHandlerError('unsupported_payload_version', false);
    const template = emailJobTypeToTemplate[job.jobType];
    const parsed =
      job.jobType === 'order_acknowledgement_email'
        ? acknowledgementPayloadSchema.safeParse(job.payload)
        : orderEmailPayloadSchema.safeParse(job.payload);
    if (!parsed.success || !template) throw new JobHandlerError('invalid_job_payload', false);
    const check = await eligibility.checkTransactional({
      workspaceId: job.workspaceId,
      actorId: emailActor(job),
      contactHash: parsed.data.contactHash,
      orderId: parsed.data.orderId,
    });
    if (!check.eligible) {
      // A hard-bounce/complaint/manual suppression blocks even transactional
      // mail; a marketing-only opt-out never reaches this branch because
      // `checkTransactional` never consults the marketing consent table.
      return {
        status: 'completed',
        providerId: `skipped:${safeErrorCode(check.reason ?? 'suppressed', 'suppressed')}`,
      };
    }
    return sendEmailJob(
      { email, delivery },
      job,
      {
        template,
        messageClass: 'transactional',
        contactHash: parsed.data.contactHash,
        orderId: parsed.data.orderId,
      },
      {
        template,
        toAddress: parsed.data.toAddress,
        orderId: parsed.data.orderId,
        reference: parsed.data.reference,
        variables:
          'variables' in parsed.data && isStringRecord(parsed.data.variables)
            ? parsed.data.variables
            : undefined,
      },
    );
  };
}

/** A job's template key as the adapter types it: a site-made `tpl_` key, else one of the nine. */
function payloadTemplate(template: string): EmailTemplate | SiteTemplateKey {
  return isSiteTemplateKey(template) ? template : customerEmailTemplateSchema.parse(template);
}

/**
 * Sends one rendered customer mail exactly as `payload` carries it: the
 * suppression check, the delivery record (with the template version and the
 * mail's own sender), the send and its result.
 */
export async function sendRenderedCustomerEmail(
  dependencies: {
    email: EmailAdapter;
    eligibility: EmailEligibilityChecker;
    delivery?: EmailDeliveryRecorder;
    now?: () => Date;
  },
  job: ClaimedJob,
  payload: CustomerEmailJobPayload,
): Promise<JobHandlerResult> {
  const { leadId, templateVersion, toAddress, contactHash, sender, rendered, unsubscribeUrl } =
    payload;
  const template = payloadTemplate(payload.template);
  const check = await dependencies.eligibility.checkTransactional({
    workspaceId: job.workspaceId,
    actorId: emailActor(job),
    contactHash,
    leadId,
    ...(unsubscribeUrl ? { honorOptOut: true, jobId: job.id } : {}),
  });
  if (!check.eligible) {
    return {
      status: 'completed',
      providerId: `skipped:${safeErrorCode(check.reason ?? 'suppressed', 'suppressed')}`,
    };
  }
  return sendEmailJob(
    dependencies,
    job,
    {
      template,
      templateVersion,
      // A follow-up is commercial mail; its opt-out was checked just above.
      messageClass: unsubscribeUrl ? 'marketing' : 'transactional',
      contactHash,
      leadId,
    },
    {
      template,
      toAddress,
      leadId,
      sender,
      rendered,
      ...(unsubscribeUrl ? { unsubscribeUrl } : {}),
    },
  );
}

/**
 * A site-content mail to a lead's customer: the backend rendered it and chose
 * its sender when it was queued, so this only checks suppression, records the
 * template version and sends exactly what the payload carries.
 */
function customerEmailHandler(dependencies: {
  email: EmailAdapter;
  eligibility: EmailEligibilityChecker;
  delivery?: EmailDeliveryRecorder;
  now?: () => Date;
}): JobHandler {
  return async (job) => {
    if (job.payloadVersion !== 1) throw new JobHandlerError('unsupported_payload_version', false);
    const parsed = customerEmailJobPayloadSchema.safeParse(job.payload);
    if (!parsed.success) throw new JobHandlerError('invalid_job_payload', false);
    return sendRenderedCustomerEmail(dependencies, job, parsed.data);
  };
}

/**
 * The complete handler registry (T15 + T18 + T20). Email jobs consult
 * suppression/consent eligibility before sending; analytics conversions are
 * captured too. Commissions and the deletion-ledger publish are composed in the
 * backend provider layer, not here.
 */
export function createJobHandlerRegistry(dependencies: {
  email: EmailAdapter;
  analytics: AnalyticsSink;
  eligibility: EmailEligibilityChecker;
  delivery?: EmailDeliveryRecorder;
  now?: () => Date;
}): JobHandlerRegistry {
  return new Map<string, JobHandler>([
    [
      'order_acknowledgement_email',
      transactionalEmailHandler(
        dependencies.email,
        dependencies.eligibility,
        dependencies.delivery,
      ),
    ],
    [
      'order_status_email',
      transactionalEmailHandler(
        dependencies.email,
        dependencies.eligibility,
        dependencies.delivery,
      ),
    ],
    [
      'order_awaiting_customer_email',
      transactionalEmailHandler(
        dependencies.email,
        dependencies.eligibility,
        dependencies.delivery,
      ),
    ],
    [
      'order_dispatch_email',
      transactionalEmailHandler(
        dependencies.email,
        dependencies.eligibility,
        dependencies.delivery,
      ),
    ],
    [
      'order_activation_email',
      transactionalEmailHandler(
        dependencies.email,
        dependencies.eligibility,
        dependencies.delivery,
      ),
    ],
    [CUSTOMER_EMAIL_JOB_TYPE, customerEmailHandler(dependencies)],
    [
      'abandoned_form_marketing_email',
      async (job) => {
        if (job.payloadVersion !== 1)
          throw new JobHandlerError('unsupported_payload_version', false);
        const parsed = marketingPayloadSchema.safeParse(job.payload);
        if (!parsed.success) throw new JobHandlerError('invalid_job_payload', false);
        const check = await dependencies.eligibility.checkMarketing({
          workspaceId: job.workspaceId,
          actorId: emailActor(job),
          contactHash: parsed.data.contactHash,
          leadId: parsed.data.leadId,
        });
        if (!check.eligible) {
          return {
            status: 'completed',
            providerId: `skipped:${safeErrorCode(check.reason ?? 'ineligible', 'ineligible')}`,
          };
        }
        return sendEmailJob(
          dependencies,
          job,
          {
            template: 'abandoned_form_marketing',
            messageClass: 'marketing',
            contactHash: parsed.data.contactHash,
            leadId: parsed.data.leadId,
          },
          {
            template: 'abandoned_form_marketing',
            toAddress: parsed.data.toAddress,
            leadId: parsed.data.leadId,
            unsubscribeUrl: parsed.data.unsubscribeUrl,
          },
        );
      },
    ],
    [
      'analytics_order_submitted',
      async (job) => {
        if (job.payloadVersion !== 1)
          throw new JobHandlerError('unsupported_payload_version', false);
        const parsed = orderSubmittedPayloadSchema.safeParse(job.payload);
        if (!parsed.success) throw new JobHandlerError('invalid_job_payload', false);
        const result = await dependencies.analytics.capture({
          workspaceId: job.workspaceId,
          eventId: job.messageId,
          name: 'order_submitted',
          subjectId: parsed.data.orderId,
        });
        return result.status === 'delivered'
          ? { status: 'completed', providerId: result.providerId }
          : {
              status: 'uncertain',
              errorCode: safeErrorCode(result.errorCode, 'provider_uncertain'),
            };
      },
    ],
    [
      'analytics_lead_saved',
      async (job) => {
        if (job.payloadVersion !== 1)
          throw new JobHandlerError('unsupported_payload_version', false);
        const parsed = leadSavedPayloadSchema.safeParse(job.payload);
        if (!parsed.success) throw new JobHandlerError('invalid_job_payload', false);
        const result = await dependencies.analytics.capture({
          workspaceId: job.workspaceId,
          eventId: job.messageId,
          name: 'lead_saved',
          subjectId: parsed.data.leadId,
        });
        return result.status === 'delivered'
          ? { status: 'completed', providerId: result.providerId }
          : {
              status: 'uncertain',
              errorCode: safeErrorCode(result.errorCode, 'provider_uncertain'),
            };
      },
    ],
  ]);
}

export interface OutboxRunSummary {
  workspaces: number;
  claimed: number;
  completed: number;
  retried: number;
  failed: number;
  uncertain: number;
  leaseLost: number;
}

export interface OutboxRunnerOptions {
  store: OutboxStore;
  handlers: JobHandlerRegistry;
  batchSize?: number;
  maxAttempts?: number;
  leaseMs?: number;
  baseBackoffMs?: number;
  maxBackoffMs?: number;
  /** Per-handler abort timeout in milliseconds; `0` disables the bound. */
  handlerTimeoutMs?: number;
  /** Wall-clock budget after which no further jobs are claimed; `0` disables. */
  runDeadlineMs?: number;
  now?: () => Date;
  random?: () => number;
  leaseId?: () => string;
}

/** Pure delay policy: capped exponential backoff with 0.5–1.5x full jitter. */
export function retryDelayMs(
  attempt: number,
  random: () => number,
  baseMs = 5_000,
  capMs = 15 * 60_000,
): number {
  const exponential = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.max(1, Math.round(exponential * (0.5 + random())));
}

export class OutboxRunner {
  private readonly batchSize: number;
  private readonly maxAttempts: number;
  private readonly leaseMs: number;
  private readonly baseBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly handlerTimeoutMs: number;
  private readonly runDeadlineMs: number;
  private readonly now: () => Date;
  private readonly random: () => number;
  private readonly leaseId: () => string;
  /**
   * Where the next run starts in the site list. The sites are worked in order
   * under one shared deadline, so a fixed order would let slow handlers on the
   * first sites use the whole budget every run; the next run starts at the
   * first site this one did not get to.
   */
  private nextStart = 0;

  constructor(private readonly options: OutboxRunnerOptions) {
    this.batchSize = options.batchSize ?? 20;
    this.maxAttempts = options.maxAttempts ?? 8;
    this.leaseMs = options.leaseMs ?? 60_000;
    this.baseBackoffMs = options.baseBackoffMs ?? 5_000;
    this.maxBackoffMs = options.maxBackoffMs ?? 15 * 60_000;
    this.handlerTimeoutMs = options.handlerTimeoutMs ?? 30_000;
    this.runDeadlineMs = options.runDeadlineMs ?? 120_000;
    this.now = options.now ?? (() => new Date());
    this.random = options.random ?? Math.random;
    this.leaseId = options.leaseId ?? (() => crypto.randomUUID());
    if (this.batchSize < 1 || this.batchSize > 100) throw new Error('batchSize must be 1..100');
    if (this.maxAttempts < 1 || this.maxAttempts > 100)
      throw new Error('maxAttempts must be 1..100');
  }

  async run(input: {
    authorizedWorkspaceIds: readonly string[];
    actorId: string;
  }): Promise<OutboxRunSummary> {
    const workspaceIds = [...new Set(input.authorizedWorkspaceIds)];
    const summary: OutboxRunSummary = {
      workspaces: workspaceIds.length,
      claimed: 0,
      completed: 0,
      retried: 0,
      failed: 0,
      uncertain: 0,
      leaseLost: 0,
    };

    const deadline =
      this.runDeadlineMs > 0 ? this.now().getTime() + this.runDeadlineMs : Number.POSITIVE_INFINITY;

    const first = workspaceIds.length === 0 ? 0 : this.nextStart % workspaceIds.length;
    const ordered = [...workspaceIds.slice(first), ...workspaceIds.slice(0, first)];
    // Positions in `ordered` before this one had their turn; the next run starts after them.
    let reached = ordered.length;

    for (const [position, workspaceId] of ordered.entries()) {
      for (let processed = 0; processed < this.batchSize; processed += 1) {
        // A job's lease starts immediately before its execution, never while
        // it waits behind other handlers. Keep the existing per-workspace cap.
        if (this.now().getTime() >= deadline) {
          if (reached === ordered.length) reached = processed > 0 ? position + 1 : position;
          break;
        }
        const claimedAt = this.now();
        const [job] = await this.options.store.claim({
          workspaceId,
          actorId: input.actorId,
          leaseOwnerId: this.leaseId(),
          limit: 1,
          leaseExpiresAt: new Date(claimedAt.getTime() + this.leaseMs),
          now: claimedAt,
          maxAttempts: this.maxAttempts,
        });
        if (!job) break;
        summary.claimed += 1;
        const outcome = await this.handle({ ...job, actorId: input.actorId });
        const recorded = await this.options.store.recordOutcome({
          workspaceId,
          actorId: input.actorId,
          jobId: job.id,
          leaseOwnerId: job.leaseOwnerId,
          outcome,
          now: this.now(),
        });
        if (recorded === 'lease_lost') {
          summary.leaseLost += 1;
        } else {
          summary[outcome.status === 'retry' ? 'retried' : outcome.status] += 1;
        }
      }
    }
    // Round robin: after a full pass start one site later, after a cut-off
    // pass at the first site that was not reached.
    this.nextStart =
      (first + (reached === ordered.length ? 1 : reached)) % Math.max(1, ordered.length);
    return summary;
  }

  private async handle(job: ClaimedJob): Promise<JobOutcome> {
    const handler = this.options.handlers.get(job.jobType);
    if (!handler) return { status: 'failed', errorCode: 'handler_not_registered' };
    const controller = new AbortController();
    const aborted = new Promise<never>((_resolve, reject) => {
      controller.signal.addEventListener('abort', () => reject(new HandlerTimeoutError()), {
        once: true,
      });
    });
    const timer =
      this.handlerTimeoutMs > 0
        ? setTimeout(() => controller.abort(), this.handlerTimeoutMs)
        : undefined;
    try {
      const result = await Promise.race([handler(job, controller.signal), aborted]);
      return result;
    } catch (error) {
      // A timeout means the provider may already have acted, so the safe
      // outcome is uncertain (manual reconciliation), never a silent retry.
      if (error instanceof HandlerTimeoutError) {
        return { status: 'uncertain', errorCode: 'handler_timeout' };
      }
      const known = error instanceof JobHandlerError;
      const errorCode = known ? safeErrorCode(error.code, 'handler_error') : 'provider_error';
      if ((known && !error.retryable) || job.attempts >= this.maxAttempts) {
        return { status: 'failed', errorCode };
      }
      return {
        status: 'retry',
        errorCode,
        availableAt: new Date(
          this.now().getTime() +
            retryDelayMs(job.attempts, this.random, this.baseBackoffMs, this.maxBackoffMs),
        ),
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
