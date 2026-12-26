"""Live classes on OpenVidu Meet (LIVE_CLASS_ADAPTER=openvidu): personal member links, shared links off, attendance
from signed webhooks, errors, tenancy, and ending through the outbox. A fake OpenVidu Meet answers the same REST
calls (shapes taken from a real OpenVidu Meet 3.10 server: docs/deploy/OPENVIDU.md)."""
import datetime
import hashlib
import hmac
import json
import time
import uuid

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from core.config import settings
from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import JoinEvent, LiveMeeting, LiveMeetingMember, OutboxEvent, SessionAttendance, SessionItem, Student, User
from services import openvidu

client = TestClient(app)
KEY = "test-openvidu-api-key-0123456789"
SESSION = "sess_ov_test"          # a throwaway copy of a demo class (same batch, so Priya and Arun belong)


class FakeMeet:
    """In-memory OpenVidu Meet: rooms, access switches, members, meetings."""

    def __init__(self):
        self.rooms, self.calls, self.down = {}, [], False

    def __call__(self, method, path, payload=None, *, missing_ok=False):
        self.calls.append((method, path.split("?")[0], payload))
        if self.down:
            raise openvidu.OpenViduError("OpenVidu Meet is not reachable: ConnectError")
        parts = path.strip("/").split("/")
        if method == "POST" and parts == ["rooms"]:
            rid = f"irep-class-{uuid.uuid4().hex[:8]}"
            anonymous = any(value["enabled"] for value in payload["access"]["anonymous"].values())
            self.rooms[rid] = {"members": {}, "anonymous": anonymous, "name": payload["roomName"]}
            return {"roomId": rid, "roomName": payload["roomName"],
                    "access": {"anonymous": {"moderator": {"enabled": True, "url": f"http://meet/room/{rid}?secret=MOD"},
                                             "speaker": {"enabled": True, "url": f"http://meet/room/{rid}?secret=SPK"}}}}
        room = self.rooms.get(parts[1]) if len(parts) > 1 else None
        if parts[0] == "meetings" and method == "DELETE":
            return None if missing_ok else {"message": "ok"}
        if room is None:
            if missing_ok:
                return None
            raise openvidu.OpenViduError("OpenVidu Meet answered 404")
        if method == "PUT" and parts[2:] == ["status"]:
            room["status"] = payload["status"]
            return {}
        if method == "PUT" and parts[2:] == ["access"]:
            room["anonymous"] = any(v["enabled"] for v in payload["access"]["anonymous"].values())
            return {}
        if method == "POST" and parts[2:] == ["members"]:
            mid = f"guest-{uuid.uuid4().hex[:10]}"
            room["members"][mid] = {"memberId": mid, "name": payload["name"], "baseRole": payload["baseRole"], "type": "identified_guest",
                                    "accessUrl": f"http://localhost:9080/meet/room/{parts[1]}?secret={mid}"}
            return room["members"][mid]
        if method == "DELETE" and parts[2:3] == ["members"]:
            removed = room["members"].pop(parts[3], None)
            if removed is None and not missing_ok:
                raise openvidu.OpenViduError("404")
            return None
        if method == "GET" and parts[2:3] == ["members"]:
            m = room["members"].get(parts[3])
            return m if m else (None if missing_ok else (_ for _ in ()).throw(openvidu.OpenViduError("404")))
        raise AssertionError(f"unexpected call {method} {path}")


@pytest.fixture
def meet(monkeypatch):
    fake = FakeMeet()
    monkeypatch.setattr(openvidu, "request", fake)
    monkeypatch.setattr(settings, "LIVE_CLASS_ADAPTER", "openvidu")
    monkeypatch.setattr(settings, "OPENVIDU_MEET_API_KEY", KEY)
    monkeypatch.setattr(settings, "OPENVIDU_MEET_PUBLIC_URL", "https://meet.example.in")
    db = SessionLocal()
    _clear(db)
    src = db.get(SessionItem, "sess_thu_rag")
    now = datetime.datetime.now()
    cols = {c.name: getattr(src, c.key) for c in SessionItem.__table__.columns if c.name not in ("id", "created_at", "updated_at")}
    cols.update(scheduled_start=now - datetime.timedelta(minutes=5), scheduled_end=now + datetime.timedelta(minutes=55), status="Upcoming")
    db.add(SessionItem(id=SESSION, **cols))
    db.commit()
    yield fake
    _clear(db)
    db.commit()
    db.close()


def _clear(db):
    mids = [m for (m,) in db.execute(select(LiveMeeting.id).where(LiveMeeting.session_id == SESSION)).all()]
    db.execute(delete(LiveMeetingMember).where(LiveMeetingMember.meeting_id.in_(mids or ["_"])))
    db.execute(delete(JoinEvent).where(JoinEvent.session_id == SESSION))
    db.execute(delete(SessionAttendance).where(SessionAttendance.session_id == SESSION))
    db.execute(delete(OutboxEvent).where(OutboxEvent.entity_id == SESSION, OutboxEvent.event_type == "openvidu.end_meeting"))
    db.execute(delete(LiveMeeting).where(LiveMeeting.session_id == SESSION))
    db.execute(delete(SessionItem).where(SessionItem.id == SESSION))


def _h(email, role):
    db = SessionLocal()
    try:
        u = db.execute(select(User).where(User.email == email)).scalar_one()
        return {"Authorization": "Bearer " + create_access_token({"sub": u.id, "role": role, "college_id": u.college_id, "name": u.name})}, u
    finally:
        db.close()


TRAINER, T_USER = _h("arun.k@demo.edu", "trainer")
STUDENT, S_USER = _h("priya.r@demo.edu", "student")


def _hook(payload, key=KEY, ts=None):
    raw = json.dumps(payload).encode()
    ts = str(ts if ts is not None else int(time.time() * 1000))
    sig = hmac.new(key.encode(), ts.encode() + b"." + raw, hashlib.sha256).hexdigest()
    return client.post("/api/v1/webhooks/openvidu", content=raw, headers={"x-timestamp": ts, "x-signature": sig, "content-type": "application/json"})


def _participant(event, room, member_id, joined_ms, left_ms=None):
    p = {"participantIdentity": member_id, "participantName": "x", "type": "identified_guest", "role": "speaker", "joinDate": joined_ms}
    if left_ms:
        p.update(leaveDate=left_ms, durationSeconds=(left_ms - joined_ms) // 1000)
    return {"creationDate": left_ms or joined_ms, "event": event, "data": {"roomId": room, "roomName": "x", "participant": p}}


def test_each_person_gets_their_own_link_and_the_shared_links_are_off(meet):
    t = client.post(f"/api/v1/sessions/{SESSION}/join", headers=TRAINER)
    assert t.status_code == 200 and t.json()["provider"] == "openvidu"
    (rid, room), = meet.rooms.items()
    assert room["anonymous"] is False                                   # shared moderator/speaker links switched off
    s = client.post(f"/api/v1/sessions/{SESSION}/join", headers=STUDENT).json()
    assert t.json()["join_url"].startswith("https://meet.example.in/meet/room/")      # public address for browsers
    assert t.json()["join_url"] != s["join_url"] and "secret=guest-" in s["join_url"]
    roles = sorted((m["name"], m["baseRole"]) for m in room["members"].values())
    assert roles == sorted([(T_USER.name, "moderator"), (S_USER.name, "speaker")])
    again = client.post(f"/api/v1/sessions/{SESSION}/join", headers=STUDENT).json()
    assert again["join_url"] == s["join_url"] and len(room["members"]) == 2          # rejoin: same member, no duplicate


def test_viewing_the_class_creates_no_room(meet):
    assert client.get(f"/api/v1/live/{SESSION}", headers=STUDENT).status_code == 200
    assert meet.calls == []


def test_attendance_comes_from_signed_webhooks(meet):
    client.post(f"/api/v1/sessions/{SESSION}/join", headers=TRAINER)
    client.post(f"/api/v1/sessions/{SESSION}/join", headers=STUDENT)
    rid = next(iter(meet.rooms))
    db = SessionLocal()
    try:
        mem = db.execute(select(LiveMeetingMember).where(LiveMeetingMember.user_id == S_USER.id)).scalar_one()
    finally:
        db.close()
    start = int((datetime.datetime.now() - datetime.timedelta(minutes=4)).timestamp() * 1000)
    assert _hook(_participant("participantJoined", rid, mem.provider_member_id, start)).json()["applied"] is True
    assert _hook(_participant("participantJoined", rid, mem.provider_member_id, start)).json()["applied"] is False   # retry
    state = client.get(f"/api/v1/live/{SESSION}", headers=TRAINER).json()
    assert any(p["user_id"] == S_USER.id for p in state["participants"])            # shown as in the class
    # unknown people, other rooms and bad signatures change nothing
    assert _hook(_participant("participantJoined", rid, "guest-stranger", start)).json()["applied"] is False
    assert _hook(_participant("participantJoined", "other-room", mem.provider_member_id, start)).json()["applied"] is False
    assert _hook(_participant("participantJoined", rid, mem.provider_member_id, start), key="wrong-key").status_code == 401
    assert _hook(_participant("participantJoined", rid, mem.provider_member_id, start), ts=int(time.time() * 1000) - 300_000).status_code == 401

    end = client.post(f"/api/v1/sessions/{SESSION}/end", headers=TRAINER)
    assert end.status_code == 200 and "present" in end.json()["attendance"]          # finalised now, not "pending"
    db = SessionLocal()
    try:
        priya = db.execute(select(Student).where(Student.user_id == S_USER.id)).scalar_one()
        row = db.execute(select(SessionAttendance).where(SessionAttendance.session_id == SESSION, SessionAttendance.student_id == priya.id)).scalar_one()
        ev = db.execute(select(OutboxEvent).where(OutboxEvent.event_type == "openvidu.end_meeting", OutboxEvent.entity_id == SESSION)).scalar_one()
    finally:
        db.close()
    assert row.status in ("Present", "Late", "Partial", "Absent")
    assert ev.payload == {"room": rid}                                                 # disconnect everyone after commit


def test_end_meeting_handler_is_idempotent(meet):
    class Ev:
        payload = {"room": "irep-class-gone"}
    openvidu._end_meeting(None, Ev())                                                   # already over (404): done
    assert meet.calls[-1][:2] == ("DELETE", "/meetings/irep-class-gone")


def test_a_closed_meeting_before_the_scheduled_end_is_not_the_end_of_class(meet):
    client.post(f"/api/v1/sessions/{SESSION}/join", headers=TRAINER)
    rid = next(iter(meet.rooms))
    r = _hook({"creationDate": int(time.time() * 1000), "event": "meetingEnded", "data": {"roomId": rid, "roomName": "x"}})
    assert r.json()["applied"] is False                                                # everyone dropped for a moment
    db = SessionLocal()
    try:
        assert db.execute(select(LiveMeeting).where(LiveMeeting.session_id == SESSION)).scalar_one().ended_at is None
    finally:
        db.close()


def test_openvidu_down_is_a_clear_message_not_a_crash(meet):
    meet.down = True
    r = client.post(f"/api/v1/sessions/{SESSION}/join", headers=TRAINER)
    assert r.status_code == 503 and "Try again" in r.json()["detail"]["message"] and r.json()["detail"]["message_ta"]


def test_guards(meet):
    db = SessionLocal()
    try:
        pu = db.execute(select(User).where(User.role == "parent", User.college_id == S_USER.college_id)).scalars().first()
    finally:
        db.close()
    parent = {"Authorization": "Bearer " + create_access_token({"sub": pu.id, "role": "parent", "college_id": pu.college_id})}
    assert client.post(f"/api/v1/sessions/{SESSION}/join", headers=parent).status_code == 403
    other = {"Authorization": "Bearer " + create_access_token({"sub": S_USER.id, "role": "student", "college_id": "col_other_test"})}
    assert client.post(f"/api/v1/sessions/{SESSION}/join", headers=other).status_code in (401, 404)
    assert meet.calls == []


def test_webhook_signature_scheme():
    raw, ts = b'{"event":"testEvent"}', str(int(time.time() * 1000))
    good = hmac.new(KEY.encode(), f"{ts}.".encode() + raw, hashlib.sha256).hexdigest()
    settings_key = settings.OPENVIDU_MEET_API_KEY
    try:
        settings.OPENVIDU_MEET_API_KEY = KEY
        assert openvidu.verify_webhook(raw, ts, good)
        assert not openvidu.verify_webhook(raw + b" ", ts, good)
        assert not openvidu.verify_webhook(raw, "abc", good) and not openvidu.verify_webhook(raw, ts, None)
    finally:
        settings.OPENVIDU_MEET_API_KEY = settings_key


def test_production_refuses_the_local_default_key(monkeypatch):
    from core.production import problems
    monkeypatch.setattr(settings, "LIVE_CLASS_ADAPTER", "openvidu")
    monkeypatch.setattr(settings, "OPENVIDU_MEET_API_KEY", "meet-api-key")
    monkeypatch.setattr(settings, "OPENVIDU_MEET_PUBLIC_URL", "http://meet.local")
    found = " ".join(problems(settings))
    assert "OPENVIDU_MEET_API_KEY" in found and "https://" in found

def test_private_interview_cleanup_closes_room_and_removes_both_members(monkeypatch):
    from types import SimpleNamespace

    meet = FakeMeet()
    monkeypatch.setattr(openvidu, "request", meet)
    meet.rooms["private"] = {"members": {"trainer": {}, "student": {}}}
    event = SimpleNamespace(payload={"room": "private", "members": ["student", "trainer"]})
    openvidu._end_meeting(None, event)
    openvidu._end_meeting(None, event)
    assert meet.rooms["private"]["status"] == "closed"
    assert meet.rooms["private"]["members"] == {}
