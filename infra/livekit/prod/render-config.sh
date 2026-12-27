#!/bin/sh
# Fill templates/*.tmpl from .env into rendered/ (owner-only), refusing placeholders and weak secrets.
#   ./render-config.sh            # uses ./.env
#   ENV_FILE=/path/.env OUT_DIR=/tmp/out ./render-config.sh   # (tests)
# Re-run after every .env change, then: docker compose up -d
set -eu

HERE=$(cd "$(dirname "$0")" && pwd)
ENV_FILE=${ENV_FILE:-$HERE/.env}
OUT_DIR=${OUT_DIR:-$HERE/rendered}
VARS="LIVE_DOMAIN TURN_DOMAIN PORTAL_DOMAIN ACME_EMAIL LIVEKIT_API_KEY LIVEKIT_API_SECRET VALKEY_PASSWORD"
REC_VARS="RECORDING_S3_ENDPOINT RECORDING_S3_REGION RECORDING_S3_BUCKET RECORDING_S3_ACCESS_KEY RECORDING_S3_SECRET_KEY"

fail() { echo "render-config: $*" >&2; exit 1; }

[ -f "$ENV_FILE" ] || fail "no $ENV_FILE (cp .env.example .env, then fill it in)"

# read KEY=VALUE lines without running the file as a script; strip a trailing "# comment" and quotes
value_of() {
  awk -v k="$1" '
    /^[[:space:]]*#/ || !/=/ { next }
    { key = $0; sub(/=.*/, "", key); gsub(/[[:space:]]/, "", key) }
    key == k {
      v = $0; sub(/^[^=]*=/, "", v); sub(/[[:space:]]+#.*$/, "", v)
      gsub(/^[[:space:]]+|[[:space:]]+$/, "", v)
      if (v ~ /^".*"$/ || v ~ /^'\''.*'\''$/) v = substr(v, 2, length(v) - 2)
      found = v
    }
    END { printf "%s", found }' "$ENV_FILE"
}

for name in $VARS; do
  v=$(value_of "$name")
  [ -n "$v" ] || fail "$name is empty in $ENV_FILE"
  case "$v" in *CHANGE_ME*|*change_me*) fail "$name still has CHANGE_ME" ;; esac
  case "$v" in *'$'*|*'"'*|*"'"*|*'\'*|*' '*) fail "$name has a space, quote, \$ or \\ (not allowed)" ;; esac
  export "$name=$v"
done

# recording values: all empty (no recorder: egress.yaml is not written) or all set
rec_set=0
for name in $REC_VARS; do
  v=$(value_of "$name")
  case "$v" in *CHANGE_ME*|*change_me*) fail "$name still has CHANGE_ME" ;; esac
  case "$v" in *'$'*|*'"'*|*"'"*|*'\'*|*' '*) fail "$name has a space, quote, \$ or \\ (not allowed)" ;; esac
  [ -n "$v" ] && rec_set=$((rec_set + 1))
  export "$name=$v"
done
case "$rec_set" in 0|5) ;; *) fail "set all five RECORDING_S3_* values, or none (no recording)" ;; esac
[ "$rec_set" -eq 0 ] || case "$RECORDING_S3_ENDPOINT" in https://*) ;; *) fail "RECORDING_S3_ENDPOINT must be https://" ;; esac

[ "${#LIVEKIT_API_SECRET}" -ge 32 ] || fail "LIVEKIT_API_SECRET must be at least 32 characters (openssl rand -base64 36)"
[ "${#VALKEY_PASSWORD}" -ge 24 ] || fail "VALKEY_PASSWORD must be at least 24 characters (openssl rand -hex 32)"
case "$LIVEKIT_API_KEY" in *:*|*/*) fail "LIVEKIT_API_KEY must not contain : or /" ;; esac
[ "$LIVE_DOMAIN" != "$TURN_DOMAIN" ] || fail "LIVE_DOMAIN and TURN_DOMAIN must be two different names"
for d in "$LIVE_DOMAIN" "$TURN_DOMAIN" "$PORTAL_DOMAIN"; do
  case "$d" in *://*|*/*) fail "domains are names only, without https:// or a path: $d" ;; esac
done

umask 077
mkdir -p "$OUT_DIR"
rm -f "$OUT_DIR/egress.yaml"
for tmpl in "$HERE"/templates/*.tmpl; do
  out="$OUT_DIR/$(basename "$tmpl" .tmpl)"
  if [ "$(basename "$tmpl")" = "egress.yaml.tmpl" ] && [ "$rec_set" -eq 0 ]; then
    echo "render-config: no RECORDING_S3_* values: egress.yaml not written (no recorder)"
    continue
  fi
  # replace ${NAME} for the names above only, from the environment (values may hold / + = and &)
  awk -v names="$VARS $REC_VARS" '
    BEGIN { n = split(names, list, " ") }
    {
      line = $0
      for (i = 1; i <= n; i++) {
        token = "${" list[i] "}"
        while ((p = index(line, token)) > 0)
          line = substr(line, 1, p - 1) ENVIRON[list[i]] substr(line, p + length(token))
      }
      print line
    }' "$tmpl" > "$out.tmp"
  if grep -q 'CHANGE_ME\|\${' "$out.tmp"; then
    rm -f "$out.tmp"
    fail "$(basename "$out") still has a placeholder after rendering"
  fi
  mv "$out.tmp" "$out"
  chmod 600 "$out"
done
# the containers read these as their own users; the folder stays closed to everyone else on the VM
chmod 644 "$OUT_DIR"/*
chmod 700 "$OUT_DIR"
echo "render-config: wrote $(ls "$OUT_DIR" | tr '\n' ' ')to $OUT_DIR"
