# Moving the database to Singapore

Owner decision of 27 December 2026: the database moves from Mumbai to
Singapore (`ap-southeast-1`), beside the backend on Railway, which stays where
it is. Most staff work from Bangladesh. This replaces decision 5 in
[PLAN.md](../PLAN.md) once the switch is made. Virginia was chosen first the
same day and dropped before anything was copied; its empty project
`lemugxqjscwguwoiblnp` (`gtsales-crm-virginia`) is to be deleted by the owner.

- Live today: `xykrphbgpwisqacpyeiv`, Mumbai.
- New: `jituvmyewayfmbyuyhwx` (`gtsales-crm-singapore`).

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

## Not in the test copy

- Staff logins (`auth`): the backup's login cannot read them.
- The rows of `lead_notifications.email_outbox`, the function
  `dispatch_email`, its Vault secret and the three `pg_cron` jobs. Leave the
  jobs out until the switch, or customers' leads are emailed twice.
- The passwords of `app_runtime` and `backup_reader`, the Auth settings
  (Google, SMTP, URLs) and the edge function `cleanup-orphan-docs`.
- `SENSITIVE_FIELDS_KEY` and `EMAIL_CONTACT_HASH_SECRET` are backend settings:
  they must stay exactly as they are.

## Before the switch

The test copy is a snapshot and goes stale. The switch needs its own approval,
a pause in writes and a fresh copy into an emptied target. Get Canada Sim and
USA Wide keep orders on their own server during a pause; CanadaWide's fallback
is in this same database, so its leads need separate cover first.
