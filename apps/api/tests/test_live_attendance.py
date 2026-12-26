"""LiveKit attendance that holds in real classes (docs/plans/LIVEKIT_BUILD_PLAN_v1.2.md, PR 1).

B1  shared-program classes: the class belongs to the platform tenant, the student keeps their college.
B2  join and leave are paired per connection (participant sid), not per user: a reconnect whose old
    connection's "left" arrives late must not cut the student's minutes.
B3  a class that ends early without the trainer pressing End is finalised by the sweep.
B6  production runs in college-local time (Asia/Kolkata), because class times are stored naive.
"""
import datetime
import json
import sys
from pathlib import Path

api_root = str(Path(__file__).resolve().parents[1])
if api_root not in sys.path:
    sys.path.insert(0, api_root)

import pytest
import yaml
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from core import production
from core.database import SessionLocal
from core.security import PLATFORM_TENANT, create_access_token
from main import app
from models.schema import AuditLog, JoinEvent, LiveMeeting, OutboxEvent, SessionAttendance, SessionItem
from services import livekit
from services import live_class

client = TestClient(app)
REPO = Path(__file__).resolve().parents[3]
COLLEGE_SID = "sess_lk_att_college"
PROGRAM_SID = "sess_lk_att_program"
PROGRAM_BATCH = "batch_fictional_foundations"
COAST_USER, COAST_STUDENT = "usr_fictional_coast", "std_fictional_coast"


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


ARUN = _h("usr_arun_01", "trainer")


@pytest.fixture(scope="module", autouse=True)
def program_batch():
    """The shared-program batch from the demo seed (platform tenant, Arun teaches, one learner from col_demo_001).
    Seeded here as run_seed.py does it, at-risk rules included, for a dev database seeded before it existed."""
    from seed.seed_native_training import seed_native_training
    from services.at_risk import run_rules
    db = SessionLocal()
    try:
        seed_native_training(db)
        run_rules(db, "col_demo_001")
        db.commit()
    finally:
        db.close()


def _cleanup(db, *sids):
    for sid in sids:
        db.execute(delete(OutboxEvent).where(OutboxEvent.entity_id == sid))
        db.execute(delete(AuditLog).where(AuditLog.entity_id == sid))
        db.execute(delete(JoinEvent).where(JoinEvent.session_id == sid))
        db.execute(delete(SessionAttendance).where(SessionAttendance.session_id == sid))
        db.execute(delete(LiveMeeting).where(LiveMeeting.session_id == sid))
        db.execute(delete(SessionItem).where(SessionItem.id == sid))
    db.commit()


@pytest.fixture
def make_class(monkeypatch):
    """make_class(start_offset_min, program=False, started=True) -> (session id, room, scheduled start)."""
    from core.config import settings
    monkeypatch.setattr(settings, "LIVE_CLASS_ADAPTER", "livekit")
    made = []

    def make(start_offset_min: int, program: bool = False, started: bool = True, duration: int = 60):
        sid = PROGRAM_SID if program else COLLEGE_SID
        college, batch = (PLATFORM_TENANT, PROGRAM_BATCH) if program else ("col_demo_001", "bat_aids_s5_aids")
        start = datetime.datetime.now().replace(second=0, microsecond=0) + datetime.timedelta(minutes=start_offset_min)
        db = SessionLocal()
        try:
            _cleanup(db, sid)
            s = SessionItem(id=sid, college_id=college, title="LiveKit attendance", track="AI & DS", trainer_name="Arun Kumar",
                            scheduled_start=start, scheduled_end=start + datetime.timedelta(minutes=duration),
                            duration_min=duration, status="Scheduled", batch_id=batch)
            db.add(s)
            db.flush()
            room = livekit.room_name(s)
            db.add(LiveMeeting(id=f"lm_{sid}", college_id=college, session_id=sid, provider="livekit", external_meeting_id=room,
                               started_at=start if started else None, flow_steps=[], unmatched_attendees=[]))
            db.commit()
        finally:
            db.close()
        made.append(sid)
        return sid, room, start

    yield make
    db = SessionLocal()
    try:
        _cleanup(db, *made)
    finally:
        db.close()


def _hook(room, event, at, identity, sid=None, ev_id=None):
    participant = {"identity": identity}
    if sid:
        participant["sid"] = sid
    body = json.dumps({"event": event, "id": ev_id or f"EV_{event}_{identity}_{sid}_{int(at.timestamp())}",
                       "createdAt": str(int(at.timestamp())), "room": {"name": room}, "participant": participant}).encode()
    r = client.post("/api/v1/webhooks/livekit", content=body,
                    headers={"Content-Type": "application/webhook+json", "Authorization": livekit.sign_webhook(body)})
    assert r.status_code == 200, r.text
    return r.json()


def _m(start, minutes):
    return start + datetime.timedelta(minutes=minutes)


def _attendance(sid, student_id):
    db = SessionLocal()
    try:
        return db.execute(select(SessionAttendance).filter_by(session_id=sid, student_id=student_id)).scalar_one_or_none()
    finally:
        db.close()


def _meeting(sid):
    db = SessionLocal()
    try:
        return db.execute(select(LiveMeeting).filter_by(session_id=sid)).scalar_one()
    finally:
        db.close()


def _sweep(now=None):
    db = SessionLocal()
    try:
        out = live_class.finalize_due(db, now or datetime.datetime.now())
        db.commit()
        return out
    finally:
        db.close()


# ---- B1: shared-program classes ------------------------------------------------------------

@pytest.mark.link("L06")
def test_shared_program_student_is_counted_and_marked_present(make_class):
    sid, room, start = make_class(-70, program=True)
    assert _hook(room, "participant_joined", start, COAST_USER, "PA_c1")["applied"] is True
    assert _hook(room, "participant_left", _m(start, 60), COAST_USER, "PA_c1")["applied"] is True
    r = client.post(f"/api/v1/sessions/{sid}/end", headers=ARUN)
    assert r.status_code == 200, r.text
    row = _attendance(sid, COAST_STUDENT)
    assert row is not None and row.status == "Present" and row.minutes_present == 60


@pytest.mark.link("L04")
def test_trainer_can_moderate_and_spotlight_a_shared_program_student(make_class):
    sid, room, start = make_class(-10, program=True)
    _hook(room, "participant_joined", start, COAST_USER, "PA_c2")
    r = client.post(f"/api/v1/live/{sid}/participants/{COAST_USER}/moderate", headers=ARUN, json={"action": "mute"})
    assert r.status_code == 200, r.text
    r = client.post(f"/api/v1/live/{sid}/spotlight", headers=ARUN, json={"user_id": COAST_USER})
    assert r.status_code == 200, r.text


@pytest.mark.link("L06")
def test_student_from_another_batch_is_ignored_and_cannot_be_moderated(make_class):
    sid, room, start = make_class(-10, program=True)
    assert _hook(room, "participant_joined", start, "usr_priya_01", "PA_p1")["applied"] is False      # not in this program batch
    r = client.post(f"/api/v1/live/{sid}/participants/usr_priya_01/moderate", headers=ARUN, json={"action": "mute"})
    assert r.status_code == 404
    r = client.post(f"/api/v1/live/{sid}/spotlight", headers=ARUN, json={"user_id": "usr_other_01"})   # another college
    assert r.status_code == 404


# ---- B2: per-connection presence -----------------------------------------------------------

@pytest.mark.link("L06")
def test_reconnect_with_the_old_left_arriving_late_keeps_full_minutes(make_class):
    sid, room, start = make_class(-70)
    _hook(room, "participant_joined", start, "usr_priya_01", "PA_a")
    _hook(room, "participant_joined", _m(start, 20), "usr_priya_01", "PA_b")      # network dropped, new connection
    _hook(room, "participant_left", _m(start, 21), "usr_priya_01", "PA_a")        # old connection times out late
    db = SessionLocal()
    try:
        s = db.get(SessionItem, sid)
        p = live_class.user_presence(db, s, "usr_priya_01", _m(start, 30), db.execute(select(LiveMeeting).filter_by(session_id=sid)).scalar_one())
        assert p["is_in_room"] is True                                            # PA_b is still open
    finally:
        db.close()
    _hook(room, "participant_left", _m(start, 60), "usr_priya_01", "PA_b")
    assert client.post(f"/api/v1/sessions/{sid}/end", headers=ARUN).status_code == 200
    row = _attendance(sid, "std_priya_01")
    assert row.status == "Present" and row.minutes_present == 60


@pytest.mark.link("L06")
def test_participant_list_keeps_a_user_whose_old_connection_left(make_class):
    sid, room, start = make_class(-10)
    _hook(room, "participant_joined", _m(start, 1), "usr_priya_01", "PA_x")
    _hook(room, "participant_joined", _m(start, 2), "usr_priya_01", "PA_y")
    _hook(room, "participant_left", _m(start, 3), "usr_priya_01", "PA_x")
    state = client.get(f"/api/v1/live/{sid}", headers=ARUN).json()
    assert "usr_priya_01" in [p["user_id"] for p in state["all_participants"]]


def test_two_devices_at_once_are_not_counted_twice(make_class):
    sid, room, start = make_class(-130, duration=120)
    _hook(room, "participant_joined", start, "usr_priya_01", "PA_laptop")
    _hook(room, "participant_joined", start, "usr_priya_01", "PA_phone")
    _hook(room, "participant_left", _m(start, 50), "usr_priya_01", "PA_laptop")
    _hook(room, "participant_left", _m(start, 50), "usr_priya_01", "PA_phone")
    assert client.post(f"/api/v1/sessions/{sid}/end", headers=ARUN).status_code == 200
    assert _attendance(sid, "std_priya_01").minutes_present == 50


def test_connection_aborted_closes_that_connection(make_class):
    sid, room, start = make_class(-70)
    _hook(room, "participant_joined", start, "usr_priya_01", "PA_ab")
    assert _hook(room, "participant_connection_aborted", _m(start, 30), "usr_priya_01", "PA_ab")["applied"] is True
    assert client.post(f"/api/v1/sessions/{sid}/end", headers=ARUN).status_code == 200
    assert _attendance(sid, "std_priya_01").minutes_present == 30


# ---- B3: the sweep finalises classes nobody ended ------------------------------------------

@pytest.mark.link("L06")
def test_class_that_emptied_early_is_finalised_by_the_sweep(make_class):
    sid, room, start = make_class(-70)
    for who, pa in (("usr_arun_01", "PA_t"), ("usr_priya_01", "PA_s")):
        _hook(room, "participant_joined", start, who, pa)
        _hook(room, "participant_left", _m(start, 55), who, pa)
    assert _hook(room, "room_finished", _m(start, 56), "", None, ev_id="EV_rf_early")["applied"] is False   # before the scheduled end
    assert _meeting(sid).finalized is False

    out = _sweep()
    assert out["finalized"] == 1
    m = _meeting(sid)
    assert m.finalized and m.ended_at == _m(start, 55)
    row = _attendance(sid, "std_priya_01")
    assert row.status == "Present" and row.minutes_present == 55
    db = SessionLocal()
    try:
        assert db.execute(select(AuditLog).where(AuditLog.entity_id == sid, AuditLog.action == "live.auto_finalize")).scalars().first()
    finally:
        db.close()
    assert _sweep()["finalized"] == 0                                             # running it again changes nothing


def test_sweep_waits_while_the_class_runs_late_then_closes_the_room(make_class):
    sid, room, start = make_class(-75)                                            # 15 min past the scheduled end
    _hook(room, "participant_joined", start, "usr_priya_01", "PA_late")
    assert _sweep()["finalized"] == 0                                             # still occupied, within 30 min
    assert _meeting(sid).finalized is False

    out = _sweep(_m(start, 91))                                                   # 31 min past the scheduled end
    assert out["finalized"] == 1
    m = _meeting(sid)
    assert m.finalized and m.ended_at == _m(start, 91)
    db = SessionLocal()
    try:
        ev = db.execute(select(OutboxEvent).where(OutboxEvent.entity_id == sid, OutboxEvent.event_type == "livekit.end_room")).scalars().all()
        assert len(ev) == 1 and ev[0].payload["room"] == room
    finally:
        db.close()


def test_sweep_leaves_classes_before_their_end_alone(make_class):
    sid, room, start = make_class(-30)
    _hook(room, "participant_joined", start, "usr_priya_01", "PA_now")
    _hook(room, "participant_left", _m(start, 10), "usr_priya_01", "PA_now")
    assert _sweep()["finalized"] == 0
    assert _meeting(sid).finalized is False


def test_manual_override_survives_the_sweep(make_class):
    sid, room, start = make_class(-70)
    _hook(room, "participant_joined", start, "usr_priya_01", "PA_mo")
    _hook(room, "participant_left", _m(start, 5), "usr_priya_01", "PA_mo")
    db = SessionLocal()
    try:
        db.add(SessionAttendance(id="att_lk_manual", college_id="col_demo_001", session_id=sid, student_id="std_priya_01",
                                 minutes_present=60, status="Present", source="manual", marked_at=start))
        db.commit()
    finally:
        db.close()
    assert _sweep()["finalized"] == 1
    row = _attendance(sid, "std_priya_01")
    assert row.source == "manual" and row.status == "Present"


# ---- B6: college-local time in production ---------------------------------------------------

def test_production_refuses_a_process_that_is_not_on_india_time(monkeypatch):
    from core.config import settings
    monkeypatch.setattr(production, "local_utc_offset", lambda: datetime.timedelta(0))
    assert any("Asia/Kolkata" in p for p in production.problems(settings))
    monkeypatch.setattr(production, "local_utc_offset", lambda: datetime.timedelta(hours=5, minutes=30))
    assert not any("Asia/Kolkata" in p for p in production.problems(settings))


@pytest.mark.parametrize("stack,services", [("prod", ("api", "worker", "beat", "migrate")), ("demo", ("api", "seed"))])
def test_app_containers_run_on_india_time(stack, services):
    compose = yaml.safe_load((REPO / "infra" / stack / "docker-compose.yml").read_text(encoding="utf-8"))
    for name in services:
        assert compose["services"][name]["environment"].get("TZ") == "Asia/Kolkata", (stack, name)


def test_api_image_has_timezone_data():
    assert "tzdata" in (REPO / "infra" / "prod" / "api.Dockerfile").read_text(encoding="utf-8")
