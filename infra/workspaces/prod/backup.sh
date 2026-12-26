#!/usr/bin/env bash
# Encrypted backup of the lab server: every project (files, databases, notebooks, machines) and the manager's records.
#   prod/backup.sh                                   all projects
#   prod/backup.sh irep-data-<id> irep-home-<id>     only these volumes
# cron (root):  45 2 * * * /opt/irep/infra/workspaces/prod/backup.sh >> /var/log/irep-labs-backup.log 2>&1
#
# Files are encrypted with age while they are written. The private key is not on this server.
# A project that is open at that moment is copied while in use, as after a power cut; its next copy is clean.
# Restore: prod/restore.sh. The portal's own database (assignments, submissions, DSA code) is in infra/prod/backup.sh.
set -euo pipefail
cd "$(dirname "$0")"
envget() { { grep -E "^$1=" .env 2>/dev/null || true; } | tail -n1 | cut -d= -f2- | sed -E 's/[[:space:]]+#.*$//; s/[[:space:]]+$//'; }
DIR="${BACKUP_DIR:-$(envget BACKUP_DIR)}"; DIR="${DIR:-/var/backups/irep-labs}"
KEEP="$(envget BACKUP_KEEP_DAYS)"; KEEP="${KEEP:-7}"
RECIPIENT="${BACKUP_AGE_RECIPIENT:-$(envget BACKUP_AGE_RECIPIENT)}"
REMOTE="$(envget BACKUP_REMOTE)"
LEDGER="${LEDGER_VOLUME:-irep-workspaces_ledger}"
IMAGE="${BACKUP_IMAGE:-irep-project-python:2}"  # On every lab server, with GNU tar.
case "$RECIPIENT" in age1*) ;; *) echo "BACKUP_AGE_RECIPIENT is not an age public key: refusing to write an unencrypted backup." >&2; exit 2 ;; esac
command -v age >/dev/null || { echo "age is not installed: sudo apt-get install -y age" >&2; exit 2; }
export MSYS_NO_PATHCONV=1
umask 077
OUT="$DIR/$(date +%Y-%m-%d_%H%M%S)"
mkdir -p "$OUT"
if [ $# -gt 0 ]; then VOLUMES="$*"; else VOLUMES="$LEDGER $(docker volume ls -q --filter label=irep.managed=local | grep -E '^irep-(data|home)-[a-f0-9]{64}$' || true)"; fi
failed=0
for v in $VOLUMES; do
  # Sparse, because the disk file of a machine is mostly empty. Exit code 1 of tar means "a file changed while it was read".
  if ! docker run --rm --network none -u 0 --entrypoint bash -v "$v:/v:ro" "$IMAGE" -c 'set -o pipefail; { tar --sparse --numeric-owner -cf - -C /v .; [ $? -le 1 ]; } | gzip -1' | age -r "$RECIPIENT" -o "$OUT/$v.tar.gz.age"; then failed=1; echo "$v could not be saved" >&2; fi
  # Only the header is readable without the key. A real backup is never as small as the header alone.
  [ "$(head -c 21 "$OUT/$v.tar.gz.age")" = "age-encryption.org/v1" ] && [ "$(wc -c < "$OUT/$v.tar.gz.age")" -gt 200 ] || { failed=1; echo "$v: the file is empty or not encrypted" >&2; }
done
(cd "$OUT" && sha256sum ./*.age > SHA256SUMS)
[ $failed = 0 ] || { echo "[$(date -Is)] NOT complete: $OUT" >&2; exit 1; }
if [ $# -eq 0 ]; then
  find "$DIR" -mindepth 1 -maxdepth 1 -type d -mtime +"$((KEEP - 1))" -exec rm -rf {} +
  if [ -n "$REMOTE" ]; then case "$REMOTE" in *@*:*) rsync -a --delete "$DIR/" "$REMOTE/" ;; *) rclone sync "$DIR" "$REMOTE" ;; esac; fi
fi
echo "[$(date -Is)] saved $(ls "$OUT"/*.age | wc -l) volumes, $(du -sh "$OUT" | cut -f1): $OUT"
