# Central admin release review

**Release blocked pending hosted staging and production approval.** Railway listed only production for GT Sales CRM. No hosted migrations, grants or deployments were performed. Merging to main can deploy the application.

## Evidence from 2026-12-20

- The focused Vitest run passed 194 tests in 19 files on synthetic data. Coverage includes ordinary owners without a grant, inaccessible sites, revoked access during authorization, audit failures, tenant isolation, last-owner continuity, invitation expiry, export checks, UTC reconciliation and stale settings revisions. No cross-site disclosure surfaced in these cases.
- The isolated Next.js build and Chromium journeys passed at 1440 and 390 pixels. A seeded owner received a denial, gained access, searched sites and staff, downloaded CSV and opened settings. After revocation, refocusing the same session removed the protected content and the site link still worked. The local harness uses a stub verifier with the real backend and PostgreSQL.
- PostgreSQL 17 rehearsal on a fresh disposable database used Drizzle through 0059. In a temporary copy only, adding a statement breakpoint and `SELECT 1/0` after 0063 forced SQLSTATE 22012 during the next migration batch. The journal stayed at 60 entries, all three central tables were absent and app.memberships remained. Applying the original migrations produced 64 entries, three central tables and zero grants. This exercises an interrupted transaction. For committed migrations use the application rollback below.

To repeat with the [local test setup](../RUNBOOKS/database.md), point the runtime and migration connections at disposable local databases ending in `_test`. Use a separate database for the browser harness. Never use hosted credentials or ship the test build.

```bash
pnpm exec vitest run apps/backend/tests/{central-admin.integration.test.ts,isolation.spec.ts,authorization.test.ts,staff-routes.test.ts,staff-owner-continuity.integration.test.ts,staff-invitation-expiry.integration.test.ts,analytics.integration.test.ts} packages/db/tests/{rls,backup-reader}.integration.test.ts apps/admin/src/app/central apps/admin/src/components/{workspace-switcher,protected-workspace-shell,staff-session-provider,app-sidebar}.test.tsx packages/contracts/src/{client,openapi}.test.ts --no-file-parallelism
pnpm --filter admin test:e2e:leads central-admin.spec.ts
```

## Before release

- [ ] Review PRs #190 through #197 in dependency order, then include the [review fixes](PROGRESS.md#central-admin-review-fixes) in the combined candidate. Verify the combined candidate against current main, record its SHA and check all CI jobs, backup restore evidence and migration ordering. Record the prior admin and API versions, on-call contact and approved operator list.
- [ ] Prepare isolated hosted staging with separate Auth, data, delivery sinks and secrets. Use normal builds without E2E overrides. Confirm backups and rehearse restore. Apply 0060–0063 in order following the [database runbook](../RUNBOOKS/database.md#0060-and-0061-central-admin-authorization). Verify journal, forced RLS, backup access and runtime restrictions. Deploy API then admin with no active grants.
- [ ] With real Supabase sessions check unauthenticated rejection, ordinary owner denial, direct links and switcher. Use the audited grant function for one staging user with two assigned sites and one unassigned control. Check directory, staff search and role changes, last-owner protection and denial for the control site. Remove one membership during a report or export, reopen the switcher and repeat with the same token. Verify a pending staff invitation request cannot proceed after the requesting owner is demoted. Confirm no data from that site in totals or CSV and no change to the other site's roles.
- [ ] Compare counts against each authorized site's UTC analytics. Check denied exports without export.bulk. Verify shared defaults and a conflicting save with a second operator, then restore the previous values by saving a new revision. Revoke both grants and confirm immediate API denial and denial after refocus. Correlate request IDs with audit events. Verify ordinary CRM login and site operations still work.
- [ ] Record staging SHA, environment, reviewer, request IDs and outcomes in the release ticket. Stop on unexplained denials, missing audits, incorrect totals or any scope leak. Obtain explicit approval before merging to main or deploying.

## Controlled enablement and rollback

The release switch is the per-user grant. An empty active set keeps central access disabled. A grant does not confer site membership. Only the migration owner should use the [provisioning procedure](../RUNBOOKS/database.md#0060-and-0061-central-admin-authorization) with verified UUIDs and a fresh change request ID.

1. After approval, repeat backup, migration and version checks in production. Start with no grants. Verify ordinary site traffic and default denial, then provision one approved operator. Monitor central response codes, latency, audit outcomes and site errors against the pre-release baseline before widening the roster.
2. On a failed check, halt expansion. List active subjects with `SELECT actor_id FROM app.central_admin_grants WHERE revoked_at IS NULL` as migration owner. Revoke each through the procedure with `false`. Verify the list is empty, a previously allowed token now receives 403 and a matching audit event exists. If revocation is unavailable, block central API traffic at ingress and restore prior versions immediately.
3. Restore the previous admin then backend. Retain migrated objects, permissions, grants history, audits and settings revisions. Verify site login, dashboards and staff access. Reconcile any actual membership changes separately with site owners. Revocation cannot recall downloaded CSV files. Escalate any suspected disclosure and preserve evidence.
4. For a failed migration inspect the journal and catalog before retrying. Never edit the live journal or drop tables to force a retry. Require a reviewed repair for partial state. Repeat staging and obtain fresh approval before re-enabling.
