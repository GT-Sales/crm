#!/usr/bin/env bash
# The GT restore drill in one command (docs/RUNBOOKS/restore-drill.md).
#
# Restores a backup run from the Backblaze archive into a throwaway copy on
# this machine (a Supabase Postgres 17 container and a local S3 store, on a
# private Docker network with no email, webhook or ad keys anywhere), checks
# it, prints a summary with counts only, and then deletes every container,
# volume and temporary file it made, also when it fails or is interrupted.
#
# Needs: Docker (Linux, macOS, or Windows with WSL), and this repository
# checked out. Nothing else is installed on the machine.
#
#   RECOVERY_PRIVATE_KEY_PATH=~/gt-sales-recovery-key.txt scripts/restore-drill/drill.sh
#
# It asks for the archive's reader key without showing it. Optional:
# RESTORE_RUN_ID (default: the newest finished run), B2_ARCHIVE_ENDPOINT,
# B2_ARCHIVE_REGION, B2_ARCHIVE_BUCKET, B2_ARCHIVE_READER_KEY_ID,
# B2_ARCHIVE_READER_APPLICATION_KEY, DRILL_KEEP=1 (keep the restored copy
# running for a look; delete it with the command it prints).
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../.." && pwd)"
SUPABASE_POSTGRES_IMAGE="${SUPABASE_POSTGRES_IMAGE:-supabase/postgres:17.6.1.141}"
S3_IMAGE="${DRILL_S3_IMAGE:-chrislusf/seaweedfs:4.58}"
BUCKETS=(documents mobility-ids blog-images)

say() { printf '\n== %s\n' "$*" >&2; }
die() { printf 'restore drill: %s\n' "$*" >&2; exit 1; }
random_hex() { head -c "$1" /dev/urandom | od -An -tx1 | tr -d ' \n'; }

command -v docker >/dev/null || die 'Docker is not installed or not on PATH.'
docker info >/dev/null 2>&1 || die 'Docker is not running.'

# --- Inputs ------------------------------------------------------------------
key_path="${RECOVERY_PRIVATE_KEY_PATH:-}"
[ -n "$key_path" ] || die 'Set RECOVERY_PRIVATE_KEY_PATH to the recovery private key file.'
key_path="${key_path/#\~/$HOME}"
[ -f "$key_path" ] && [ -r "$key_path" ] || die "RECOVERY_PRIVATE_KEY_PATH is not a readable file."
key_path="$(cd "$(dirname "$key_path")" && pwd)/$(basename "$key_path")"

export B2_ARCHIVE_BUCKET="${B2_ARCHIVE_BUCKET:-gt-sales-crm-archive}"
if [ -z "${B2_ARCHIVE_ENDPOINT:-}" ]; then
  read -rp 'Archive S3 endpoint (Backblaze → Buckets → gt-sales-crm-archive → Endpoint): ' B2_ARCHIVE_ENDPOINT
fi
case "$B2_ARCHIVE_ENDPOINT" in http://* | https://*) ;; *) B2_ARCHIVE_ENDPOINT="https://$B2_ARCHIVE_ENDPOINT" ;; esac
export B2_ARCHIVE_ENDPOINT
if [ -z "${B2_ARCHIVE_REGION:-}" ]; then
  B2_ARCHIVE_REGION="$(printf '%s' "$B2_ARCHIVE_ENDPOINT" | sed -n 's#^https\?://s3\.\([a-z0-9-]*\)\.backblazeb2\.com.*#\1#p')"
  [ -n "$B2_ARCHIVE_REGION" ] || read -rp 'Archive region (e.g. us-west-004): ' B2_ARCHIVE_REGION
fi
export B2_ARCHIVE_REGION
if [ -z "${B2_ARCHIVE_READER_KEY_ID:-}" ]; then
  read -rsp 'Archive reader keyID (not shown): ' B2_ARCHIVE_READER_KEY_ID && echo >&2
fi
if [ -z "${B2_ARCHIVE_READER_APPLICATION_KEY:-}" ]; then
  read -rsp 'Archive reader applicationKey (not shown): ' B2_ARCHIVE_READER_APPLICATION_KEY && echo >&2
fi
export B2_ARCHIVE_READER_KEY_ID B2_ARCHIVE_READER_APPLICATION_KEY

# --- The throwaway copy --------------------------------------------------------
name="gt-restore-drill-$(date -u +%Y%m%d%H%M%S)-$(random_hex 3)"
db_password="$(random_hex 18)"
s3_access="drill$(random_hex 6)"
s3_secret="$(random_hex 20)"
runtime_password="$(random_hex 18)"
work="$(mktemp -d)"
report_file="$PWD/restore-drill-report-$(date -u +%Y%m%dT%H%MZ).txt"

cleanup() {
  local code=$?
  if [ "${DRILL_KEEP:-}" = 1 ] && [ "$code" = 0 ]; then
    printf '\nThe restored copy is still running (it holds real customer data).\nDelete it with:\n  docker rm -f %s-db %s-s3 %s-run; docker volume rm %s-work; docker network rm %s\n' \
      "$name" "$name" "$name" "$name" "$name" >&2
  else
    docker rm -f "$name-db" "$name-s3" "$name-run" >/dev/null 2>&1 || true
    docker volume rm "$name-work" >/dev/null 2>&1 || true
    docker network rm "$name" >/dev/null 2>&1 || true
    say 'Deleted the restored copy (containers, volumes, network).'
  fi
  rm -rf "$work"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

say "Building the drill runner (PostgreSQL 17 client, Node 22, age)"
docker build -q -t gt-restore-drill-runner \
  --build-arg SUPABASE_POSTGRES_IMAGE="$SUPABASE_POSTGRES_IMAGE" "$here" >/dev/null

say "Starting the throwaway database and file store ($name)"
docker network create "$name" >/dev/null
docker volume create "$name-work" >/dev/null
docker run -d --name "$name-db" --network "$name" --network-alias db \
  -e POSTGRES_PASSWORD="$db_password" "$SUPABASE_POSTGRES_IMAGE" >/dev/null
cat >"$work/s3.json" <<EOF
{"identities":[{"name":"drill","credentials":[{"accessKey":"$s3_access","secretKey":"$s3_secret"}],"actions":["Admin","Read","Write","List","Tagging"]}]}
EOF
chmod 644 "$work/s3.json"
docker create --name "$name-s3" --network "$name" --network-alias s3 "$S3_IMAGE" \
  server -dir=/data -s3 -s3.port=8333 -s3.config=/etc/s3.json -master.volumeSizeLimitMB=256 >/dev/null
docker cp "$work/s3.json" "$name-s3:/etc/s3.json"
docker start "$name-s3" >/dev/null

say 'Copying the restore code and installing its dependencies'
if git -C "$repo" rev-parse HEAD >/dev/null 2>&1; then
  git -C "$repo" archive HEAD | docker run --rm -i -v "$name-work:/work" gt-restore-drill-runner tar -x -C /work
else
  tar -C "$repo" --exclude=node_modules --exclude=.git -c . |
    docker run --rm -i -v "$name-work:/work" gt-restore-drill-runner tar -x -C /work
fi
# shellcheck disable=SC2086 # DRILL_INSTALL_DOCKER_ARGS is a list of flags on purpose.
docker run --rm -v "$name-work:/work" -w /work ${DRILL_INSTALL_DOCKER_ARGS:-} gt-restore-drill-runner \
  sh -c 'npx -y pnpm@9.15.0 install --frozen-lockfile --filter "@gt-sales/jobs..." >/tmp/install.log 2>&1 || { tail -20 /tmp/install.log; exit 1; }'

docker run -d --name "$name-run" --network "$name" -v "$name-work:/work" -v "$key_path:/run/recovery-key:ro" \
  -w /work/jobs gt-restore-drill-runner sleep infinity >/dev/null
if [ -n "${DRILL_ATTACH_NETWORK:-}" ]; then docker network connect "$DRILL_ATTACH_NETWORK" "$name-run"; fi

run() {
  docker exec -e PGSSLMODE=disable \
    -e DRILL_STORAGE_ENDPOINT=http://s3:8333 -e DRILL_STORAGE_ACCESS_KEY_ID="$s3_access" \
    -e DRILL_STORAGE_SECRET_ACCESS_KEY="$s3_secret" \
    -e B2_ARCHIVE_ENDPOINT -e B2_ARCHIVE_REGION -e B2_ARCHIVE_BUCKET \
    -e B2_ARCHIVE_READER_KEY_ID -e B2_ARCHIVE_READER_APPLICATION_KEY \
    "$@"
}
drill() { run "$name-run" node_modules/.bin/tsx src/restore/drill.ts "$@"; }
psql_target() { run -e PGPASSWORD="$db_password" "$name-run" psql -h db -U postgres -d postgres -X -v ON_ERROR_STOP=1 "$@"; }

for _ in $(seq 1 60); do
  if run "$name-run" pg_isready -q -h db -U postgres; then break; fi
  sleep 2
done
run "$name-run" pg_isready -q -h db -U postgres || die 'The throwaway database did not start.'
for _ in $(seq 1 30); do drill buckets "${BUCKETS[@]}" 2>/dev/null && break; sleep 2; done
drill buckets "${BUCKETS[@]}"

if [ -z "${RESTORE_RUN_ID:-}" ]; then
  say 'Finding the newest finished backup run'
  RESTORE_RUN_ID="$(drill latest-run)"
fi
export RESTORE_RUN_ID
say "Restoring $RESTORE_RUN_ID (verify every file, load the database, put the files back)"
started=$(date +%s)
set +e
run -e RESTORE_RUN_ID -e RECOVERY_PRIVATE_KEY_PATH=/run/recovery-key \
  -e TARGET_DATABASE_URL="postgresql://postgres:$db_password@db:5432/postgres" \
  -e TARGET_STORAGE_ENDPOINT=http://s3:8333 -e TARGET_STORAGE_REGION=us-east-1 \
  -e TARGET_STORAGE_BUCKET=documents -e TARGET_STORAGE_ACCESS_KEY_ID="$s3_access" \
  -e TARGET_STORAGE_SECRET_ACCESS_KEY="$s3_secret" -e DEPLOYMENT_ENV=preview \
  "$name-run" sh -c 'node_modules/.bin/tsx src/restore/cli.ts >/work/restore-report.jsonl 2>&1'
restore_exit=$?
set -e
finished=$(date +%s)

{
  echo "GT restore drill, $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "Run: $RESTORE_RUN_ID"
  echo "Wall time of the restore step: $((finished - started)) s (restore CLI exit $restore_exit)"
  echo
  echo '## Restore report (counts only)'
  run "$name-run" sh -c 'node_modules/.bin/tsx src/restore/drill.ts summarize-report </work/restore-report.jsonl'
} | tee "$report_file"
[ "$restore_exit" = 0 ] || die "The restore did not pass; the summary above names the stage. Report: $report_file"

# Every check runs and is saved even when an earlier one fails; a failed one
# then fails the drill. `set -e` is off around the group only so its exit code
# can be read, and on inside it so an unexpected error still stops it.
set +e
{
  set -e
  failed=0
  echo
  echo '## Files: every available document checked against its SHA-256 and size'
  psql_target -At -F $'\t' -c "select workspace_id, object_key, checksum_sha256, size_bytes from app.files where status = 'available' and bucket = 'documents' and object_key is not null" |
    docker exec -i -e DRILL_STORAGE_ENDPOINT=http://s3:8333 -e DRILL_STORAGE_ACCESS_KEY_ID="$s3_access" \
      -e DRILL_STORAGE_SECRET_ACCESS_KEY="$s3_secret" "$name-run" node_modules/.bin/tsx src/restore/drill.ts verify-files documents ||
    { failed=1; echo 'FAILED: documents are missing, do not match their row, or could not be checked.'; }
  echo
  echo '## Buckets on the restored copy'
  drill summary "${BUCKETS[@]}"
  echo
  echo '## Tenant isolation: app_runtime without a site sees (expect 0 leads)'
  psql_target -q -c "alter role app_runtime password '$runtime_password'"
  visible="$(run -e PGPASSWORD="$runtime_password" "$name-run" psql -h db -U app_runtime -d postgres -X -At -c 'select count(*) from app.leads')" ||
    visible='check failed'
  echo "$visible"
  if [ "$visible" != 0 ]; then
    failed=1
    echo 'FAILED: app_runtime must see 0 leads without a site.'
  fi
  echo
  docker exec -i -e PGPASSWORD="$db_password" "$name-run" psql -h db -U postgres -d postgres -X -v ON_ERROR_STOP=1 -q <"$here/checks.sql"
  exit "$failed"
} | tee -a "$report_file"
checks_exit=$?
set -e
[ "$checks_exit" = 0 ] || die "A check on the restored copy failed; see the summary above. Report: $report_file"

say "Done. Summary saved to $report_file (counts only, no customer data)."
