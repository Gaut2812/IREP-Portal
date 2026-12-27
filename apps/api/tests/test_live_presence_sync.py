"""Presence sync: the API asks LiveKit who is in each live class (ListParticipants) every
LIVEKIT_PRESENCE_SYNC_SECONDS and fills in joins and leaves that no webhook brought.

Webhooks stay the exact source; the sync is the safety net for a webhook that was lost (network,
API restart) and the only source when LiveKit cannot reach the API (LiveKit Cloud with an API on a
developer's computer). Each connection (participant sid) gets at most one "joined" and one "left",
whichever path writes it first, so the two never count a minute twice.
"""
import datetime
import json
import sys
from pathlib import Path

api_root = str(Path(__file__).resolve().parents[1])
if api_root not in sys.path:
    sys.path.insert(0, api_root)

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select

from core.config import settings
from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import AuditLog, JoinEvent, LiveMeeting, OutboxEvent, SessionAttendance, SessionItem
from services import live_class, livekit

client = TestClient(app)
SID = "sess_lk_presence_sync"
PRIYA, ARUN = "usr_priya_01", "usr_arun_01"


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


def _cleanup(db):
    for model in (OutboxEvent, AuditLog):
        db.execute(delete(model).where(model.entity_id == SID))
    for model in (JoinEvent, SessionAttendance, LiveMeeting):
        db.execute(delete(model).where(model.session_id == SID))
    db.execute(delete(SessionItem).where(SessionItem.id == SID))
    db.commit()


class FakeLiveKit:
    """ListParticipants answers from `rooms` (room -> participant list; missing room = not found)."""

    def __init__(self):
        self.rooms: dict = {}
        self.calls = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        method = request.url.path.rsplit("/", 1)[-1]
        body = json.loads(request.content or b"{}")
        self.calls.append(method)
        if method != "ListParticipants":
            return httpx.Response(200, json={})
        if body["room"] not in self.rooms:
            return httpx.Response(404, json={"code": "not_found", "msg": "room not found"})
        return httpx.Response(200, json={"participants": self.rooms[body["room"]]})


@pytest.fixture
def lk(monkeypatch):
    """A started LiveKit class 10 minutes in, and a fake LiveKit server. Yields (fake, room, start)."""
    monkeypatch.setattr(settings, "LIVE_CLASS_ADAPTER", "livekit")
    monkeypatch.setattr(settings, "LIVEKIT_PRESENCE_SYNC", True)
    fake = FakeLiveKit()
    livekit.set_room_service_factory(lambda: livekit.RoomService("http://livekit.test", httpx.Client(transport=httpx.MockTransport(fake.handler))))
    start = datetime.datetime.now().replace(second=0, microsecond=0) - datetime.timedelta(minutes=10)
    db = SessionLocal()
    try:
        _cleanup(db)
        s = SessionItem(id=SID, college_id="col_demo_001", title="Presence sync", track="AI & DS", trainer_name="Arun Kumar",
                        scheduled_start=start, scheduled_end=start + datetime.timedelta(minutes=60), duration_min=60,
                        status="Scheduled", batch_id="bat_aids_s5_aids")
        db.add(s)
        db.flush()
        room = livekit.room_name(s)
        db.add(LiveMeeting(id=f"lm_{SID}", college_id="col_demo_001", session_id=SID, provider="livekit",
                           external_meeting_id=room, started_at=start, flow_steps=[], unmatched_attendees=[]))
        db.commit()
    finally:
        db.close()
    yield fake, room, start
    livekit.set_room_service_factory(None)
    db = SessionLocal()
    try:
        _cleanup(db)
    finally:
        db.close()


def _p(identity, sid, joined: datetime.datetime, state="ACTIVE"):
    """A participant as LiveKit's Twirp JSON gives it (int64 fields arrive as strings)."""
    return {"sid": sid, "identity": identity, "state": state, "joinedAt": str(int(joined.timestamp())),
            "metadata": json.dumps({"role": "trainer" if identity == ARUN else "student"})}


def _events(user_id=PRIYA):
    db = SessionLocal()
    try:
        return [(e.event, e.at, e.participant_sid, e.source) for e in db.execute(
            select(JoinEvent).where(JoinEvent.session_id == SID, JoinEvent.user_id == user_id).order_by(JoinEvent.at)).scalars()]
    finally:
        db.close()


def _hook(room, event, at, identity, sid):
    body = json.dumps({"event": event, "id": f"EV_{event}_{sid}", "createdAt": str(int(at.timestamp())),
                       "room": {"name": room}, "participant": {"identity": identity, "sid": sid}}).encode()
    r = client.post("/api/v1/webhooks/livekit", content=body,
                    headers={"Content-Type": "application/webhook+json", "Authorization": livekit.sign_webhook(body)})
    assert r.status_code == 200, r.text
    return r.json()


def _sync(now=None):
    return livekit.sync_presence(SessionLocal, now=now)


def test_sync_records_a_join_no_webhook_brought_and_the_trainer_sees_her(lk):
    fake, room, start = lk
    joined = start + datetime.timedelta(minutes=2)
    fake.rooms[room] = [_p(ARUN, "PA_arun_1", start), _p(PRIYA, "PA_priya_1", joined)]
    assert _sync() == [SID]
    assert _events() == [("joined", joined, "PA_priya_1", "livekit")]          # LiveKit's own join time
    state = client.get(f"/api/v1/live/{SID}", headers=_h(ARUN, "trainer")).json()
    assert PRIYA in [p["user_id"] for p in state["all_participants"]]
    assert _sync() == []                                                       # nothing new: no second row
    assert len(_events()) == 1


def test_a_webhook_after_the_sync_does_not_count_the_connection_twice(lk):
    fake, room, start = lk
    joined = start + datetime.timedelta(minutes=2)
    fake.rooms[room] = [_p(PRIYA, "PA_priya_1", joined)]
    _sync()
    assert _hook(room, "participant_joined", joined, PRIYA, "PA_priya_1")["applied"] is False
    assert [e[0] for e in _events()] == ["joined"]


def test_a_lost_left_webhook_is_filled_in_when_the_connection_is_gone(lk):
    fake, room, start = lk
    _hook(room, "participant_joined", start + datetime.timedelta(minutes=1), PRIYA, "PA_priya_1")
    fake.rooms[room] = []                                                      # she left; the webhook never came
    now = start + datetime.timedelta(minutes=9)
    assert _sync(now=now) == [SID]
    assert [(e[0], e[1]) for e in _events()] == [("joined", start + datetime.timedelta(minutes=1)), ("left", now)]
    # the late webhook for the same connection changes nothing
    assert _hook(room, "participant_left", start + datetime.timedelta(minutes=8), PRIYA, "PA_priya_1")["applied"] is False
    assert [e[0] for e in _events()] == ["joined", "left"]


def test_a_room_that_is_gone_closes_every_open_connection(lk):
    fake, room, start = lk
    _hook(room, "participant_joined", start + datetime.timedelta(minutes=1), PRIYA, "PA_priya_1")
    # fake.rooms has no entry: LiveKit answers not_found (the room closed)
    assert _sync() == [SID]
    assert [e[0] for e in _events()] == ["joined", "left"]


def test_a_reconnect_keeps_both_connections_apart(lk):
    fake, room, start = lk
    fake.rooms[room] = [_p(PRIYA, "PA_priya_1", start + datetime.timedelta(minutes=1))]
    _sync(now=start + datetime.timedelta(minutes=3))
    fake.rooms[room] = [_p(PRIYA, "PA_priya_2", start + datetime.timedelta(minutes=4))]   # page reload: new connection
    _sync(now=start + datetime.timedelta(minutes=5))
    # the old connection's "left" is the time the sync noticed it (minute 5), after the new join (minute 4)
    assert [(e[0], e[2], e[1]) for e in _events()] == [
        ("joined", "PA_priya_1", start + datetime.timedelta(minutes=1)),
        ("joined", "PA_priya_2", start + datetime.timedelta(minutes=4)),
        ("left", "PA_priya_1", start + datetime.timedelta(minutes=5))]


def test_strangers_and_the_recorder_are_ignored(lk):
    fake, room, start = lk
    fake.rooms[room] = [_p("usr_not_in_this_batch", "PA_x", start), _p("EG_recorder", "PA_eg", start)]
    assert _sync() == []
    db = SessionLocal()
    try:
        assert db.scalar(select(func.count()).select_from(JoinEvent).where(JoinEvent.session_id == SID)) == 0
    finally:
        db.close()


def test_a_removed_student_found_in_the_room_is_removed_again(lk):
    fake, room, start = lk
    db = SessionLocal()
    try:
        m = db.execute(select(LiveMeeting).filter_by(session_id=SID)).scalar_one()
        m.removed_user_ids = [PRIYA]
        db.commit()
    finally:
        db.close()
    fake.rooms[room] = [_p(PRIYA, "PA_priya_1", start + datetime.timedelta(minutes=2))]
    _sync()
    db = SessionLocal()
    try:
        removes = [e.payload for e in db.execute(select(OutboxEvent).where(
            OutboxEvent.entity_id == SID, OutboxEvent.event_type == "livekit.moderate")).scalars()]
    finally:
        db.close()
    assert removes == [{"room": room, "identity": PRIYA, "action": "remove"}]
    _sync()                                                                     # same connection: no second remove
    db = SessionLocal()
    try:
        assert db.scalar(select(func.count()).select_from(OutboxEvent).where(
            OutboxEvent.entity_id == SID, OutboxEvent.event_type == "livekit.moderate")) == 1
    finally:
        db.close()


def test_synced_presence_counts_for_attendance(lk):
    fake, room, start = lk
    fake.rooms[room] = [_p(PRIYA, "PA_priya_1", start)]
    _sync(now=start + datetime.timedelta(minutes=1))
    fake.rooms[room] = []
    _sync(now=start + datetime.timedelta(minutes=50))                          # 50 of 60 minutes: over 75%
    db = SessionLocal()
    try:
        s = db.get(SessionItem, SID)
        m = db.execute(select(LiveMeeting).filter_by(session_id=SID)).scalar_one()
        presence = live_class.user_presence(db, s, PRIYA, start + datetime.timedelta(minutes=60), m)
    finally:
        db.close()
    assert presence["minutes_present"] == 50 and presence["marked_present"] is True


def test_ended_classes_and_other_adapters_are_not_asked(lk, monkeypatch):
    fake, room, start = lk
    fake.rooms[room] = [_p(PRIYA, "PA_priya_1", start)]
    monkeypatch.setattr(settings, "LIVEKIT_PRESENCE_SYNC", False)
    assert _sync() == [] and fake.calls == []
    monkeypatch.setattr(settings, "LIVEKIT_PRESENCE_SYNC", True)
    monkeypatch.setattr(settings, "LIVE_CLASS_ADAPTER", "fake")
    assert _sync() == [] and fake.calls == []
    monkeypatch.setattr(settings, "LIVE_CLASS_ADAPTER", "livekit")
    db = SessionLocal()
    try:
        db.execute(select(LiveMeeting).filter_by(session_id=SID)).scalar_one().ended_at = datetime.datetime.now()
        db.commit()
    finally:
        db.close()
    assert _sync() == [] and fake.calls == []


def test_livekit_down_skips_the_round_without_writing(lk):
    fake, room, start = lk

    def broken(request):
        return httpx.Response(503, text="unavailable")
    livekit.set_room_service_factory(lambda: livekit.RoomService("http://livekit.test", httpx.Client(transport=httpx.MockTransport(broken))))
    _hook(room, "participant_joined", start + datetime.timedelta(minutes=1), PRIYA, "PA_priya_1")
    assert _sync() == []                                    # an error is not "room gone": nobody is marked as left
    assert [e[0] for e in _events()] == ["joined"]


def _skewed(body: bytes, offset: int) -> str:
    """A webhook token from a LiveKit server whose clock is `offset` seconds off ours."""
    from jose import jwt
    now = int(datetime.datetime.now().timestamp()) + offset
    return jwt.encode({"iss": settings.LIVEKIT_API_KEY, "nbf": now, "iat": now, "exp": now + 300,
                       "sha256": livekit.body_hash(body)}, settings.LIVEKIT_API_SECRET, algorithm="HS256")


def test_webhooks_allow_a_minute_of_clock_difference_like_livekit_does():
    body = b'{"event": "room_started"}'
    assert livekit.verify_webhook(body, _skewed(body, 30))           # their clock 30 s ahead: token "not yet valid"
    assert livekit.verify_webhook(body, _skewed(body, -330))         # expired 30 s ago by our clock
    assert not livekit.verify_webhook(body, _skewed(body, 120))      # two minutes is a wrong clock, not drift
    assert not livekit.verify_webhook(body, _skewed(body, -420))
