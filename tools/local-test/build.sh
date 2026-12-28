#!/bin/bash
# Builds the local test kit: tools/local-test/build.sh <output.zip>
# Needs pnpm install to have run, and Flutter on the PATH.
set -euo pipefail
out=$(realpath -m "${1:?usage: build.sh <output.zip>}")
here=$(cd "$(dirname "$0")" && pwd); repo=$(cd "$here/../.." && pwd)
work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
kit="$work/evgo-local-test"; mkdir -p "$kit"

(cd "$repo" && pnpm --filter @evgo/api --filter @evgo/ocpp-gateway --filter @evgo/console build)
# The app calls the API on its own address, so it works from any phone on the network.
cp -r "$repo/apps/mobile" "$work/app"
(cd "$work/app" && flutter create --org in.evgo --project-name evgo --platforms=web . >/dev/null && flutter build web --no-web-resources-cdn --dart-define=API_BASE_URL=/v1)

cp -r "$here/kit/." "$kit/"
mkdir -p "$kit/api" "$kit/gateway" "$kit/console"
cp -r "$repo/services/api/dist" "$kit/api/dist"
mkdir -p "$kit/api/prisma"; cp -r "$repo/services/api/prisma/schema.prisma" "$repo/services/api/prisma/migrations" "$kit/api/prisma/"
echo '{ "type": "commonjs" }' > "$kit/api/package.json" # the kit itself is ES modules
cp -r "$repo/services/ocpp-gateway/dist" "$kit/gateway/dist"
cp -r "$repo/apps/console/.next" "$repo/apps/console/public" "$repo/apps/console/next.config.mjs" "$kit/console/"
rm -rf "$kit/console/.next/cache" "$kit/console/.next/trace"
echo '{ "private": true }' > "$kit/console/package.json"
cp -r "$work/app/build/web" "$kit/app"
find "$kit" -name '*.map' -delete
# Windows needs its own line endings to run and read these properly.
sed -i 's/$/\r/' "$kit/START-Windows.bat" "$kit/READ ME FIRST.txt"

rm -f "$out"; mkdir -p "$(dirname "$out")"
(cd "$work" && zip -qr "$out" evgo-local-test)
ls -lh "$out"
