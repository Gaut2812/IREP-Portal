"""The college role may observe readiness and coordinate recruitment only."""
import pytest
from core.security import college_route_allowed
from core.config import settings

@pytest.mark.parametrize("method,path",[
    ("GET","/college/overview"),("GET","/college/readiness"),
    ("GET","/recruitment/college/requests"),("POST","/recruitment/college/requests/rq1/decision"),
    ("GET","/notifications"),("POST","/notifications/n1/read"),
    ("PUT","/notifications/preferences"),("POST","/support/tickets"),
])
def test_college_scope_allowed(method,path):
    assert college_route_allowed(method,settings.API_V1_PREFIX+path)

@pytest.mark.parametrize("method,path",[
    ("GET","/college/structure"),("POST","/college/batches"),
    ("POST","/college/batches/b1/trainers"),("DELETE","/college/batches/b1/trainers/t1"),
    ("POST","/college/students/invite"),("GET","/college/settings"),
    ("PUT","/college/settings"),("GET","/college/billing"),
    ("POST","/college/reports/generate"),("GET","/college/events"),
    ("GET","/college/messages"),("GET","/college/timetable"),
    ("GET","/trainer/batches"),("GET","/student/courses"),
    ("GET","/college/readiness-extra"),("POST","/college/readiness"),
    ("POST","/recruitment/employer/requests"),("POST","/recruitment/college/requests/rq1/decision/extra"),
])
def test_college_scope_denied(method,path):
    assert not college_route_allowed(method,settings.API_V1_PREFIX+path)


@pytest.mark.parametrize("role", ["college_admin", "placement_officer"])
def test_management_header_cannot_delegate_staff_authority(role):
    from fastapi.testclient import TestClient
    from sqlalchemy import select
    from core.database import SessionLocal
    from core.security import create_access_token
    from main import app
    from models.schema import Branch, Event, ReportRun, User
    client = TestClient(app)
    token = create_access_token({"sub": "usr_kavitha_01", "role": role, "college_id": "col_demo_001"})
    headers = {"Authorization": f"Bearer {token}", "X-IREP-College": "col_fictional_harbour"}

    def snapshot():
        with SessionLocal() as db:
            return [set(db.scalars(select(model.id))) for model in (Branch, Event, ReportRun, User)]

    before = snapshot()
    for path, body in [
        ("branches", {"name": "Restricted", "code": "DENY"}),
        ("users", {"name": "Restricted", "email": "denied@example.invalid", "role": "trainer"}),
        ("events", {"title_en": "Restricted", "starts_at": "2040-01-01T10:00:00", "audience": "parents"}),
        ("reports/generate", {"report_type": "progress"}),
    ]:
        assert client.post("/api/v1/college/" + path, headers=headers, json=body).status_code == 403
    assert snapshot() == before
