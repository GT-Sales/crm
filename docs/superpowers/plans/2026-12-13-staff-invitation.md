# Staff Invitation Email and /join Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An owner invites staff by email and role; the CRM emails an invitation; the invitee creates their account at `/join` with an emailed one-time code, a name and a password, and lands in the site.

**Architecture:** The existing `inviteStaff` transaction also queues a `staff_invitation_email` outbox job, sent through Resend by a handler modelled on `createStaffNotificationHandler`. A public, rate-limited `POST /api/v1/join/check` asks a new SECURITY DEFINER function whether an email has a live pending invitation; only then does the admin `/join` page ask Supabase to send an email OTP. After `verifyOtp` and `updateUser({password})`, the existing bootstrap (`listStaffWorkspaces`) accepts the invitation and `updateStaffProfile` saves the name.

**Tech Stack:** pnpm monorepo; Express 5 + Drizzle + Postgres (Supabase) backend on Railway; Next.js 16 admin on Coolify; Supabase Auth (email OTP); Resend; Vitest; Zod contracts with generated OpenAPI.

**Spec:** `docs/superpowers/specs/2026-12-13-staff-invitation-design.md`

## Global Constraints

- Invitation lifetime stays `INVITATION_TTL_DAYS = 14` (store.ts) / `interval '14 days'` (SQL); resending does not reset it.
- One-time code: Supabase email OTP, 6 digits, expiry 3600 s (owner setting).
- Not-invited message, exact copy: "No invitation found for this email. Ask your admin to invite you."
- Invitation email links to `<ADMIN_ORIGIN>/join`; existing-account variant links to `<ADMIN_ORIGIN>/login`.
- Side effects go through the outbox, never straight from a request handler (AGENTS.md).
- No email address in logs, URLs or ended job payloads; scrub `toAddress` in `endedPayload` like `TRACKING_CODE_JOB_TYPE`.
- Hand-written SQL only in migrations; migration 0055 is applied to the hosted DB by hand and listed in HANDOFF §3.
- Before each commit: `pnpm run typecheck && pnpm run lint && pnpm run format` pass. OpenAPI regenerated with `pnpm --filter @gt-sales/contracts build`.
- Commits end with the session attribution lines; no model identifiers anywhere in the repo.

## Review Focus

1. Email typed with different case or surrounding spaces (` Ana@X.com`) — check, OTP and acceptance all match the invitation (normalise with `trim().toLowerCase()` on the client and `lower(btrim())` in SQL). Test in Task 1 and Task 4.
2. Invitation older than 14 days — `/join/check` answers `invited: false`, so no code is sent. Test in Task 1.
3. Someone hammers `/join/check` to enumerate invited addresses — IP rate limit returns 429. Test in Task 4.
4. Revoked invitation, then the person tries `/join` — answers `invited: false`. Test in Task 1.
5. Resend clicked twice quickly — one email per click, no dedupe collision, no reset of the 14 days. Test in Task 3.

---

### Task 1: Migration 0055 — invitation lookup functions

**Files:**

- Create: `packages/db/drizzle/0055_staff_invitation_lookup.sql` (via `pnpm --filter @gt-sales/db exec drizzle-kit generate --custom --name staff_invitation_lookup`, which also updates `meta/_journal.json` and the snapshot)
- Test: `apps/backend/tests/staff-invitation-lookup.integration.test.ts` (skips without `MIGRATION_DATABASE_URL`, like `staff-invitation-expiry.integration.test.ts`)

**Interfaces:**

- Produces: `app.has_pending_staff_invitation(p_email text) RETURNS boolean` and `app.staff_auth_user_exists(p_email text) RETURNS boolean`, both `LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''`, `GRANT EXECUTE … TO app_runtime`, `REVOKE … FROM PUBLIC`.
  - `has_pending_staff_invitation`: exists a row in `app.memberships` with `membership_type = 'staff'`, `status = 'pending'`, `lower(invited_email) = lower(btrim(p_email))`, `created_at > clock_timestamp() - interval '14 days'`.
  - `staff_auth_user_exists`: exists a row in `auth.users` with `lower(email) = lower(btrim(p_email))`.

- [ ] **Step 1: Write the failing tests** — `it('finds a live pending invitation whatever the case and spaces')` expects `true` for `'  ANA@example.test '` after inviting `ana@example.test`; `it('ignores an invitation older than 14 days')` (backdate `created_at` by 15 days) expects `false`; `it('ignores a revoked invitation')` expects `false`; `it('reports whether a sign-in account exists')` expects `false` for an unknown address.
- [ ] **Step 2:** Run `pnpm --filter backend test staff-invitation-lookup` — FAIL (function does not exist) or SKIP without a DB; run against the local Supabase test DB the CI uses.
- [ ] **Step 3:** Write the migration with header comment (purpose, safe to run twice via `CREATE OR REPLACE`).
- [ ] **Step 4:** Re-run — PASS.
- [ ] **Step 5:** Add the migration to HANDOFF §3 "waiting to be applied". Commit.

### Task 2: Contracts — join check, pending list, resend

**Files:**

- Modify: `packages/contracts/src/staff-auth.ts`, `packages/contracts/src/endpoints.ts`, `packages/contracts/src/client.ts`, `packages/contracts/src/customer-email.ts`
- Regenerate: `docs/api/openapi.json`
- Test: existing contracts tests (`pnpm --filter @gt-sales/contracts test`)

**Interfaces:**

- Produces:
  - `joinCheckRequestSchema = z.object({ email: z.email().max(254) })`, `joinCheckResponseSchema = z.object({ invited: z.boolean() })`.
  - Endpoint `checkStaffJoin`: `POST /api/v1/join/check`, `auth: 'public'`, 200.
  - `pendingInvitationSchema = z.object({ membershipId: z.uuid(), email: z.string(), roles: z.array(staffRoleNameSchema), invitedAt: z.iso.datetime(), expiresAt: z.iso.datetime() })`; `listInvitationsResponseSchema = z.object({ invitations: z.array(pendingInvitationSchema) })`.
  - Endpoint `listStaffInvitations`: `GET /api/v1/staff/workspaces/{workspaceId}/invitations`, staff, 200.
  - Endpoint `resendStaffInvitation`: `POST /api/v1/staff/workspaces/{workspaceId}/invitations/{membershipId}/resend`, staff, 202, response `{ requestId }`.
  - Client: `join.check(input)`, `staff.listInvitations(token, workspaceId)`, `staff.resendInvitation(token, workspaceId, membershipId)`.
  - `STAFF_INVITATION_JOB_TYPE = 'staff_invitation_email'`; payload `{ payloadVersion: 1, membershipId, toAddress, workspaceName, roles, inviterName: string | null, hasAccount: boolean, expiresAt }`; scrubbed payload drops `toAddress`.

- [ ] **Step 1:** Add schema tests: valid email passes, `'not-an-email'` fails, scrubbed payload has no `toAddress`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Add schemas, endpoints, client methods; run `pnpm --filter @gt-sales/contracts build`.
- [ ] **Step 4:** Run tests and `git diff --stat docs/api/openapi.json` (three new paths) — PASS.
- [ ] **Step 5:** Commit.

### Task 3: Backend — invitation email job

**Files:**

- Create: `apps/backend/src/automations/staff-invitation.ts`
- Modify: `apps/backend/src/staff/store.ts` (`inviteStaff`, new `listInvitations`, `resendInvitation`), `apps/backend/src/routes/staff-site.ts`, `apps/backend/src/jobs/providers.ts`, `apps/backend/src/jobs/store.ts` (`endedPayload`), `packages/adapters/src/messaging.ts` (`'staff_invitation'` in `renderedStaffEmailTemplates`, `emailTemplates`, `contentFor`)
- Test: `apps/backend/tests/staff-invitation-email.test.ts`, additions to `apps/backend/tests/staff-routes.test.ts`

**Interfaces:**

- Consumes: Task 1 `app.staff_auth_user_exists`; Task 2 job type, payload and endpoint schemas.
- Produces:
  - `createStaffInvitationHandler({ email, eligibility, delivery, environment })` — same contract as `createStaffNotificationHandler`, `messageClass: 'transactional'`, template `'staff_invitation'`, environment from `staffNotificationEnvironmentFromEnv`.
  - `renderStaffInvitationEmail(payload, adminOrigin): { subject, text, html }` — subject `You're invited to GT Sales CRM — <workspaceName>`; body names roles, inviter (if any), button "Create your account" → `<adminOrigin>/join` (or "Sign in to accept" → `<adminOrigin>/login` when `hasAccount`), and "This invitation expires on <date>." All interpolations through `escapeHtml`.
  - Store: `inviteStaff` inserts the job in the same `withTenantTx` with `dedupeKey = 'invite:' + membershipId + ':0'`; `listInvitations({ actorId, workspaceId })` returns pending, unexpired staff rows with roles; `resendInvitation({ actorId, workspaceId, membershipId, requestId })` queues a job with `dedupeKey = 'invite:' + membershipId + ':' + requestId`, throws `not_found` if the invitation is not pending or has expired, writes audit `membership.invitation_resent`.
  - Routes: `GET …/invitations` and `POST …/invitations/:membershipId/resend`, both `decide(req, workspaceId, 'staff.invite')`.

- [ ] **Step 1: Write the failing tests**
  - `it('queues one invitation email with the invite')` — after `inviteStaff`, one `staff_invitation_email` job exists for the membership.
  - `it('renders the join link, site, roles and expiry, escaped')` — `renderStaffInvitationEmail` with workspaceName `'<b>GCS</b>'` contains `&lt;b&gt;` and `https://crm.gtsales.ca/join`.
  - `it('points an existing account at sign-in')` — `hasAccount: true` → contains `/login`, not `/join`.
  - `it('queues a fresh email on each resend without moving the expiry')` — two resends → two jobs, `expiresAt` unchanged.
  - `it('refuses resend for a revoked or expired invitation')` → 404.
  - `it('denies a non-owner the invitation list')` → 403, no store call.
  - `it('drops the address when the job ends')` — `endedPayload` for the new job has no `toAddress`.
- [ ] **Step 2:** Run `pnpm --filter backend test staff-invitation-email staff-routes` — FAIL.
- [ ] **Step 3:** Implement as above; register the handler in `providers.ts` next to `STAFF_NOTIFICATION_JOB_TYPE`.
- [ ] **Step 4:** Re-run — PASS. Run full `pnpm --filter backend test`.
- [ ] **Step 5:** Commit.

### Task 4: Backend — public join check

**Files:**

- Create: `apps/backend/src/routes/join.ts`
- Modify: `apps/backend/src/app.ts` (mount `app.use('/api/v1/join', createJoinRouter(options.join ?? createDefaultJoinRouteDependencies()))` before the staff router)
- Test: `apps/backend/tests/join-route.test.ts`

**Interfaces:**

- Consumes: Task 1 `app.has_pending_staff_invitation`; Task 2 `joinCheckRequestSchema` / `joinCheckResponseSchema`.
- Produces: `createJoinRouter({ hasPendingInvitation: (email: string) => Promise<boolean>, rateLimit: (bucketKey: string) => Promise<boolean> })`. Rate limit key `join:ip:<ip>`, 10 requests per 600 s, via `rateLimitHit`. Response `{ invited }`; 429 with the shared error envelope when limited. Never logs the email.

- [ ] **Step 1:** Tests: `it('answers invited true for a pending address')`; `it('normalises case and spaces before asking')` (stub receives `'ana@example.test'`); `it('answers invited false otherwise')`; `it('rejects a malformed email with 400')`; `it('returns 429 after the IP limit')`.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit.

### Task 5: Admin — /join page

**Files:**

- Create: `apps/admin/src/app/join/page.tsx`, `apps/admin/src/components/join-flow.tsx`
- Modify: `apps/admin/src/lib/api.ts` (`checkJoin(email)`), `apps/admin/src/app/login/page.tsx` (remove the `acceptingInvitation` toggle and `auth.signUp`; add link "Invited? Create your account" → `/join`)
- Test: `apps/admin/src/components/join-flow.test.tsx`, update login page tests if any reference the toggle

**Interfaces:**

- Consumes: Task 2 client `join.check`; `getStaffAuth()`, `isStaffAuthConfigured()`, `destinationAfterPrimarySignIn`, `listStaffWorkspaces`, `updateStaffProfile`, `AuthFrame`.
- Produces: `<JoinFlow />` with steps `'email' | 'code' | 'profile'`.
  - email → `checkJoin`; if `invited` false show the exact not-invited copy; else `auth.signInWithOtp({ email, options: { shouldCreateUser: true } })` → step code.
  - code → `auth.verifyOtp({ email, token, type: 'email' })`; "Resend code" re-calls `signInWithOtp` (disabled 60 s).
  - profile → name (1–80 chars), password, confirm (must match) → `auth.updateUser({ password })`, then `listStaffWorkspaces(token)`, `updateStaffProfile(token, { displayName })`, then `router.replace(await destinationAfterPrimarySignIn(token))`.

- [ ] **Step 1:** Tests (mock auth and api): `it('shows the not-invited message and sends no code')`; `it('trims and lowercases the email before checking')`; `it('sends a code and moves to the code step')`; `it('shows Supabase errors on a wrong code')`; `it('refuses mismatched passwords')`; `it('saves the name and lands on the site')`.
- [ ] **Step 2:** Run `pnpm --filter admin test join-flow` — FAIL.
- [ ] **Step 3:** Implement; reuse `AuthFrame` and existing form components.
- [ ] **Step 4:** Run — PASS; `pnpm --filter admin build` with real public env values succeeds.
- [ ] **Step 5:** Commit.

### Task 6: Admin — pending invitations in Settings → Team

**Files:**

- Create: `apps/admin/src/components/pending-invitations.tsx`
- Modify: `apps/admin/src/app/w/[workspace]/settings/team/page.tsx`, `apps/admin/src/lib/api.ts` (`listInvitations`, `resendInvitation`, wrapped in `thenForgetMembersInFlight`), `apps/admin/src/components/staff-invite-form.tsx` (toast: "Invitation sent to <email>.")
- Test: `apps/admin/src/components/pending-invitations.test.tsx`, `staff-invite-form.test.tsx`

**Interfaces:**

- Consumes: Task 2 client methods; existing `revokeStaff`.
- Produces: `<PendingInvitations workspaceId accessToken canManage />` listing email, roles, sent date, expiry, with Resend and Revoke buttons; renders nothing for non-owners; refreshes after invite/resend/revoke.

- [ ] **Step 1:** Tests: `it('lists pending invitations with expiry')`; `it('resends and confirms "Invitation sent again"')`; `it('revokes and removes the row')`; `it('is hidden for a non-owner')`; updated toast test.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit.

### Task 7: Docs and owner steps

**Files:**

- Modify: `docs/HANDOFF.md` (owner steps; remove "pending-invitations list … Not built"), `docs/ARCHITECTURE.md` (invite flow), `docs/ENV.md` (no new env; note OTP template), `AGENTS.md` only if a rule changes (none expected)

- [ ] **Step 1:** Write owner steps in HANDOFF: apply migration 0055; Supabase → Authentication → Email Templates: add `{{ .Token }}` to "Magic Link" and "Confirm signup"; Authentication → Providers → Email: OTP expiry 3600.
- [ ] **Step 2:** `pnpm run typecheck && pnpm run lint && pnpm run format` — PASS.
- [ ] **Step 3:** Commit, push `claude/staff-invite-flow`, open PR into `main`, wait for CI green.
