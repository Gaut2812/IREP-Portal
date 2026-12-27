#!/bin/sh
# Run on the media VM after `docker compose up -d`. Exit 1 if anything is wrong. Prints no secrets.
# From the portal side also run:  docker compose run --rm api python ops/livekit_check.py --turn-domain turn.<domain>
# Then a test class with UDP blocked on the client (docs/deploy/LIVEKIT.md, "Video does not connect").
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ENV_FILE=${ENV_FILE:-$HERE/.env}
failed=0
ok()   { echo "ok    $1"; }
bad()  { echo "FAIL  $1"; echo "      -> $2"; failed=$((failed + 1)); }
val()  { awk -v k="$1" -F= '$1 == k { v = substr($0, length(k) + 2); sub(/[[:space:]]+#.*$/, "", v); print v }' "$ENV_FILE" | tail -1; }

[ -f "$ENV_FILE" ] || { echo "FAIL  no $ENV_FILE"; exit 1; }
LIVE_DOMAIN=$(val LIVE_DOMAIN)
TURN_DOMAIN=$(val TURN_DOMAIN)

# 1. config rendered, nothing left to fill in
if [ -s "$HERE/rendered/livekit.yaml" ] && ! grep -q 'CHANGE_ME\|\${' "$HERE"/rendered/*; then ok "config rendered"
else bad "config rendered" "run ./render-config.sh, then docker compose up -d"; fi

# 2. containers up
for s in caddy livekit valkey; do
  if docker compose -f "$HERE/docker-compose.yml" ps --status running --services 2>/dev/null | grep -qx "$s"; then ok "$s running"
  else bad "$s running" "docker compose logs $s"; fi
done

# 3. listening where they should, and Valkey / 7880 / metrics not on a public address
listening() { ss -H -ln"$1" 2>/dev/null | awk '{print $4}'; }
for p in 443 7881; do
  listening t | grep -q ":$p\$" && ok "tcp $p listening" || bad "tcp $p listening" "docker compose logs caddy livekit"
done
listening u | grep -q ":3478\$" && ok "udp 3478 (TURN) listening" || bad "udp 3478 (TURN) listening" "turn.enabled in rendered/livekit.yaml"
if listening t | grep ':6379$' | grep -qv '127.0.0.1:6379\|\[::1\]:6379'; then
  bad "valkey private" "Valkey must bind 127.0.0.1 only (rendered/valkey.conf)"
else ok "valkey private (127.0.0.1)"; fi
echo "      (7880, 5349 and 6789 listen on this VM: keep them closed in BOTH the cloud firewall and ufw/iptables)"

# 4. LiveKit answers locally and through Caddy with a valid certificate
[ "$(curl -fsS --max-time 5 http://127.0.0.1:7880 2>/dev/null)" = "OK" ] && ok "livekit answers on 127.0.0.1:7880" \
  || bad "livekit answers on 127.0.0.1:7880" "docker compose logs livekit"
[ "$(curl -fsS --max-time 10 "https://$LIVE_DOMAIN" 2>/dev/null)" = "OK" ] && ok "https://$LIVE_DOMAIN (certificate valid)" \
  || bad "https://$LIVE_DOMAIN (certificate valid)" "DNS A record for $LIVE_DOMAIN -> this VM, ports 80/443 open, docker compose logs caddy"

# 5. TURN name has its own valid certificate on 443
if echo | openssl s_client -connect "$TURN_DOMAIN:443" -servername "$TURN_DOMAIN" -verify_hostname "$TURN_DOMAIN" \
     -verify_return_error >/dev/null 2>&1; then ok "certificate for $TURN_DOMAIN"
else bad "certificate for $TURN_DOMAIN" "DNS A record for $TURN_DOMAIN -> this VM; Caddy gets it on first start (docker compose logs caddy)"; fi

# 6. clock in sync (tokens and webhooks are signed with expiry times)
if [ "$(timedatectl show -p NTPSynchronized --value 2>/dev/null)" = "yes" ]; then ok "clock synchronised (NTP)"
else bad "clock synchronised (NTP)" "sudo timedatectl set-ntp true"; fi

[ "$failed" -eq 0 ] && echo "all checks passed" || echo "$failed check(s) failed"
[ "$failed" -eq 0 ]
