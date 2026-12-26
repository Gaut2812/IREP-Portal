"""Opt in only with a disposable seed and an idle local Compose seat."""
import os
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient

from main import app

pytestmark = pytest.mark.skipif(os.environ.get("IREP_DOCKER_CHECK") != "1", reason="Local Docker test")
api = "/api/v1/dev/labs/workspaces"
client = TestClient(app)


def login(identifier, role="student"):
    response = client.post("/api/v1/auth/login", json={
        "role": role, "identifier": identifier, "password": "password123",
    })
    assert response.status_code == 200
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def test_local_seat_and_protected_volume():
    first = login("priya.r@demo.edu")
    second = login("learner.harbour@demo.invalid")
    admin = login("staff@irep.demo", "admin")
    project = uuid4().hex

    def operation(headers, action, **fields):
        return client.post(f"{api}/{action}", headers=headers, json=dict(project=project, **fields))

    def start(headers, content):
        result = operation(headers, "start", files=[dict(path="src/main.py", text=content)])
        assert result.status_code == 200, result.json().get("detail")
        return result.json()

    def contents(headers):
        rows = operation(headers, "snapshot").json()["files"]
        return next(row["text"] for row in rows if row["path"] == "src/main.py")

    assert client.get(api, headers=first).json()["busy"] is False
    try:
        grant = start(first, "first")
        session = grant["session"]["session"]
        assert operation(second, "status", session=session).status_code == 409
        assert operation(second, "snapshot").json()["files"] is None
        # A second student works at the same time. The same student gets one workspace.
        start(second, "second")
        other = client.post(f"{api}/start", headers=first, json=dict(project=uuid4().hex))
        assert other.status_code == 409
        assert operation(second, "stop").status_code == 200
        assert operation(first, "status", session=session).status_code == 200
        host = grant["origin"].split("//")[1]
        with httpx.Client(base_url="http://127.0.0.1:19842", trust_env=False) as gateway:
            headers = {"Host": host, "Origin": grant["origin"], "Connection": "Upgrade", "Upgrade": "websocket",
                       "Sec-WebSocket-Version": "13", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ=="}
            assert gateway.get("/", headers=headers).status_code == 403
            form = {"ticket": grant["ticket"]}
            headers = {"Host": host, "Origin": "http://unrelated.invalid"}
            assert gateway.post("/__irep", headers=headers, data=form).status_code == 403
            headers["Origin"] = os.getenv("IREP_PORTAL_ORIGIN", "http://localhost:3018")
            response = gateway.post("/__irep", headers=headers, data=form)
            assert response.status_code == 303
            assert "HttpOnly" in response.headers["set-cookie"]
            assert gateway.post("/__irep", headers=headers, data=form).status_code == 403
        assert client.post(f"{api}/admin/{session}/stop", headers=admin).status_code == 200
        assert operation(first, "status", session=session).status_code == 409
        start(second, "second")
        assert contents(second) == "second"
        assert operation(second, "stop").status_code == 200
        fresh = login("priya.r@demo.edu")
        start(fresh, "do not overwrite existing files")
        assert contents(fresh) == "first"
        assert contents(second) == "second"
    finally:
        for actor in (first, second):
            operation(actor, "delete")
