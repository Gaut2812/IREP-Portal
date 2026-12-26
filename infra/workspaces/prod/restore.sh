#!/usr/bin/env bash
# Bring back volumes from a backup of prod/backup.sh.
#   prod/restore.sh <backup folder> <age key file>                       everything in the folder that is missing here
#   prod/restore.sh <backup folder> <age key file> irep-data-<id> …      only these volumes
# A volume that exists is never replaced. Remove it yourself first, when you are sure. Stop the manager to restore its ledger.
set -euo pipefail
BACKUP="${1:?usage: restore.sh <backup folder> <age key file> [volume …]}"; KEY="${2:?age key file}"; shift 2
IMAGE="${BACKUP_IMAGE:-irep-project-python:2}"
export MSYS_NO_PATHCONV=1
(cd "$BACKUP" && sha256sum -c --quiet SHA256SUMS) || { echo "The backup is damaged." >&2; exit 1; }
[ $# -gt 0 ] || set -- $(cd "$BACKUP" && ls ./*.tar.gz.age | sed 's#^\./##; s#\.tar\.gz\.age$##')
for v in "$@"; do [ -s "$BACKUP/$v.tar.gz.age" ] && age -d -i "$KEY" "$BACKUP/$v.tar.gz.age" >/dev/null || { echo "$v: missing, or the key does not open it. Nothing was restored." >&2; exit 1; }; done
for v in "$@"; do
  if docker volume inspect "$v" >/dev/null 2>&1; then echo "$v exists and stays as it is"; continue; fi
  docker volume create --label irep.managed=local "$v" >/dev/null
  if age -d -i "$KEY" "$BACKUP/$v.tar.gz.age" | docker run --rm -i --network none -u 0 --entrypoint bash -v "$v:/v" "$IMAGE" -c 'set -o pipefail; gzip -dc | tar --sparse --numeric-owner -xpf - -C /v'; then echo "$v restored"
  else docker volume rm "$v" >/dev/null; echo "$v could not be restored and was removed again" >&2; exit 1; fi
done
