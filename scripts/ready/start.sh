#!/usr/bin/env bash
# Starts a private copy of Myla on this machine, with made-up data only: a new
# database built from supabase/migrations, sign-in, an email catcher and the app.
# It never reads .env and refuses to run if anything points at a real project.
#   needs: PostgreSQL 16+ (server and psql), and postgrest, auth (or gotrue) and mailpit on PATH
#   use:   scripts/ready/start.sh [--no-build]     stop with scripts/ready/stop.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
HERE=$PWD/scripts/ready LAB=${READY_LAB:-/tmp/myla-ready}
PGBIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
AUTH=$(command -v auth || command -v gotrue || true)
for x in postgrest mailpit; do command -v $x >/dev/null || { echo "Missing: $x"; exit 1; }; done
[ -n "$AUTH" ] || { echo "Missing: auth (Supabase Auth)"; exit 1; }
"$HERE/stop.sh" >/dev/null 2>&1 || true
! curl -s -o /dev/null http://localhost:3000 || { echo "Something is already running on port 3000. Stop it first, or the checks would test the wrong copy."; exit 1; }
# Every start gets a new folder and nothing is deleted. $LAB is a link to the newest one.
[ ! -e "$LAB" ] || [ -L "$LAB" ] || { echo "$LAB is a real folder, not a link. Choose another place with READY_LAB."; exit 1; }
ln -sfn "$(mktemp -d /tmp/myla-ready-XXXXXX)" "$LAB"; LAB=$(readlink -f "$LAB")
mkdir -p "$LAB/pids"; : > "$LAB/.myla-ready"
run() { local name=$1; shift; nohup "$@" >"$LAB/$name.log" 2>&1 & echo $! >"$LAB/pids/$name"; }
wait_for() { for _ in $(seq 1 120); do curl -s -o /dev/null "$1" && return; sleep 0.5; done; echo "Did not start: $1"; exit 1; }

# --- database
AS=(); [ "$(id -u)" = 0 ] && { AS=(runuser -u postgres --); chmod 777 "$LAB"; }
"${AS[@]}" "$PGBIN/initdb" -D "$LAB/db" -U postgres -A trust -E UTF8 >/dev/null
"${AS[@]}" "$PGBIN/pg_ctl" -D "$LAB/db" -w -l "$LAB/db.log" -o "-p 54322 -c listen_addresses=127.0.0.1 -c unix_socket_directories=$LAB -c fsync=off" start >/dev/null
SQL=(psql -h 127.0.0.1 -p 54322 -U postgres -q -v ON_ERROR_STOP=1)
"${SQL[@]}" -f "$HERE/stub.sql"

# --- keys for this copy only
JWT=myla-ready-check-local-only-secret-0000000000
key() { node -e 'const c=require("crypto"),b=o=>Buffer.from(JSON.stringify(o)).toString("base64url"),x=b({alg:"HS256",typ:"JWT"})+"."+b({role:process.argv[1],iss:"supabase",iat:1700000000,exp:2000000000});console.log(x+"."+c.createHmac("sha256",process.argv[2]).update(x).digest("base64url"))' "$1" "$JWT"; }
ANON=$(key anon) SERVICE=$(key service_role)

# --- sign-in
export GOTRUE_JWT_SECRET=$JWT GOTRUE_JWT_EXP=36000 GOTRUE_JWT_AUD=authenticated GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_JWT_ADMIN_ROLES=service_role \
  GOTRUE_DB_DRIVER=postgres DATABASE_URL="postgres://supabase_auth_admin@127.0.0.1:54322/postgres?sslmode=disable" GOTRUE_DB_NAMESPACE=auth \
  GOTRUE_API_HOST=127.0.0.1 PORT=9999 GOTRUE_SITE_URL=http://localhost:3000 API_EXTERNAL_URL=http://127.0.0.1:54321/auth/v1 \
  GOTRUE_MAILER_AUTOCONFIRM=true GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_DISABLE_SIGNUP=false GOTRUE_RATE_LIMIT_TOKEN_REFRESH=100000
(cd "$LAB" && "$AUTH" migrate) >"$LAB/auth-migrate.log" 2>&1 || { tail -5 "$LAB/auth-migrate.log"; exit 1; }

# --- Myla's own schema. The card payment (Dodo) parts are not used by the ten jobs and need extras this copy lacks.
for f in supabase/migrations/*.sql; do
  case $f in *dodo*|*billing_terms*) continue;; esac
  "${SQL[@]}" -1 -f "$f" >>"$LAB/migrate.log" 2>&1 || { echo "Migration failed: $f"; tail -5 "$LAB/migrate.log"; exit 1; }
done

cat > "$LAB/postgrest.conf" <<C
db-uri = "postgres://authenticator@127.0.0.1:54322/postgres"
db-schemas = "public"
db-extra-search-path = "public, extensions"
db-anon-role = "anon"
jwt-secret = "$JWT"
server-host = "127.0.0.1"
server-port = 3001
db-max-rows = 1000
C
(cd "$LAB" && run auth "$AUTH" serve; run rest postgrest "$LAB/postgrest.conf"; run mail mailpit --smtp 127.0.0.1:1025 --listen 127.0.0.1:8025)
run gateway node "$HERE/gateway.mjs"
unset PORT DATABASE_URL

# --- the app. Set here so they win over any .env file.
cat > "$LAB/app.env" <<C
NODE_ENV=production
TZ=Africa/Harare
NEXT_PUBLIC_APP_URL=http://localhost:3000
EMAIL_APP_URL=http://localhost:3000
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$ANON
SUPABASE_SERVICE_ROLE_KEY=$SERVICE
SUPABASE_SECRET_KEY=$SERVICE
NEXT_PUBLIC_TURNSTILE_SITE_KEY=
SMTP_HOST=127.0.0.1
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_IGNORE_TLS=true
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=Myla <hello@myla.test>
BILLING_ENABLED=false
BILLING_QA_MODE=true
PAYNOW_MOCK=true
OPENROUTER_API_KEY=
NEXT_TELEMETRY_DISABLED=1
C
set -a; while IFS= read -r line; do export "${line?}"; done <"$LAB/app.env"; set +a
[ "${1:-}" = --no-build ] || npx next build >"$LAB/build.log" 2>&1 || { tail -30 "$LAB/build.log"; exit 1; }
run app node node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000
wait_for http://127.0.0.1:9999/health; wait_for http://127.0.0.1:3001/; wait_for http://127.0.0.1:8025/; wait_for http://localhost:3000/login
echo "Myla's private copy is running at http://localhost:3000 (caught email: http://127.0.0.1:8025)"
