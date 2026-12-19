import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./disk-guard.sh', import.meta.url)).replaceAll('\\', '/');

// 1024-byte blocks: (8700000000 + 330000000) / 1024 + 20% of 75000000.
const total = 75_000_000;
const need = Math.floor(9_030_000_000 / 1024) + total / 5;

/** Runs the guard with `df` replaced by a shell function printing `output`. */
function run(output, args = ['330000000']) {
  return spawnSync('sh', ['-c', `df() { printf '%s\\n' "$DF"; }; . "${script}"`, 'sh', ...args], {
    encoding: 'utf8',
    env: { ...process.env, DF: output },
  });
}

const df = (free) =>
  `Filesystem 1024-blocks Used Available Capacity Mounted\n/dev/x ${total} 1 ${free} 1% /`;

test('passes when free space is exactly what is needed', () => {
  assert.equal(run(df(need)).status, 0);
});

test('blocks one block short of what is needed', () => {
  const result = run(df(need - 1));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /blocked/);
});

test('blocks when free space cannot be read', () => {
  for (const output of ['', 'Filesystem only', df('n/a'), 'h\n/dev/x 0 0 0 0% /']) {
    assert.equal(run(output).status, 1, JSON.stringify(output));
  }
});

test('blocks on a rollback size that is not a number', () => {
  assert.equal(run(df(total), ['1GB']).status, 1);
});
