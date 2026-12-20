#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
request=${SSH_ORIGINAL_COMMAND:-}
[[ $# == 0 && -n "$request" && ${#request} -le 256 && "$request" != *$'\r'* && "$request" != *$'\n'* ]] || exit 2
case "$request" in
  poultry-probe|poultry-status)
    printf '%s\n' "$request" | sudo -n -- /usr/local/libexec/poultry-deploy
    ;;
  'deploy '*)
    { printf '%s\n' "$request"; cat; } | sudo -n -- /usr/local/libexec/poultry-deploy
    ;;
  *)
    echo 'Invalid deployment command.' >&2
    exit 2
    ;;
esac
