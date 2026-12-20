import { FakeOwnerAlertChannel } from '@gt-sales/adapters';
import { InMemoryArchiveBackend, publishHeartbeat } from '@gt-sales/jobs/archive';
import { describe, expect, it } from 'vitest';

import {
  BACKUP_FRESHNESS_REPEAT_MS,
  INITIAL_BACKUP_FRESHNESS_STATE,
  backupFreshnessConfigFromEnv,
  decideBackupFreshnessAlert,
  runBackupFreshnessCheck,
  type BackupFreshnessState,
} from '../src/backup-freshness.js';

const NOW = new Date('2026-12-21T12:00:00.000Z');
const HOUR = 60 * 60_000;

async function archiveWithHeartbeat(completedAt: Date) {
  const backend = new InMemoryArchiveBackend();
  await publishHeartbeat(backend.asWriter(), {
    schemaVersion: 1,
    deployment: 'gt-sales',
    runId: 'run-1',
    completedAt: completedAt.toISOString(),
    verified: true,
    manifestKey: 'run-1/manifest.json.enc',
    artifactCount: 4,
  });
  return backend.asReader();
}

describe('backupFreshnessConfigFromEnv', () => {
  it('is off when nothing is set and refuses half a configuration', () => {
    expect(backupFreshnessConfigFromEnv({})).toBeUndefined();
    expect(() => backupFreshnessConfigFromEnv({ BACKUP_MONITOR_B2_KEY_ID: 'k' })).toThrow(
      'backup_freshness_partially_configured',
    );
  });

  it('reads the region from a Backblaze endpoint and defaults the bucket and deployment', () => {
    const config = backupFreshnessConfigFromEnv({
      BACKUP_MONITOR_B2_ENDPOINT: 'https://s3.us-west-004.backblazeb2.com',
      BACKUP_MONITOR_B2_KEY_ID: 'k',
      BACKUP_MONITOR_B2_APPLICATION_KEY: 's',
    });
    expect(config?.deployment).toBe('gt-sales');
  });

  it('refuses a plain-http endpoint', () => {
    expect(() =>
      backupFreshnessConfigFromEnv({
        BACKUP_MONITOR_B2_ENDPOINT: 'http://s3.us-west-004.backblazeb2.com',
        BACKUP_MONITOR_B2_KEY_ID: 'k',
        BACKUP_MONITOR_B2_APPLICATION_KEY: 's',
      }),
    ).toThrow('backup_freshness_endpoint_invalid');
  });
});

describe('runBackupFreshnessCheck', () => {
  it('stays quiet while the newest backup is under 26 hours old', async () => {
    const alerts = new FakeOwnerAlertChannel();
    let state: BackupFreshnessState = INITIAL_BACKUP_FRESHNESS_STATE;
    const result = await runBackupFreshnessCheck(
      {
        reader: await archiveWithHeartbeat(new Date(NOW.getTime() - 10 * HOUR)),
        deployment: 'gt-sales',
      },
      alerts,
      () => state,
      (next) => (state = next),
      () => NOW,
    );
    expect(result.status).toBe('ok');
    expect(alerts.sent).toEqual([]);
  });

  it('alerts once a backup is over 26 hours old, reminds every 6 hours, and sends one all-clear', async () => {
    const alerts = new FakeOwnerAlertChannel();
    let state: BackupFreshnessState = INITIAL_BACKUP_FRESHNESS_STATE;
    const stale = {
      reader: await archiveWithHeartbeat(new Date(NOW.getTime() - 27 * HOUR)),
      deployment: 'gt-sales',
    };
    const check = (config: typeof stale, at: Date) =>
      runBackupFreshnessCheck(
        config,
        alerts,
        () => state,
        (next) => (state = next),
        () => at,
      );

    await check(stale, NOW);
    await check(stale, new Date(NOW.getTime() + HOUR));
    await check(stale, new Date(NOW.getTime() + BACKUP_FRESHNESS_REPEAT_MS));
    expect(alerts.sent.map((a) => a.kind)).toEqual(['backup_stale', 'backup_stale']);
    expect(alerts.sent[0]?.detail).toMatch(/^gt-sales:railway:stale:age_seconds:/);

    const fresh = { reader: await archiveWithHeartbeat(NOW), deployment: 'gt-sales' };
    await check(fresh, new Date(NOW.getTime() + 7 * HOUR));
    await check(fresh, new Date(NOW.getTime() + 8 * HOUR));
    expect(alerts.sent.map((a) => a.kind)).toEqual([
      'backup_stale',
      'backup_stale',
      'backup_current_again',
    ]);
  });

  it('alerts when there is no heartbeat at all', async () => {
    const alerts = new FakeOwnerAlertChannel();
    let state: BackupFreshnessState = INITIAL_BACKUP_FRESHNESS_STATE;
    await runBackupFreshnessCheck(
      { reader: new InMemoryArchiveBackend().asReader(), deployment: 'gt-sales' },
      alerts,
      () => state,
      (next) => (state = next),
      () => NOW,
    );
    expect(alerts.sent).toEqual([
      { kind: 'backup_stale', detail: 'gt-sales:railway:missing', occurredAt: NOW.toISOString() },
    ]);
  });

  it('only alerts on read errors after three hourly checks in a row', () => {
    let state: BackupFreshnessState = INITIAL_BACKUP_FRESHNESS_STATE;
    const kinds: (string | null)[] = [];
    for (let i = 0; i < 3; i += 1) {
      const { alert, next } = decideBackupFreshnessAlert(
        'gt-sales',
        state,
        { status: 'unreadable', code: 'archive_get_failed:403' },
        NOW.getTime() + i * HOUR,
      );
      kinds.push(alert?.detail ?? null);
      state = next;
    }
    expect(kinds).toEqual([null, null, 'gt-sales:railway:unreadable:archive_get_failed:403']);
  });

  it('keeps its state when the alert cannot be sent, so the next check retries', async () => {
    let state: BackupFreshnessState = INITIAL_BACKUP_FRESHNESS_STATE;
    await runBackupFreshnessCheck(
      { reader: new InMemoryArchiveBackend().asReader(), deployment: 'gt-sales' },
      { send: async () => Promise.reject(new Error('down')) },
      () => state,
      (next) => (state = next),
      () => NOW,
    );
    expect(state).toEqual(INITIAL_BACKUP_FRESHNESS_STATE);
  });
});
