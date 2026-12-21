#!/usr/bin/env bash
# Back up the database, restore the backup into a throwaway PostgreSQL on this
# machine, and prove that the restored copy is identical.
#
#   SOURCE_DB_URL='postgresql://...' scripts/backup/backup-restore-check.sh [output-dir]
#
# The source is only read, inside one READ ONLY transaction. The restore target
# is always a temporary local server that this script creates and deletes. There
# is deliberately no option to restore anywhere else.
#
# Optional environment:
#   BACKUP_PASSPHRASE  also write an encrypted archive to output-dir
#   PG_BIN             directory with the PostgreSQL 17 programs
#   BACKUP_DETAILS=1   print row totals and raw error text (leave unset where
#                      the log is public)
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="${1:-backups}"
: "${SOURCE_DB_URL:?Set SOURCE_DB_URL to the database connection string}"
PG_BIN="${PG_BIN:-/usr/lib/postgresql/17/bin}"
[ -x "$PG_BIN/initdb" ] || { echo "PostgreSQL 17 programs not found in $PG_BIN. Set PG_BIN." >&2; exit 2; }
if [ "$(id -u)" = 0 ]; then echo "Run as a normal user: PostgreSQL refuses to start as root." >&2; exit 2; fi

# Schemas that Supabase itself recreates in every project.
MANAGED="extensions,graphql,graphql_public,vault,realtime,pgbouncer"

umask 077
work="$(mktemp -d)"
log="$work/errors.log"
step="starting"
finish() {
  code=$?
  "$PG_BIN/pg_ctl" -D "$work/data" -m immediate stop >/dev/null 2>&1 || true
  if [ $code -ne 0 ]; then
    echo "FAILED while $step." >&2
    if [ "${BACKUP_DETAILS:-}" = 1 ]; then cat "$log" >&2 2>/dev/null || true
    else echo "Error text is hidden because it can contain data. Run locally with BACKUP_DETAILS=1 to see it." >&2; fi
  fi
  rm -rf "$work"
  exit $code
}
trap finish EXIT

src() { PGCONNECT_TIMEOUT=20 "$PG_BIN/psql" "$SOURCE_DB_URL" -X -q -v ON_ERROR_STOP=1 "$@" 2>>"$log"; }
started=$(date +%s)

step="connecting to the source database"
schemas="$(src -At -c "select string_agg(nspname, ',' order by nspname) from pg_namespace
  where nspname !~ '^pg_' and nspname <> 'information_schema'
    and nspname <> all (string_to_array('$MANAGED', ','))")"
export DUMP_FILE="$work/database.dump"
DUMP_SCHEMAS="$(tr ',' '\n' <<<"$schemas" | sed 's/.*/--schema="&"/' | tr '\n' ' ')"
export DUMP_SCHEMAS PG_BIN SOURCE_DB_URL

step="saving roles"
src -At > "$work/roles.sql" <<'SQL'
select format('create role %I nologin%s;', rolname, case when rolbypassrls then ' bypassrls' else '' end)
from pg_roles where rolname !~ '^pg_' and rolname <> 'postgres' order by rolname;
select distinct format('grant %I to %I;', r.rolname, m.rolname)
from pg_auth_members a join pg_roles r on r.oid = a.roleid join pg_roles m on m.oid = a.member
where r.rolname !~ '^pg_' and m.rolname !~ '^pg_';
SQL

step="saving the list of extensions"
src -At > "$work/extensions.sql" <<'SQL'
select format('create extension if not exists %I with schema extensions;', e.extname)
from pg_extension e join pg_namespace n on n.oid = e.extnamespace
where n.nspname = 'extensions' and e.extname <> 'pg_stat_statements' order by 1;
SQL

# The fingerprint and the dump share one snapshot, so changes made by users
# while this runs cannot cause a false mismatch.
step="reading and dumping the source database"
cat > "$work/dump.psql" <<'SQL'
begin isolation level repeatable read read only;
select pg_export_snapshot() as snap \gset
\setenv SNAPSHOT :snap
\o :fingerprint_out
\ir :fingerprint_sql
\o
\! eval "\"$PG_BIN/pg_dump\" --dbname=\"\$SOURCE_DB_URL\" --format=custom --no-publications --no-subscriptions --snapshot=\"$SNAPSHOT\" --file=\"$DUMP_FILE\" $DUMP_SCHEMAS" && touch "$DUMP_FILE.ok"
commit;
SQL
# \ir needs a literal path.
sed -i "s#:fingerprint_sql#$here/fingerprint.sql#; s#:fingerprint_out#$work/source.txt#" "$work/dump.psql"
src -v schemas="$schemas" -f "$work/dump.psql" >/dev/null
[ -f "$DUMP_FILE.ok" ] || { echo "pg_dump did not finish." >&2; exit 1; }
[ -s "$work/source.txt" ] || { echo "The source fingerprint is empty." >&2; exit 1; }
dumped=$(date +%s)

step="starting the throwaway server"
"$PG_BIN/initdb" -D "$work/data" -U postgres -A trust --encoding=UTF8 --locale=C >/dev/null 2>>"$log"
"$PG_BIN/pg_ctl" -D "$work/data" -w -l "$work/server.log" \
  -o "-c listen_addresses='' -c unix_socket_directories='$work' -c fsync=off" start >/dev/null 2>>"$log"
unset PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD PGSERVICE
dst() { "$PG_BIN/psql" -X -q -v ON_ERROR_STOP=1 -h "$work" -U postgres -d restored "$@" 2>>"$log"; }

step="restoring into the throwaway server"
"$PG_BIN/createdb" -h "$work" -U postgres restored 2>>"$log"
dst -c 'drop schema public; create schema extensions;' -f "$work/roles.sql" -f "$work/extensions.sql" \
    -c 'grant usage on schema extensions to public;'
"$PG_BIN/pg_restore" -h "$work" -U postgres -d restored --exit-on-error "$DUMP_FILE" 2>>"$log"
restored=$(date +%s)

step="comparing the restored copy with the source"
{ echo 'begin read only;'; echo "\\ir $here/fingerprint.sql"; echo 'commit;'; } > "$work/check.psql"
if [ -n "${BACKUP_TEST_DAMAGE_SQL:-}" ]; then dst -c "$BACKUP_TEST_DAMAGE_SQL"; fi  # self-test only
dst -v schemas="$schemas" -f "$work/check.psql" > "$work/restored.txt"
if ! diff "$work/source.txt" "$work/restored.txt" > "$work/diff.txt"; then
  echo "The restored copy differs from the source in:" >&2
  sed -n 's/^[<>] //p' "$work/diff.txt" | cut -d'|' -f1,2 | sort -u | head -40 >&2
  exit 1
fi

tables=$(grep -c '^table|' "$work/source.txt"); rules=$(grep -c '^policy|' "$work/source.txt")
echo "RESTORE CHECK PASSED"
echo "  $tables tables identical, row for row"
echo "  $rules access rules, plus all functions, triggers, constraints and permissions identical"
echo "  backup took $((dumped - started)) s, restore took $((restored - dumped)) s"
if [ "${BACKUP_DETAILS:-}" = 1 ]; then
  echo "  $(awk -F'|' '$1=="table"{n+=$3} END{print n+0}' "$work/source.txt") rows in total"
fi

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  step="encrypting the backup"
  mkdir -p "$out"
  archive="$out/myla-$(date -u +%Y%m%dT%H%M%SZ).tar.enc"
  export BACKUP_PASSPHRASE
  mv "$work/source.txt" "$work/fingerprint.txt"
  tar -C "$work" -cf "$work/backup.tar" database.dump roles.sql extensions.sql fingerprint.txt
  openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass env:BACKUP_PASSPHRASE -in "$work/backup.tar" -out "$archive" 2>>"$log"
  # An archive that cannot be opened again is not a backup.
  openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:BACKUP_PASSPHRASE -in "$archive" 2>>"$log" | cmp - "$work/backup.tar"
  echo "  encrypted backup written to $archive"
fi
