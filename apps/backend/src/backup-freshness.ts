import type { OwnerAlert, OwnerAlertChannel } from '@gt-sales/adapters';
import { S3ArchiveReader, type ArchiveReader } from '@gt-sales/jobs/archive';
import { alertDetail, runMonitor, type MonitorStatus } from '@gt-sales/jobs/monitor';

/**
 * The backup freshness check that runs outside GitHub (GCS-138). The hourly
 * GitHub workflow (`backup-monitor.yml`) stops with GitHub's scheduler: a
 * disabled schedule, a private repository out of Actions minutes or an
 * outage silences the backup and its monitor together. This copy runs in the
 * backend's own scheduler on Railway, reads the same heartbeat with a
 * read-only Backblaze key of its own, and emails the owner through the
 * backend's alert channel when the newest verified backup is older than 26
 * hours, missing, malformed or another deployment's.
 *
 * Off until `BACKUP_MONITOR_B2_ENDPOINT`, `BACKUP_MONITOR_B2_KEY_ID` and
 * `BACKUP_MONITOR_B2_APPLICATION_KEY` are set (docs/ENV.md).
 */

export const BACKUP_FRESHNESS_INTERVAL_MS = 60 * 60_000;
/** While it stays bad, a reminder this often; the first alert goes at once. */
export const BACKUP_FRESHNESS_REPEAT_MS = 6 * 60 * 60_000;
/** A read error (network, key) alerts only after this many hourly checks in a row. */
export const BACKUP_FRESHNESS_UNREADABLE_CHECKS = 3;

const DEFAULT_ARCHIVE_BUCKET = 'gt-sales-crm-archive';
const DEFAULT_DEPLOYMENT = 'gt-sales';

export interface BackupFreshnessConfig {
  reader: ArchiveReader;
  deployment: string;
  maxAgeSeconds?: number;
}

export class BackupFreshnessConfigurationError extends Error {
  constructor(code: string) {
    super(code);
    this.name = 'BackupFreshnessConfigurationError';
  }
}

/** `undefined` when not configured at all; throws when half configured. */
export function backupFreshnessConfigFromEnv(
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch = fetch,
): BackupFreshnessConfig | undefined {
  const endpoint = env['BACKUP_MONITOR_B2_ENDPOINT']?.trim();
  const keyId = env['BACKUP_MONITOR_B2_KEY_ID']?.trim();
  const applicationKey = env['BACKUP_MONITOR_B2_APPLICATION_KEY']?.trim();
  if (!endpoint && !keyId && !applicationKey) return undefined;
  if (!endpoint || !keyId || !applicationKey) {
    throw new BackupFreshnessConfigurationError('backup_freshness_partially_configured');
  }
  let url: URL;
  try {
    url = new URL(endpoint.includes('://') ? endpoint : `https://${endpoint}`);
  } catch {
    throw new BackupFreshnessConfigurationError('backup_freshness_endpoint_invalid');
  }
  if (url.protocol !== 'https:') {
    throw new BackupFreshnessConfigurationError('backup_freshness_endpoint_invalid');
  }
  const region =
    env['BACKUP_MONITOR_B2_REGION']?.trim() ||
    /^s3\.([a-z0-9-]+)\.backblazeb2\.com$/.exec(url.host)?.[1];
  if (!region) throw new BackupFreshnessConfigurationError('backup_freshness_region_missing');
  const maxAge = env['BACKUP_MONITOR_MAX_AGE_SECONDS']?.trim();
  const maxAgeSeconds = maxAge ? Number(maxAge) : undefined;
  if (maxAgeSeconds !== undefined && !(Number.isInteger(maxAgeSeconds) && maxAgeSeconds > 0)) {
    throw new BackupFreshnessConfigurationError('backup_freshness_max_age_invalid');
  }
  return {
    reader: new S3ArchiveReader(
      {
        endpoint: url.origin,
        region,
        bucket: env['BACKUP_MONITOR_B2_BUCKET']?.trim() || DEFAULT_ARCHIVE_BUCKET,
        accessKeyId: keyId,
        secretAccessKey: applicationKey,
      },
      fetchImpl,
    ),
    deployment: env['BACKUP_MONITOR_DEPLOYMENT']?.trim() || DEFAULT_DEPLOYMENT,
    ...(maxAgeSeconds === undefined ? {} : { maxAgeSeconds }),
  };
}

export interface BackupFreshnessState {
  /** An alert went out and no all-clear since. */
  readonly alerting: boolean;
  readonly lastAlertAt: number | null;
  /** Read errors in a row. */
  readonly unreadableChecks: number;
}

export const INITIAL_BACKUP_FRESHNESS_STATE: BackupFreshnessState = {
  alerting: false,
  lastAlertAt: null,
  unreadableChecks: 0,
};

export type BackupFreshnessResult = MonitorStatus | { status: 'unreadable'; code: string };

/** What to send for this check, and the state to keep once it is sent. */
export function decideBackupFreshnessAlert(
  deployment: string,
  state: BackupFreshnessState,
  result: BackupFreshnessResult,
  nowMs: number,
): { alert: OwnerAlert | null; next: BackupFreshnessState } {
  const occurredAt = new Date(nowMs).toISOString();
  if (result.status === 'ok') {
    if (!state.alerting) return { alert: null, next: INITIAL_BACKUP_FRESHNESS_STATE };
    return {
      alert: {
        kind: 'backup_current_again',
        detail: `${deployment}:${result.heartbeat.runId}:age_seconds:${Math.round(result.ageSeconds)}`,
        occurredAt,
      },
      next: INITIAL_BACKUP_FRESHNESS_STATE,
    };
  }
  const unreadableChecks = result.status === 'unreadable' ? state.unreadableChecks + 1 : 0;
  if (result.status === 'unreadable' && unreadableChecks < BACKUP_FRESHNESS_UNREADABLE_CHECKS) {
    return { alert: null, next: { ...state, unreadableChecks } };
  }
  const due =
    !state.alerting ||
    state.lastAlertAt === null ||
    nowMs - state.lastAlertAt >= BACKUP_FRESHNESS_REPEAT_MS;
  if (!due) return { alert: null, next: { ...state, unreadableChecks } };
  const detail = result.status === 'unreadable' ? `unreadable:${result.code}` : alertDetail(result);
  return {
    alert: { kind: 'backup_stale', detail: `${deployment}:railway:${detail}`, occurredAt },
    next: { alerting: true, lastAlertAt: nowMs, unreadableChecks },
  };
}

/** One check: read, decide, send; the state moves on only when the send worked. */
export async function runBackupFreshnessCheck(
  config: BackupFreshnessConfig,
  alerts: OwnerAlertChannel,
  getState: () => BackupFreshnessState,
  setState: (state: BackupFreshnessState) => void,
  now: () => Date = () => new Date(),
): Promise<BackupFreshnessResult> {
  let result: BackupFreshnessResult;
  try {
    result = await runMonitor({
      reader: config.reader,
      deployment: config.deployment,
      now,
      ...(config.maxAgeSeconds === undefined ? {} : { maxAgeSeconds: config.maxAgeSeconds }),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'non_error_thrown';
    result = { status: 'unreadable', code: message.slice(0, 80) };
  }
  console.info(
    JSON.stringify({
      event: 'backup_freshness_checked',
      deployment: config.deployment,
      status: result.status,
      ...('ageSeconds' in result ? { ageSeconds: Math.round(result.ageSeconds) } : {}),
    }),
  );
  const { alert, next } = decideBackupFreshnessAlert(
    config.deployment,
    getState(),
    result,
    now().getTime(),
  );
  if (alert === null) {
    setState(next);
    return result;
  }
  try {
    await alerts.send(alert);
    setState(next);
  } catch {
    // Unchanged state: the next check decides again and retries the send.
    console.error(JSON.stringify({ event: 'backup_freshness_alert_failed', kind: alert.kind }));
  }
  return result;
}
