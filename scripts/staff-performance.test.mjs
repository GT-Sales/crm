import { test } from 'node:test';
import assert from 'node:assert/strict';
import { staffReport } from './staff-performance.mjs';

const minute = 60_000;
const id = '00000000-0000-4000-8000-000000000123';
const path = '/api/v1/staff/workspaces/' + id + '/leads/' + id + '?q=private';

function row(time, httpStatus = 200) {
  const timestamp = new Date(time * minute).toISOString();
  return { timestamp, path, method: 'GET', totalDuration: 2500, httpStatus };
}

test('alerts require three full windows and enough samples in every one', () => {
  const report = staffReport(48 * minute);
  for (const time of [0, 15, 30]) {
    for (let i = 0; i < 99; i++) report.add(row(time));
    for (let i = 0; i < 6; i++) report.add(row(time, 503));
  }
  assert.deepEqual(report.finish().alerts, ['record 5xx']);
  for (const time of [0, 15, 30]) report.add(row(time));
  const result = report.finish();
  assert.deepEqual(result.alerts, ['record p95', 'record 5xx']);
  assert.equal(result.dashboard.record[0].p95Ms, 2500);
  assert.equal(result.dashboard.record[0].n, 100);
  assert.equal(result.dashboard.record[0].total, 106);
  assert.ok(!JSON.stringify(result).includes(id));
  assert.ok(!JSON.stringify(result).includes('private'));
});

test('ignores older, partial, unrelated and preflight requests', () => {
  const report = staffReport(48 * minute);
  for (const time of [-1, 45, 46]) report.add(row(time));
  report.add({ ...row(10), method: 'OPTIONS' });
  report.add({ ...row(10), path: '/api/v1/staff/workspaces/other' });
  report.add(null);
  report.add(row(16, 500));
  const result = report.finish();
  assert.deepEqual(result.alerts, []);
  const totals = result.dashboard.record.map((window) => window.total);
  assert.deepEqual(totals, [0, 1, 0]);
  assert.equal(result.dashboard.record[1].p95Ms, null);
});
