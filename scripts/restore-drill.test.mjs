import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const posix = (path) => path.replaceAll('\\', '/');
const script = posix(fileURLToPath(new URL('./restore-drill/drill.sh', import.meta.url)));

// Stands in for Docker: every container command succeeds except the checks
// under test, whose output and exit code come from the environment.
const DOCKER = `#!/usr/bin/env bash
case "$*" in
  *"restore/drill.ts verify-files"*) cat >/dev/null; echo "files-checked"; exit "$FILES_EXIT" ;;
  *"select count(*) from app.leads"*) echo "$VISIBLE_LEADS"; exit "$ISOLATION_EXIT" ;;
  *"ON_ERROR_STOP=1 -q -c"*) exit 0 ;;
  *"ON_ERROR_STOP=1 -q"*) cat >/dev/null; echo "table-counts"; exit "$SQL_EXIT" ;;
  *" tar -x "*) cat >/dev/null ;;
esac
exit 0
`;

/** Runs the whole drill against the stand-in and returns its exit code and saved report. */
function drill(checks = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'restore-drill-test-'));
  try {
    writeFileSync(join(dir, 'docker'), DOCKER);
    chmodSync(join(dir, 'docker'), 0o755);
    writeFileSync(join(dir, 'key.txt'), 'not a key');
    const result = spawnSync('bash', ['-c', 'PATH="$(pwd):$PATH" exec bash "$0"', script], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        RECOVERY_PRIVATE_KEY_PATH: posix(join(dir, 'key.txt')),
        B2_ARCHIVE_ENDPOINT: 'https://archive.example.test',
        B2_ARCHIVE_REGION: 'test',
        B2_ARCHIVE_READER_KEY_ID: 'test',
        B2_ARCHIVE_READER_APPLICATION_KEY: 'test',
        RESTORE_RUN_ID: 'run-test',
        DRILL_KEEP: '',
        FILES_EXIT: '0',
        VISIBLE_LEADS: '0',
        ISOLATION_EXIT: '0',
        SQL_EXIT: '0',
        ...checks,
      },
    });
    const report = readdirSync(dir).find((name) => name.startsWith('restore-drill-report-'));
    return {
      status: result.status,
      stderr: result.stderr,
      report: report ? readFileSync(join(dir, report), 'utf8') : '',
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('passes when every check passes', () => {
  const { status, stderr, report } = drill();
  assert.equal(status, 0, stderr);
  assert.match(stderr, /Done\. Summary saved/);
  assert.doesNotMatch(report, /FAILED/);
});

for (const [name, checks] of [
  ['a document is missing or does not match', { FILES_EXIT: '1' }],
  ['app_runtime sees leads without a site', { VISIBLE_LEADS: '3' }],
  ['the isolation check cannot run', { VISIBLE_LEADS: '', ISOLATION_EXIT: '2' }],
]) {
  test(`fails, after the remaining checks and the cleanup, when ${name}`, () => {
    const { status, stderr, report } = drill(checks);
    assert.equal(status, 1, stderr);
    assert.match(report, /FAILED/);
    assert.match(report, /table-counts/);
    assert.match(stderr, /A check on the restored copy failed/);
    assert.match(stderr, /Deleted the restored copy/);
    assert.doesNotMatch(stderr, /Done\. Summary saved/);
  });
}

test('fails when the table counts cannot be read', () => {
  assert.notEqual(drill({ SQL_EXIT: '3' }).status, 0);
});
