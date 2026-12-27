"""Check the LiveKit side of live classes without starting a class (docs/deploy/LIVEKIT_DEMO.md, LIVEKIT.md).

    docker compose run --rm api python ops/livekit_check.py
    docker compose run --rm api python ops/livekit_check.py --webhook-url https://demo.example.in/api/v1/webhooks/livekit

Each line says what it proves:
  1. settings  LIVE_CLASS_ADAPTER=livekit, URLs and keys filled in, not the dev defaults
  2. server    LIVEKIT_URL answers and accepts LIVEKIT_API_KEY / LIVEKIT_API_SECRET (RoomService ListRooms)
  3. webhook   the public webhook address reaches this API (an unsigned call gets the API's own 401, not the
               demo gate's or a proxy error)
  4. webhook_key  a call signed with LIVEKIT_API_KEY / LIVEKIT_API_SECRET is accepted there (an event for a room
               that is not ours: nothing is recorded). The media server signs with the same pair because
               render-config.sh writes it into both keys: and webhook.api_key (infra/livekit/prod)
  5. certificates  valid certificates for the LIVEKIT_URL name and, with --turn-domain, the TURN name (media server
               for real classes; LiveKit Cloud has no TURN name of ours)
  6. clock     the media server's clock is within 5 s of this one (tokens and webhooks carry expiry times;
               both sides allow 60 s, so 5 s is an early warning)
  7. presence_sync  LIVEKIT_PRESENCE_SYNC is on: joins and leaves no webhook brought are filled in from
               ListParticipants every LIVEKIT_PRESENCE_SYNC_SECONDS
In development a webhook address on this computer (localhost) is a warning, not a failure: LiveKit Cloud cannot
call it, and the presence sync records who is in class instead (up to LIVEKIT_PRESENCE_SYNC_SECONDS late).
Nothing secret is printed. ops/golive_check.py runs these when LIVE_CLASS_ADAPTER=livekit.
"""
import argparse
import email.utils
import json
import socket
import ssl
import sys
import time
from pathlib import Path
from typing import Callable, List, Optional, Tuple
from urllib.parse import urlparse

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core.config import settings
from services.livekit import _jwt, sign_webhook

DEV_KEY = "devkey"
DEV_SECRET = "irep_dev_livekit_secret_not_for_production"

HINTS = {
    "settings": "fill in LIVE_CLASS_ADAPTER=livekit, LIVEKIT_URL (https://...), LIVEKIT_WS_URL (wss://...), "
                "LIVEKIT_API_KEY and LIVEKIT_API_SECRET in .env, then docker compose up -d",
    "server": "LIVEKIT_URL is the https:// Project URL (not wss://); copy the key and secret again from "
              "LiveKit Cloud > Settings > API keys (the secret is shown only when the key is made)",
    "webhook": "LiveKit Cloud > Settings > Webhooks: the URL must be https://<APP_DOMAIN>/api/v1/webhooks/livekit; "
               "on the demo server the Caddyfile must let that path past the gate (infra/demo/Caddyfile)",
    "webhook_key": "the portal's LIVEKIT_API_KEY / LIVEKIT_API_SECRET differ from the pair this check signs with: "
                   "run it inside the API container (docker compose run --rm api python ops/livekit_check.py)",
    "certificates": "DNS A records for both names -> the media VM, ports 80/443 open in both firewalls, "
                    "then docker compose logs caddy on the media VM",
    "clock": "Linux: sudo timedatectl set-ntp true on both servers; Windows (development): w32tm /resync in an "
             "administrator prompt, or Settings > Time > Sync now",
    "presence_sync": "set LIVEKIT_PRESENCE_SYNC=true (the default) so a lost webhook does not cost a student attendance",
}
LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1", "0.0.0.0")
WARN = "warn"            # works here, but not as a real class needs it (development only)


def is_local(url: str) -> bool:
    host = (urlparse(url).hostname or "").lower()
    return host in LOCAL_HOSTS or host.endswith(".localhost")


def default_webhook_url() -> str:
    """The webhook address LiveKit should call. On the demo and production servers the API is served on
    PUBLIC_BASE_URL; in development PUBLIC_BASE_URL is the web app (:3000), so use the API itself."""
    base = settings.PUBLIC_BASE_URL.rstrip("/")
    if settings.ENVIRONMENT == "development" and is_local(base):
        base = "http://127.0.0.1:8000"
    return base + settings.API_V1_PREFIX + "/webhooks/livekit"


def check_presence_sync() -> str:
    if not settings.LIVEKIT_PRESENCE_SYNC:
        raise CheckFailed("LIVEKIT_PRESENCE_SYNC is off")
    return f"on, every {settings.LIVEKIT_PRESENCE_SYNC_SECONDS} s"
MAX_CLOCK_SKEW = 5.0


class CheckFailed(Exception):
    pass


def check_settings(environment: str) -> None:
    problems = []
    if settings.LIVE_CLASS_ADAPTER != "livekit":
        problems.append(f"LIVE_CLASS_ADAPTER is {settings.LIVE_CLASS_ADAPTER!r}, not 'livekit'")
    for name in ("LIVEKIT_URL", "LIVEKIT_WS_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"):
        if not getattr(settings, name):
            problems.append(f"{name} is empty")
    if environment != "development":
        if settings.LIVEKIT_API_KEY == DEV_KEY or settings.LIVEKIT_API_SECRET == DEV_SECRET:
            problems.append("the dev key or secret is still set")
        if settings.LIVEKIT_WS_URL and not settings.LIVEKIT_WS_URL.startswith("wss://"):
            problems.append("LIVEKIT_WS_URL must start with wss:// (browsers refuse ws:// on an https page)")
    if settings.LIVEKIT_URL.startswith(("ws://", "wss://")):
        problems.append("LIVEKIT_URL is the browser address; the API needs the https:// form")
    if problems:
        raise CheckFailed("; ".join(problems))


def check_server(client: httpx.Client, seen: Optional[dict] = None) -> str:
    url = settings.LIVEKIT_URL.rstrip("/") + "/twirp/livekit.RoomService/ListRooms"
    token = _jwt({"video": {"roomList": True}}, 60)
    try:
        r = client.post(url, json={}, headers={"Authorization": f"Bearer {token}"})
    except httpx.HTTPError as e:
        raise CheckFailed(f"cannot reach LIVEKIT_URL: {type(e).__name__}")
    if r.status_code in (401, 403):
        raise CheckFailed(f"the server refused the key or secret ({r.status_code})")
    if r.status_code != 200:
        raise CheckFailed(f"ListRooms answered {r.status_code}")
    if seen is not None:
        seen["date"], seen["at"] = r.headers.get("date"), time.time()
    try:
        rooms = (r.json() or {}).get("rooms") or []
    except ValueError:
        raise CheckFailed("ListRooms did not answer JSON: is LIVEKIT_URL a LiveKit server?")
    return f"{len(rooms)} room(s) open"


def check_webhook(client: httpx.Client, url: str) -> str:
    try:
        r = client.post(url, content=b"{}", headers={"Content-Type": "application/webhook+json"})
    except httpx.HTTPError as e:
        raise CheckFailed(f"cannot reach {url}: {type(e).__name__}")
    detail = ""
    try:
        detail = (r.json() or {}).get("detail", "")
    except ValueError:
        pass
    if r.status_code == 401 and detail == "Invalid signature":
        return "reaches the API, which refuses unsigned calls"
    if r.status_code == 401:
        raise CheckFailed("401 from something in front of the API (the demo gate?)")
    raise CheckFailed(f"answered {r.status_code}, expected the API's 401 for an unsigned call")


def check_webhook_key(client: httpx.Client, url: str) -> str:
    body = json.dumps({"event": "room_started", "id": "irep-livekit-check",
                       "room": {"name": "livekit-check-not-a-class"}, "createdAt": str(int(time.time()))}).encode()
    try:
        r = client.post(url, content=body, headers={"Authorization": sign_webhook(body),
                                                     "Content-Type": "application/webhook+json"})
    except httpx.HTTPError as e:
        raise CheckFailed(f"cannot reach {url}: {type(e).__name__}")
    if r.status_code == 200:
        return "a call signed with this key pair is accepted"
    raise CheckFailed(f"answered {r.status_code} to a signed call")


def tls_ok(host: str, port: int = 443) -> None:
    """Raises when the certificate for `host` is not valid (expired, wrong name, unknown issuer)."""
    ctx = ssl.create_default_context()
    with socket.create_connection((host, port), timeout=10) as raw:
        with ctx.wrap_socket(raw, server_hostname=host):
            pass


def check_certificates(turn_domain: str, verify: Callable[[str], None]) -> str:
    host = urlparse(settings.LIVEKIT_URL).hostname or ""
    names = [host] + ([turn_domain] if turn_domain else [])
    for name in names:
        try:
            verify(name)
        except (OSError, ssl.SSLError, ValueError) as e:
            raise CheckFailed(f"{name}: {type(e).__name__}: {str(e)[:120]}")
    return "valid for " + ", ".join(names) + ("" if turn_domain else " (no --turn-domain: TURN name not checked)")


def check_clock(seen: dict) -> str:
    if not seen.get("date"):
        raise CheckFailed("the server sent no Date header")
    try:
        theirs = email.utils.parsedate_to_datetime(seen["date"]).timestamp()
    except (TypeError, ValueError):
        raise CheckFailed("the server's Date header could not be read")
    skew = theirs - seen["at"]
    if abs(skew) > MAX_CLOCK_SKEW + 1:               # Date has 1 s resolution
        raise CheckFailed(f"the server's clock is {skew:+.0f} s from this one (limit {MAX_CLOCK_SKEW:.0f} s)")
    return f"within {MAX_CLOCK_SKEW:.0f} s"


def results(webhook_url: str, environment: str = settings.ENVIRONMENT, client: Optional[httpx.Client] = None,
            turn_domain: str = "", verify_tls: Optional[Callable[[str], None]] = None) -> List[Tuple[str, bool, str]]:
    """[(name, ok, message)]; a failed settings check stops the rest."""
    http = client or httpx.Client(timeout=10, follow_redirects=False)
    seen: dict = {}
    checks = [
        ("settings", lambda: check_settings(environment)),
        ("server", lambda: check_server(http, seen)),
        ("webhook", lambda: check_webhook(http, webhook_url)),
        ("webhook_key", lambda: check_webhook_key(http, webhook_url)),
        ("certificates", lambda: check_certificates(turn_domain, verify_tls or tls_ok)),
        ("clock", lambda: check_clock(seen)),
        ("presence_sync", check_presence_sync),
    ]
    out = []
    for name, check in checks:
        if name == "clock" and not any(n == "server" and ok for n, ok, _ in out):
            out.append((name, False, "skipped: the server did not answer"))
            continue
        try:
            note = check()
            if name == "webhook" and environment == "development" and is_local(webhook_url):
                out.append((name, WARN, f"{note}, but LiveKit Cloud cannot call {urlparse(webhook_url).hostname}: "
                                        "the presence sync records who is in class instead"))
                continue
            out.append((name, True, note or ""))
        except CheckFailed as e:
            out.append((name, False, f"{e} -> {HINTS[name]}"))
            if name == "settings":
                break
    return out


def run(webhook_url: str, environment: str = settings.ENVIRONMENT, client: Optional[httpx.Client] = None,
        turn_domain: str = "", verify_tls: Optional[Callable[[str], None]] = None) -> int:
    found = results(webhook_url, environment, client, turn_domain, verify_tls)
    for name, ok, msg in found:
        if ok == WARN:
            print(f"warn  {name}: {msg}")
        elif ok:
            print(f"ok    {name}" + (f": {msg}" if msg else ""))
        else:
            text, _, hint = msg.partition(" -> ")
            print(f"FAIL  {name}: {text}" + (f"\n      -> {hint}" if hint else ""))
    failed = sum(1 for _, ok, _ in found if not ok)
    warned = sum(1 for _, ok, _ in found if ok == WARN)
    print(f"{failed} check(s) failed" if failed else
          f"all checks passed ({warned} warning(s)): join a test class from two devices" if warned else
          "all checks passed: join a test class from two devices")
    return 1 if failed else 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--webhook-url", default=default_webhook_url(),
                    help="the address set in LiveKit Cloud > Settings > Webhooks (default: PUBLIC_BASE_URL, or this "
                         "computer's API on :8000 in development)")
    ap.add_argument("--turn-domain", default="", help="the media server's TURN name (turn.<domain>), to check its certificate")
    args = ap.parse_args()
    return run(args.webhook_url, turn_domain=args.turn_domain)


if __name__ == "__main__":
    sys.exit(main())
