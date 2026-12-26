"""The Virtual Labs outside development: off by default, strict addresses, and no development helpers."""
import os
import pathlib
import subprocess
import sys

import pytest

from core.config import settings
from services import workspace_provider

API = pathlib.Path(__file__).resolve().parents[1]
GOOD = dict(WORKSPACES_ENABLED=True, WORKSPACE_PUBLIC_ORIGIN="https://irep-labs.example", PUBLIC_BASE_URL="https://portal.example.in", WORKSPACE_MANAGER_URL="http://10.8.0.2:19841")


def configure(monkeypatch, key="k" * 40, **over):
    for name, value in {**GOOD, **over}.items():
        monkeypatch.setattr(settings, name, value)
    monkeypatch.setattr(settings, "IREP_WORKSPACE_KEY", type(settings.IREP_WORKSPACE_KEY)(key))


def test_a_complete_configuration_passes(monkeypatch):
    configure(monkeypatch)
    assert workspace_provider.problems() == []


@pytest.mark.parametrize("over,needle", [
    (dict(key="short"), "IREP_WORKSPACE_KEY"), (dict(WORKSPACE_PUBLIC_ORIGIN="http://irep-labs.example"), "https address of the lab domain"),
    (dict(WORKSPACE_PUBLIC_ORIGIN="http://localhost:19842"), "https address of the lab domain"), (dict(WORKSPACE_PUBLIC_ORIGIN="https://labs.portal.example.in"), "portal's own domain"),
    (dict(WORKSPACE_PUBLIC_ORIGIN="https://portal.example.in"), "portal's own domain"), (dict(WORKSPACE_PUBLIC_ORIGIN="https://example.in"), "portal's own domain"),
    (dict(WORKSPACE_MANAGER_URL="http://8.8.8.8:19841"), "WORKSPACE_MANAGER_URL"), (dict(WORKSPACE_MANAGER_URL="http://labs.example.com:19841"), "WORKSPACE_MANAGER_URL")])
def test_each_unsafe_setting_is_named(monkeypatch, over, needle):
    configure(monkeypatch, **over)
    found = workspace_provider.problems()
    assert len(found) == 1 and needle in found[0], found


def test_only_names_of_the_lab_server_are_lab_addresses(monkeypatch):
    configure(monkeypatch)
    name = "p" + "0" * 32
    assert workspace_provider.is_lab_address(f"https://{name}.irep-labs.example/x")
    for other in (f"https://{name}.irep-labs.example.evil.in", "https://www.irep-labs.example", "https://portal.example.in", ""):
        assert not workspace_provider.is_lab_address(other)


def paths(**env):
    """The routes of a fresh process, because they are chosen at start-up."""
    code = "import main; print('\\n'.join(sorted({getattr(r, 'path', '') for r in main.app.routes} | set(main.app.openapi()['paths']))))"
    done = subprocess.run([sys.executable, "-c", code], cwd=API, env={**os.environ, **env}, capture_output=True, text=True, timeout=120)
    assert done.returncode == 0, done.stderr[-1500:]
    return done.stdout.split()


def test_public_installations_have_labs_only_when_switched_on():
    off, on = paths(ENVIRONMENT="demo", WORKSPACES_ENABLED="false"), paths(ENVIRONMENT="demo", WORKSPACES_ENABLED="true")
    assert not [p for p in off if "virtual-labs" in p or "/dev/" in p]
    assert "/api/v1/virtual-labs/workspaces/start" in on or any(p.startswith("/api/v1/virtual-labs/workspaces") for p in on)
    assert not [p for p in on if "/dev/" in p or "preset" in p]


def test_the_services_agree_on_the_lab_domain():
    """The gateway refuses to start with a mix of local and public addresses. That needs Node, so the rule itself is read here."""
    folder = API.parents[1] / "infra" / "workspaces"
    gateway, manager = (folder / "gateway.mjs").read_text(encoding="utf8"), (folder / "manager.py").read_text(encoding="utf8")
    assert "must both be local addresses, or both https addresses" in gateway and "localhost:19842\"" not in manager.split("def access")[1]
    compose = (folder / "prod" / "compose.yml").read_text(encoding="utf8")
    assert "ports: !override []" in compose and "${MANAGER_BIND:?" in compose and "privileged" not in compose
