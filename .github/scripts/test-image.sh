#!/usr/bin/env bash
set -euo pipefail
docker pull "$IMAGE"
test "$(docker image inspect "$IMAGE" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" = "$GITHUB_SHA"

network="poultry-test-$GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT"
pg="$network-db"
cleanup() {
  docker rm -fv "$pg" >/dev/null 2>&1 || true
  docker network rm "$network" >/dev/null 2>&1 || true
}
docker network create --internal "$network" >/dev/null
trap cleanup EXIT
docker run -d --network "$network" --name "$pg" --network-alias db \
  -e POSTGRES_PASSWORD="$(openssl rand -hex 32)" postgres:18-bookworm >/dev/null
for attempt in {1..45}; do
  if docker exec "$pg" pg_isready -U postgres -h 127.0.0.1 >/dev/null; then break; fi
  sleep 1
done
password=$(openssl rand -hex 32)
printf "CREATE ROLE poultry_test LOGIN PASSWORD '%s';\nCREATE DATABASE poultry_test OWNER poultry_test;\n" "$password" |
  docker exec -i "$pg" psql -Xq -v ON_ERROR_STOP=1 -U postgres

# Test schema creation is confined to a disposable cluster on this runner.
uri="postgresql://poultry_test:$password@db/poultry_test"
runner=(docker run --rm --init --network "$network" --shm-size=256m
  --security-opt no-new-privileges:true --cap-drop=ALL
  --mount "type=bind,src=$PWD/docs/stock-parity.json,dst=/app/docs/stock-parity.json,readonly"
  --mount "type=bind,src=$PWD/docs/stock-parity.md,dst=/app/docs/stock-parity.md,readonly"
  --mount "type=bind,src=$PWD/tests,dst=/app/tests,readonly")
for attempt in 1 2; do
  "${runner[@]}" -e DATABASE_URL="$uri" "$IMAGE" node scripts/migrate.mjs
done
# The full offline model test runs against the mounted VPS models before activation.
suite='node --test --test-concurrency=3 tests/*.test.mjs'
"${runner[@]}" -e FARM_TRANSLATION=glossary "$IMAGE" sh -ec "$suite"
"${runner[@]}" -e FARM_TRANSLATION=glossary -e FARM_TEST_POSTGRES="$uri" "$IMAGE" sh -ec "$suite"
"${runner[@]}" -e FARM_TEST_POSTGRES="$uri" "$IMAGE" node --test tests/browser-integration.mjs
