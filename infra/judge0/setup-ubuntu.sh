#!/usr/bin/env bash
# One-time setup of a DEDICATED Judge0 VM (Ubuntu 22.04, x86_64): docs/deploy/JUDGE0.md "Judge0 on its own VM".
#
#   ssh ubuntu@<vm> mkdir -p judge0                # from your PC; copy only these three (never your own judge0.conf)
#   scp infra/judge0/{docker-compose.yml,judge0.conf.example,setup-ubuntu.sh} ubuntu@<vm>:judge0/
#   ssh ubuntu@<vm>
#   cd ~/judge0 && sudo bash setup-ubuntu.sh       # installs Docker, switches to cgroup v1, writes judge0.conf
#   sudo reboot                                    # only if the script says so
#   cd ~/judge0 && sudo bash setup-ubuntu.sh       # again after the reboot: starts Judge0 and runs a smoke test
#
# Safe to re-run. Never run this on the database host or any machine with secrets (CLAUDE.md rule 10).
set -euo pipefail
cd "$(dirname "$0")"

say() { printf '\n== %s\n' "$*"; }
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ "$(uname -m)" = x86_64 ] || { echo "Judge0 1.13.1 images are x86_64 only; this VM is $(uname -m)"; exit 1; }
. /etc/os-release
[ "${VERSION_ID:-}" = "22.04" ] || echo "warning: written for Ubuntu 22.04, this is ${PRETTY_NAME:-unknown}"

say "1/4 Docker"
if ! docker compose version >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y ca-certificates curl openssl
  curl -fsSL https://get.docker.com | sh          # Docker's official install script: engine + compose plugin
fi
systemctl enable --now docker
docker compose version

say "2/4 cgroup v1 (Judge0's isolate sandbox needs it)"
if [ "$(stat -fc %T /sys/fs/cgroup)" = "cgroup2fs" ]; then
  # a grub.d drop-in survives cloud-image updates to /etc/default/grub
  cat > /etc/default/grub.d/99-judge0-cgroup-v1.cfg <<'EOF'
GRUB_CMDLINE_LINUX="$GRUB_CMDLINE_LINUX systemd.unified_cgroup_hierarchy=0"
EOF
  update-grub
  echo
  echo "cgroup v1 is set for the next boot. Now run:  sudo reboot"
  echo "then run this script again to start Judge0."
  exit 0
fi
echo "ok: cgroup v1 is active"

say "3/4 judge0.conf"
if [ ! -f judge0.conf ]; then
  sed -e "s/^AUTHN_TOKEN=.*/AUTHN_TOKEN=$(openssl rand -hex 24)/" \
      -e "s/^REDIS_PASSWORD=.*/REDIS_PASSWORD=$(openssl rand -hex 24)/" \
      -e "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" \
      judge0.conf.example > judge0.conf
  echo "written with fresh passwords and token"
fi
# Judge0's server runs as uid 1000 / gid 999 inside its image and reads /judge0.conf itself. A root-only file is
# silently ignored: it then looks for its database on localhost and restarts forever. Owner root, readable by gid 999.
chown root:999 judge0.conf
chmod 640 judge0.conf
if grep -qE '^[A-Z_]+=CHANGE_ME' judge0.conf; then echo "judge0.conf still has CHANGE_ME values"; exit 1; fi

say "4/4 start Judge0 and smoke test"
docker compose up -d
# server and worker read judge0.conf only at start: recreate them so a fixed or changed config is always picked up
docker compose up -d --force-recreate --no-deps server worker
TOKEN=$(grep '^AUTHN_TOKEN=' judge0.conf | cut -d= -f2-)
BIND=$(grep -s '^JUDGE0_BIND=' .env | cut -d= -f2- || true); BIND=${BIND:-127.0.0.1}
# first start: the server may restart once while Postgres initialises, so allow up to 4 minutes
for _ in $(seq 1 120); do curl -fs -H "X-Auth-Token: $TOKEN" "http://$BIND:2358/about" >/dev/null && break; sleep 2; done
RESULT=$(curl -fs -H "X-Auth-Token: $TOKEN" -H 'Content-Type: application/json' \
  "http://$BIND:2358/submissions?wait=true" \
  -d '{"language_id":71,"source_code":"print(6*7)"}' || true)
echo "$RESULT"
if echo "$RESULT" | grep -q '"stdout":"42\\n"'; then
  echo
  echo "Judge0 runs code on http://$BIND:2358"
  echo "Your AUTHN_TOKEN (put it in the API's JUDGE0_AUTH_TOKEN; keep it secret):"
  echo "  sudo grep AUTHN_TOKEN $(pwd)/judge0.conf"
else
  echo
  echo "Judge0 did not run the test program. Check: docker compose logs worker | tail -50"
  exit 1
fi
