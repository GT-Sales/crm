# Staff response times and hosting

## Decision on 16 December 2026

Replaced on 28 December 2026: the database moved to Singapore, beside the
backend ([database-move.md](database-move.md)).

Keep the Railway backend in Singapore, admin on Coolify and shared database in
Mumbai. Moving the database would affect Get Canada Sim. The handoff estimates
58 ms per inter-region round trip. The measured effect of moving compute is
still unknown. Retaining the current placement adds no new service cost.
Railway usage queries are disabled for this account, so there is no verified
price comparison or claim of savings.

The [baseline](https://github.com/GT-Sales/crm/issues/151) found 11 analytics
reads with p95 of 2022 ms. The [disposable CI comparison](https://github.com/GT-Sales/crm/actions/runs/49696362447)
alternated 100 pairs per report against local PostgreSQL. Each pair used the
same SQL and included transaction setup, read-only mode and commit. Folding
the timeout into the tenant context removed one statement (six to five).

- Ten days, all types. Median 15.41 to 14.91 ms, p95 19.83 to 20.37 ms.
  The plan contained 21 index scans, zero sequential scans and 18 sorts.
- Ninety days, filtered. Median 16.00 to 15.32 ms, p95 24.76 to 22.63 ms.
  The plan contained 21 index scans, zero sequential scans and 15 sorts.

These tiny fixtures test correctness and query shape. Tail results are mixed.
There is no basis yet for an index, a live speed claim or a hosting change.

## Findings on 24 December 2026

From 227 successful staff GETs in Railway's logs (median 897 ms, p95 1849 ms):

- One database round trip takes about 80 ms.
- Opening a database connection costs a request 600 to 900 ms. About one
  staff request in five paid it, because idle connections closed after 20 s.
  `/api/v1/ready` shows it too: about 80 ms with an open connection, 640 to
  980 ms without. They now stay open for 10 minutes
  (`RUNTIME_CONNECTION_TIMEOUTS`). Replaying these requests in a simple pool
  model gave 27 slow starts instead of 80. Compare `limitMs` in the
  `http_request` logs, where a new connection's cost usually shows.
- Central admin's Plans, AI usage and Background jobs pages read every site
  again without end (over 400 plan reads in two minutes, until the rate limit
  refused them); Email shares the code. Fixed in `useCentralSites`.

Not done: opening the transaction and its tenant context in one round trip
would save about 80 ms more, but needs another change to the patched driver.

## Read the dashboard

Every 15 minutes, feed a complete Railway HTTP JSONL export covering the last
three closed UTC quarter hours to `node scripts/staff-performance.mjs` on stdin.
Use one proxy record per line with timestamp (ISO), method, path, httpStatus
and totalDuration (ms). Check pagination and ingestion delay. Do not paste or
retain the source logs. Only the aggregate output belongs in reports.

The dashboard reports each route oldest first. Total counts all GET responses.
Latency uses nearest-rank p50 and p95 for successful GETs. An alert requires
the same route and condition in three consecutive closed windows.

- Slow means p95 above 2000 ms with at least 100 successful samples per window.
- Failing means 5xx at or above 5% with at least three errors and 20 requests
  per window.
- Exit 1 signals an alert. Exit 2 indicates no matching data, a malformed JSON
  line or overflow above 50,000 latency samples per route per window. Check the
  feed and read any alerts in the output. Exit 0 means no sustained breach.
  Small or missing samples cannot establish healthy latency.

This command runs on demand. No live log export, scheduler or notification
channel is configured by this change. For an alert, compare the same route
and filters with the previous release. Check authentication, pool checkout
plus BEGIN, tenant setup and query durations separately. Revert the affected
PR via CI if the regression follows a release. Keep access checks enabled.

## Trial before changing compute

Use a separate synthetic database in Mumbai. Replay the same seeded workflows
from staff regions against matching Singapore and Mumbai-adjacent test services
with identical versions, resource caps, TLS and transaction pooling. Include
cold and warm runs, two sites, restricted and owner accounts, and concurrent
traffic. Record at least 100 samples per route and scenario, error rate, pool
saturation, monthly CPU and memory charges, egress and standby costs. Stop the
trial on isolation or reliability failures. Remove the temporary services
afterward. Require evidence of the roadmap targets and a reviewed price and
rollback plan before proposing a switch. No production traffic moves in this trial.
