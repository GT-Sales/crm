# Database runbook

Project: Supabase `gtsales-crm-singapore` (`jituvmyewayfmbyuyhwx`). The CRM
owns the `app` schema. Get Canada Sim's and CanadaWide's old tables stay in
`public` until the owner retires the old admins; no migration alters them,
and only the two legacy mirrors (0002, 0041) insert rows into them.

## How migrations are applied and tracked

Migrations live in `packages/db/drizzle/` and are **never applied by a
deploy**. Two trackers must agree:

1. **Drizzle**: `drizzle.__drizzle_migrations` (`hash`, `created_at`). The
   migrator (`pnpm --filter @gt-sales/db db:migrate`, with
   `MIGRATION_DATABASE_URL`) applies every entry of
   `packages/db/drizzle/meta/_journal.json` whose `when` is newer than the
   last row, then records `sha256(file)` and `when`.
2. **Supabase**: `supabase_migrations.schema_migrations`, written only when a
   migration goes through the Supabase tool's `apply_migration` or the CLI.

On the hosted project migrations are applied by hand, because no database
password is at hand in a session:

1. Read the migration's notes below (deploy order, what to check first).
2. In the Supabase SQL editor, as `postgres`, in one transaction: the file's
   statements without the `--> statement-breakpoint` lines, then the Drizzle
   tracker row:

   ```sql
   insert into drizzle.__drizzle_migrations (hash, created_at)
   values ('<sha256 of the .sql file>', <journal "when">);
   ```

3. Verify against the schema (`pg_class`, `pg_policies`, `pg_proc`,
   `has_table_privilege`), never against the trackers.
4. Record the date in the table below and in [HANDOFF.md](../HANDOFF.md).

The Supabase tool holds any SQL that contains `REVOKE`, `ALTER`, `DELETE` or
`DROP` for a confirmation that never reaches the owner, so those statements
are pasted by the owner in the SQL editor. A statement the owner must paste
that is not simply a migration file goes into [`manual/`](manual/).

Most backend features that need a newer migration ask the catalogue whether
it is there (`*-schema.ts` probes, re-asked every 5 minutes), so the deploy
and the migration can usually go in either order; the exceptions are named in
the notes below.

## Migrations

48 tracker rows on 2026-11-21: 0000 to 0047 are applied (rows 1 to 38 were
checked against their files' hashes on 2026-11-19). **0048 is not applied**
([below](#0048-not-applied-yet)).

| Migration    | What it adds                                                                                                                                                    | Applied                 |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 0000, 0001   | The `app` schema and the `app_runtime` role; grants, FORCE RLS, the SECURITY DEFINER functions, the audit and restriction triggers                              | 2026-10-25              |
| 0002         | CanadaWide legacy mirror: trigger `leads_mirror_canadawide_legacy` (temporary, see below)                                                                       | 2026-10-26              |
| 0003         | `leads.stage`, `memberships.display_name`, board and task indexes                                                                                               | 2026-10-26              |
| 0004         | `app.staff_access_snapshot` (one call per staff request)                                                                                                        | 2026-10-27              |
| 0005, 0006   | `lead_identities` (licence photo or sealed SIN) and the CanadaWide identity mirror functions (temporary)                                                        | 2026-10-27              |
| 0007, 0008   | The read-only `backup_reader` login and a `<table>_backup_reader_read` policy on every RLS table ([backup.md](backup.md))                                       | 2026-10-29              |
| 0009, 0010   | Properties: `properties`, `property_layouts`, `saved_views`, `leads.custom_values`, the property identity guard                                                 | 2026-10-29              |
| 0011, 0012   | `plans`, `leads.order_details`, `properties.website_visible`; payment and commission moved out of the stages                                                    | 2026-10-30              |
| 0013, 0014   | `idempotency_keys`, `workspace_email_settings`, `email_templates`, `email_template_versions`, `automations`, `automation_runs`                                  | 2026-10-30              |
| 0015, 0016   | `site_counters` (order numbers)                                                                                                                                 | 2026-10-30              |
| 0017, 0018   | Customer tracking: `tracking_challenges`, `change_requests`, `files.held_for_change_request`                                                                    | 2026-10-31              |
| 0019, 0020   | Automation flows: `automation_versions`, `automation_step_runs`, `automation_waits`, `automation_timers`, site-made templates, `memberships.notification_email` | 2026-10-31              |
| 0021, 0022   | `ai_automation_proposals`                                                                                                                                       | 2026-11-04              |
| 0023         | `lead_activities.created_at` defaults to `clock_timestamp()`                                                                                                    | 2026-11-05              |
| 0024, 0025   | `ai_turns`; `app.automation_overdue_sites`                                                                                                                      | 2026-11-05              |
| 0026         | `automation_runs.chain`                                                                                                                                         | 2026-11-05              |
| 0027         | A plan's commission columns                                                                                                                                     | by 2026-11-19           |
| 0028         | Email style and accent colour on `workspace_email_settings`                                                                                                     | by 2026-11-19           |
| 0029         | Task status `in_progress`                                                                                                                                       | by 2026-11-19           |
| 0030         | `app.erase_restricted_lead_data` (erasure of a restricted lead's data)                                                                                          | by 2026-11-19           |
| 0031         | Staff invitations expire after 14 days                                                                                                                          | by 2026-11-19           |
| 0032, 0033   | Row security on and forced for `app.workspaces`                                                                                                                 | by 2026-11-19           |
| 0034 to 0036 | Ask AI's saved chat: `ai_conversations`, `ai_messages`, `ai_attachments`, `ai_turns.input_tokens`, `app.sweep_unsent_ai_attachments`                            | by 2026-11-19           |
| 0037         | Ask AI effort level on `ai_turns` and `ai_messages`                                                                                                             | by 2026-11-19           |
| 0038         | Plain tasks: `lead_tasks.lead_id` nullable                                                                                                                      | 2026-11-20              |
| 0039         | Erasure reaches saved chats; departed members' chats are deleted (`ai_messages.erased_at`, five functions)                                                      | 2026-11-20              |
| 0040         | `ai_model_settings` (a site's allowed Ask AI models)                                                                                                            | 2026-11-20              |
| 0041         | Get Canada Sim legacy mirror: trigger `leads_mirror_getcanadasim_legacy` (temporary, see below)                                                                 | 2026-11-20              |
| 0042         | Older restricted drafts lose their attribution extras too (`app.restricted_lead_erased_attribution_keys`, a wider `app.guard_restricted_lead`)                  | 2026-11-21              |
| 0043, 0044   | `service_credentials.lead_types` and its backfill: a site key is limited to the lead types it may send                                                          | 2026-11-21              |
| 0045         | `file_object_deletions`: every storage copy of a document is deleted and retried until storage confirms                                                         | 2026-11-21              |
| 0046         | `leads.submitted_at` (order tracking dates an order by its submission)                                                                                          | 2026-11-21, pre-deploy  |
| 0047         | One current file per lead and document type (`files_one_current_per_slot`)                                                                                      | 2026-11-21, post-deploy |
| 0048         | The Get Canada Sim mirror also copies a rescued order once its name and email are complete                                                                      | **Not applied**         |
| 0049         | `lead_activities_opened_idx`: which leads have been opened (the sidebar count and the New badge stay fast as the timeline grows)                                | **Not applied**         |
| 0050         | The `tracking_order_links` table and tenant and backup read policies                                                                                            | **Not applied**         |
| 0051         | Order-link runtime privileges, FORCE RLS and operational pruning                                                                                                | **Not applied**         |
| 0052         | Hiring: `job_postings`, `job_applications`, `job_application_notes`; files may belong to a job application                                                      | 2026-12-09              |
| 0053         | Hiring runtime privileges, FORCE RLS and tenant policies                                                                                                        | 2026-12-09              |
| 0054         | The application rejection email template key                                                                                                                    | 2026-12-13              |
| 0055         | `app.has_pending_staff_invitation`, `app.staff_has_account` (the /join check and the invitation email)                                                          | 2026-12-13              |
| 0056         | The `hiring` role (`app.role_name` value)                                                                                                                       | 2026-12-13              |
| 0057         | `workspace_branding` (a site's CRM accent colour and logo)                                                                                                      | 2026-12-17              |
| 0058         | Branding runtime privileges, FORCE RLS and `app.list_staff_workspace_branding()`                                                                                | **Not applied**         |
| 0059         | `job_applications_stage_check` allows `interview` and `no_show`                                                                                                 | 2026-12-20              |
| 0060, 0061   | Explicit central admin grants, authorization audits and restricted database routines                                                                            | 2026-12-21              |
| 0062, 0063   | Shared central report settings history and restricted defaults function                                                                                         | 2026-12-21              |
| 0064         | The CanadaWide mirror also copies the Rogers/Fido answer; needs Get Canada Sim migration 0047 first                                                             | 2026-12-22              |
| 0065         | SINs leave the old admin's table: the mirror skips them, and the backend seals then removes the plain ones                                                      | 2026-12-23              |
| 0066, 0067   | `staff_sign_ins` (each staff sign-in, once per Auth session), its record and read functions, and a backfill of the sign-ins Supabase Auth still knows           | 2026-12-24              |
| 0068, 0069   | `staff_photos` (one photo per staff member), its save and list functions, and `staff_profile()`, which the admin asks before it opens                           | 2026-12-24              |
| 0070, 0071   | `automation_connections` (the apps automations send leads to, keys sealed), its runtime privileges and FORCE RLS; the `send_data` step kind                     | 2026-12-24              |
| 0072         | `manager` added to `role_name`; before the backend that uses it                                                                                                 | 2026-12-24              |
| 0073         | members and invitations with the retired `hiring` role get `leads` (Agent); after that backend is live                                                          | 2026-12-24              |
| 0074, 0075   | `app_subscriptions` and `app_keys` (connected apps), their runtime privileges, FORCE RLS and `resolve_app_key`; before or after the backend that uses them      | 2026-12-25              |
| 0076         | Backlog and In review task statuses; apply before the UI and backend release                                                                                    | 2026-12-25              |
| 0077         | `plans.currency` may be CAD or USD; apply before the backend that uses it                                                                                       | 2026-12-26              |
| 0078, 0079   | `campaign_leads` and `campaign_settings`, the new triggers and steps, their runtime privileges and FORCE RLS; before the backend that uses them                 | 2026-12-26              |
| 0080         | `automations.paused_at`: a paused campaign; before the backend that uses it                                                                                     | 2026-12-28 (Singapore)  |
| 0081         | `leads.tags` and the `tag_added` start; BEFORE the backend that uses it                                                                                         | 2026-12-29 (Singapore)  |
| 0082         | a lead once per campaign instead of in one campaign; only AFTER that backend is live                                                                            | 2026-12-30 (Singapore)  |

"By 2026-11-19" means the migration was found applied when the whole
database was checked that day. What each migration contains is its SQL file
and the schema (`packages/db/src/schema.ts`); the history is in `git log`.

Every `prune_operational_rows` version, grant and policy is in the migration
files. On a rebuilt database, run the migrator and then the role settings
below.

### 0048, not applied yet

`0048_getcanadasim_mirror_when_eligible`: a rescued Get Canada Sim order
reaches the old admin once its contact is complete. 0041 skips a submitted
order with no name or email and only looks at a lead when its status changes,
so an order staff rescued without them and completed later never reaches
`public.orders`. 0048 replaces `app.mirror_getcanadasim_legacy_order()` (same
signature, SECURITY DEFINER, empty `search_path`) and recreates the trigger
as `after insert or update of status, full_name, email`; its BACKFILL copies,
once, every submitted order of the site that has a name and email and no
`public.orders` row. It reads the lead's own columns (never `app.contacts`),
inserts only, and leaves a row with that id or order number alone. No table,
grant or policy changes.

Until it is applied nothing breaks: a rescued SIM order whose name or email
is completed later is still not copied to the old admin. On 2026-11-21 no
existing order needed the backfill.

**To apply** (owner, SQL editor as `postgres`, one transaction, **after
0047**): the file's statements without the `--> statement-breakpoint` lines,
then the tracker row: hash
`25f16006a971ef9eaaa58ca97511608f80b5b2a129b1eab2f846358de00a4a58`,
`created_at` `1795294469261` (49 rows). Replacing the function and the
trigger holds a lock on `app.leads` for a moment (writes wait, reads go on).
Re-running it changes nothing. The deploy order does not matter: no backend
code depends on it.

Verify:

```sql
select pg_get_triggerdef(oid) from pg_trigger
 where tgname = 'leads_mirror_getcanadasim_legacy';
  -- … AFTER INSERT OR UPDATE OF status, full_name, email ON app.leads …
-- Submitted orders still not in the old admin, and why.
select l.id, l.external_ref,
       nullif(btrim(l.full_name), '') is null or nullif(btrim(l.email), '') is null as contact_missing
  from app.leads l join app.workspaces w on w.id = l.workspace_id
 where w.slug = 'getcanadasim' and l.lead_type = 'sim_order' and l.status = 'submitted'
   and l.customer_data_restricted_at is null
   and not exists (select 1 from public.orders o where o.id = l.id);
```

Rollback: re-run 0041's `create function app.mirror_getcanadasim_legacy_order`
as `create or replace`, then `drop trigger leads_mirror_getcanadasim_legacy on
app.leads;` and 0041's `create trigger`; delete the tracker row. Rows already
copied stay in `public.orders`.

### 0049, not applied yet

`0049_lead_activities_opened_index`: one partial index on
`app.lead_activities (workspace_id, lead_id)` for the `opened` system
entries. No query changed, so it goes in before or after the deploy; the
planner simply starts using it. `CREATE INDEX` holds a SHARE lock on the
timeline while it builds (writes wait, reads go on), well under a second at
today's size. Apply it **after 0048**, so the tracker rows stay in journal
order, with its tracker row: hash
`70b094dad2eea8c7659805780d7598e7f35616e0bfa7e58446e12d144f19076c`,
`created_at` `1795303383597` (50 rows).

### 0050 and 0051, not applied yet

Apply both after 0048 and 0049. Use the Supabase SQL editor as `postgres`.
In one transaction, paste the statements from
[`0050_tracking_order_links.sql`](../../packages/db/drizzle/0050_tracking_order_links.sql)
followed by
[`0051_tracking_order_links_runtime.sql`](../../packages/db/drizzle/0051_tracking_order_links_runtime.sql).
Remove the `--> statement-breakpoint` markers. Append these tracker rows
before committing the transaction (52 rows in total):

```sql
insert into drizzle.__drizzle_migrations (hash, created_at)
values
  ('c64617e84b528a23bce674eace4843b60e1646fb177c3b0988f8640623e19347', 1796678286963),
  ('b7b51cc9086741984ca5ab5891894a49912efa4bad7eca866671145af4988699', 1796678288499);
```

Verify FORCE RLS and the two policies on `app.tracking_order_links`.
Verify that `app_runtime` has SELECT, INSERT and UPDATE and that
`app.prune_operational_rows` removes links 30 days after expiry when
operational pruning is enabled. Enable the website switch only after the
CRM is deployed and the site key has tracking scope.

### 0057 and 0058 (applied 2026-12-17)

Applied on 2026-12-17 in one transaction with their tracker rows (59 rows);
FORCE RLS, both policies, the runtime grants (no DELETE) and the function's
EXECUTE (app_runtime only) were checked against the catalogue. How it was
done, for a rebuilt database:

Settings → Branding (a site's accent colour and logo in the CRM). They
depend only on 0056, so they can go in now, before or after the deploy. In
one transaction in the Supabase SQL editor as `postgres`, paste
[`0057_workspace_branding.sql`](../../packages/db/drizzle/0057_workspace_branding.sql)
followed by
[`0058_workspace_branding_runtime.sql`](../../packages/db/drizzle/0058_workspace_branding_runtime.sql),
remove the `--> statement-breakpoint` markers, and append these tracker rows
before committing (59 rows in total):

```sql
insert into drizzle.__drizzle_migrations (hash, created_at)
values
  ('ad54992704fe7e27195b41d7e1ca00f8ec768ed118ef69673774a0d85513de50', 1797501589213),
  ('eb8da87528e898f0b8a1f27a883ec5c5e06c9bdd93d4c28c3a1d9278d1486b4e', 1797501594216);
```

Verify FORCE RLS and the two policies on `app.workspace_branding`, that
`app_runtime` has SELECT, INSERT and UPDATE on it and EXECUTE on
`app.list_staff_workspace_branding()`, and that PUBLIC has no EXECUTE.
Until they are applied every site keeps the default blue with its
initials, and saving on Settings → Branding answers
`409 branding_not_ready` with a plain message; nothing else is affected.
The backend notices the function within five minutes of the apply, without
a restart.

### 0052 and 0053 (applied 2026-12-09)

Applied on 2026-12-09 in one transaction with their tracker rows (54 rows);
FORCE RLS, both policies and the runtime privileges were checked against the
catalogue, and the Cold Callers job was pre-loaded as a draft. How it was
done, for a rebuilt database:

The careers pages and Hiring ([careers.md](careers.md)). Apply both after
0050 and 0051, the same way: in one transaction in the Supabase SQL editor as
`postgres`, paste
[`0052_hiring.sql`](../../packages/db/drizzle/0052_hiring.sql) followed by
[`0053_hiring_runtime.sql`](../../packages/db/drizzle/0053_hiring_runtime.sql),
remove the `--> statement-breakpoint` markers, and append these tracker rows
before committing (54 rows in total):

```sql
insert into drizzle.__drizzle_migrations (hash, created_at)
values
  ('3de3cfe09ca284b03df3f138425c7dd114fe290817d6210d654cc79e722b5109', 1796826397740),
  ('e26494efaea4d4793cc5e0fa0e9aad124527c1e625a1120899fece223e2744a7', 1796826405588);
```

Verify FORCE RLS on the three new tables, and that `app_runtime` can read and
write them. Until they are applied, a deployed CRM answers the website's
careers calls with `503 hiring_unavailable` and Hiring shows the same error;
nothing else is affected. Then pre-load the Cold Callers job
([careers.md](careers.md#pre-load-the-cold-callers-job-get-canada-sim)).

## Operating notes for applied migrations

### Site keys and their lead types (0043, 0044)

A website key lists the lead types it may send; a create or a draft save of
another type answers `403 lead_type_not_permitted` and stores nothing. 0044
gave each existing key the lead types its site already held leads of; on
2026-11-21 `contact_message` was added to the four active keys so a contact
form is not refused (CanadaWide: `internet`, `mobility`, `contact_message`;
Get Canada Sim: `partner_application`, `sim_order`, `contact_message`).
Revoked keys were left as backfilled.

An owner changes an active key's lead types in Settings → Integrations
("Edit lead types"). To read every active key's list:

```sql
select w.slug, c.id, c.lead_types from app.service_credentials c
  join app.workspaces w on w.id = c.workspace_id where c.revoked_at is null order by w.slug;
```

A key with a null list is not limited.

### Document object deletions (0045)

Each storage object to delete is a row of `app.file_object_deletions`,
written in the transaction that orphans it (a finalize's staging copy, a
rejected or expired upload, every tombstone). The hourly `document_cleanup`
deletes due rows (100 at a time, at most 500 per site per run) and completes
a row only when storage confirms; a key a live file still uses is completed
`kept_referenced` and its object stays. A failed delete backs off from 5
minutes to a day and logs `document_object_delete_failed`; after five failed
tries the owner gets one `document_cleanup_stuck` alert. Older leftovers are
enqueued 200 per site per run until none is left. A deleted object comes
back only from a backup taken before its deletion.

```sql
-- The backlog, per site and state (counts only).
select workspace_id, outcome, count(*), max(attempts) from app.file_object_deletions
 group by 1, 2 order by 1, 2;
-- Stuck rows (the alert's), with their codes.
select workspace_id, last_error, count(*) from app.file_object_deletions
 where completed_at is null and attempts >= 5 group by 1, 2;
```

### Erasure of restricted leads (0030, 0039, 0042)

The daily `data_retention` task restricts abandoned drafts and erases their
data: files (tombstoned, objects deleted through 0045), identities, tasks,
note texts, the contact link, custom values, order details and the
attribution extras `utmTerm`, `utmContent` and `landingPath`; in the same
transaction every Ask AI turn that names the lead is emptied. Leads
restricted before a rule existed are finished by later runs, at most 1000
per site per run. All of it is irreversible.

```sql
-- Restricted leads that still hold an attribution extra: 0 once the clean-up has run.
select count(*) from app.leads
 where customer_data_restricted_at is not null
   and jsonb_exists_any(attribution, app.restricted_lead_erased_attribution_keys());
```

### One current document (0047)

A file is current when it is `available`, not superseded and not held for a
change request; the unique index `files_one_current_per_slot` allows one per
lead and document type. This select returns no rows:

```sql
select workspace_id, record_type, record_id, document_type, count(*)
  from app.files
 where status = 'available' and superseded_by_file_id is null and not held_for_change_request
 group by 1, 2, 3, 4 having count(*) > 1;
```

### Submission dates (0046)

`leads.submitted_at` is stamped when the website submits a lead or staff
rescue a checkout; tracking shows and orders by
`coalesce(submitted_at, created_at)`. A lead an older backend submitted
between the migration and the deploy of 2026-11-21 has no stamp. This count
should be 0; if it is not, run the `UPDATE` of
`packages/db/drizzle/0046_lead_submitted_at.sql` once more (it is
idempotent):

```sql
select count(*) from app.leads where status = 'submitted' and submitted_at is null;
```

### The legacy mirrors (0002, 0005, 0006, 0041; temporary)

**CanadaWide (0002).** An AFTER INSERT trigger on `app.leads` copies every new
`internet` or `mobility` lead of the `canadawide` site into
`public.internet_leads` or `public.mobility_leads` under the same id, in the
same transaction, so the old admin and the mobility ID step keep working. It
is insert-only and idempotent and a no-op where the legacy tables do not
exist. 0064 adds the Rogers/Fido answer; its column in `public.internet_leads`
(Get Canada Sim migration 0047) must exist before 0064 is applied. The identity functions of 0005 and 0006
(`app.mirror_canadawide_legacy_identity`,
`app.canadawide_legacy_identity_applies`) write a mobility lead's identity to
`public.mobility_id_uploads`; since 0065 only licence photos, never a SIN. 0065
also adds `app.canadawide_legacy_sins()` and
`app.remove_canadawide_legacy_sin(uuid)`, with which the daily `data_retention`
task seals each plain SIN still there, opens the sealed copy, and only then
deletes the plain row (`leads/legacy-sins.ts`; logged as `legacy_sins_cleared`,
counts only). Apply 0065 before or after the backend deploy; the clearing starts
once both are there. Drop the trigger, its function and all four
identity functions in a new migration at CanadaWide's staff cutover.

**Get Canada Sim (0041).** An AFTER INSERT OR UPDATE OF status trigger copies
each `sim_order` lead of the `getcanadasim` site into `public.orders` at the
moment it is submitted, under the same id and `MS-<n>` number
([legacy-import.md](legacy-import.md#after-the-switch-the-mirror) has the
mapping). Drafts are never copied. It never fails the CRM's write: a
legacy-side error skips the copy and logs
`getcanadasim legacy mirror: lead <id> not copied (…)` at LOG level
(Supabase → Logs → Postgres), with the SQLSTATE only.

- **Nothing is synced after the copy**, in either direction. A customer's
  erasure in the CRM must be repeated by hand in the old admin.
- **Old-side numbering.** The mirror writes `order_no` itself and never moves
  `public.orders`' own sequence. Before anything inserts through that
  sequence again (the old checkout, if `CRM_ORDERS` were turned off), move it
  past the CRM's counter ([legacy-import.md](legacy-import.md#rollback)).
- **Never run the Get Canada Sim import again**: the mirrored orders are in
  `public.orders`.
- Retire it, in a new migration that drops the trigger and both functions
  (`app.mirror_getcanadasim_legacy_order()`,
  `app.copy_getcanadasim_legacy_order(app.leads)`), when the owner retires the
  old Get Canada Sim admin.

```sql
-- Every submitted Get Canada Sim order has its public.orders row. Expect no rows
-- (until 0048 is applied, an order rescued without a name or email may be listed).
select l.id, l.external_ref, l.stage, l.created_at
  from app.leads l join app.workspaces w on w.id = l.workspace_id
 where w.slug = 'getcanadasim' and l.lead_type = 'sim_order' and l.status = 'submitted'
   and l.customer_data_restricted_at is null
   and not exists (select 1 from public.orders o where o.id = l.id)
 order by l.created_at;
-- The copies agree on the number: expect no rows.
select l.id, l.external_ref, o.order_no
  from app.leads l join public.orders o on o.id = l.id
 where l.external_ref is distinct from 'MS-' || o.order_no;
```

## Runtime role settings

`app_runtime` carries `idle_in_transaction_session_timeout = 30s`, set by hand
(not a migration; re-apply it on any rebuilt database):

```sql
alter role app_runtime set idle_in_transaction_session_timeout = '30s';
select rolname, rolconfig from pg_roles where rolname = 'app_runtime';
```

Without it a network blip between Railway and the pooler can leave every
pooled connection `idle in transaction`, and staff sign-in then fails with
"Invalid email or password" until the sessions are ended. With it Postgres
ends such a session after 30 s and the pool replaces it
(`RUNTIME_CONNECTION_TIMEOUTS` in `packages/db/src/index.ts` is the backend's
side). If sign-in hangs, check first:

```sql
select pid, now() - state_change as idle_for, left(query, 80)
from pg_stat_activity where usename = 'app_runtime' and state = 'idle in transaction';
```

A second cause, found 2026-12-23: postgres.js sent the next statement before the
previous one was answered, and Supavisor's transaction mode loses that reply
([supavisor#1172](https://github.com/supabase/supavisor/issues/1172)). A burst
of staff requests on a cold pool then left `begin`s open and failed after 31 s;
Postgres logged `25P03`, and `25001` when the next client got such a connection.
`NO_PIPELINING` in `packages/db/src/index.ts` prevents it and depends on
`patches/postgres@3.4.9.patch`. When upgrading postgres.js, keep
`no-pipelining.integration.test.ts` green; it checks this on the wire.

## Set or rotate the runtime password

```sql
alter role app_runtime password '<generate with: openssl rand -base64 36>';
```

Then update `DATABASE_URL` on the Railway service and redeploy. Rotation
signs nothing out (staff sessions are Supabase Auth); in-flight requests on the
old pool fail once and retry. The `backup_reader` password is set the same
way and lives only in the backup job's secrets ([backup.md](backup.md)).

## Add a site

```sql
insert into app.workspaces (slug, name, domain) values ('<slug>', '<Name>', '<host>');
insert into app.roles (workspace_id, name)
  select id, r from app.workspaces, unnest(enum_range(null::app.role_name)) as r where slug = '<slug>';
insert into app.permissions (workspace_id, name)
  select id, p from app.workspaces, unnest(enum_range(null::app.permission_name)) as p where slug = '<slug>';
```

Then run [website-plan-fields.sql](../../packages/db/sql/website-plan-fields.sql)
with the same slug: it gives the site's plans the "Website" fields every website
reads ([website-plans.md](website-plans.md)).

Then invite the first owner from the admin (or insert a pending membership
with the `owner` role) and create the site's key under Settings →
Integrations, with the lead types the website sends.

Add the site's id to the scheduler entry's `workspaceIds` in
`MACHINE_REGISTRY_JSON`, or to `SCHEDULER_EXTRA_WORKSPACE_IDS` (docs/ENV.md),
and redeploy the backend. Without it the
site's automation waits and time triggers never run; the scheduler logs
`automation_site_unscheduled` and alerts the owner once its work is two ticks
overdue, and its flows show "running late".

## Local database

```sh
createdb crm_test
MIGRATION_DATABASE_URL=postgres://postgres@localhost:5432/crm_test MIGRATION_DATABASE_SSL_MODE=disable \
  pnpm --filter @gt-sales/db db:migrate
DB_SEED_ALLOW_SYNTHETIC=1 MIGRATION_DATABASE_URL=postgres://postgres@localhost:5432/crm_test MIGRATION_DATABASE_SSL_MODE=disable \
  pnpm --filter @gt-sales/db db:seed
```

Integration suites need `TEST_MIGRATION_DATABASE_URL` (same URL) and
`DB_TEST_ALLOW_DESTRUCTIVE=1`; they set `app_runtime`'s password to a fixed
CI value on that database, which is why the name must end in `_test`.

## 0072 and 0073 three staff roles

Both applied on 2026-12-24, in this order. 0072 only adds the enum value `manager`; the running backend ignores it. Apply it, on its own, before deploying the backend that offers Manager: until then inviting a manager fails.

0073 gives every member and invitation with the `hiring` role the `leads` role (shown as Agent) and takes `hiring` away. Apply it after that backend is live: the older one does not let `leads` open Hiring. Safe to run twice. Check that no one holds a retired role:

```sql
select w.slug, r.name, count(*)
from app.membership_roles mr
join app.roles r on r.id = mr.role_id and r.workspace_id = mr.workspace_id
join app.workspaces w on w.id = mr.workspace_id
group by 1, 2 order by 1, 2;
```

To undo: revert the backend, then give those members `hiring` again under Settings → Team.

## 0068 and 0069 staff photos

Applied to production on 2026-12-24.

Apply both files in order, in one transaction, as the migration owner. Additive: the running backend does not use them, and a newer backend without them sends no `profile`, so the admin asks nobody for a name or photo (`staff/profile-store.ts` asks the catalogue, again every five minutes while absent). Once applied, everyone without a name or photo is asked for it the next time they open the admin. Verify FORCE RLS, `backup_reader` SELECT, no `app_runtime` table privileges, and execute only on `app.set_staff_photo(text, uuid)`, `app.list_staff_photos()` and `app.staff_profile()`.

## 0066 and 0067 staff sign-ins

Applied to production on 2026-12-24, with 35 sign-ins copied from Supabase Auth (the oldest from 2026-12-13).

Apply both files in order, in one transaction, as the migration owner. Additive: the running backend does not use them, and a newer backend without them records nothing and shows no logins (`staff/sign-ins.ts` asks the catalogue, again every five minutes while absent). 0067 ends with a one-time backfill from `auth.sessions`; Supabase Auth drops a session at sign-out, so older history is partial. Verify FORCE RLS, `backup_reader` SELECT, no `app_runtime` table privileges, and execute only on `app.record_staff_sign_in(uuid)` and `app.central_staff_sign_ins(uuid, bigint, uuid, integer)`.

## 0060 and 0061 central admin authorization

Applied 0060–0063 to GT Sales on 2026-12-21 in Supabase migration `central_admin_0060_through_0063`. Verified all four Drizzle hashes and journal timestamps, forced RLS, routine privileges and backup reader access.

Apply both files in order using the same migration owner. Confirm the usual migration prerequisites and tracker entries first. Both changes are additive. An older backend can run with both migrations installed. A newer backend with the migrations absent fails closed on the central session endpoint and continues to serve existing site routes. An empty grant table denies all central access.

After migration, verify that both tables force RLS and that `app_runtime` has no table access. It should have execute only on `app.central_admin_grant_status()` and `app.record_central_admin_decision(uuid,text,text,uuid)` within this feature. `backup_reader` should have read access to both tables and no grant-management access. In a disposable deployment, verify the session endpoint returns 403 before provisioning, 200 after provisioning and 403 again immediately after revocation with the same bearer token. Confirm the corresponding audit events through the migration-owner connection.

Only the migration owner runs the following procedure after release and operator approval. Verify the subject's Supabase UUID in the intended deployment through the Auth dashboard. Verify the provisioner's own UUID and use a dedicated change request UUID for each operation. Use `true` to provision or `false` to revoke. The function atomically records a grant change and returns `true`. It returns `false` for a repeat operation with no state change.

```sql
select app.set_central_admin_grant(
  '<subject Supabase UUID>'::uuid,
  '<provisioner Supabase UUID>'::uuid,
  '<change request UUID>'::uuid,
  true
);
```

To disable access, revoke each active grant using the same procedure with `false`. Verify denial using the same session and correlate its `x-request-id` with the audit event. Roll back the backend version if needed and leave both tables and their history in place. Reapply the approved authorization configuration explicitly on any subsequent rollout.

## 0062 and 0063 shared report defaults

Apply the generated table migration and its runtime companion together, in order, after 0060 and 0061. Confirm the tracker entries and table owner. Verify FORCE RLS, backup reader SELECT and no direct app_runtime table privileges. The sole runtime interface is app.central_report_defaults(uuid, integer, integer, text). A missing function causes the settings endpoint to fail closed. Keep the previous admin deployed until the API and both migrations are ready.

With an explicitly authorized staging operator, verify the initial 30-day window and all statuses on an empty table. Save 7 days and Submitted, confirm another central operator sees the new revision, and verify that a write using the old revision returns 409. Restore the previous values by saving a fresh revision. Check the actor and request UUID in app.central_report_settings against the central audit. For rollback, restore the previous admin and backend in order and keep the table, its revisions and the access controls intact. No site-level setting needs restoration.

### Daily work reports (0083 and 0084)

Applied to the hosted project on 31 December 2026.

Apply the generated schema migration and runtime grants together through the usual migration process. These changes add the work sessions and private draft tables, plus reporting indexes on the lead timeline and audit history. Schedule the migration with capacity for those index builds.

Verify both tables force RLS. Confirm an agent can write their own draft, an owner can read team session summaries without reading active drafts, and a submitted report cannot be updated by the runtime role. An older backend can run with the migrations applied. A newer backend returns a temporary unavailable response for daily-report endpoints while the schema or grants are absent.

### Agent goals (0085 and 0086)

Applied to the hosted project on 31 December 2026.

Apply 0085 and 0086 in order after the Daily Reports migrations, before releasing the backend and then the admin. Confirm all four agent tables force row-level security, the backup role can read them and the lead conversion trigger exists. On a test workspace, configure one qualifying stage and one reversal stage, then check a lead conversion, reversal and restoration. Check that the manager can assign a goal without financial access and that marking a closed goal paid requires the owner and the current amount.

Before rollout, have owners choose the qualifying and reversal stages and CAD terms. No existing leads are backfilled. Monitor lead write failures and performance endpoint errors after rollout. Application rollback can retain these tables. The trigger remains active until rules are cleared. Clearing rules stops future changes to conversion counts and preserves recorded payments.

### Excel lead imports (0087 and 0088)

Applied on 31 December 2026. On a rebuilt database: after 0086, apply 0087 and
0088 in order before deploying backend and admin.
0088 also replaces `app.mirror_canadawide_legacy_lead()` so that imported
leads are not copied to the old admin's `public.internet_leads`, whose required
date of birth, city and plan an import does not have. They show in the CRM
only.
Allow for index creation on app.leads, which can block writes. Verify forced
row-level security on app.lead_import_batches and app.lead_import_rows,
backup_reader access and availability of app.lead_import_phone_key(text).
Use a disposable workspace and fictional records to check a preview with a
repeated phone and an invalid row. Confirm only the unique lead is created,
then preview it again and check the existing duplicate count.

If processing stops, open Import history and resume the pending batch. Each
completed chunk is committed independently. Retrying the same batch skips
committed work. Check pending batches before rollback since pending rows
contain contact information. Keep the tables intact during an app rollback.

### Lead tag list (0089 and 0090)

Applied on 2 January 2027, before the release. On a rebuilt database: apply
0089 and then 0090, as the migration owner, before deploying backend and admin:
the backend reads `app.lead_tags`. Both are additive, so an older backend keeps
working. 0090 first copies the tags
already on leads into the list, then forces row-level security and grants
`app_runtime` select, insert and delete. Verify forced row-level security,
backup_reader SELECT, and that the row count matches the distinct tags on leads.
