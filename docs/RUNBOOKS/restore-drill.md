# Restore drill (one command)

Proves that a GT backup can be brought back: it restores a real run from the
Backblaze archive into a throwaway copy on your own machine, checks it, prints
a summary with counts only, and deletes the copy. Nothing touches production,
Railway or any live bucket. It is the "Drill" of [restore.md](restore.md),
done for you; for a real incident, follow restore.md itself.

Run it every quarter, and after any change to the backup or restore code.

## What you need

- **Docker**, running. Linux, macOS, or Windows with WSL (run the command in
  the WSL terminal, with Docker Desktop's WSL integration on). About 3 GB free
  disk for the images and the restored copy.
- **This repository**, checked out at the commit you want to test.
- **The recovery private key**, from the password manager or the offline
  copy, saved as a file outside the repository only for the drill, for
  example `~/gt-sales-recovery-key.txt`.
- **The archive reader key** (`B2_ARCHIVE_READER_KEY_ID` and
  `B2_ARCHIVE_READER_APPLICATION_KEY`, the read-only key of
  `gt-sales-crm-archive`) and the bucket's endpoint
  (Backblaze → Buckets → `gt-sales-crm-archive` → Endpoint). The script asks
  for them; the two key values are not shown while you paste them.

No other tool is installed on the machine: the PostgreSQL 17 client, Node 22
and `age` run inside a container the script builds
([scripts/restore-drill/Dockerfile](../../scripts/restore-drill/Dockerfile)).

## Run it

```sh
RECOVERY_PRIVATE_KEY_PATH=~/gt-sales-recovery-key.txt scripts/restore-drill/drill.sh
```

It takes the newest finished run. To drill an older one, set
`RESTORE_RUN_ID=run-<id>` (the folder names in the archive). The first run
downloads the Docker images (about 2 GB); later runs reuse them.

What it does, in order:

1. Starts a private Docker network with a Supabase Postgres 17.6 container
   (the same image as production) and a local S3 store, both with random
   passwords made for this run. No email, webhook, ad or AI key exists
   anywhere in it, and the app is never started, so nothing can be sent.
2. Runs the real restore (`jobs/src/restore`): downloads the run, decrypts
   the manifest and every file, checks each against its SHA-256 and size,
   loads roles, schema, data and the migration history, puts every document
   and every swept Storage object back, and compares every table's row count
   with the manifest.
3. Checks the copy: every available document is fetched back and matched to
   its database row's SHA-256 and size; object counts per bucket; the
   `app_runtime` login sees no leads without a site (tenant isolation); both
   roles exist; migration counts; and each table's row count and newest
   `created_at`.
4. Saves the summary to `restore-drill-report-<time>.txt` in the current
   folder and deletes every container, volume and temporary file, also when a
   step fails or you press Ctrl-C. `DRILL_KEEP=1` keeps the copy running for
   a look and prints the command that deletes it.

Then delete the key file: `rm ~/gt-sales-recovery-key.txt`.

## Reading the summary

A good drill has `"verified": true`, `"restored": true`,
`"rowCountMismatches": 0`, the file check with `missing` and `mismatched` at
0, and `0` on the tenant isolation line. If a document is missing or does not
match, or that line is not `0`, the summary says `FAILED` under the check and
the command exits with an error after the remaining checks. The summary holds
counts, sizes, table names and times only, never a customer's data, so it can
be pasted into the issue or a chat. Compare its table counts with production for rows
created before the run's `capturedAt`; they match except for rows deleted on
production since.

`Wall time of the restore step` is the restore time to record against the
4-hour target. The age of the newest run (`capturedAt`) at the time of a
loss is the data lost.

If the restore itself fails, the summary's `failedStage` names the step; the
table in [restore.md](restore.md) "If it fails" says what it means.

## Not covered by the drill

- **Staff sign-in.** The GT backup skips `auth` data
  (`auth_data_skipped_by_operator`), so staff are invited again after a real
  restore. Rehearsing that needs a hosted Supabase project (GCS-139).
- **Bucket privacy.** Which buckets are public is a Supabase setting, not part
  of the backup: after a real restore, create `documents` and `mobility-ids`
  private and `blog-images` public (restore.md step 2).
- **Supabase settings, keys and passwords** (restore.md, "What a restore
  never brings back").

## Self-test without real data

The drill was first run against an archive made by the real backup code from
a synthetic database (seeded workspaces, three documents, objects in all
three buckets) with a throwaway `age` key: it passed, a wrong key stopped it
at `manifest_decrypt`, and nothing was left behind either time. To repeat
that, point `B2_ARCHIVE_*` at your own S3 store holding such an archive and
set `DRILL_ATTACH_NETWORK` to the Docker network it is on.

## Drill log

Record each real drill here: date, run id, restore time, counts, anything that
surprised.
