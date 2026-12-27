"""ops/livekit_check.py and the demo stack's LiveKit Cloud settings (plan v1.2 PR 5A)."""
import email.utils
import json
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import httpx
import pytest
from fastapi.testclient import TestClient

from core.config import settings
from main import app
from ops import livekit_check
from services import livekit

ROOT = Path(__file__).resolve().parents[3]
WEBHOOK = "https://demo.example.in/api/v1/webhooks/livekit"


@pytest.fixture
def cloud(monkeypatch):
    for name, value in {"LIVE_CLASS_ADAPTER": "livekit", "LIVEKIT_URL": "https://irep-demo.livekit.cloud",
                        "LIVEKIT_WS_URL": "wss://irep-demo.livekit.cloud", "LIVEKIT_API_KEY": "APIcloudkey",
                        "LIVEKIT_API_SECRET": "cloud-secret-for-tests"}.items():
        monkeypatch.setattr(settings, name, value)


def now_header(offset=0.0):
    return email.utils.formatdate(time.time() + offset, usegmt=True)


def api_webhook(request):
    """The portal's answer: 401 unsigned, 200 when signed with the configured pair."""
    if livekit.verify_webhook(request.content, request.headers.get("authorization")):
        return httpx.Response(200, json={"success": True})
    return httpx.Response(401, json={"detail": "Invalid signature"})


def transport(server=None, hook=None, seen=None):
    def handle(request: httpx.Request):
        if seen is not None:
            seen.append(request)
        if request.url.path.endswith("/ListRooms"):
            return server(request) if server else httpx.Response(200, json={"rooms": [{"name": "irep-x"}]},
                                                                  headers={"Date": now_header()})
        return hook(request) if hook else api_webhook(request)
    return httpx.Client(transport=httpx.MockTransport(handle))


def certs_ok(host):
    pass


def check(client, turn_domain="turn.irep-demo.in", verify=certs_ok):
    return livekit_check.run(WEBHOOK, "demo", client, turn_domain=turn_domain, verify_tls=verify)


def test_all_checks_pass_and_nothing_secret_is_printed(cloud, capsys):
    seen = []
    assert check(transport(seen=seen)) == 0
    out = capsys.readouterr().out
    for line in ("ok    settings", "ok    server: 1 room(s) open", "ok    webhook:", "ok    webhook_key",
                 "ok    certificates: valid for irep-demo.livekit.cloud, turn.irep-demo.in", "ok    clock"):
        assert line in out, line
    assert "cloud-secret-for-tests" not in out
    rooms, hook, signed = seen
    assert "authorization" in signed.headers                   # signed with the configured pair
    assert str(rooms.url) == "https://irep-demo.livekit.cloud/twirp/livekit.RoomService/ListRooms"
    from jose import jwt
    claims = jwt.decode(rooms.headers["Authorization"][7:], "cloud-secret-for-tests", algorithms=["HS256"])
    assert claims["iss"] == "APIcloudkey" and claims["video"] == {"roomList": True}
    assert str(hook.url) == WEBHOOK and "authorization" not in hook.headers


@pytest.mark.parametrize("name,value,message", [
    ("LIVE_CLASS_ADAPTER", "fake", "not 'livekit'"),
    ("LIVEKIT_API_SECRET", "", "LIVEKIT_API_SECRET is empty"),
    ("LIVEKIT_API_KEY", "devkey", "dev key or secret"),
    ("LIVEKIT_WS_URL", "ws://irep-demo.livekit.cloud", "must start with wss://"),
    ("LIVEKIT_URL", "wss://irep-demo.livekit.cloud", "needs the https:// form"),
])
def test_settings_problems_stop_the_check(cloud, monkeypatch, capsys, name, value, message):
    monkeypatch.setattr(settings, name, value)
    seen = []
    assert check(transport(seen=seen)) == 1
    out = capsys.readouterr().out
    assert "FAIL  settings" in out and message in out
    assert seen == []                                          # nothing is called with bad settings


def test_wrong_keys_and_unreachable_server_fail(cloud, capsys):
    assert check(transport(server=lambda r: httpx.Response(401, text="no"))) == 1
    out = capsys.readouterr().out
    assert "refused the key or secret (401)" in out and "FAIL  clock: skipped" in out

    def down(request):
        raise httpx.ConnectError("refused", request=request)
    assert check(transport(server=down)) == 1
    out = capsys.readouterr().out
    assert "cannot reach LIVEKIT_URL: ConnectError" in out and "ok    webhook" in out


@pytest.mark.parametrize("response,message", [
    (httpx.Response(401, text="Open the demo in the browser first."), "in front of the API"),
    (httpx.Response(502, text="bad gateway"), "answered 502"),
    (httpx.Response(200, json={"success": True}), "answered 200"),
])
def test_webhook_must_get_the_apis_own_401(cloud, capsys, response, message):
    assert check(transport(hook=lambda r: response)) == 1
    assert message in capsys.readouterr().out


def test_the_check_matches_the_real_webhook_route(cloud, monkeypatch):
    """The API's unsigned answer is what the check expects, and a Cloud-signed call (same key) is accepted."""
    client = TestClient(app)
    r = client.post("/api/v1/webhooks/livekit", content=b"{}")
    assert r.status_code == 401 and r.json()["detail"] == "Invalid signature"
    body = json.dumps({"event": "room_started", "room": {"name": "not-an-irep-room"}}).encode()
    # what LiveKit sends: no "Bearer " prefix, sha256 claim = base64(sha256(body)), iss = the signing API key
    r = client.post("/api/v1/webhooks/livekit", content=body,
                    headers={"Authorization": livekit.sign_webhook(body), "Content-Type": "application/webhook+json"})
    assert r.status_code == 200


def test_demo_gate_lets_only_the_livekit_webhook_through():
    caddy = (ROOT / "infra/demo/Caddyfile").read_text(encoding="utf-8")
    block = re.search(r"@api_without_cookie \{(.*?)\n\t\}", caddy, re.S).group(1)
    exempt = re.findall(r"not path (\S+)", block)
    assert exempt == ["/api/v1/webhooks/livekit"]              # every other API call still needs the gate cookie


def test_demo_compose_passes_livekit_cloud_settings_without_values():
    compose = (ROOT / "infra/demo/docker-compose.yml").read_text(encoding="utf-8")
    assert "LIVE_CLASS_ADAPTER: ${LIVE_CLASS_ADAPTER:-fake}" in compose
    for name in ("LIVEKIT_URL", "LIVEKIT_WS_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"):
        assert f"{name}: ${{{name}:-}}" in compose                # value only from .env, never in git
    assert "LAB_MAX_RUNNING: ${LAB_MAX_RUNNING:-2}" in compose
    assert "LAB_MAX_RUNNING_DOCKER: ${LAB_MAX_RUNNING_DOCKER:-1}" in compose
    env = (ROOT / "infra/demo/.env.example").read_text(encoding="utf-8")
    assert re.search(r"^LIVEKIT_API_SECRET=\s", env, re.M)    # empty in the example


def test_webhook_signed_with_another_key_fails(cloud, capsys):
    """The portal's pair differs from the one the check signs with (e.g. run outside the API container)."""
    def other_key(request):
        if request.headers.get("authorization"):
            return httpx.Response(401, json={"detail": "Invalid signature"})
        return api_webhook(request)
    assert check(transport(hook=other_key)) == 1
    out = capsys.readouterr().out
    assert "ok    webhook:" in out and "FAIL  webhook_key: answered 401 to a signed call" in out


def test_bad_certificate_and_missing_turn_name(cloud, capsys):
    import ssl

    def bad(host):
        if host.startswith("turn."):
            raise ssl.SSLCertVerificationError("certificate verify failed: Hostname mismatch")
    assert check(transport(), verify=bad) == 1
    assert "FAIL  certificates: turn.irep-demo.in: SSLCertVerificationError" in capsys.readouterr().out
    assert check(transport(), turn_domain="") == 0
    assert "(no --turn-domain: TURN name not checked)" in capsys.readouterr().out


@pytest.mark.parametrize("offset,ok", [(3, True), (-4, True), (9, False), (-30, False)])
def test_server_clock_must_be_within_five_seconds(cloud, capsys, offset, ok):
    server = lambda r: httpx.Response(200, json={"rooms": []}, headers={"Date": now_header(offset)})
    assert check(transport(server=server)) == (0 if ok else 1)
    out = capsys.readouterr().out
    assert ("ok    clock" in out) if ok else ("FAIL  clock: the server's clock is" in out)


def test_golive_runs_the_livekit_check_only_for_livekit(cloud):
    from ops import golive_check
    calls = []

    def fake(url, environment, turn_domain=""):
        calls.append((url, turn_domain))
        return [("server", True, "1 room(s) open"), ("clock", False, "the server's clock is +9 s")]
    ok, msg = golive_check.check_livekit({"LIVEKIT_TURN_DOMAIN": "turn.college.in"}, settings, fake)
    assert not ok and msg == "clock: the server's clock is +9 s"
    assert calls == [(settings.PUBLIC_BASE_URL.rstrip("/") + "/api/v1/webhooks/livekit", "turn.college.in")]
    ok, msg = golive_check.check_livekit({}, settings, lambda *a, **k: [("server", True, "")])
    assert not ok and "LIVEKIT_TURN_DOMAIN is not set" in msg


LOCAL_HOOK = "http://127.0.0.1:8000/api/v1/webhooks/livekit"


def test_local_webhook_is_a_warning_in_development(cloud, capsys):
    """LiveKit Cloud cannot call this computer: the presence sync covers it, so it is not a failure."""
    client = transport()
    assert livekit_check.run(LOCAL_HOOK, "development", client, turn_domain="", verify_tls=certs_ok) == 0
    out = capsys.readouterr().out
    assert "warn  webhook:" in out and "cannot call 127.0.0.1" in out and "presence sync" in out
    assert "ok    presence_sync: on, every" in out
    assert "1 warning(s)" in out


def test_local_webhook_still_fails_outside_development(cloud, capsys):
    found = dict((n, ok) for n, ok, _ in livekit_check.results(
        LOCAL_HOOK, "production", transport(), turn_domain="", verify_tls=certs_ok))
    assert found["webhook"] is True                           # reachable here, but no warning outside development
    assert livekit_check.is_local(LOCAL_HOOK) and not livekit_check.is_local(WEBHOOK)


def test_presence_sync_off_fails(cloud, monkeypatch, capsys):
    monkeypatch.setattr(settings, "LIVEKIT_PRESENCE_SYNC", False)
    assert check(transport()) == 1
    assert "FAIL  presence_sync: LIVEKIT_PRESENCE_SYNC is off" in capsys.readouterr().out


def test_default_webhook_url_uses_the_api_in_development(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "http://localhost:3000")
    assert livekit_check.default_webhook_url() == "http://127.0.0.1:8000" + settings.API_V1_PREFIX + "/webhooks/livekit"
    monkeypatch.setattr(settings, "ENVIRONMENT", "demo")
    monkeypatch.setattr(settings, "PUBLIC_BASE_URL", "https://demo.example.in")
    assert livekit_check.default_webhook_url() == WEBHOOK
