#!/usr/bin/env bash
# Phase P0 spike (REAL_WORLD_LABS_SPEC.md v1.7, S9 and 13.7): does every tool and image the OCI pilot server needs
# exist for arm64? Run it ON the A1 (or any arm64 Linux with Docker). It installs nothing and pulls no images:
# it reads release listings and image manifests only.
#
#   bash infra/oci-free/scripts/arm64-check.sh            # writes scripts/out/arm64-check.md
#
# Review the result, then copy it to docs/labs/arm64-check.md. A "no" row needs the fallback the spec names
# (13.7) or a different tool before phase P1.
set -euo pipefail
PY="${PYTHON:-python3}"   # PYTHON=python where python3 is missing

OUT_DIR="$(cd "$(dirname "$0")" && pwd)/out"
OUT="$OUT_DIR/arm64-check.md"
mkdir -p "$OUT_DIR"

pass=0
fail=0
rows=()

row() { # name, result (yes/no/unknown), detail
  rows+=("| $1 | $2 | $3 |")
  if [ "$2" = "yes" ]; then pass=$((pass + 1)); else fail=$((fail + 1)); fi
}

# GitHub release assets: does the latest release have an asset whose name matches the pattern?
gh_asset() { # label, owner/repo, grep -E pattern
  local json names tag
  if ! json=$(curl -fsSL --max-time 30 "https://api.github.com/repos/$2/releases/latest"); then
    row "$1" unknown "could not read the latest release of $2"
    return
  fi
  tag=$(printf '%s' "$json" | "$PY" -c 'import json,sys; print(json.load(sys.stdin).get("tag_name",""))')
  names=$(printf '%s' "$json" | "$PY" -c 'import json,sys; print("\n".join(a["name"] for a in json.load(sys.stdin).get("assets",[])))')
  local hit
  hit=$(printf '%s\n' "$names" | grep -E "$3" | head -n1 || true)
  if [ -n "$hit" ]; then row "$1" yes "$tag: \`$hit\`"; else row "$1" no "$tag has no asset matching \`$3\`"; fi
}

# Container images: does the manifest list include linux/arm64?
image_arm64() { # label, image
  local m
  if ! m=$(timeout 30 docker manifest inspect "$2" 2>/dev/null); then
    row "$1" unknown "cannot read the manifest of \`$2\` (name, tag or registry access)"
    return
  fi
  if printf '%s' "$m" | grep -q '"architecture": *"arm64"'; then
    row "$1" yes "\`$2\` lists linux/arm64"
  else
    row "$1" no "\`$2\` has no linux/arm64 image"
  fi
}

# A plain URL that must exist (HEAD request).
url_exists() { # label, url
  if curl -fsSIL -o /dev/null "$2"; then row "$1" yes "$2"; else row "$1" no "$2 not found"; fi
}

# PyPI: does the latest release have a CPython 3.12 manylinux aarch64 wheel?
pypi_wheel() { # label, package
  local hit
  hit=$(curl -fsSL "https://pypi.org/pypi/$2/json" | "$PY" -c '
import json, sys
d = json.load(sys.stdin)
v = d["info"]["version"]
names = [f["filename"] for f in d["urls"]]
ok = [n for n in names if ("cp312" in n or "py3-none" in n) and ("aarch64" in n or "none-any" in n)]
print(f"{v}: {ok[0]}" if ok else "")
' || true)
  if [ -n "$hit" ]; then row "$1" yes "\`$hit\`"; else row "$1" no "no cp312 aarch64 wheel for $2 on PyPI"; fi
}

# ------------------------------------------------------------------ the host
arch=$(uname -m)
if [ "$arch" = "aarch64" ]; then row "This machine is arm64" yes "uname -m = $arch"; else row "This machine is arm64" no "uname -m = $arch (run this on the A1)"; fi
if command -v docker >/dev/null 2>&1; then row "Docker installed" yes "$(docker --version)"; else row "Docker installed" no "install Docker first (image checks need it)"; fi

# ------------------------------------------------------------------ host software
gh_asset "Sysbox CE (Docker & K8s isolation)" nestybox/sysbox 'linux_arm64\.deb$'
gh_asset "k3s (shared cluster, D10)" k3s-io/k3s '^k3s-arm64$'
gh_asset "kind (full-cluster fallback)" kubernetes-sigs/kind 'linux-arm64$'
gh_asset "code-server (IDE, F6)" coder/code-server 'arm64\.deb$'
gh_asset "OpenTofu (infra code)" opentofu/opentofu 'linux_arm64\.zip$'
url_exists "Helm arm64 binary" "https://get.helm.sh/helm-v3.16.3-linux-arm64.tar.gz"
url_exists "AWS CLI v2 aarch64" "https://awscli.amazonaws.com/awscli-exe-linux-aarch64.zip"

# ------------------------------------------------------------------ Python packages for the AI Notebook (CPU, D6)
pypi_wheel "PyTorch CPU (v1.1 tracks)" torch
pypi_wheel "scikit-learn" scikit-learn
pypi_wheel "pandas" pandas
pypi_wheel "moto (cloud emulator)" moto

# ------------------------------------------------------------------ images the server runs
# TODO(spec): pin Forgejo (LTS) and runner tags at build time; an "unknown" row usually means the tag moved.
if command -v docker >/dev/null 2>&1; then
  image_arm64 "PostgreSQL" postgres:16-alpine
  image_arm64 "Valkey" valkey/valkey:8-alpine
  image_arm64 "Keycloak" quay.io/keycloak/keycloak:26.0.7
  image_arm64 "ClamAV (Debian image; the Alpine clamav/clamav has no arm64)" clamav/clamav-debian:1.4
  image_arm64 "Caddy" caddy:2
  image_arm64 "JupyterHub" quay.io/jupyterhub/jupyterhub:5
  image_arm64 "Ubuntu 24.04 (lab image base)" ubuntu:24.04
  image_arm64 "Forgejo (git forge)" codeberg.org/forgejo/forgejo:11
  image_arm64 "Forgejo runner (CI)" code.forgejo.org/forgejo/runner:6
  image_arm64 "Registry (distribution)" registry:2
  image_arm64 "moto server" motoserver/moto:latest
  image_arm64 "Juice Shop (Cyber Range; runs on the x86 Micro, informational)" bkimminich/juice-shop:latest
fi

{
  echo "# arm64 check for the OCI A1 pilot server"
  echo
  echo "Run on $(hostname) ($(uname -m)), $(date -u +%Y-%m-%dT%H:%MZ). Script: \`infra/oci-free/scripts/arm64-check.sh\`."
  echo "Result: $pass yes, $fail no or unknown."
  echo
  echo "| Item | arm64 | Detail |"
  echo "|---|---|---|"
  printf '%s\n' "${rows[@]}"
  echo
  echo "Pinned versions above are what the script checked; record the ones you build with in docs/labs/versions.md."
} > "$OUT"

echo "Wrote $OUT ($pass yes, $fail no or unknown)"
[ "$fail" -eq 0 ]
