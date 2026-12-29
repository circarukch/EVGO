#!/usr/bin/env bash
# Starts the whole server on a test computer and checks it from outside. Used by CI.
# Not for the live server: it stops at once if a .env is already there. It leaves its containers and .env behind.
set -euo pipefail
cd "$(dirname "$0")"
./setup.sh localhost
answer=$(mktemp)

get() { # host, path, curl options
  curl -ksS --max-time 20 --noproxy '*' --resolve "$1.localhost:443:127.0.0.1" -o "$answer" -w '%{http_code}' "${@:3}" "https://$1.localhost$2" || true
}
fail() { echo "FAIL $1"; docker compose ps -a; docker compose logs --tail 40; exit 1; }
check() { # name, wanted status, host, path, curl options
  local got
  got=$(get "$3" "$4" "${@:5}")
  if [ "$got" != "$2" ]; then fail "$1: wanted $2, got $got: $(head -c 200 "$answer")"; fi
  echo "ok   $1"
}
contains() { # name, text in the last answer
  grep -q "$2" "$answer" || fail "$1"
  echo "ok   $1"
}

docker compose up -d --quiet-pull ${COMPOSE_UP_ARGS:---build} || fail "the server starts"
for _ in $(seq 60); do
  if [ "$(get api /v1/health 2>/dev/null)" = 200 ] && [ "$(get app / 2>/dev/null)" = 200 ] && [ "$(get ocpp /health 2>/dev/null)" = 200 ]; then break; fi
  sleep 2
done

check "API is up and reaches its database" 200 api /v1/health
check "app settings" 200 api /v1/app-config
contains "bus and wallet are off" '"bus":false,"wallet":false'
check "admin routes are closed from outside" 404 api /v1/admin/payments/problems
check "gateway routes are closed from outside" 404 api /v1/internal/ocpp/events -X POST
check "login is refused, not faked, without SMS keys" 503 api /v1/auth/otp/request -X POST -H 'content-type: application/json' -d '{"phone":"9876543210"}'
check "website" 200 app /
check "privacy policy" 200 app /privacy
contains "legal pages are marked as drafts" 'Draft'
check "console sign-in page" 200 console /login
check "charger gateway" 200 ocpp /health
check "charger commands are closed from outside" 404 ocpp /commands -X POST
check "a charger without a password is refused" 401 ocpp /ocpp/CP-1 --http1.1 -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' -H 'Sec-WebSocket-Protocol: ocpp1.6'

docker compose exec -T api node_modules/.bin/tsx prisma/create-operator.ts smoke@example.com "Smoke Test" > "$answer"
contains "the first console admin can be created" 'Temporary password'

for _ in $(seq 30); do
  if docker compose logs backup | grep -q "saved /backups"; then break; fi
  sleep 1
done
docker compose exec -T db createdb -U evgo restore_test
docker compose exec -T backup bash -c 'pg_restore -h db -U evgo -d restore_test "$(ls /backups/evgo-*.dump | tail -1)"' || fail "the backup restores"
docker compose exec -T db psql -U evgo -d restore_test -Atc 'select count(*) from "User"' > "$answer"
contains "the backup restores" '^0$'
echo "All checks passed."
