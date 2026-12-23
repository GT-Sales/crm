import { randomUUID } from 'node:crypto';

import {
  createOwnerAlertChannelFromEnv,
  createR2DocumentStoreFromEnv,
  type OwnerAlertChannel,
  type R2DocumentStore,
} from '@gt-sales/adapters';
import type { MachineScopeName } from '@gt-sales/types';
import { z } from 'zod';

import {
  BACKUP_FRESHNESS_INTERVAL_MS,
  INITIAL_BACKUP_FRESHNESS_STATE,
  backupFreshnessConfigFromEnv,
  runBackupFreshnessCheck,
  type BackupFreshnessState,
} from './backup-freshness.js';
import {
  AUTOMATION_TICK_INTERVAL_MS,
  initialAutomationAlertState,
  runAutomationTick,
} from './automations/tick.js';
import { loadDeploymentEnvironment } from './config/deployment.js';
import { createAiAttachmentServiceFromEnv } from './ai/chat-factory.js';
import { DatabaseAiChatSchemaProbe, type AiChatSchemaProbe } from './ai/chat-schema.js';
import type { AiAttachmentService } from './ai/attachments.js';
import { createDocumentServiceFromEnv } from './documents/factory.js';
import { customerEmailEnvironmentFromEnv } from './email/senders.js';
import type { DocumentService } from './documents/service.js';
import {
  INITIAL_INTAKE_ALERT_STATE,
  runIntakeCheckWithAlert,
  type IntakeAlertState,
} from './intake-check/alert-rule.js';
import { runIntakeCheck, type IntakeCheckRunInput } from './intake-check/check.js';
import { DatabaseIntakeCheckStore } from './intake-check/store.js';
import { sensitiveFieldsKey } from './crypto/cipher.js';
import { DatabaseLegacySinCleaner } from './leads/legacy-sins.js';
import { DatabaseLeadStore } from './leads/store.js';
import { queueReceiptConfirmations } from './leads/receipt-confirmation.js';
import { DatabaseAbandonedLeadPruner } from './retention/abandoned-leads.js';
import { DatabaseHiringStore } from './hiring/store.js';
import { isHiringSchemaMissing } from './routes/hiring-website.js';
import { DatabaseOperationalPruner, operationalRetentionEnabled } from './retention/operational.js';
import { isConnectionLevelError, logRequestError } from './http/logger.js';
import {
  INITIAL_QUEUE_HEALTH_STATE,
  trackQueueHealth,
  type QueueHealthState,
} from './jobs/queueMonitor.js';
import type { MachineRegistry } from './machines/registry.js';
import { createDefaultJobsRouteDependencies } from './routes/jobs.js';

/**
 * In-process scheduler for the long-lived Railway deployment. Railway cron has
 * a five-minute floor and no minute-level precision, but the outbox needs a
 * 60-second cadence, so the jobs run on timers inside the service.
 *
 * Identity is resolved exactly as the HTTP routes resolve it: through the
 * server-only machine registry, selected by `JOB_RUNNER_SELECTOR`, verified
 * with `CRON_SECRET`, and required to hold `outbox:run`. The actor id and
 * workspace set come from that verified entry, plus any site the deployment
 * adds in `SCHEDULER_EXTRA_WORKSPACE_IDS` — never from a database tenant scan.
 */

export const OUTBOX_INTERVAL_MS = 60_000;
/** Abandoned uploads expire after a 24-hour grace, so hourly is plenty. */
export const DOCUMENT_CLEANUP_INTERVAL_MS = 60 * 60_000;
/** Retention windows are measured in days, so once a day. */
export const DATA_RETENTION_INTERVAL_MS = 24 * 60 * 60_000;
/** The intake check (spec §4): a broken intake is heard about within 15 minutes. */
export const INTAKE_CHECK_INTERVAL_MS = 15 * 60_000;

const DEFAULT_STARTUP_DELAY_MS = 10_000;
const DEFAULT_JITTER_MS = 5_000;
const OUTBOX_PREFIX = 'scheduler:outbox';
const DOCUMENT_CLEANUP_PREFIX = 'scheduler:document_cleanup';
const DATA_RETENTION_PREFIX = 'scheduler:data_retention';
const INTAKE_CHECK_PREFIX = 'scheduler:intake_check';
const AUTOMATIONS_PREFIX = 'scheduler:automations';
const BACKUP_FRESHNESS_PREFIX = 'scheduler:backup_freshness';
const SCHEDULER_ROUTE = 'scheduler';
const SCHEDULER_ERROR_PREFIXES: Record<SchedulerTaskName, string> = {
  outbox: OUTBOX_PREFIX,
  document_cleanup: DOCUMENT_CLEANUP_PREFIX,
  data_retention: DATA_RETENTION_PREFIX,
  intake_check: INTAKE_CHECK_PREFIX,
  automations: AUTOMATIONS_PREFIX,
  backup_freshness: BACKUP_FRESHNESS_PREFIX,
};

export type SchedulerTaskName =
  | 'outbox'
  | 'document_cleanup'
  | 'data_retention'
  | 'intake_check'
  | 'automations'
  | 'backup_freshness';

export { AUTOMATION_TICK_INTERVAL_MS };

export interface SchedulerTask {
  name: SchedulerTaskName;
  intervalMs: number;
  run(): Promise<unknown>;
}

export interface SchedulerErrorInput {
  name: SchedulerTaskName;
  error: unknown;
}

export interface SchedulerOptions {
  tasks: readonly SchedulerTask[];
  startupDelayMs?: number;
  jitterMs?: number;
  random?: () => number;
  onError?(input: SchedulerErrorInput): void;
}

export interface Scheduler {
  start(): void;
  /** Stops scheduling and resolves only once any in-flight run has finished. */
  stop(): Promise<void>;
}

interface TaskState {
  task: SchedulerTask;
  timer: ReturnType<typeof setTimeout> | undefined;
  inFlight: Promise<void> | undefined;
}

/** A misconfiguration, not a run failure. Its message is always a bounded code. */
export class SchedulerConfigurationError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = 'SchedulerConfigurationError';
  }
}

/**
 * PII-safe default: a raw error is never serialized. A connection-level
 * failure is retryable and everything else is not, matching the HTTP routes.
 * A configuration error (a task left out at start) is logged by its own code.
 */
function logSchedulerError(input: SchedulerErrorInput): void {
  logRequestError({
    requestId: SCHEDULER_ERROR_PREFIXES[input.name],
    route: SCHEDULER_ROUTE,
    code:
      input.error instanceof SchedulerConfigurationError
        ? input.error.code
        : 'scheduler_task_failed',
    flag: isConnectionLevelError(input.error) ? 'retryable' : 'not_retryable',
  });
}

/** Builds the timer engine. Independent timers, no shared tick. */
export function createScheduler(options: SchedulerOptions): Scheduler {
  const startupDelayMs = options.startupDelayMs ?? DEFAULT_STARTUP_DELAY_MS;
  const jitterMs = options.jitterMs ?? DEFAULT_JITTER_MS;
  const random = options.random ?? Math.random;
  const onError = options.onError ?? logSchedulerError;
  const states: TaskState[] = options.tasks.map((task) => ({
    task,
    timer: undefined,
    inFlight: undefined,
  }));

  let started = false;
  let stopped = false;

  const delayFor = (baseMs: number): number => baseMs + Math.floor(random() * jitterMs);

  const schedule = (state: TaskState, delayMs: number): void => {
    state.timer = setTimeout(() => {
      void tick(state);
    }, delayMs);
  };

  const tick = async (state: TaskState): Promise<void> => {
    if (stopped) return;
    state.timer = undefined;
    // Cadence is fixed: the next tick is scheduled from this one, before the
    // run starts. A tick that lands while the previous run is still in flight
    // is skipped, not queued — the runner already enforces a run deadline, so
    // the next scheduled tick is the right place to resume.
    schedule(state, delayFor(state.task.intervalMs));
    if (state.inFlight) return;
    state.inFlight = (async () => {
      try {
        await state.task.run();
      } catch (error) {
        onError({ name: state.task.name, error });
      }
    })();
    try {
      await state.inFlight;
    } finally {
      state.inFlight = undefined;
    }
  };

  return {
    start(): void {
      if (started || stopped) return;
      started = true;
      for (const state of states) schedule(state, delayFor(startupDelayMs));
    },
    async stop(): Promise<void> {
      stopped = true;
      for (const state of states) {
        if (state.timer !== undefined) {
          clearTimeout(state.timer);
          state.timer = undefined;
        }
      }
      await Promise.all(states.map((state) => state.inFlight ?? Promise.resolve()));
    },
  };
}

export interface SchedulerRunInput {
  authorizedWorkspaceIds: readonly string[];
  actorId: string;
}

export interface BackendSchedulerDependencies {
  registry: MachineRegistry;
  runOutbox(input: SchedulerRunInput): Promise<unknown>;
  /** Expires abandoned uploads and deletes their storage objects. */
  runDocumentCleanup(input: SchedulerRunInput): Promise<unknown>;
  /** Daily retention: abandoned lead drafts and operational rows. */
  runDataRetention(input: SchedulerRunInput): Promise<unknown>;
  /** One intake check run on the test site, alerting the owner on failure and recovery. */
  runIntakeCheck(input: IntakeCheckRunInput): Promise<unknown>;
  /** One pass over the due automation waits and timers of every authorised site. */
  runAutomationTick(input: SchedulerRunInput): Promise<unknown>;
  /**
   * The backup freshness check outside GitHub (GCS-138); absent when its
   * Backblaze key is not configured.
   */
  runBackupFreshness?(): Promise<unknown>;
}

export interface BackendSchedulerConfig {
  env?: NodeJS.ProcessEnv;
  startupDelayMs?: number;
  jitterMs?: number;
  random?: () => number;
  onError?(input: SchedulerErrorInput): void;
}

function resolveIdentity(
  registry: MachineRegistry,
  selector: string | undefined,
  secret: string | undefined,
  scope: MachineScopeName,
): SchedulerRunInput {
  if (!selector) throw new SchedulerConfigurationError('scheduler_selector_missing');
  if (!secret) throw new SchedulerConfigurationError('scheduler_secret_missing');
  const identity = registry.resolveScheduler({ selector, secret });
  if (!identity.ok) throw new SchedulerConfigurationError('scheduler_identity_invalid');
  if (!identity.hasScope(scope)) throw new SchedulerConfigurationError('scheduler_scope_missing');
  return { actorId: identity.actorId, authorizedWorkspaceIds: identity.workspaceIds };
}

/**
 * Sites the deployment adds to the scheduler entry's own, so adding one needs
 * no edit of the registry, which holds secrets. A value that is not a uuid is
 * left out and reported; it never stops the sites that are listed properly.
 */
function withExtraSites(
  identity: SchedulerRunInput,
  list: string | undefined,
  onError: (input: SchedulerErrorInput) => void,
): SchedulerRunInput {
  const entries = (list ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '');
  if (entries.length === 0) return identity;
  const valid = entries.filter((entry) => z.uuid().safeParse(entry).success);
  if (valid.length < entries.length) {
    onError({
      name: 'outbox',
      error: new SchedulerConfigurationError('scheduler_extra_workspace_invalid'),
    });
  }
  return {
    ...identity,
    authorizedWorkspaceIds: [...new Set([...identity.authorizedWorkspaceIds, ...valid])],
  };
}

/**
 * Builds the backend scheduler when `ENABLE_SCHEDULER=1`; otherwise returns
 * `undefined` (the default). Throws a {@link SchedulerConfigurationError} when
 * enabled but misconfigured, including a preview deployment — a preview must
 * never act as a scheduler.
 */
export function createBackendScheduler(
  dependencies: BackendSchedulerDependencies,
  config: BackendSchedulerConfig = {},
): Scheduler | undefined {
  const env = config.env ?? process.env;
  if (env['ENABLE_SCHEDULER'] !== '1') return undefined;
  if (loadDeploymentEnvironment(env) === 'preview') {
    throw new SchedulerConfigurationError('scheduler_preview_refused');
  }
  const secret = env['CRON_SECRET'];
  const outbox = withExtraSites(
    resolveIdentity(dependencies.registry, env['JOB_RUNNER_SELECTOR'], secret, 'outbox:run'),
    env['SCHEDULER_EXTRA_WORKSPACE_IDS'],
    config.onError ?? logSchedulerError,
  );
  const tasks: SchedulerTask[] = [
    {
      name: 'outbox',
      intervalMs: OUTBOX_INTERVAL_MS,
      run: () => dependencies.runOutbox(outbox),
    },
    {
      // Reuses the outbox identity: same verified actor, same workspace set.
      name: 'document_cleanup',
      intervalMs: DOCUMENT_CLEANUP_INTERVAL_MS,
      run: () => dependencies.runDocumentCleanup(outbox),
    },
    {
      name: 'data_retention',
      intervalMs: DATA_RETENTION_INTERVAL_MS,
      run: () => dependencies.runDataRetention(outbox),
    },
    {
      // Automation waits and time triggers, with the outbox identity (spec §5).
      name: 'automations',
      intervalMs: AUTOMATION_TICK_INTERVAL_MS,
      run: () => dependencies.runAutomationTick(outbox),
    },
  ];

  // The intake check is optional (R5): set but misconfigured, it is left out
  // and logged once by its code, and the tasks above run regardless.
  const intakeWorkspaceId = env['INTAKE_CHECK_WORKSPACE_ID'];
  if (intakeWorkspaceId) {
    try {
      if (!z.uuid().safeParse(intakeWorkspaceId).success) {
        throw new SchedulerConfigurationError('intake_check_workspace_invalid');
      }
      // The site comes from deployment config, so it need not be in the
      // entry's `workspaceIds`; the identity must hold `synthetic:check`.
      const identity = resolveIdentity(
        dependencies.registry,
        env['JOB_RUNNER_SELECTOR'],
        secret,
        'synthetic:check',
      );
      tasks.push({
        name: 'intake_check',
        intervalMs: INTAKE_CHECK_INTERVAL_MS,
        run: () =>
          dependencies.runIntakeCheck({
            workspaceId: intakeWorkspaceId,
            actorId: identity.actorId,
            requestId: randomUUID(),
          }),
      });
    } catch (error) {
      (config.onError ?? logSchedulerError)({ name: 'intake_check', error });
    }
  }

  // The backup freshness check is optional too: it needs a read-only
  // Backblaze key, and without one the other tasks run as before.
  if (dependencies.runBackupFreshness) {
    tasks.push({
      name: 'backup_freshness',
      intervalMs: BACKUP_FRESHNESS_INTERVAL_MS,
      run: () => dependencies.runBackupFreshness!(),
    });
  }

  return createScheduler({
    tasks,
    startupDelayMs: config.startupDelayMs,
    jitterMs: config.jitterMs,
    random: config.random,
    onError: config.onError,
  });
}

/**
 * Wires the real runners by reusing the exact dependencies the HTTP routes
 * build, so the scheduler and the manual endpoints run identical handler code.
 */
export function createDefaultSchedulerDependencies(): BackendSchedulerDependencies {
  const jobs = createDefaultJobsRouteDependencies();
  const alerts = createOwnerAlertChannelFromEnv();
  const documents = createDocumentServiceFromEnv();
  const aiAttachments = createAiAttachmentServiceFromEnv();
  const aiSchema = new DatabaseAiChatSchemaProbe();
  const aiSweep = aiAttachments ? aiAttachmentSweep(aiAttachments, aiSchema) : undefined;
  const aiChats = aiAttachments ? aiChatCleanup(aiAttachments, aiSchema) : undefined;
  // Restricting a draft also deletes its documents' objects (audit M-2).
  let objects: Pick<R2DocumentStore, 'deleteObject'> | undefined;
  try {
    objects = createR2DocumentStoreFromEnv();
  } catch {
    objects = undefined; // no object storage configured: no stored objects either
  }
  const abandonedLeads = new DatabaseAbandonedLeadPruner(undefined, { objects });
  const hiring = new DatabaseHiringStore();
  const sensitiveKey = sensitiveFieldsKey();
  const legacySins = sensitiveKey ? new DatabaseLegacySinCleaner(sensitiveKey) : undefined;
  const operational = operationalRetentionEnabled() ? new DatabaseOperationalPruner() : undefined;
  let queueHealth = INITIAL_QUEUE_HEALTH_STATE;
  let documentCleanupAlert = { alerted: false };
  let intakeAlerts: IntakeAlertState = INITIAL_INTAKE_ALERT_STATE;
  const intakeCheck = { leads: new DatabaseLeadStore(), store: new DatabaseIntakeCheckStore() };
  const receiptConfirmations = {
    environment: customerEmailEnvironmentFromEnv(),
    skippedLeads: new Set<string>(),
  };
  let backupFreshness: BackupFreshnessState = INITIAL_BACKUP_FRESHNESS_STATE;
  let freshnessConfig: ReturnType<typeof backupFreshnessConfigFromEnv>;
  try {
    freshnessConfig = backupFreshnessConfigFromEnv(process.env);
    if (!freshnessConfig) {
      console.info(JSON.stringify({ event: 'backup_freshness_unconfigured' }));
    }
  } catch (error) {
    freshnessConfig = undefined;
    logSchedulerError({ name: 'backup_freshness', error });
  }
  const automations = {
    environment: customerEmailEnvironmentFromEnv(),
    alerts,
    alertState: initialAutomationAlertState(),
  };
  return {
    registry: jobs.registry,
    runOutbox: async (input) => {
      // GCS-135: queue receipt submissions' one confirmation first, so this
      // pass already sends it. A failure here never holds the outbox back.
      try {
        await queueReceiptConfirmations(receiptConfirmations, input);
      } catch (error) {
        logRequestError({
          requestId: 'scheduler:receipt_confirmation',
          route: SCHEDULER_ROUTE,
          code: 'receipt_confirmation_failed',
          flag: isConnectionLevelError(error) ? 'retryable' : 'not_retryable',
        });
      }
      return runOutboxWithQueueMonitor(
        jobs,
        alerts,
        input,
        (state) => (queueHealth = state),
        () => queueHealth,
      );
    },
    runDocumentCleanup: async (input) => {
      const result = await runDocumentCleanup(documents, input, aiSweep, aiChats);
      documentCleanupAlert = await alertStuckDeletions(alerts, result, documentCleanupAlert);
      return result;
    },
    runDataRetention: (input) =>
      runDataRetention({ abandonedLeads, operational, hiring, legacySins }, input, new Date()),
    runIntakeCheck: (input) =>
      runIntakeCheckWithAlert(
        () => runIntakeCheck(intakeCheck, input),
        alerts,
        () => intakeAlerts,
        (state) => {
          intakeAlerts = state;
        },
      ),
    runAutomationTick: (input) => runAutomationTick(automations, input),
    ...(freshnessConfig
      ? {
          runBackupFreshness: () =>
            runBackupFreshnessCheck(
              freshnessConfig,
              alerts,
              () => backupFreshness,
              (state) => {
                backupFreshness = state;
              },
            ),
        }
      : {}),
  };
}

export interface DataRetentionDependencies {
  abandonedLeads: Pick<DatabaseAbandonedLeadPruner, 'restrictAbandoned'>;
  /** Present only when OPERATIONAL_RETENTION_ENABLED=1. */
  operational?: Pick<DatabaseOperationalPruner, 'prune'>;
  /** Started job applications never submitted (erased after two days). */
  hiring?: Pick<DatabaseHiringStore, 'eraseAbandonedDrafts'>;
  /** Seals and removes CanadaWide's plain-text SINs; absent without SENSITIVE_FIELDS_KEY. */
  legacySins?: Pick<DatabaseLegacySinCleaner, 'clear'>;
}

/** At most this many batches of expired job-application drafts per site per run. */
export const HIRING_RETENTION_MAX_BATCHES = 20;

/** Counts are logged when there was anything to clear; a failure never holds the rest back. */
async function clearLegacySins(
  cleaner: Pick<DatabaseLegacySinCleaner, 'clear'>,
  workspaceId: string,
  input: SchedulerRunInput,
): Promise<void> {
  try {
    const result = await cleaner.clear({ workspaceId, actorId: input.actorId });
    if (result.removed > 0 || result.kept > 0) {
      console.info(JSON.stringify({ event: 'legacy_sins_cleared', workspaceId, ...result }));
    }
  } catch (error) {
    logRequestError({
      requestId: 'scheduler:legacy_sins',
      route: SCHEDULER_ROUTE,
      code: 'legacy_sins_failed',
      flag: isConnectionLevelError(error) ? 'retryable' : 'not_retryable',
    });
  }
}

/** One pass per authorized workspace; returns counts only, never row data. */
export async function runDataRetention(
  dependencies: DataRetentionDependencies,
  input: SchedulerRunInput,
  now: Date,
): Promise<{
  restrictedLeads: number;
  finishedLeads: number;
  deletedObjects: number;
  failedDeletes: number;
  prunedRows: Record<string, number> | 'disabled';
  erasedApplications: number;
  /** Hours since the oldest draft still past its two days was started; null when none. */
  oldestExpiredDraftHours: number | null;
}> {
  let erasedApplications = 0;
  let oldestExpiredDraft: Date | null = null;
  let restrictedLeads = 0;
  let finishedLeads = 0;
  let deletedObjects = 0;
  let failedDeletes = 0;
  const pruned: Record<string, number> = {};
  for (const workspaceId of new Set(input.authorizedWorkspaceIds)) {
    if (dependencies.legacySins) await clearLegacySins(dependencies.legacySins, workspaceId, input);
    const leads = await dependencies.abandonedLeads.restrictAbandoned({
      workspaceId,
      actorId: input.actorId,
      now,
    });
    restrictedLeads += leads.restrictedLeads;
    finishedLeads += leads.finishedLeads;
    deletedObjects += leads.deletedObjects;
    failedDeletes += leads.failedDeletes;
    if (dependencies.hiring) {
      try {
        // Drain in batches, oldest first, so a backlog clears in one run
        // rather than one batch a day; bounded so one site cannot hold the run.
        for (let batch = 0; batch < HIRING_RETENTION_MAX_BATCHES; batch += 1) {
          const pass = await dependencies.hiring.eraseAbandonedDrafts({
            workspaceId,
            actorId: input.actorId,
            now,
          });
          erasedApplications += pass.erased;
          if (!pass.more) break;
          if (batch === HIRING_RETENTION_MAX_BATCHES - 1 && pass.oldestRemainingAt) {
            if (!oldestExpiredDraft || pass.oldestRemainingAt < oldestExpiredDraft) {
              oldestExpiredDraft = pass.oldestRemainingAt;
            }
          }
        }
      } catch (error) {
        // Before the hiring migration is applied there is nothing to erase.
        if (!isHiringSchemaMissing(error)) throw error;
      }
    }
    if (dependencies.operational) {
      for (const table of await dependencies.operational.prune({
        workspaceId,
        actorId: input.actorId,
        now,
      })) {
        pruned[table.tableName] = (pruned[table.tableName] ?? 0) + table.deleted;
      }
    }
  }
  return {
    restrictedLeads,
    finishedLeads,
    deletedObjects,
    failedDeletes,
    prunedRows: dependencies.operational ? pruned : 'disabled',
    erasedApplications,
    oldestExpiredDraftHours: oldestExpiredDraft
      ? Math.floor((now.getTime() - oldestExpiredDraft.getTime()) / 3_600_000)
      : null,
  };
}

/** One site's sweep of unsent Ask AI attachments; `skipped` until migration 0036 is applied. */
export type AiAttachmentSweep = (scope: {
  workspaceId: string;
  actorId: string;
}) => Promise<
  { removed: number; deletedObjects: number; failedDeletes: number } | { skipped: true }
>;

/**
 * The sweep of unsent Ask AI attachments (more than a day old, rows and
 * objects), run inside `document_cleanup`. The rows are owner-only, so the
 * machine actor reaches them only through the 0036 function; before that
 * migration is applied the sweep is skipped, never failed.
 */
export function aiAttachmentSweep(
  service: Pick<AiAttachmentService, 'sweepUnsent'>,
  schema: AiChatSchemaProbe,
): AiAttachmentSweep {
  return async (scope) =>
    (await schema.state(scope)).attachmentSweep
      ? service.sweepUnsent(scope)
      : { skipped: true as const };
}

/** One site's cleanup of erased turns' files and departed members' chats; `skipped` until 0039. */
export type AiChatCleanup = (scope: { workspaceId: string; actorId: string }) => Promise<
  | {
      erasedFiles: number;
      departedConversations: number;
      deletedObjects: number;
      failedDeletes: number;
    }
  | { skipped: true }
>;

/**
 * Audit B2 and C13, run inside `document_cleanup` beside the unsent-file
 * sweep: the files of turns a customer's erasure emptied, then the
 * conversations of people who left the site `AI_DEPARTED_MEMBER_CHAT_DAYS`
 * ago, objects first each time. The rows are owner-only, so the machine actor
 * reaches them only through the 0039 functions; until 0039 is applied it is
 * skipped, never failed.
 */
export function aiChatCleanup(
  service: Pick<AiAttachmentService, 'sweepErased' | 'sweepDepartedMembers'>,
  schema: AiChatSchemaProbe,
): AiChatCleanup {
  return async (scope) => {
    if (!(await schema.state(scope)).chatErasure) return { skipped: true as const };
    const erased = await service.sweepErased(scope);
    const departed = await service.sweepDepartedMembers(scope);
    return {
      erasedFiles: erased.removed,
      departedConversations: departed.conversations,
      deletedObjects: erased.deletedObjects + departed.deletedObjects,
      failedDeletes: erased.failedDeletes + departed.failedDeletes,
    };
  };
}

/**
 * One sweep per authorized workspace. Without object storage configured there
 * are no uploads to clean, so the task reports that and does nothing. With an
 * Ask AI attachment sweep, its counts are added under `aiAttachments`; one
 * site's AI sweep failing is counted there and never stops the documents'.
 * With the Ask AI chat cleanup, its counts are added under `aiChats` the same
 * way.
 */
export async function runDocumentCleanup(
  documents: Pick<DocumentService, 'sweepExpired'> | undefined,
  input: SchedulerRunInput,
  aiSweep?: AiAttachmentSweep,
  aiChats?: AiChatCleanup,
): Promise<
  | { skipped: 'feature_not_ready' }
  | {
      expiredIntents: number;
      deletedObjects: number;
      failedDeletes: number;
      /** Document objects whose deletion has failed many times and is still pending (#82). */
      stuckDeletions: number;
      aiAttachments?: {
        removed: number;
        deletedObjects: number;
        failedDeletes: number;
        skippedSites: number;
        failedSites: number;
      };
      aiChats?: {
        erasedFiles: number;
        departedConversations: number;
        deletedObjects: number;
        failedDeletes: number;
        skippedSites: number;
        failedSites: number;
      };
    }
> {
  if (!documents) return { skipped: 'feature_not_ready' };
  const totals = { expiredIntents: 0, deletedObjects: 0, failedDeletes: 0, stuckDeletions: 0 };
  const ai = { removed: 0, deletedObjects: 0, failedDeletes: 0, skippedSites: 0, failedSites: 0 };
  const chats = {
    erasedFiles: 0,
    departedConversations: 0,
    deletedObjects: 0,
    failedDeletes: 0,
    skippedSites: 0,
    failedSites: 0,
  };
  for (const workspaceId of new Set(input.authorizedWorkspaceIds)) {
    const result = await documents.sweepExpired({ workspaceId, actorId: input.actorId });
    totals.expiredIntents += result.expiredIntents;
    totals.deletedObjects += result.deletedObjects;
    totals.failedDeletes += result.failedDeletes;
    totals.stuckDeletions += result.pendingDeletions?.stuck ?? 0;
    if (aiChats) {
      try {
        const cleaned = await aiChats({ workspaceId, actorId: input.actorId });
        if ('skipped' in cleaned) {
          chats.skippedSites += 1;
        } else {
          chats.erasedFiles += cleaned.erasedFiles;
          chats.departedConversations += cleaned.departedConversations;
          chats.deletedObjects += cleaned.deletedObjects;
          chats.failedDeletes += cleaned.failedDeletes;
        }
      } catch (error) {
        chats.failedSites += 1;
        logRequestError({
          requestId: DOCUMENT_CLEANUP_PREFIX,
          workspaceId,
          route: SCHEDULER_ROUTE,
          code: 'ai_chat_cleanup_failed',
          flag: isConnectionLevelError(error) ? 'retryable' : 'not_retryable',
        });
      }
    }
    if (!aiSweep) continue;
    try {
      const swept = await aiSweep({ workspaceId, actorId: input.actorId });
      if ('skipped' in swept) {
        ai.skippedSites += 1;
      } else {
        ai.removed += swept.removed;
        ai.deletedObjects += swept.deletedObjects;
        ai.failedDeletes += swept.failedDeletes;
      }
    } catch (error) {
      ai.failedSites += 1;
      logRequestError({
        requestId: DOCUMENT_CLEANUP_PREFIX,
        workspaceId,
        route: SCHEDULER_ROUTE,
        code: 'ai_attachment_sweep_failed',
        flag: isConnectionLevelError(error) ? 'retryable' : 'not_retryable',
      });
    }
  }
  return {
    ...totals,
    ...(aiSweep ? { aiAttachments: ai } : {}),
    ...(aiChats ? { aiChats: chats } : {}),
  };
}

/**
 * The owner hears once when document objects keep failing to delete (#82):
 * `document_cleanup_stuck` with the count, when some first stay pending after
 * `OBJECT_DELETION_STUCK_ATTEMPTS` tries, and again only after they cleared.
 * Best effort: a failed alert is tried again on the next run.
 */
export async function alertStuckDeletions(
  alerts: OwnerAlertChannel,
  result: Awaited<ReturnType<typeof runDocumentCleanup>>,
  state: { alerted: boolean },
): Promise<{ alerted: boolean }> {
  const stuck = 'stuckDeletions' in result ? result.stuckDeletions : 0;
  if (stuck === 0) return { alerted: false };
  if (state.alerted) return state;
  try {
    await alerts.send({
      kind: 'document_cleanup_stuck',
      detail: `stuck_deletions:${stuck}`,
      occurredAt: new Date().toISOString(),
    });
    return { alerted: true };
  } catch {
    return { alerted: false };
  }
}

/**
 * Wraps the real outbox runner with the failed-job-queue-growth alert. Kept as
 * a small standalone function (rather than inline in the closure above) purely
 * for readability — the actual detection logic lives in the pure, unit-tested
 * {@link trackQueueHealth}.
 */
export async function runOutboxWithQueueMonitor(
  jobs: {
    run(input: SchedulerRunInput): Promise<unknown>;
    queueHealth(input: SchedulerRunInput): Promise<{ failed: number; uncertain: number }>;
  },
  alerts: OwnerAlertChannel,
  input: SchedulerRunInput,
  setState: (state: QueueHealthState) => void,
  getState: () => QueueHealthState,
): Promise<unknown> {
  const summary = await jobs.run(input);
  const queue = await jobs.queueHealth(input);
  const outcome = trackQueueHealth(getState(), queue, Date.now());
  if (!outcome.shouldAlert) {
    setState(outcome.nextState);
    return summary;
  }
  try {
    await alerts.send({
      kind: 'job_queue_stuck',
      detail: `failed:${queue.failed},uncertain:${queue.uncertain}`,
      occurredAt: new Date().toISOString(),
    });
    setState(outcome.nextState);
  } catch {
    // Best-effort — the outbox run itself already succeeded/failed independently.
    // The warning counts as given only once it was delivered, so the next tick tries again.
    setState({ ...outcome.nextState, alerted: false, alertedBacklog: 0 });
  }
  return summary;
}
