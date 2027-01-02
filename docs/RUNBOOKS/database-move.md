# Moving the database to Singapore

Owner decision of 27 December 2026: the database moves from Mumbai to
Singapore (`ap-southeast-1`), beside the backend on Railway, which stays where
it is. Most staff work from Bangladesh. This replaces decision 5 in
[PLAN.md](../PLAN.md) once the switch is made. Virginia was chosen first the
same day and dropped before anything was copied; the owner deleted its empty
project.

**Done on 28 December 2026.** The CRM was paused from 17:00:32 to 17:15:32 UTC.

- Live: `jituvmyewayfmbyuyhwx` (`gtsales-crm-singapore`).
- Old: `xykrphbgpwisqacpyeiv`, Mumbai: deleted by 2 January 2027, so the way
  back below no longer exists.
- The **Database move** workflow and its code (`jobs/src/move`) were removed on
  2 January 2027. For a next move, restore them from git history (last present
  in commit `db03c44`) and set `TARGET_DATABASE_PASSWORD` again.
- Keep `TARGET_STORAGE_*` and `SOURCE_DATABASE_URL`: the nightly backup signs
  in with them.

The rest of this page is the record of that move.

## The test copy

GitHub → Actions → **Database move** → Run workflow. It uses the environment
`backup-gt-sales` and three secrets that exist only for the move:
`TARGET_DATABASE_PASSWORD`, `TARGET_STORAGE_ACCESS_KEY_ID` and
`TARGET_STORAGE_SECRET_ACCESS_KEY`. It reads the live project with the
backup's login, copies `app`, `public`, `drizzle` and the migration history,
compares every table's row count, then copies every file with its content type
and compares size and checksum. A second run keeps the copied database and
sends only missing or changed files.

Set up by hand on the new project before the first run: `pg_net`, the schema
`lead_notifications` (table and `enqueue_email`, which the lead tables'
triggers need) and the three buckets with their limits.

**Result, 27 December 2026** (runs 52094551163 and 52095773235): 83 tables and
32,177 rows with equal counts, 719 files with equal size and checksum. Tables,
row security, policies, triggers, indexes and grants match the live project.

Two things to repeat on every fresh copy:

1. **Bucket type lists.** 443 old files are stored as
   `application/octet-stream`, which the lists refuse (HTTP 415). Before the
   copy, set `allowed_mime_types = null` on `documents` and `mobility-ids` in
   the new project. Put the live lists back afterwards.
2. **Grants on `public`.** Supabase's default privileges give a restored
   `public` schema more rights than the live one. This also applies to any
   restore from a backup ([restore.md](restore.md)). Run it, then compare the
   grants with the live project:

```sql
revoke all on table public.canadawide_fallback_config,
  public.canadawide_railway_fallback_key from anon, authenticated;
revoke all on table public.mobility_leads_status from anon, authenticated;
revoke all on table public.mobility_id_uploads from anon;
revoke execute on all functions in schema public from authenticated;
revoke execute on function
  public.add_invoice_item_and_recalculate(uuid,uuid,text,text,numeric),
  public.check_rate_limit(text,integer),
  public.delete_invoice_item_and_recalculate(uuid),
  public.increment_rate_limit(text,integer,integer),
  public.recalculate_invoice_totals_locked(uuid) from anon;
```

## Not in the test copy

- Staff logins (`auth`): the backup's login cannot read them.
- The rows of `lead_notifications.email_outbox`, the function
  `dispatch_email`, its Vault secret and the three `pg_cron` jobs. Leave the
  jobs out until the switch, or customers' leads are emailed twice.
- The passwords of `app_runtime` and `backup_reader`, the Auth settings
  (Google, SMTP, URLs).
- The edge function `cleanup-orphan-docs`: a one-off that deletes two fixed
  files. Leave it behind.
- `SENSITIVE_FIELDS_KEY` and `EMAIL_CONTACT_HASH_SECRET` are backend settings:
  they must stay exactly as they are.

## The live switch, as it went

The plan below is kept for a next move. What differed on the day:

- **Do not stop the Railway service** (step 3). Its address then answers 404,
  which the websites read as a refusal, so they would lose leads. The CRM was
  paused with `alter role app_runtime set default_transaction_read_only = on`
  in Mumbai and by ending its connections. The copy carries that setting:
  reset it on the new project.
- **The roles already exist** on a second copy, and the job creates them.
  Rename them first, move the password hashes to the new roles afterwards,
  then drop the old ones (`grant … to postgres with inherit true, set true`
  first).
- **Railway skipped the release**, because an unrelated check on the same
  commit had failed (the hourly backup monitor). Deploy that commit by hand.
- The first backup of the new project succeeded at 17:31 UTC (run 52347851350).
- 33,640 rows and 731 files matched. `late-rows` had nothing to add.
- CanadaWide's outage path refused one lead (42501): the receipt function did
  not know the Railway site's key. The customer sent it again and it was saved.
  Fixed in [canadawide-receipt-fallback.sql](manual/canadawide-receipt-fallback.sql),
  applied to Singapore on 28 December 2026.

### 1. Before the day, no effect on the live CRM

The owner enters every secret; nobody else types, reads or is sent one.

| Setting on the new project                                                                                                                               | Who                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| Google: add `https://jituvmyewayfmbyuyhwx.supabase.co/auth/v1/callback` to the OAuth client, keep the old address; client ID and secret in Auth → Google | Owner                   |
| Auth SMTP as in [HANDOFF.md](../HANDOFF.md) §1, with a new Resend key                                                                                    | Owner                   |
| Site URL, redirect URLs, sign-ups, confirmation and TOTP as in HANDOFF §1                                                                                | Session, owner watching |
| `app_runtime` password, then `NEXT_DATABASE_URL` on Railway `crm` (transaction pooler, port 6543; confirm the cluster in the dashboard)                  | Owner                   |
| Storage S3 key for the backend: `NEXT_R2_ACCESS_KEY_ID`, `NEXT_R2_SECRET_ACCESS_KEY` on Railway `crm`                                                    | Owner                   |
| Vault secret `n8n_email_lead_webhook_token_v1`                                                                                                           | Owner                   |
| `alter role app_runtime set idle_in_transaction_session_timeout = '30s'` ([database.md](database.md))                                                    | Session                 |
| `dispatch_email`                                                                                                                                         | Session                 |

**State, 28 December 2026:** the owner's rows are entered. Sign-up,
confirmation, TOTP, rate limit and URL settings, the code length (6) and the
Confirm sign up, Magic link and Reset password templates equal the live
project. A Google sign-in kept the owner's user id, and a recovery email was
delivered. Not tested: opening the CRM itself on the new project. The Vault secret's
fingerprint and `dispatch_email` equal the live ones; no `pg_cron` job exists
on the new project yet. Get Canada Sim runs without a database key since then
(`SITE_DATABASE=off`), so it needs no secret key here.

The `NEXT_*` names are unused by the code, so adding them changes nothing. At
the switch the real variables are set to refer to them (`${{NEXT_DATABASE_URL}}`)
without anyone reading a value.

**Staff logins.** `backup_reader` cannot read `auth`, so passwords are not
copied. Six of the seven logins have a membership, and for all six
`app.memberships.notification_email` equals the login's address. So the
accounts can be created on the new project from the copied memberships, with
the **same user ids** (memberships and central grants refer to them) and a
confirmed address. Supabase then links Google by address on the first sign-in.
One person signs in with a password only and must use "Forgot password". The
seventh login has no membership and is left out. **The six accounts were created
on 28 December 2026** (ids and addresses match the live ones). Staff added
before the switch need the same. Test one account first:
the same id after a Google sign-in, and the right site opens.

**Backups.** Done on 28 December 2026: the step `backup-login` gave
`backup_reader` on the new project the password already in
`SOURCE_DATABASE_URL`, so the owner has nothing to enter. The pull request that
points `backup.yml` at the new project uses that login and the
`TARGET_STORAGE_*` key. Merge it at the switch, right after step 6, not before:
until then the live data is in Mumbai. A fresh copy keeps the login, because it
does not remove roles; if a backup cannot sign in, run the step again.

### 2. The switch

Pick a quiet hour for the websites. Staff cannot use the CRM during it.
The quietest staff hour is 5 PM in Dhaka, and 6 PM is busy again. The owner must
be at a computer: Supabase asks them to confirm destructive SQL within a minute.

1. Take a manual backup and wait for its success. Get the owner's yes.
2. Note the Mumbai job commands, then unschedule `cw-intake-fallback-sync`
   there, so a lead saved during the pause is not imported into the old CRM.
3. Stop the Railway `crm` service. Get Canada Sim and USA Wide now keep orders
   on their own server and resend them; CanadaWide saves its leads in Mumbai's
   `public` tables. Get Canada Sim no longer writes to the database.
4. Empty `app`, `public`, `drizzle` and `supabase_migrations` on the **new**
   project only (check the ref twice) and recreate what the test copy needed.
   Lift the bucket lists, run **Database move**, then restore the lists and
   the grants. Row counts and files must show no difference.
5. Point everything at the new project:
   - Railway `crm`: `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`,
     `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT`, `R2_REGION`.
   - Admin: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` in the
     `admin-build` job of `.github/workflows/ci.yml` (Coolify `crm-admin` until
     30 December 2026); merge.
   - Coolify `getcanadasim-web`: `NEXT_PUBLIC_SUPABASE_URL` (its blog
     pictures follow it) and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`; rebuild.
   - Railway CanadaWide site: `SUPABASE_URL`, `SUPABASE_ANON_KEY`.
     `SENSITIVE_FIELDS_KEY` and `EMAIL_CONTACT_HASH_SECRET` stay as they are.
6. With CanadaWide already on the new project, run **Database move** with the
   step `late-rows`. It adds the leads, ID steps and receipts Mumbai received
   after the copy, and their files, without queueing the alert emails Mumbai
   sends for them. The run needs the bucket lists lifted if it reports a 415.
   Then start `crm`, install `pg_cron`, schedule the three jobs on the new
   project and unschedule the last two in Mumbai once its email queue is empty.
7. Check: health, staff sign-in with Google, the lead lists of all four sites,
   opening a file, a sealed SIN, a test lead per website, the kept orders
   arriving, an email reply, and a manual backup of the new project.

### 3. The way back

- **Before step 6:** start `crm` with the old values. Nothing was written to
  the new project, so nothing is lost. Reschedule the fallback job.
- **After step 6:** new leads exist only in Singapore. Going back means
  carrying them to Mumbai first, so decide on the checks of step 7 at once.
  Mumbai also lacks every migration from 0080 on: apply those there first.
- Keep the Mumbai project, unused, for at least two weeks. Both projects are
  billed until the owner deletes it.

### 4. Afterwards

The workflow was removed on 2 January 2027. Left for the owner: delete
`TARGET_DATABASE_PASSWORD` from the GitHub environment `backup-gt-sales`, and
the key rotation.
