"""ops/judge0_check.py against a faked Judge0, and the Judge0 compose file's network exposure."""
import base64
import re
import sys
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import httpx
import pytest

from ops import judge0_check
from services import judge0_service

ROOT = Path(__file__).resolve().parents[3]
b64 = lambda s: base64.b64encode(s.encode()).decode()
unb64 = lambda s: base64.b64decode(s).decode() if s else ""


class FakeJudge0Server:
    """A Judge0 1.13.1 that runs nothing but answers like one. `network_open` makes the sandbox reach the internet."""
    network_open = False
    token = "tok"

    def __init__(self, *a, **k):
        self.batch = {}
    def __enter__(self): return self
    def __exit__(self, *a): return False

    def _ok(self, method, url, body, status=200):
        return httpx.Response(status, json=body, request=httpx.Request(method, url))

    @staticmethod
    def _execute(source: str, stdin: str) -> dict:
        if "while True" in source:
            return {"status": {"id": 5, "description": "Time Limit Exceeded"}}
        if "socket" in source:
            return {"status": {"id": 3}, "stdout": b64("open\n" if FakeJudge0Server.network_open else "blocked\n")}
        if "input()" in source:
            return {"status": {"id": 3}, "stdout": b64(f"{sum(map(int, stdin.split()))}\n")}
        return {"status": {"id": 3}, "stdout": b64("42\n")}

    def get(self, url, headers=None, params=None):
        if (headers or {}).get("X-Auth-Token") != self.token:
            return self._ok("GET", url, {"error": "Authentication failed."}, 401)
        if url.endswith("/about"):
            return self._ok("GET", url, {"version": "1.13.1"})
        if url.endswith("/languages"):
            return self._ok("GET", url, [{"id": 71, "name": "Python (3.8.1)"}, {"id": 62, "name": "Java (OpenJDK 13.0.1)"},
                                         {"id": 54, "name": "C++ (GCC 9.2.0)"}, {"id": 63, "name": "JavaScript (Node.js 12.14.0)"}])
        if "/submissions/batch" in url:
            return self._ok("GET", url, {"submissions": [{"token": t, **FakeJudge0Server.done[t]}
                                                         for t in params["tokens"].split(",")]})
        raise AssertionError(url)

    done = {}

    def post(self, url, json=None, headers=None):
        assert headers.get("X-Auth-Token") == self.token
        if "/submissions/batch" in url:
            tokens = []
            for i, sub in enumerate(json["submissions"]):
                t = f"b{len(FakeJudge0Server.done)}"
                FakeJudge0Server.done[t] = self._execute(unb64(sub["source_code"]), unb64(sub["stdin"]))
                tokens.append({"token": t})
            return self._ok("POST", url, tokens, 201)
        assert json["enable_network"] is False
        return self._ok("POST", url, self._execute(unb64(json["source_code"]), unb64(json["stdin"])))


@pytest.fixture
def judge0(monkeypatch):
    FakeJudge0Server.network_open, FakeJudge0Server.done = False, {}
    monkeypatch.setattr(httpx, "Client", FakeJudge0Server)
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_POLL_SECONDS", 0.0)
    return FakeJudge0Server


def test_a_healthy_judge0_passes_every_check(judge0, capsys):
    assert judge0_check.run("http://judge0:2358", "tok") == 0
    out = capsys.readouterr().out
    for name in ("reach", "auth", "languages", "sandbox", "java", "cpp", "javascript", "batch", "network", "time"):
        assert f"ok    {name}" in out
    assert "all checks passed" in out


def test_a_sandbox_with_network_fails(judge0, capsys):
    judge0.network_open = True
    assert judge0_check.run("http://judge0:2358", "tok") == 1
    assert "FAIL  network" in capsys.readouterr().out


def test_a_wrong_token_stops_at_reach(judge0, capsys):
    assert judge0_check.run("http://judge0:2358", "wrong") == 1
    out = capsys.readouterr().out
    assert "FAIL  reach" in out and "ok    sandbox" not in out


def test_judge0_is_never_published_on_every_interface_by_default():
    compose = (ROOT / "infra/judge0/docker-compose.yml").read_text(encoding="utf-8")
    ports = re.findall(r'^\s*-\s*"([^"]*:2358)"', compose, flags=re.M)
    assert ports == ["${JUDGE0_BIND:-127.0.0.1}:2358:2358"]


def test_the_vm_setup_keeps_secrets_private_and_the_network_off():
    script = (ROOT / "infra/judge0/setup-ubuntu.sh").read_text(encoding="utf-8")
    assert "systemd.unified_cgroup_hierarchy=0" in script
    # Judge0 (uid 1000, gid 999) must be able to read its config, but nobody else
    assert "chown root:999 judge0.conf" in script and "chmod 640 judge0.conf" in script
    conf = (ROOT / "infra/judge0/judge0.conf.example").read_text(encoding="utf-8")
    assert "ENABLE_NETWORK=false" in conf and "ALLOW_ENABLE_NETWORK=false" in conf
