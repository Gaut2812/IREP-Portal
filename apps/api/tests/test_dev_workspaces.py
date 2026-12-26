from fastapi.testclient import TestClient
import httpx
import pytest
from pydantic import SecretStr
from core.config import settings

from core.security import create_access_token
from main import app
from services.workspace_provider import provider

client = TestClient(app)
base = "/api/v1/dev/labs/workspaces"


@pytest.mark.parametrize("failure,code", [
    (None, "manager_key"), (403, "manager_auth"), (503, "docker_error"),
    (httpx.ConnectError, "manager_unreachable"), (httpx.ReadTimeout, "manager_timeout"),
    (502, "manager_response"),
])
def test_discovery_errors(monkeypatch, failure, code):
    def post(self, url, **kwargs):
        assert failure is not None
        assert url == "http://127.0.0.1:19841/"
        if isinstance(failure, int):
            return httpx.Response(failure, text="private upstream details")
        raise failure("private upstream details")

    monkeypatch.setattr(settings, "IREP_WORKSPACE_KEY", SecretStr("x" * 32 if failure else ""))
    monkeypatch.setattr(httpx.Client, "post", post)
    result = client.get(base, headers=auth("usr_priya_01", "student"))
    assert result.status_code == 503
    assert result.json()["detail"]["code"] == code
    assert "private upstream details" not in result.text
    assert "x" * 32 not in result.text


def auth(sub, role):
    claims = dict(sub=sub, role=role, college_id="col_demo_001", name="Demo")
    return {"Authorization": f"Bearer {create_access_token(claims)}"}


def test_workspace_bearer_scope_and_input(monkeypatch):
    class Capture:
        def request(self, action, **kw):
            return dict(operation=action, **kw)

    monkeypatch.setitem(app.dependency_overrides, provider, Capture)
    assert client.get(base).status_code == 401
    assert client.get(base, headers={"X-Demo-Role": "student"}).status_code == 401
    assert client.get(base + "/admin", headers={"X-Demo-Role": "irep_admin"}).status_code == 401
    teacher = auth("usr_arun_01", "trainer")
    student = auth("usr_priya_01", "student")
    assert client.get(base, headers=teacher).status_code == 403
    assert client.get(base + "/admin", headers=student).status_code == 403
    assert client.post(base + "/admin/x/stop", headers=student).status_code == 403
    start = base + "/start"
    project = dict(project="assignment-1", owner="someone-else", student="someone-else")
    response = client.post(start, json=project, headers=student)
    assert response.status_code == 200
    assert response.json()["student"] != project["student"]
    assert len(response.json()["owner"]) == 64
    assert client.post(base + "/gpu-request", json=project, headers=student).status_code == 422
    assert client.post(base + "/export", json=project, headers=teacher).status_code == 403
    assert client.post(base + "/export", json=project).status_code == 401
    assert client.get(base + "/projects", headers=teacher).status_code == 403
    assert client.get(base + "/projects", headers=student).json()["operation"] == "projects"
    assert client.post(start, json={"project": "../other"}, headers=student).status_code == 422
    assert client.post(base + "/preview", json=dict(project, port=8888), headers=student).status_code == 422
    origin = "http://p" + "f" * 32 + ".localhost:19842"
    assert client.get(base, headers=dict(student, origin=origin)).status_code == 403


def test_lab_screens_inputs(monkeypatch):
    """The lab screens: a bridge ticket per connection, tools without an editor server, and one notebook as a page."""
    class Capture:
        def request(self, action, **kw):
            return dict(operation=action, **kw)

    monkeypatch.setitem(app.dependency_overrides, provider, Capture)
    student, teacher = auth("usr_priya_01", "student"), auth("usr_arun_01", "trainer")
    ask = dict(project="p1", session="s1", owner="someone-else")
    assert client.post(base + "/bridge", json=ask).status_code == 401
    assert client.post(base + "/bridge", json=ask, headers=teacher).status_code == 403
    done = client.post(base + "/bridge", json=ask, headers=student).json()
    assert done["operation"] == "bridge" and len(done["owner"]) == 64  # The owner always comes from the token.

    def start(**more):
        return client.post(base + "/start", json=dict(project="p1", **more), headers=student).status_code
    assert start(profile="database", tool="ui") == 200
    assert start(profile="oracle", tool="ui") == 422 and start(tool="shell") == 422
    assert start(profile="torch", tool="lab", document="week 1/analysis.ipynb") == 200
    for path in ("/etc/passwd", "a.py", "..\\x.ipynb", "a\nb.ipynb"):
        assert start(profile="torch", tool="lab", document=path) == 422


def test_export_streams_and_reports_errors(monkeypatch):
    monkeypatch.setattr(settings, "IREP_WORKSPACE_KEY", SecretStr("x" * 32))
    replies = iter([httpx.Response(200, content=iter([b"PK-", b"data"])), httpx.Response(409, json={"detail": "Project volume missing"}),
                    httpx.Response(503, json={"detail": "private upstream details"})])
    real = httpx.Client
    monkeypatch.setattr("services.workspace_provider.httpx.Client",
                        lambda **kw: real(transport=httpx.MockTransport(lambda request: next(replies))))
    student = auth("usr_priya_01", "student")
    result = client.post(base + "/export", json={"project": "a"}, headers=student)
    assert result.status_code == 200 and result.content == b"PK-data"
    result = client.post(base + "/export", json={"project": "a"}, headers=student)
    assert result.status_code == 409 and result.json()["detail"] == "Project volume missing"
    result = client.post(base + "/export", json={"project": "a"}, headers=student)
    assert result.status_code == 503 and "private upstream details" not in result.text
