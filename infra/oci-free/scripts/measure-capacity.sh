#!/usr/bin/env bash
# Phase P0 spike (REAL_WORLD_LABS_SPEC.md v1.7, S5): measure real memory use on the A1 to replace the estimates in
# the spec's budget table and the limits in compose/oci.override.yml. Run it ON the A1 while the stack is up and
# a realistic load runs (sign-ins, a few lab sessions, one upload so ClamAV scans).
#
#   bash infra/oci-free/scripts/measure-capacity.sh 30        # sample for 30 minutes (default 10)
#
# Writes scripts/out/capacity.md: peak and average per container, the host's free memory, and how close each
# container came to its limit. Read-only: it only calls `docker stats` and reads /proc/meminfo.
set -euo pipefail

MINUTES="${1:-10}"
INTERVAL=10
OUT_DIR="$(cd "$(dirname "$0")" && pwd)/out"
OUT="$OUT_DIR/capacity.md"
RAW="$OUT_DIR/capacity-samples.tsv"
mkdir -p "$OUT_DIR"
: > "$RAW"

to_mib() { # "512.3MiB" / "1.2GiB" / "800KiB" / "12B" -> MiB (float)
  awk -v v="$1" 'BEGIN {
    n = v; sub(/[A-Za-z]+$/, "", n); u = v; sub(/^[0-9.]+/, "", u)
    f = (u == "GiB") ? 1024 : (u == "MiB") ? 1 : (u == "KiB") ? 1/1024 : (u == "B") ? 1/1048576 : (u == "GB") ? 953.67 : (u == "MB") ? 0.9537 : (u == "kB") ? 0.000931 : 1
    printf "%.1f", n * f }'
}

host_min_avail=""
samples=$(( MINUTES * 60 / INTERVAL ))
echo "Sampling every ${INTERVAL}s for ${MINUTES} min (${samples} samples)..."
for _ in $(seq 1 "$samples"); do
  docker stats --no-stream --format '{{.Name}}\t{{.MemUsage}}' | while IFS=$'\t' read -r name usage; do
    used="${usage%% / *}"
    limit="${usage##* / }"
    printf '%s\t%s\t%s\n' "$name" "$(to_mib "$used")" "$(to_mib "$limit")" >> "$RAW"
  done
  avail=$(awk '/MemAvailable/ {printf "%.0f", $2/1024}' /proc/meminfo)
  if [ -z "$host_min_avail" ] || [ "$avail" -lt "$host_min_avail" ]; then host_min_avail="$avail"; fi
  sleep "$INTERVAL"
done

total_mib=$(awk '/MemTotal/ {printf "%.0f", $2/1024}' /proc/meminfo)
{
  echo "# Measured memory on the OCI A1"
  echo
  echo "Host $(hostname), $(date -u +%Y-%m-%dT%H:%MZ), ${MINUTES} min, a sample every ${INTERVAL}s. Script: \`infra/oci-free/scripts/measure-capacity.sh\`."
  echo "Host memory ${total_mib} MiB; lowest MemAvailable seen ${host_min_avail} MiB."
  echo
  echo "| Container | Peak MiB | Average MiB | Limit MiB | Peak / limit |"
  echo "|---|---|---|---|---|"
  awk -F'\t' '
    { n[$1]++; s[$1] += $2; if ($2 > p[$1]) p[$1] = $2; l[$1] = $3 }
    END { for (c in n) printf "| %s | %.0f | %.0f | %.0f | %.0f%% |\n", c, p[c], s[c]/n[c], l[c], (l[c] > 0 ? 100*p[c]/l[c] : 0) }
  ' "$RAW" | sort -t'|' -k3 -rn
  echo
  echo "Next: set each limit in compose/oci.override.yml to about peak x 1.25, update the budget table in"
  echo "REAL_WORLD_LABS_SPEC.md (15.2) and the session seats in infra/labs/profiles/oci.yaml, then copy this file to docs/labs/capacity.md."
} > "$OUT"
echo "Wrote $OUT"
