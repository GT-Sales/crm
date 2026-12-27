# Moving the database to Virginia

Owner decision of 27 December 2026: the database moves from Mumbai to
Virginia (`us-east-1`), and the backend on Railway moves with it from
Singapore to US East. Moving only one of them would make the CRM slower. This
replaces decision 5 in [PLAN.md](../PLAN.md) once the switch is made.

- Live today: `xykrphbgpwisqacpyeiv`, Mumbai.
- New: `lemugxqjscwguwoiblnp` (`gtsales-crm-virginia`).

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
