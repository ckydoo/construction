#!/usr/bin/env bash
# Self-test for backup-restore-check.sh. Builds a stand-in database from the
# repo's migrations with made-up data, then proves that the check passes on a
# good restore and fails on damaged ones. Touches no real database.
#
#   PG_BIN=/usr/lib/postgresql/17/bin scripts/backup/self-test.sh
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../.."
PG_BIN="${PG_BIN:-/usr/lib/postgresql/17/bin}"; export PG_BIN
rig="$(mktemp -d)"
trap '"$PG_BIN/pg_ctl" -D "$rig/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$rig"' EXIT
"$PG_BIN/initdb" -D "$rig/data" -U postgres -A trust --encoding=UTF8 --locale=C >/dev/null
"$PG_BIN/pg_ctl" -D "$rig/data" -w -l "$rig/log" -o "-c listen_addresses='' -c unix_socket_directories='$rig'" start >/dev/null
sql() { "$PG_BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$rig" -U postgres "$@"; }
sql -f scripts/fixtures/supabase-stub.sql
for f in supabase/migrations/*.sql; do
  # Dodo live billing is not on the live database; see SUPABASE.md.
  case "$(basename "$f")" in 2026120[3-7]*_dodo_*|20261203*|20261205*) continue;; esac
  sql -1 -c 'set search_path = public, extensions' -f "$f" >/dev/null 2>"$rig/err" || { echo "Migration failed: $f" >&2; head -5 "$rig/err" >&2; exit 1; }
done
sql -f scripts/fixtures/backup-sample.sql >/dev/null
echo "Stand-in database built."

url="postgresql:///postgres?host=$rig&user=postgres"
expect() { # expect pass|fail "description" [damage sql]
  if out="$(SOURCE_DB_URL="$url" BACKUP_TEST_DAMAGE_SQL="${3:-}" BACKUP_DETAILS=1 BACKUP_PASSPHRASE="${4:-}" scripts/backup/backup-restore-check.sh "$rig/out" 2>&1)"; then got=pass; else got=fail; fi
  if [ "$got" != "$1" ]; then echo "FAIL  $2 (expected $1, got $got)"; echo "$out"; exit 1; fi
  if [ "$1" = fail ] && ! grep -q 'differs from the source' <<<"$out"; then echo "FAIL  $2 (failed for another reason)"; echo "$out"; exit 1; fi
  echo "ok    $2"; [ "$1" = pass ] && sed 's/^/        /' <<<"$out" || true
}
expect pass 'good backup restores identically' '' 'self-test passphrase'
expect fail 'one missing record is caught' "set session_replication_role = replica; delete from public.records where id = 'r-invoice'"
expect fail 'one changed amount is caught' "set session_replication_role = replica; update public.records set data = jsonb_set(data, '{total}', '1') where id = 'r-invoice'"
expect fail 'a missing access rule is caught' "do \$\$ declare p record; begin select * into p from pg_policies where schemaname = 'public' and tablename = 'records' limit 1; execute format('drop policy %I on public.records', p.policyname); end \$\$"
expect fail 'row level security switched off is caught' 'alter table public.records disable row level security'
expect fail 'a lost login is caught' "set session_replication_role = replica; delete from auth.users where email = 'b@example.invalid'"
ls "$rig"/out/*.tar.enc >/dev/null && echo "ok    encrypted archive written and opened again"

# Hide-errors mode must not leak data.
if SOURCE_DB_URL="$url" BACKUP_TEST_DAMAGE_SQL="select 'SECRET-ROW'::int" scripts/backup/backup-restore-check.sh >"$rig/quiet" 2>&1; then echo "FAIL  bad SQL passed"; exit 1; fi
if grep -q SECRET-ROW "$rig/quiet"; then echo "FAIL  error text leaked"; exit 1; fi
echo "ok    error text is hidden by default"
