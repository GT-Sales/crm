import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const interval = 15 * 60_000;
const perWindowLimit = 50_000;
const routes = new Map([
  ['', 'workspaces'],
  ['/:id/leads/summary', 'summary'],
  ['/:id/leads', 'list'],
  ['/:id/leads/:id', 'record'],
  ['/:id/analytics', 'analytics'],
  ['/:id/properties', 'properties'],
  ['/:id/members', 'members'],
]);

function summarize({ total, errors, samples, overflow }) {
  samples.sort((a, b) => a - b);
  const n = samples.length;
  const p50 = samples[Math.ceil(n * 0.5) - 1] ?? null;
  const p95 = samples[Math.ceil(n * 0.95) - 1] ?? null;
  return {
    total,
    errors,
    n,
    p50Ms: overflow ? null : p50,
    p95Ms: overflow ? null : p95,
    overflow,
    slow: !overflow && n >= 100 && p95 > 2000,
    failing: total >= 20 && errors >= 3 && errors / total >= 0.05,
  };
}

/** Fold Railway HTTP JSON lines into the last three complete UTC quarters of an hour. */
export function staffReport(now = Date.now()) {
  const end = Math.floor(now / interval) * interval;
  const start = end - 3 * interval;
  const data = new Map();
  for (const label of routes.values()) {
    const empty = () => ({ total: 0, errors: 0, samples: [], overflow: false });
    data.set(label, [empty(), empty(), empty()]);
  }

  function add(row) {
    const prefix = '/api/v1/staff/workspaces';
    if (row?.method !== 'GET' || typeof row.path !== 'string') return;
    if (!row.path.startsWith(prefix)) return;
    const path = row.path.split('?')[0].slice(prefix.length);
    const label = routes.get(path.replace(/\/[a-f0-9-]{36}(?=\/|$)/gi, '/:id'));
    const index = Math.floor((Date.parse(row.timestamp) - start) / interval);
    const bucket = data.get(label)?.[index];
    const status = row.httpStatus;
    if (!bucket || !Number.isInteger(status) || status < 100 || status > 599) return;
    bucket.total++;
    if (status >= 500) bucket.errors++;
    if (status !== 200 || !Number.isFinite(row.totalDuration) || row.totalDuration < 0) return;
    if (bucket.samples.length === perWindowLimit) bucket.overflow = true;
    else bucket.samples.push(row.totalDuration);
  }

  function finish() {
    const alerts = [];
    const dashboard = {};
    for (const [label, buckets] of data) {
      const windows = buckets.map(summarize);
      dashboard[label] = windows;
      if (windows.every((window) => window.slow)) alerts.push(label + ' p95');
      if (windows.every((window) => window.failing)) alerts.push(label + ' 5xx');
    }
    return { start, end, dashboard, alerts };
  }

  return { add, finish };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = staffReport();
  let invalid = 0;
  for await (const line of createInterface({ input: process.stdin })) {
    if (!line.trim()) continue;
    try {
      report.add(JSON.parse(line));
    } catch {
      invalid++;
    }
  }
  const result = report.finish();
  const windows = Object.values(result.dashboard).flat();
  const incomplete = invalid || windows.some((window) => window.overflow);
  const empty = windows.every((window) => !window.total);
  console.log(JSON.stringify({ ...result, invalid, empty }));
  process.exitCode = incomplete || empty ? 2 : result.alerts.length ? 1 : 0;
}
