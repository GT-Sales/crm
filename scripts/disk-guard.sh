#!/bin/sh
# Fails an image build before compiling when the disk is too full.
# Free space must cover: the largest measured build, one more rollback image
# (first argument, bytes) and a 20% reserve. Run it as a build step.
set -eu

fail() {
  echo "disk-guard: $1" >&2
  exit 1
}

build=8700000000            # largest measured build, 2026-12-19
rollback=${1:-2060000000}   # default: largest image seen
case $rollback in
  '' | *[!0-9]*) fail "rollback bytes must be a whole number, got '$rollback'" ;;
esac

line=$(df -Pk / | awk 'NR == 2 { print $(NF - 4), $(NF - 2) }') || fail "cannot read free space"
total=${line% *}
free=${line#* }
case "$total$free" in
  '' | *[!0-9]*) fail "cannot read free space" ;;
esac
[ "$total" -gt 0 ] || fail "cannot read free space"

# Everything below is in 1024-byte blocks, as df -k reports.
need=$(( (build + rollback) / 1024 + total / 5 ))
gb() { awk -v k="$1" 'BEGIN { printf "%.2f GB", k * 1024 / 1e9 }'; }

if [ "$free" -lt "$need" ]; then
  fail "blocked: $(gb "$free") free, $(gb "$need") needed. The running app is untouched."
fi
echo "disk-guard: ok, $(gb "$free") free, $(gb "$need") needed."
