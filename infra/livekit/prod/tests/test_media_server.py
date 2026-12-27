"""Media server for real classes (infra/livekit/prod, plan v1.2 PR 5B): templates render with test values and
nothing is left to fill in; render-config.sh refuses placeholders and weak secrets; the Compose file keeps the
rules (pinned images, host network, Valkey private, recorder behind a profile with limits, log rotation).

LIVEKIT_CADDY_IT=1 (CI builds irep-caddy-l4:test from caddy/Dockerfile) also runs `caddy validate` on the
rendered layer-4 config.
"""
import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

MEDIA = Path(__file__).resolve().parents[1]
SH = shutil.which("sh")
needs_sh = pytest.mark.skipif(SH is None, reason="needs a POSIX sh")

GOOD = {
    "LIVE_DOMAIN": "live.college.example.in",
    "TURN_DOMAIN": "turn.college.example.in",
    "PORTAL_DOMAIN": "portal.college.example.in",
    "ACME_EMAIL": "ops@college.example.in",
    "LIVEKIT_API_KEY": "APIa1b2c3d4e5f6",
    "LIVEKIT_API_SECRET": "s3cr3t+with/slashes&amp=" + "x" * 20,   # base64 characters and & must survive
    "VALKEY_PASSWORD": "v" * 64,
}
RECORDING = {
    "RECORDING_S3_ENDPOINT": "https://ns.compat.objectstorage.ap-mumbai-1.oraclecloud.com",
    "RECORDING_S3_REGION": "ap-mumbai-1",
    "RECORDING_S3_BUCKET": "irep-recordings",
    "RECORDING_S3_ACCESS_KEY": "ocid1access",
    "RECORDING_S3_SECRET_KEY": "bucket/secret+key=" + "y" * 20,
}


def render(tmp_path: Path, values: dict) -> subprocess.CompletedProcess:
    env_file = tmp_path / ".env"
    env_file.write_text("# test\n" + "".join(f"{k}={v}   # note\n" for k, v in values.items()), encoding="utf-8")
    out = tmp_path / "rendered"
    env = {**os.environ, "ENV_FILE": str(env_file), "OUT_DIR": str(out)}
    return subprocess.run([SH, str(MEDIA / "render-config.sh")], env=env, capture_output=True, text=True)


@needs_sh
def test_templates_render_with_test_values_and_nothing_is_left(tmp_path):
    r = render(tmp_path, {**GOOD, **RECORDING})
    assert r.returncode == 0, r.stderr
    out = tmp_path / "rendered"
    assert sorted(p.name for p in out.iterdir()) == ["caddy.json", "egress.yaml", "livekit.yaml", "valkey.conf"]
    for f in out.iterdir():
        text = f.read_text(encoding="utf-8")
        assert "CHANGE_ME" not in text and "${" not in text, f.name
    assert GOOD["LIVEKIT_API_SECRET"] not in r.stdout + r.stderr          # never printed
    assert RECORDING["RECORDING_S3_SECRET_KEY"] not in r.stdout + r.stderr

    lk = yaml.safe_load((out / "livekit.yaml").read_text(encoding="utf-8"))
    assert lk["keys"] == {GOOD["LIVEKIT_API_KEY"]: GOOD["LIVEKIT_API_SECRET"]}
    assert lk["webhook"] == {"api_key": GOOD["LIVEKIT_API_KEY"],
                             "urls": ["https://portal.college.example.in/api/v1/webhooks/livekit"]}
    assert lk["rtc"] == {"tcp_port": 7881, "port_range_start": 50000, "port_range_end": 60000, "use_external_ip": True}
    assert lk["turn"] == {"enabled": True, "domain": "turn.college.example.in", "tls_port": 5349,
                          "external_tls": True, "udp_port": 3478}
    assert lk["room"]["max_participants"] == 120
    assert lk["redis"] == {"address": "127.0.0.1:6379", "password": GOOD["VALKEY_PASSWORD"]}
    assert lk["prometheus"] == {"port": 6789} and "prometheus_port" not in lk    # v1.13.8 removed the old key

    eg = yaml.safe_load((out / "egress.yaml").read_text(encoding="utf-8"))
    assert eg["api_key"] == GOOD["LIVEKIT_API_KEY"] and eg["api_secret"] == GOOD["LIVEKIT_API_SECRET"]
    assert eg["ws_url"] == "ws://127.0.0.1:7880" and eg["redis"]["address"] == "127.0.0.1:6379"
    assert eg["storage"]["s3"] == {"access_key": "ocid1access", "secret": RECORDING["RECORDING_S3_SECRET_KEY"],
                                   "region": "ap-mumbai-1", "endpoint": RECORDING["RECORDING_S3_ENDPOINT"],
                                   "bucket": "irep-recordings"}

    valkey = (out / "valkey.conf").read_text(encoding="utf-8")
    assert "bind 127.0.0.1 ::1" in valkey and f"requirepass {GOOD['VALKEY_PASSWORD']}" in valkey

    caddy = json.loads((out / "caddy.json").read_text(encoding="utf-8"))
    assert caddy["apps"]["tls"]["certificates"]["automate"] == ["live.college.example.in", "turn.college.example.in"]
    main = caddy["apps"]["layer4"]["servers"]["main"]
    assert main["listen"] == [":443"]
    routes = {r["match"][0]["tls"]["sni"][0]: r["handle"][-1]["upstreams"][0]["dial"][0] for r in main["routes"]}
    assert routes == {"turn.college.example.in": "localhost:5349", "live.college.example.in": "localhost:7880"}


@needs_sh
@pytest.mark.parametrize("name,value,message", [
    ("LIVEKIT_API_SECRET", "CHANGE_ME", "LIVEKIT_API_SECRET still has CHANGE_ME"),
    ("LIVE_DOMAIN", "live.CHANGE_ME.in", "LIVE_DOMAIN still has CHANGE_ME"),
    ("LIVEKIT_API_SECRET", "short", "at least 32 characters"),
    ("VALKEY_PASSWORD", "tooshort", "at least 24 characters"),
    ("VALKEY_PASSWORD", "", "VALKEY_PASSWORD is empty"),
    ("TURN_DOMAIN", "live.college.example.in", "two different names"),
    ("PORTAL_DOMAIN", "https://portal.college.example.in", "names only"),
    ("LIVEKIT_API_KEY", "API:key", "must not contain"),
    ("LIVEKIT_API_SECRET", "has$dollar" + "x" * 30, "not allowed"),
])
def test_render_refuses_placeholders_and_weak_values(tmp_path, name, value, message):
    r = render(tmp_path, {**GOOD, name: value})
    assert r.returncode != 0 and message in r.stderr
    assert not (tmp_path / "rendered" / "livekit.yaml").exists()


@needs_sh
def test_without_recording_values_there_is_no_recorder_config(tmp_path):
    r = render(tmp_path, GOOD)
    assert r.returncode == 0, r.stderr
    assert sorted(p.name for p in (tmp_path / "rendered").iterdir()) == ["caddy.json", "livekit.yaml", "valkey.conf"]
    assert "egress.yaml not written" in r.stdout


@needs_sh
@pytest.mark.parametrize("over,message", [
    ({"RECORDING_S3_BUCKET": "irep-recordings"}, "set all five RECORDING_S3_* values, or none"),
    ({**RECORDING, "RECORDING_S3_ENDPOINT": "http://ns.example.in"}, "RECORDING_S3_ENDPOINT must be https://"),
    ({**RECORDING, "RECORDING_S3_SECRET_KEY": "CHANGE_ME"}, "RECORDING_S3_SECRET_KEY still has CHANGE_ME"),
])
def test_recording_values_are_all_or_nothing(tmp_path, over, message):
    r = render(tmp_path, {**GOOD, **over})
    assert r.returncode != 0 and message in r.stderr


@needs_sh
def test_render_refuses_a_missing_env_file(tmp_path):
    env = {**os.environ, "ENV_FILE": str(tmp_path / "nope"), "OUT_DIR": str(tmp_path / "out")}
    r = subprocess.run([SH, str(MEDIA / "render-config.sh")], env=env, capture_output=True, text=True)
    assert r.returncode != 0 and "cp .env.example .env" in r.stderr


def test_env_example_has_only_placeholders():
    env = (MEDIA / ".env.example").read_text(encoding="utf-8")
    for line in env.splitlines():
        if line.startswith(("LIVEKIT_API_KEY=", "LIVEKIT_API_SECRET=", "VALKEY_PASSWORD=")):
            assert line.split("=", 1)[1].split()[0] == "CHANGE_ME", line
        if line.startswith(("RECORDING_S3_ACCESS_KEY=", "RECORDING_S3_SECRET_KEY=")):
            assert line.split("=", 1)[1].split("#")[0].strip() == "", line


def test_compose_keeps_the_rules():
    compose = yaml.safe_load((MEDIA / "docker-compose.yml").read_text(encoding="utf-8"))
    services = compose["services"]
    assert set(services) == {"caddy", "livekit", "valkey", "egress"}
    for name, svc in services.items():
        assert svc["restart"] == "unless-stopped", name
        assert svc["logging"]["options"]["max-size"], name
        assert svc["network_mode"] == "host", name
        assert "ports" not in svc, name                                 # host network: the firewall decides
        image = svc["image"]
        assert ":" in image and not image.endswith(":latest"), name
        for mount in svc.get("volumes", []):
            if mount.startswith("./rendered/"):
                assert mount.endswith(":ro"), mount
    assert services["livekit"]["image"] == "livekit/livekit-server:v1.14.1"
    assert services["egress"]["image"] == "livekit/egress:v1.15.0"
    assert services["egress"]["profiles"] == ["recording"]
    assert services["egress"]["cpus"] and services["egress"]["mem_limit"]
    assert "profiles" not in services["livekit"]


def test_secrets_stay_out_of_git():
    root = MEDIA.parents[2]
    gitignore = (root / ".gitignore").read_text(encoding="utf-8")
    assert "infra/livekit/prod/rendered/" in gitignore and "\n.env\n" in gitignore
    assert not (MEDIA.parent / "livekit.prod.yaml").exists()           # the old v1.9 template is gone


@needs_sh
@pytest.mark.skipif(os.getenv("LIVEKIT_CADDY_IT") != "1", reason="needs docker and irep-caddy-l4:test (LIVEKIT_CADDY_IT=1)")
def test_caddy_accepts_the_rendered_layer4_config(tmp_path):
    assert render(tmp_path, {**GOOD, **RECORDING}).returncode == 0
    r = subprocess.run(["docker", "run", "--rm", "-v", f"{tmp_path / 'rendered'}:/cfg:ro", "irep-caddy-l4:test",
                        "caddy", "validate", "--config", "/cfg/caddy.json"], capture_output=True, text=True)
    # a panic prints its message first and a long stack after it: keep both ends
    assert r.returncode == 0, r.stderr[:1500] + "\n...\n" + r.stderr[-1500:]
