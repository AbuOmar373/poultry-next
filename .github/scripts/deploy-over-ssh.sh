#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "$IMAGE" =~ ^ghcr\.io/abuomar373/poultry-next@sha256:[a-f0-9]{64}$ ]]
[[ "$GITHUB_SHA" =~ ^[a-f0-9]{40}$ ]]
[[ "$DEPLOY_USER" == poultry-ci && -n "$DEPLOY_HOST" ]]
key_dir=$(mktemp -d "$RUNNER_TEMP/poultry-ssh.XXXXXXXX")
trap 'rm -rf -- "$key_dir"' EXIT
printf '%s\n' "$DEPLOY_SSH_KEY" > "$key_dir/key"
printf '%s\n' "$DEPLOY_KNOWN_HOSTS" > "$key_dir/known_hosts"
unset DEPLOY_SSH_KEY
ssh_opts=(-F /dev/null -T -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes
  -o HostKeyAlgorithms=ssh-ed25519 -o ConnectTimeout=15 -o ServerAliveInterval=15
  -o UserKnownHostsFile="$key_dir/known_hosts" -i "$key_dir/key" "$DEPLOY_USER@$DEPLOY_HOST")
ssh "${ssh_opts[@]}" poultry-probe </dev/null
printf '%s\n' "$GHCR_TOKEN" | ssh "${ssh_opts[@]}" "deploy $IMAGE $GITHUB_SHA $GITHUB_ACTOR"
ssh "${ssh_opts[@]}" poultry-status </dev/null | grep -Fx "$GITHUB_SHA $IMAGE"
