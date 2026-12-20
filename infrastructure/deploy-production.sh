#!/bin/bash
# Installed by the VPS administrator. The restricted CI user can only send requests on stdin.
set -euo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
export DOCKER_HOST=unix:///var/run/docker.sock
unset DOCKER_CONTEXT DOCKER_CONFIG DOCKER_TLS DOCKER_TLS_VERIFY DOCKER_CERT_PATH
unset COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES POULTRY_IMAGE DATABASE_URL FARM_SMTP_KEY
[[ $EUID == 0 && $# == 0 ]]
cd /opt/poultry-next
state=$PWD/.deploy
models=$PWD/.translation/models
record=$state/last-healthy-release.env
service=poultry-next-app-1
registry=ghcr.io/abuomar373/poultry-next
compose=(docker compose --project-name poultry-next --env-file .env -f compose.yaml)

verify_running() {
  local ref="$1" revision="$2" image_id live_id
  image_id=$(docker image inspect "$ref" --format '{{.Id}}')
  live_id=$(docker inspect "$service" --format '{{.Image}} {{.State.Health.Status}}')
  [[ "$live_id" == "$image_id healthy" ]] || return 1
  [[ "$(docker inspect "$service" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" == "$revision" ]]
}

IFS= read -r -t 15 -n 257 request
[[ ${#request} -le 256 && "$request" != *$'\r'* ]] || exit 2
case "$request" in
  poultry-probe)
    [[ -s .env && -s compose.yaml && -d "$models" && -w "$state" ]]
    docker network inspect platform-db-poultry >/dev/null
    echo 'Poultry deployment target ready.'
    exit 0
    ;;
  poultry-status)
    revision=$(sed -n 's/^POULTRY_SHA=//p' "$record")
    image=$(sed -n 's/^POULTRY_IMAGE=//p' "$record")
    verify_running "$image" "$revision"
    printf '%s %s\n' "$revision" "$image"
    exit 0
    ;;
esac
read -r action image revision actor extra <<< "$request"
[[ "$action" == deploy && -z "$extra" ]] || exit 2
[[ "$image" == "$registry@"* && "${image#*@}" =~ ^sha256:[a-f0-9]{64}$ ]] || exit 2
[[ "$revision" =~ ^[a-f0-9]{40}$ && "$actor" =~ ^[a-zA-Z0-9_-]+(\[bot\])?$ ]] || exit 2
IFS= read -r -t 20 -n 4097 token
[[ -n "$token" && ${#token} -le 4096 ]] || exit 2
exec 9>"$state/lock"
flock -w 120 9
work=$(mktemp -d "$state/run.XXXXXXXX")
export DOCKER_CONFIG="$work/registry"
mkdir "$DOCKER_CONFIG"
activating=false
cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )) && [[ "$activating" == true ]]; then
    echo 'Activation failed. Restoring the previous application image.' >&2
    unset POULTRY_IMAGE
    mv -f "$work/before.env" .env
    "${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 120 app ||
      echo 'Check the previous application image and the pre-migration backup.' >&2
  fi
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

printf '%s\n' "$token" | docker login ghcr.io -u "$actor" --password-stdin >/dev/null
unset token
docker pull "$image"
docker logout ghcr.io >/dev/null
[[ "$(docker image inspect "$image" --format '{{index .Config.Labels "org.opencontainers.image.revision"}}')" == "$revision" ]]
[[ "$(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}')" == linux/amd64 ]]
(cd "$models" && sha256sum --check --quiet "$state/models.sha256")
docker run --rm --network none --cap-drop ALL --security-opt no-new-privileges:true \
  --mount "type=bind,src=$models,dst=/app/.translation/models,readonly" \
  "$image" node --test --test-reporter=tap tests/translation-models.test.mjs | tee "$work/models.log"
grep -Fxq '# pass 1' "$work/models.log"
export POULTRY_IMAGE="$image"
"${compose[@]}" config --quiet

# The database contains the business records. Include the persistent data and SMTP key
# with each snapshot. Plaintext stays in this root-only temporary directory.
backup_dir=/var/backups/alaram-rebuild
backup="$backup_dir/poultry-$(date -u +%Y%m%dT%H%M%S)-${revision:0:12}.cms"
pg=(docker exec -i -u postgres alaram-platform-postgres-1)
"${pg[@]}" pg_dump -Fc --role=poultry_next -d poultry_next > "$work/database.dump"
"${pg[@]}" pg_restore --list < "$work/database.dump" > /dev/null
data=$(docker volume inspect poultry-next_data --format '{{.Mountpoint}}')
tar -C "$data" -cf "$work/data.tar" .
cp .env "$work/before.env"
cp compose.yaml "$work/compose.yaml"
docker inspect "$service" --format '{{.Config.Image}} {{.Image}}' > "$work/previous-image"
tar -C "$work" -cf - database.dump data.tar before.env compose.yaml previous-image |
  openssl cms -encrypt -aes-256-cbc -binary -stream -outform DER -out "$work/backup.cms" \
    -recip /etc/alaram-platform/recovery/cert.pem -keyopt rsa_padding_mode:oaep -keyopt rsa_oaep_md:sha256
openssl cms -decrypt -binary -inform DER -in "$work/backup.cms" \
  -recip /etc/alaram-platform/recovery/cert.pem -inkey /etc/alaram-platform/recovery/key.pem |
  tar -tf - > /dev/null
mv "$work/backup.cms" "$backup"
echo "Encrypted backup saved: $backup"

# Automatic image rollback assumes backward-compatible database migrations.
"${compose[@]}" run --rm --no-deps -T --pull never app node scripts/migrate.mjs
activating=true
"${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 120 app
verify_running "$image" "$revision"
for origin in http://127.0.0.1:8085 https://poultry.alaram.net; do
  curl -fsS --max-time 15 --retry 4 --retry-all-errors "$origin/login" | grep -F '/farm.js' >/dev/null
  curl -fsS --max-time 15 --retry 4 --retry-all-errors "$origin/api/session" |
    python3 -c 'import json, sys; session=json.load(sys.stdin); assert session["user"] is None and isinstance(session["setup"], bool)'
done
grep -v '^POULTRY_IMAGE=' .env > "$work/next.env"
printf 'POULTRY_IMAGE=%s\n' "$image" >> "$work/next.env"
printf 'POULTRY_SHA=%s\nPOULTRY_IMAGE=%s\n' "$revision" "$image" > "$work/release.env"
mv -f "$work/next.env" .env
mv -f "$work/release.env" "$record"
activating=false
echo "Deployed $revision $image"
