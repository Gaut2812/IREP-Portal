"""Labs v1.5 contract, slice 2 (plan M2): the practice session lifecycle at /api/v1/labs/lab-sessions.
Start (idempotent), read, stop, keepalive, extend, reset and notify-when-ready; the lab-agent is called after
commit through the outbox (labs.start, labs.stop, labs.reset, labs.notify_ready). Responses are checked against
apps/web/contracts/labs.openapi.yaml."""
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
from services import outbox
from services.lab_agent import get_lab_agent
from tests.labs_contract import assert_matches

client = TestClient(app)
BASE = "/api/v1/labs"
PRIYA_ID = "std_priya_01"


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


PRIYA = _h("usr_priya_01", "student")
ARUN = _h("usr_arun_01", "trainer")
OTHER_STUDENT = _h("usr_other_01", "student", "col_other_999")


def _start(kind="linux", stop_active=False, key=None, headers=PRIYA):
    return client.post(f"{BASE}/lab-sessions", json={"kind": kind, "stopActive": stop_active},
                       headers={**headers, "Idempotency-Key": key or f"test-{uuid.uuid4().hex[:12]}"})


def _drain():
    outbox.dispatch_pending(SessionLocal, limit=100_000)


@pytest.fixture(autouse=True)
def clean_priya_practice():
    """Each test starts with no live practice lab for Priya and removes the sessions it made."""
    since = datetime.datetime.now() - datetime.timedelta(seconds=1)
    db = SessionLocal()
    for s in db.execute(select(LabSession).where(LabSession.student_id == PRIYA_ID, LabSession.status.in_(["starting", "running"]),
                                                 LabSession.mode == "practice")).scalars():
        s.status, s.stopped_at, s.stop_reason = "stopped", datetime.datetime.now(), "user"
    db.commit()
    db.close()
    yield
    db = SessionLocal()
    made = db.execute(select(LabSession.id).where(LabSession.student_id == PRIYA_ID, LabSession.started_at >= since,
                                                  LabSession.idempotency_key.is_not(None))).scalars().all()
    if made:
        db.execute(delete(UsageLedger).where(UsageLedger.ref_id.in_(made)))
        db.execute(delete(Notification).where(Notification.link.in_([f"/student/labs/sessions/{i}" for i in made])))
        db.execute(delete(LabSession).where(LabSession.id.in_(made)))
    db.commit()
    db.close()


def test_start_is_idempotent_then_runs_and_stops():
    key = f"test-{uuid.uuid4().hex[:12]}"
    r = _start(key=key)
    assert r.status_code == 202, r.text
    s = r.json()
    assert_matches(s, "LabSession")
    assert (s["kind"], s["mode"], s["state"], s["idleStopAfterMin"], s["canExtend"]) == ("linux", "practice", "spawning", 20, False)
    assert _start(key=key).json()["sessionId"] == s["sessionId"]          # same key, same session

    _drain()                                                               # labs.start brings the machine up
    live = client.get(f"{BASE}/lab-sessions/{s['sessionId']}", headers=PRIYA).json()
    assert_matches(live, "LabSession")
    assert live["state"] == "running" and live["canExtend"] is True
    assert get_lab_agent().has(s["sessionId"])
    assert [x["sessionId"] for x in client.get(f"{BASE}/lab-sessions/active", headers=PRIYA).json()] == [s["sessionId"]]

    stopped = client.delete(f"{BASE}/lab-sessions/{s['sessionId']}", headers=PRIYA)
    assert stopped.status_code == 202
    assert_matches(stopped.json(), "LabSession")
    assert stopped.json()["state"] == "stopped" and stopped.json()["endReason"] == "user_stop"
    _drain()                                                               # labs.stop takes the machine down
    assert not get_lab_agent().has(s["sessionId"])
    db = SessionLocal()
    assert db.get(UsageLedger, f"ul_{s['sessionId']}").kind == "lab_minutes"      # lab-hour quotas (L36)
    db.close()


def test_one_lab_at_a_time_unless_the_student_stops_it():
    first = _start().json()
    busy = _start(kind="docker_k8s")
    assert busy.status_code == 409
    assert_matches(busy.json(), "Error")
    assert busy.json()["error"] == {"code": "PRACTICE_RUNNING", "message": "You already have a lab running.",
                                    "activeSessionId": first["sessionId"]}
    second = _start(kind="docker_k8s", stop_active=True)
    assert second.status_code == 202 and second.json()["kind"] == "docker_k8s"
    assert client.get(f"{BASE}/lab-sessions/{first['sessionId']}", headers=PRIYA).json()["endReason"] == "user_stop"


def test_refusals_use_the_contract_codes(monkeypatch):
    monkeypatch.setattr(settings, "LAB_WEEKLY_PRACTICE_MIN", 0)
    r = _start()
    assert r.status_code == 403 and r.json()["error"]["code"] == "QUOTA_EXHAUSTED"
    monkeypatch.setattr(settings, "LAB_WEEKLY_PRACTICE_MIN", 240)

    monkeypatch.setattr(settings, "LABS_MAINTENANCE_UNTIL", (datetime.datetime.now().astimezone() + datetime.timedelta(hours=1)).isoformat())
    r = _start()
    assert r.status_code == 503 and r.json()["error"]["code"] == "LABS_UNAVAILABLE"
    assert_matches(r.json(), "Error")
    monkeypatch.setattr(settings, "LABS_MAINTENANCE_UNTIL", "")

    db = SessionLocal()
    priya = db.get(Student, PRIYA_ID)
    semester = priya.semester
    priya.semester = 3
    db.commit()
    try:
        r = _start(kind="docker_k8s")
        assert r.status_code == 403 and r.json()["error"] == {"code": "NOT_ENTITLED", "message": "Opens in semester 5."}
    finally:
        priya.semester = semester
        db.commit()
        db.close()

    assert client.post(f"{BASE}/lab-sessions", json={"kind": "linux"}, headers=PRIYA).status_code == 422   # no Idempotency-Key


def test_too_many_launches_are_rate_limited():
    for _ in range(5):
        assert _start(stop_active=True).status_code == 202
    r = _start(stop_active=True)
    assert r.status_code == 429 and r.json()["error"]["code"] == "RATE_LIMITED" and r.json()["error"]["retryAfterSec"] == 30


def test_extend_once_reset_keepalive_and_notify_when_ready():
    s = _start().json()
    sid = s["sessionId"]
    assert client.post(f"{BASE}/lab-sessions/{sid}/notify-when-ready", headers=PRIYA).status_code == 204
    _drain()                                     # labs.start, then labs.notify_ready finds it running
    db = SessionLocal()
    note = db.execute(select(Notification).where(Notification.link == f"/student/labs/sessions/{sid}")).scalars().all()
    assert [n.title_en for n in note] == ["Your lab is ready"]
    db.close()

    before = datetime.datetime.fromisoformat(client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()["expiresAt"])
    r = client.post(f"{BASE}/lab-sessions/{sid}/extend", json={"minutes": 30}, headers=PRIYA)
    assert r.status_code == 200
    assert_matches(r.json(), "LabSession")
    assert datetime.datetime.fromisoformat(r.json()["expiresAt"]) - before == datetime.timedelta(minutes=30)
    assert r.json()["canExtend"] is True
    again = client.post(f"{BASE}/lab-sessions/{sid}/extend", json={"minutes": 30}, headers=PRIYA)
    assert again.status_code == 409 and again.json()["error"]["code"] == "CONFLICT"
    assert client.post(f"{BASE}/lab-sessions/{sid}/extend", json={"minutes": 60}, headers=PRIYA).status_code == 422

    agent = get_lab_agent()
    agent.write_file(sid, "~/keep.txt", "kept")
    assert client.post(f"{BASE}/lab-sessions/{sid}/reset", headers=PRIYA).status_code == 202
    _drain()
    assert agent.read_file(sid, "keep.txt") == "kept"                    # reset keeps the home folder
    assert client.post(f"{BASE}/lab-sessions/{sid}/keepalive", headers=PRIYA).status_code == 204

    client.delete(f"{BASE}/lab-sessions/{sid}", headers=PRIYA)
    assert client.post(f"{BASE}/lab-sessions/{sid}/reset", headers=PRIYA).json()["error"]["code"] == "CONFLICT"


def test_idle_and_max_age_stop_the_lab_on_read():
    sid = _start().json()["sessionId"]
    _drain()
    db = SessionLocal()
    s = db.get(LabSession, sid)
    s.last_active_at = datetime.datetime.now() - datetime.timedelta(minutes=25)
    db.commit()
    v = client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()
    assert (v["state"], v["endReason"]) == ("stopped", "idle")

    sid2 = _start().json()["sessionId"]
    s2 = db.get(LabSession, sid2)
    s2.expires_at = datetime.datetime.now() - datetime.timedelta(minutes=1)
    db.commit()
    db.close()
    v = client.get(f"{BASE}/lab-sessions/{sid2}", headers=PRIYA).json()
    assert (v["state"], v["endReason"]) == ("stopped", "max_age")


def test_guards_other_students_and_wrong_role():
    sid = _start().json()["sessionId"]
    for method, path in (("get", ""), ("delete", ""), ("post", "/keepalive"), ("post", "/reset"), ("post", "/notify-when-ready")):
        r = getattr(client, method)(f"{BASE}/lab-sessions/{sid}{path}", headers=OTHER_STUDENT)
        assert r.status_code == 404, (method, path)                # another college: 404, never 403
    r = client.get(f"{BASE}/lab-sessions/{sid}", headers=_h("usr_cse_2_001_6c05", "student"))
    assert r.status_code == 404                                    # another student of the same college
    assert r.json()["error"]["code"] == "SESSION_NOT_FOUND"
    # a trainer reads only their own test-run machines here (builder): a student's lab is not theirs, so 404
    r = client.get(f"{BASE}/lab-sessions/{sid}", headers=ARUN)
    assert r.status_code == 404 and r.json()["error"]["code"] == "SESSION_NOT_FOUND"
    assert client.get(f"{BASE}/lab-sessions/{sid}", headers=_h("usr_kavitha_01", "college_admin")).status_code == 403
    assert _start(headers=ARUN).status_code == 403
