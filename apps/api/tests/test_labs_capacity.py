"""Host capacity for the demo server (LiveKit build plan PR 5A): the OCI A1 runs at most two labs at once, at most
one of them Docker & K8s. LAB_MAX_RUNNING and LAB_MAX_RUNNING_DOCKER count live labs on the whole host (every
college); 0 means no limit, the default. A full host answers 503 LABS_UNAVAILABLE with a retry time, so the
contract's error codes stay as they are."""
import datetime
import sys
import uuid
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from core.config import settings
from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import LabSession, Notification, Student, UsageLedger
from services.labs_portal import lab_items

client = TestClient(app)
BASE = "/api/v1/labs"
PRIYA_ID = "std_priya_01"
PRIYA = {"Authorization": "Bearer " + create_access_token(
    {"sub": "usr_priya_01", "role": "student", "college_id": "col_demo_001", "name": "Priya R"})}
TAG = "capacity-test"


def _start(kind, stop_active=False):
    return client.post(f"{BASE}/lab-sessions", json={"kind": kind, "stopActive": stop_active},
                       headers={**PRIYA, "Idempotency-Key": f"{TAG}-{uuid.uuid4().hex[:12]}"})


@pytest.fixture
def host(monkeypatch):
    """host(linux=n, docker=m): that many labs already running for other students; Priya has none."""
    monkeypatch.setattr(settings, "LAB_MAX_RUNNING", 2)
    monkeypatch.setattr(settings, "LAB_MAX_RUNNING_DOCKER", 1)
    db = SessionLocal()
    try:
        for s in db.execute(select(LabSession).where(LabSession.status.in_(["starting", "running"]))).scalars():
            s.status, s.stopped_at, s.stop_reason = "stopped", datetime.datetime.now(), "user"   # an empty host
        db.commit()
        labs = lab_items(db, "col_demo_001")
        others = db.execute(select(Student.id).where(Student.college_id == "col_demo_001", Student.id != PRIYA_ID)
                            .order_by(Student.id).limit(4)).scalars().all()
    finally:
        db.close()

    def fill(linux=0, docker=0):
        db = SessionLocal()
        try:
            t = datetime.datetime.now()
            kinds = ["linux"] * linux + ["docker_k8s"] * docker
            for student_id, kind in zip(others, kinds):
                db.add(LabSession(id=f"ls_cap_{uuid.uuid4().hex[:12]}", college_id="col_demo_001", lab_id=labs[kind].id,
                                  student_id=student_id, status="running", provider="fake", mode="practice",
                                  idempotency_key=f"{TAG}-{uuid.uuid4().hex[:8]}", started_at=t,
                                  expires_at=t + datetime.timedelta(hours=1), last_active_at=t))
            db.commit()
        finally:
            db.close()

    yield fill
    db = SessionLocal()
    try:
        made = db.execute(select(LabSession.id).where(LabSession.idempotency_key.like(f"{TAG}-%"))).scalars().all()
        db.execute(delete(UsageLedger).where(UsageLedger.ref_id.in_(made or ["_"])))
        db.execute(delete(Notification).where(Notification.link.in_([f"/student/labs/sessions/{i}" for i in made] or ["_"])))
        db.execute(delete(LabSession).where(LabSession.id.in_(made or ["_"])))
        db.commit()
    finally:
        db.close()


def test_second_docker_lab_waits_but_a_linux_lab_starts(host):
    host(docker=1)
    r = _start("docker_k8s")
    assert r.status_code == 503, r.text
    body = r.json()["error"]
    assert body["code"] == "LABS_UNAVAILABLE" and body["retryAfterSec"] > 0 and "in use" in body["message"]
    assert _start("linux").status_code == 202


def test_third_lab_waits_whatever_its_kind(host):
    host(linux=2)
    assert _start("linux").status_code == 503
    assert _start("docker_k8s").status_code == 503


def test_restarting_your_own_lab_does_not_count_against_you(host):
    host(linux=1)
    assert _start("linux").status_code == 202                       # host now full: 2 running
    assert _start("linux", stop_active=True).status_code == 202     # her own lab stops, so a place is free


def test_no_limit_by_default(host, monkeypatch):
    monkeypatch.setattr(settings, "LAB_MAX_RUNNING", 0)
    monkeypatch.setattr(settings, "LAB_MAX_RUNNING_DOCKER", 0)
    host(linux=2, docker=2)
    assert _start("docker_k8s").status_code == 202
