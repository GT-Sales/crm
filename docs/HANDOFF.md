# GT Sales CRM — handoff

The current state, for whoever (person or AI session) picks this up next:
where it runs, what is live, what waits for an owner step, and what comes
next. When something below stops being true, change it here; `git log` holds
the history.

Reading order: [AGENTS.md](../AGENTS.md) (rules, commands, where things
live) → this file → [ARCHITECTURE.md](ARCHITECTURE.md) (how it works) →
[PLAN.md](PLAN.md) (decisions) → [ENV.md](ENV.md) (every variable) →
[RUNBOOKS/](RUNBOOKS/) (database, backups, imports, intake check, Ask AI).

## 1. Where everything is

- [Staff UI review](design/new-ui.md) runs separately on `new-ui`. Its preview uses live records.

- **GitHub**: `GT-Sales/crm`. `main` deploys both apps; work goes through pull
  requests. CI (`.github/workflows/ci.yml`) runs on PRs and on
  `main` as two jobs side by side: `tests` (typecheck, migrations on a
  disposable Postgres, the full test suite, the OpenAPI drift check) and
  `browser` (lint, format, affected builds, the browser checks). `verify`
  passes only when both did. The backup workflows run from here too.
- **Backend**: Railway project `GT Sales CRM`
  (`ea4ffa36-d587-45b8-a64d-9f8f84fbd42f`), service `crm`
  (`01c9dcfa-644d-4c52-ade1-b08d65114443`), environment `production`
  (`112461fd-4e06-44bc-a5ae-13f40438f69e`), region Singapore
  `asia-southeast1`, one replica. Follows `main`; build per `railway.json`;
  health check `GET /api/v1/ready`. Public URL
  `https://crm-production-cf2e.up.railway.app`, `PORT` 4000. In the
  developer's personal Railway workspace for now.
- **Admin**: Coolify on the owner's VPS (`40.160.152.71`), project
  `GT Sales`, application `crm-admin`, deploys every push to the `live` branch
  through the `coolifyvpsgtsales` GitHub App. CI's `release` job moves `live`
  to a commit on `main` only after `verify` passes for it; never push to `live`
  by hand. CI also builds the admin (`apps/admin/Dockerfile`) and saves the
  files on the `admin-builds` release of this repository; the server only
  downloads them. A build on the server took every site there down for 8
  minutes on 30 December 2026. Coolify settings this needs: Dockerfile location
  `/apps/admin/deploy.Dockerfile`, and "Include Source Commit in Build" on. To
  build on the server again, set the location back to `/apps/admin/Dockerfile`.
  The release keeps the ten newest commits.
  The app is public so it can be installed on both accounts: on the GT-Sales
  organization with access to `crm` only (added 13 Dec 2026; before that no
  push reached Coolify and every admin deploy was started by hand), and on
  the owner's personal account for the Get Canada Sim website. Live at
  **`https://crm.gtsales.ca`** (Cloudflare DNS, DNS-only `A` record; Coolify
  issues the certificate), which is also the CORS origin (`ADMIN_ORIGIN`).
  Moved off Vercel on 13 Dec 2026.
- **Database**: Supabase project `jituvmyewayfmbyuyhwx` (`gtsales-crm-singapore`),
  region `ap-southeast-1` (Singapore, since 28 December 2026), shared with the Get Canada Sim website's
  `public` schema. The CRM owns the `app` schema and the `app_runtime` role.
  The backend connects through the transaction pooler
  `aws-1-ap-southeast-1.pooler.supabase.com:6543` as
  `app_runtime.jituvmyewayfmbyuyhwx` (the `aws-0` host does not know this
  tenant).
  The old Mumbai project `xykrphbgpwisqacpyeiv` is deleted; how the move
  went: [RUNBOOKS/database-move.md](RUNBOOKS/database-move.md).
- **Storage**: Supabase Storage on the same project through its S3 endpoint
  (`/storage/v1/s3`); the backend's `R2_*` variables hold the Storage S3 keys.
  Bucket `documents` holds the CRM's files (and Get Canada Sim's originals,
  which the CRM only reads).
- **Auth**: [Google sign-in setup](RUNBOOKS/google-sign-in.md) is live for staff. Supabase Auth on the same project: email and password,
  confirmation required, sign-ups allowed (the invitation flow needs them:
  `/join` signs an invited person up with an email one-time code).
  Site URL `https://crm.gtsales.ca`, redirect URL
  `https://crm.gtsales.ca/**`. Custom SMTP (Authentication →
  Emails → SMTP): host `smtp.resend.com`, port 465, user `resend`, password a
  Resend API key of Get Canada Sim's account, a sender on `getcanadasim.com`
  (for example `GT Sales CRM <crm@getcanadasim.com>`). Authenticator
  codes (TOTP) must stay enabled under Authentication → Multi-Factor.
- **Email**: Get Canada Sim's Resend account (domain `getcanadasim.com`).
  Railway holds `EMAIL_PROVIDER=resend` and `RESEND_API_KEY`, a full-access
  key (a sending-only key gets 401 when reading a reply). Each site's sender
  and look are its Settings → Email. Customer replies come in through the
  account's receiving domain `ropsoo.resend.app` (`EMAIL_INBOUND_DOMAIN`,
  `EMAIL_INBOUND_SITES`) and a Resend `email.received` webhook.
- **Backups**: GitHub Actions: nightly Backup, hourly Backup monitor, weekly
  Backup retention, in the GitHub Environment `backup-gt-sales`, into the
  private Backblaze B2 bucket `gt-sales-crm-archive`, encrypted with `age` to
  a recovery key only the owner holds
  ([RUNBOOKS/backup.md](RUNBOOKS/backup.md)).
- **Umami**: Self-hosted on Coolify, version 3.4.1
  (`https://umami.gtsales.ca`); the Analytics page reads it through the
  backend.
- **Owner**: Md Takibuddin, gamertakib@gmail.com: GitHub org owner, Railway
  workspace, Vercel team, Supabase org. First `owner` of both sites (Auth user
  `b8fbfaea-a3a8-4cfd-b609-d9d422fa7b7e`).
- **Websites**: Get Canada Sim (`Md-Takibuddin/Get-Canada-Sim`, Next.js on
  Vercel, its own admin and tables in `public`). CanadaWide
  (`Md-Takibuddin/Canadawide-Sales-website`, Next.js on Vercel in the owner's
  personal team; reference client `lib/crm.ts`).

Secrets never live in this repository. The `app_runtime` password exists
only in Railway's `DATABASE_URL`; every other secret is listed by name in
ENV.md and set on Railway, Coolify or GitHub.

## 2. What is live

- **Release of 21 Nov 2026.** PR #115 (the 34 audit issues #81 to #114) is
  merged to `main` and deployed to Railway and Vercel. Migrations 0000 to
  0047 are applied on the hosted project (48 tracker rows); 0046 went in
  before the deploy and 0047 after it, as each requires. A fresh backup ran
  successfully right before the release. **Migration 0048 is not applied**
  (§3).
- **Intake.** CanadaWide's internet and mobility forms send to the CRM since
  2026-10-27; the 0002 mirror copies each lead into the old `public` tables
  so the old admin and the ID step keep working. Get Canada Sim's checkout
  writes every order to the CRM since about 2026-11-12 (`CRM_ORDERS` on),
  numbered `MS-<n>` from the site's counter; the 0041 mirror copies each
  submitted order into `public.orders` for the old Get Canada Sim admin,
  which the owner keeps until he retires it. Both websites send lead
  attribution since 2026-11-14.
- **Site keys are limited to lead types.** The four active keys carry:
  CanadaWide `internet`, `mobility`, `contact_message`; Get Canada Sim
  `partner_application`, `sim_order`, `contact_message`. `contact_message`
  was added by hand after the backfill so a contact form is not refused.
  An owner changes a key's lead types in Settings → Integrations ("Edit lead
  types").
- **CanadaWide's staff cutover: 2026-12-24.** Staff work CanadaWide leads only
  in the CRM; the old admin's lead and order pages are view-only (`CRM_LEADS`
  in Get Canada Sim). The three staff roles (Owner, Manager, Agent; migrations
  0072 and 0073) are live since the same day.
- **Histories.** All CanadaWide leads and Get Canada Sim's orders and partner
  applications from before the CRM, with notes, reminders as tasks, SIM
  numbers, change request history and document copies, are in the CRM
  ([RUNBOOKS/legacy-import.md](RUNBOOKS/legacy-import.md)).
- **Staff work** for both sites: the leads inbox (table or board, filters,
  private saved views, export to Excel), the lead page and side panel
  (timeline, notes, tasks, documents and their review, the ID check, the Mail
  tab, the change request card), Tasks, the Dashboard with the source report,
  Mail, Analytics, Automations, and Settings (General, Team, Integrations,
  Fields and layouts, Plans, Email, Jobs, AI usage, AI models).
- **Customer email** goes through Resend from each site's saved Settings →
  Email; a site without them sends no customer mail (`no_sender`). CanadaWide
  has saved settings. A customer's reply to a CRM mail lands on the lead
  since 2026-11-14.
- **Automations.** See the [builder and testing guide](RUNBOOKS/automation-builder.md). Every site's six built-in flows are seeded off. On
  2026-12-23 two automations were on in production, both on USA Wide
  (workspace `t-mobile`): the order received email and a new-order email to
  the team.
- **Ask AI** is on for both sites since 2026-11-04
  (`AI_ASSISTANT_WORKSPACE_IDS` and `AI_AUTOMATION_WORKSPACE_IDS` list both):
  reads, confirmed cards, automation drafts that staff save explicitly, and
  saved conversations. Attachments, High effort and the model menu wait for
  owner steps (§3).
- **The intake check** runs every 15 minutes since 2026-11-06 on the test
  site `intake-check`.
- **Backups** run every night. A document the snapshot holds as available
  but storage no longer has leaves the run green with a warning and one owner
  alert (`backup_objects_missing`).

- **Central admin (GCS-168 and GCS-173)**. Applied migrations 0060–0063 on GT Sales on 2026-12-21. One approved operator was provisioned and audited. Verified grant lookup, assigned sites and shared defaults in SQL. Signed-in browser verification remains outstanding. See the [database runbook](RUNBOOKS/database.md#0060-and-0061-central-admin-authorization).

- **Ask AI in Mail** may read customer emails, for suggested replies and
  summaries: Takib agreed on 2026-12-29. `AI_MAIL_TEXT_ENABLED=true` on
  Railway; ENV.md says what is sent, and removing it switches this off.

- **Tags on leads** (ARCHITECTURE 6.8a): live since 2026-12-29, migrations 0081
  and 0082 applied (0082 on 2026-12-30).

- **Campaigns are part of Automations** (2027-01-02, no migration): one list,
  tag and status filters (ARCHITECTURE 6.8a), no adding leads by hand.

## 3. Waiting for the owner

- **Lead tag list.** Migrations 0089 and 0090 were applied on 2 January 2027 ([runbook](RUNBOOKS/database.md#lead-tag-list-0089-and-0090)). Owners and managers make and delete tags under Settings → Tags.

- **Excel lead imports.** Migrations 0087 and 0088 were applied on 31 December 2026 ([runbook](RUNBOOKS/database.md#excel-lead-imports-0087-and-0088)). Owners can download the blank template from Leads. No import runs automatically.

- **Agent goals.** Migrations 0085 and 0086 were applied on 31 December 2026. Each owner selects conversion and reversal stages and commission defaults for their workspace. See the [database runbook](RUNBOOKS/database.md#agent-goals-0085-and-0086).

- **Daily work reports.** Migrations 0083 and 0084 were applied on 31 December 2026. See the [database runbook](RUNBOOKS/database.md#daily-work-reports-0083-and-0084).

- **Migration 0048**. Not applied: the tool asked for the owner's confirmation
  and got no answer. Nothing breaks without it; a rescued Get Canada Sim order
  whose name or email is completed later is still not copied to the old admin.
  On 2026-11-21 no existing order needed the backfill. _How:_
  [RUNBOOKS/database.md](RUNBOOKS/database.md#0048-not-applied-yet): paste in
  the SQL editor, with its tracker row (49 rows).
- **Migration 0049** (an index for the new-leads count). Not applied; it
  follows 0048 so the tracker stays in order. Nothing depends on it. _How:_
  [RUNBOOKS/database.md](RUNBOOKS/database.md#0049-not-applied-yet).
- **Migration 0050 and its runtime companion 0051**. Neither has been
  applied to the hosted database. Apply both after 0048 and 0049 before
  enabling confirmation links on Get Canada Sim.
  [RUNBOOKS/database.md](RUNBOOKS/database.md#0050-and-0051-not-applied-yet).
- **Careers: deploy, open the job, switch the website on**. Migrations 0052
  and 0053 were applied and the Cold Callers job pre-loaded as a draft on
  2026-12-09. Left: deploy the CRM, open the job under Hiring, check Settings
  → Email's sender, then set `CRM_CAREERS=on` on the GT Sales website and redeploy,
  then the staging checks and an erasure rehearsal. Follow the release
  checklist in [RUNBOOKS/careers.md](RUNBOOKS/careers.md#release-checklist-the-one-to-follow)
  (the one source; the review fixes add no migration),
  [RUNBOOKS/database.md](RUNBOOKS/database.md#0052-and-0053-applied-2026-12-09).
- **Staff invitations by email and /join**: live since 2026-12-13
  (migrations 0054 and 0055 applied with their tracker rows; Magic Link and
  Confirm signup templates carry `{{ .Token }}`; OTP expiry 3600 s, length 6).
  Left: invite a spare address and walk through `/join` once.
- **Site branding** (Settings → Branding): migrations 0057 and 0058 applied
  2026-12-17 (59 tracker rows). Left: each site's owner picks its colour and
  logo.
- **Hiring stages** "Called for interview" and "No show": migration 0059 applied
  2026-12-20 (60 tracker rows).
- **Does either site have a contact form?** `contact_message` is on all four
  active keys as a precaution. _How:_ Confirm; remove the type from a key that
  does not need it.
- **Get Canada Sim's Settings → Email**. Not confirmed as saved. Without it
  the site sends no customer mail (SIM numbers, tracking codes, decision
  mails). _How:_ Settings → Email on `getcanadasim`, a test of each template.
  Check:
  `select w.slug, s.from_address from app.workspaces w left join app.workspace_email_settings s on s.workspace_id = w.id;`
- **Get Canada Sim's `/track` through the CRM**. Whether `CRM_TRACKING` is on
  is not recorded, nor whether `TRACKING_HASH_SECRET` is set on Railway.
  _How:_ ENV.md, "Customer tracking". Turning only `CRM_TRACKING` off is
  always safe
  ([RUNBOOKS/legacy-import.md](RUNBOOKS/legacy-import.md#rollback)).
- **CanadaWide's ID step through the CRM**. Built and smoke-tested;
  `CRM_ID_STEP` is not set on CanadaWide, so the step still writes Supabase
  directly. _How:_ Vercel → CanadaWide → Environment Variables:
  `CRM_ID_STEP=on` for Production, redeploy. Then drop the last two anonymous
  policies (§5).
- **CanadaWide's email style**. Not recorded as set. _How:_ Settings → Email →
  Style "Website hero", brand colour `#0966ff`, accent `#c0ff72`.
- **`AI_ACTION_SIGNING_SECRET`**. Not confirmed as set. Until it is, the
  Gateway key signs AI cards and the startup log warns. _How:_ ENV.md,
  Railway.
- **Ask AI attachments, High effort, model menu**. Off until
  `AI_ATTACHMENT_KINDS`, `AI_HIGH_EFFORT_ENABLED` are set and an owner saves
  more than one model. _How:_
  [RUNBOOKS/ai-assistant.md](RUNBOOKS/ai-assistant.md) §12 to §14.
- **`OPERATIONAL_RETENTION_ENABLED`**. Off: old operational rows are not
  pruned. _How:_ The owner's call after a verified backup; ENV.md lists what
  it prunes.
- **Resend delivery events**. The Resend account has no delivery webhooks, so
  Delivered and Bounced never reach the CRM and mails stay "Sent". _How:_ A
  Resend webhook per site with its entry in `MACHINE_REGISTRY_JSON.webhooks`
  (ENV.md).
- **The Analytics page's Umami connection**. Not confirmed as configured.
  _How:_ `UMAMI_API_URL`, `UMAMI_API_KEY`, `UMAMI_WORKSPACE_WEBSITES`
  (ENV.md).
- **One-off scrub of customer mails sent before the fix**. Prepared; not
  confirmed as run. New ones are scrubbed when their job completes. _How:_
  Paste
  [manual/scrub-sent-customer-email-jobs.sql](RUNBOOKS/manual/scrub-sent-customer-email-jobs.sql)
  in the SQL editor.
- **Restore drill and the monitor's alert**. Neither is recorded as done.
  _How:_ [RUNBOOKS/restore.md](RUNBOOKS/restore.md), "Drill";
  [RUNBOOKS/backup.md](RUNBOOKS/backup.md) step 7.3.
- **The intake check's controlled failure**. Not done. _How:_
  [RUNBOOKS/intake-check.md](RUNBOOKS/intake-check.md), "The controlled
  failure". Record the result here.
- **Automations**. On for USA Wide only. _How:_ Turn a ready-made email on only after
  checking the website does not send the same email.
- **Team**. The other admins are not invited. _How:_ Settings → Team (after
  the 0055 step above): each gets an email with a link to `/join`, where they
  enter their email, a one-time code, their name and a password. An
  invitation older than 14 days no longer works; Resend keeps the same 14
  days, so invite again after that.
- **Accounts and secrets**. The Railway project is in a personal workspace;
  several secrets were generated during the build. _How:_ Move the project to
  a GT Sales workspace; rotate the `app_runtime` password, `CRON_SECRET` (32+
  characters), `EMAIL_CONTACT_HASH_SECRET` and the registry secrets; remove
  `EMAIL_SENDERS_JSON` (nothing reads it).
- **Supabase Auth settings**. To confirm. _How:_ "Confirm email" on;
  anonymous, phone and unverified-OAuth sign-ins off; leaked-password
  protection on.

Optional, for each website's developer: send `Idempotency-Key` on a
submission so a retry never makes a second order.

## 4. What comes next

**Engineering work**

- **Cross-site inbox, contact page, split and merge of contacts** (not
  started): one query per site the member belongs to, a page with one
  person's leads across sites, audited split/merge.
- **Cutover clean-up**, when the old admin is removed: a migration
  dropping the 0002 mirror and the 0005/0006 identity mirror functions, and
  removing the Internet and Mobility Leads pages from the Get Canada Sim
  admin. The same for the 0041 mirror when the old Get Canada Sim admin is
  retired.
- **Model `partner_application` and `contact_message`**; until then they take
  any payload as resumable drafts.
- **Documents**: staff upload and replace on the lead page.
- **The quality and testing plan**: [TESTING-PLAN.md](TESTING-PLAN.md).
- **Ask AI, deferred**: the writes that stay with a person
  (design/ai-actions.md), documents and knowledge retrieval, cross-site
  analysis, and publishing or switching a flow on from chat. The real-model
  evaluation of automation authoring ([evals](evals/automation-authoring.md))
  is not recorded as run.
- **Ask AI model comparison** ([evals/model-test](evals/model-test/README.md)):
  built and tried locally only; waits for the owner to create the two test
  users, run its seed, allow the Model test site and set up the `model-test`
  GitHub Environment before a first real run.
- **Not built**: Export on the board's own selection and exports over 5,000
  leads; attachments on a customer reply, an unread count and staff
  notification of a reply, branded reply domains; a `List-Unsubscribe`
  header; visitors per source beside
  the source report.

**Open follow-ups**

- **Free text still in URLs**: the inbox's property filter values, the
  delivery letter link and the Ask AI conversation title search (the leads
  search itself is fixed).
- **The age of the oldest pending mail is not in the health checks** (#111).
- **Flaky admin test**: `chat-screen.test.tsx`, "renames in place" (being
  looked at separately).
- **A pending change request is not voided when staff change the order's
  email.**
- **Latency.** A warm staff read was one round trip Singapore to Mumbai
  (~58 ms) per statement (both are in Singapore since 28 December 2026), plus Auth's `getUser` (~100 ms, cached 60 s) and the
  data transaction. Staff HTTP logs include elapsed milliseconds for rate limiting
  (`limitMs`), verification (`authMs`), the access snapshot (`accessMs`), pool
  checkout plus BEGIN (`poolAndBeginMs`), context setup (`contextMs`) and the
  transaction callback including SQL and mapping (`workMs`). Repeated phases
  accumulate, so concurrent work can overlap. Missing fields mean no completed
  measurement. Compare by route and status, without exporting raw logs.
  Levers, safest first: send BEGIN and the tenant context
  together; the session pooler with `prepare: true`; the access read and the
  data in one transaction. The query plans are not the problem.
- **Error tracking is unset** (`SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN`).
- **Turnstile is off by design** (`WEBSITE_BOT_CHECK=delegated`). If a site
  shows abuse, add Turnstile to its forms and switch the mode back.
- **Small, none blocking.** Properties: the restriction guard does not cover
  `custom_values`; `property.manage` cannot be granted per member; a built-in
  label override cannot be cleared from the UI. Plans: a plan property can be
  both `staffOnly` and `websiteVisible`. Email: a sender name with non-ASCII
  characters is quoted, not RFC 2047 encoded; a replayed draft create returns
  a fresh draft grant. Automations: a timer whose item keeps throwing is
  retried by every tick (no attempts column). Backups: a CLI smoke step in
  CI; a SIGINT handler in the restore CLI. Intake check: runs are only in
  the logs and each leaves one `lead.created` audit row on the test site.
  Ask AI: attachment objects are in no backup; an answer that named a
  customer in other words survives that customer's erasure until the member
  deletes the conversation. Umami: recheck the endpoint shapes after an
  upgrade (read at v3.4.1).

## 5. Open security items

- **CanadaWide's anonymous write paths.** Two policies remain until its ID
  step moves to the CRM: `public.mobility_id_uploads` "anon can insert
  mobility id uploads" and `storage.objects` "anon can upload mobility ids"
  (bucket `mobility-ids`). Until then CanadaWide's licence photos are only in
  that bucket, outside the CRM and outside the nightly backup.
- **Supabase Auth settings**, **`AI_ACTION_SIGNING_SECRET`**, **`CRON_SECRET`
  length** and **secret rotation**: §3.

## 6. How it is verified

- **Backend serves, scheduler runs**: `GET /api/v1/health` and `/api/v1/ready`
  200; no `scheduler_task_failed` in the deploy logs
- **Admin is reachable and wired**: `/login` 200 on `crm.gtsales.ca`
- **Code gates**: CI on every PR and on `main`
- **Tenant isolation**: `apps/backend/tests/isolation.spec.ts` and the RLS
  integration suites; every migration verified against the catalogue
- **Website intake**: One `intake_check` log line every 15 minutes with
  `status` `ok`; an owner alert on failure
- **Backups**: The nightly `backup_completed` line and the hourly monitor
  (alerts when the last copy is over 26 hours old)
