"""Live-class recording (plan v1.2 PR 6): start and stop through the outbox, Egress webhooks, quota (L36),
signed playback links, sweeps, and no key in any outbox payload. LiveKit's Egress API and the bucket are fakes."""
import datetime
import json
import sys
from pathlib import Path
from urllib.parse import parse_qs, urlparse

api_root = str(Path(__file__).resolve().parents[1])
if api_root not in sys.path:
    sys.path.insert(0, api_root)

import httpx
import pytest
from fastapi.testclient import TestClient
from jose import jwt
from sqlalchemy import delete, select

from core.config import settings
from core.database import SessionLocal
from core.production import problems
from core.security import create_access_token
from main import app
from models.schema import (AuditLog, JoinEvent, LiveMeeting, Notification, OutboxEvent, Recording, RecordingView,
                           SessionAttendance, SessionItem, Student)
from services import livekit, outbox, recording, storage

client = TestClient(app)
SID = "sess_rec_it"
BATCH = "bat_aids_s5_aids"
ROOM = f"irep-col_demo_001-{SID}"
S3_SECRET = "s3-secret-never-in-payloads-0123456789"
TEMPLATE = "https://portal.example.in/recording-template"


def _h(sub, role, name="x", college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": name})}


PRIYA, ARUN = _h("usr_priya_01", "student", "Priya R"), _h("usr_arun_01", "trainer", "Arun Kumar")
OTHER_COLLEGE_TRAINER = _h("usr_arun_01", "trainer", "Arun Kumar", college_id="col_other_999")


class FakeEgress:
    """Just enough of LiveKit's Twirp Egress service."""

    def __init__(self):
        self.calls = []
        self.active = []                     # ListEgress {"room_name", "active": true} answer
        self.by_id = {}                      # ListEgress {"egress_id"} answer
        self.start_status = 200

    def __call__(self, request: httpx.Request) -> httpx.Response:
        assert request.url.path.startswith("/twirp/livekit.Egress/")
        method = request.url.path.rsplit("/", 1)[-1]
        claims = jwt.decode(request.headers["Authorization"].removeprefix("Bearer "), settings.LIVEKIT_API_SECRET,
                            algorithms=["HS256"], options={"verify_sub": False})
        assert claims["video"] == {"roomRecord": True} and claims["iss"] == settings.LIVEKIT_API_KEY
        body = json.loads(request.content)
        self.calls.append((method, body))
        if method == "ListEgress":
            if body.get("egress_id"):
                return httpx.Response(200, json={"items": [self.by_id[body["egress_id"]]] if body["egress_id"] in self.by_id else []})
            return httpx.Response(200, json={"items": self.active})
        if method == "StartRoomCompositeEgress":
            if self.start_status != 200:
                return httpx.Response(self.start_status, json={"code": "invalid_argument", "msg": "no recorder"})
            info = {"egressId": "EG_rec1", "roomName": body["room_name"], "status": "EGRESS_STARTING"}
            self.active = [info]
            return httpx.Response(200, json=info)
        return httpx.Response(200, json={})

    def method_calls(self, name):
        return [b for m, b in self.calls if m == name]


class FakeBucket:
    def __init__(self):
        self.deleted = []

    def signed_url(self, key, expires_seconds=900):
        return f"https://bucket.example.in/irep-recordings/{key}?X-Amz-Expires={expires_seconds}&X-Amz-Signature=abc"

    def delete(self, key):
        self.deleted.append(key)


@pytest.fixture
def rec_env(monkeypatch):
    egress, bucket = FakeEgress(), FakeBucket()
    for name, value in {"LIVE_CLASS_ADAPTER": "livekit", "LIVE_RECORDING_ENABLED": True,
                        "RECORDING_TEMPLATE_URL": TEMPLATE, "RECORDING_S3_SECRET_KEY": S3_SECRET,
                        "RECORDING_S3_ACCESS_KEY": "AKIAEXAMPLE", "RECORDING_S3_BUCKET": "irep-recordings",
                        "RECORDING_S3_ENDPOINT": "https://bucket.example.in"}.items():
        monkeypatch.setattr(settings, name, value)
    recording.set_egress_client_factory(lambda: recording.EgressClient("http://livekit.test", httpx.Client(transport=httpx.MockTransport(egress))))
    storage.set_recording_storage_factory(lambda: bucket)
    livekit.set_room_service_factory(lambda: livekit.RoomService("http://livekit.test", httpx.Client(
        transport=httpx.MockTransport(lambda r: httpx.Response(200, json={})))))
    db = SessionLocal()
    try:
        _cleanup(db)
        start = datetime.datetime.now().replace(second=0, microsecond=0) + datetime.timedelta(minutes=5)
        db.add(SessionItem(id=SID, college_id="col_demo_001", title="Recording IT: RAG review", track="AI & DS",
                           trainer_name="Arun Kumar", scheduled_start=start, scheduled_end=start + datetime.timedelta(minutes=60),
                           duration_min=60, status="Scheduled", batch_id=BATCH))
        db.commit()
    finally:
        db.close()
    assert client.post(f"/api/v1/sessions/{SID}/join", headers=ARUN).status_code == 200      # the class is live
    yield egress, bucket
    recording.set_egress_client_factory(None)
    storage.set_recording_storage_factory(None)
    livekit.set_room_service_factory(None)
    db = SessionLocal()
    try:
        _cleanup(db)
    finally:
        db.close()


def _cleanup(db):
    ids = [r for r in db.scalars(select(Recording.id).where(Recording.session_id == SID))]
    db.execute(delete(RecordingView).where(RecordingView.recording_id.in_(ids or ["_"])))
    db.execute(delete(Recording).where(Recording.session_id == SID))
    db.execute(delete(Notification).where(Notification.title_en.like("Recording % Recording IT%")))
    db.execute(delete(OutboxEvent).where(OutboxEvent.event_type.like("livekit.%")))
    db.execute(delete(OutboxEvent).where(OutboxEvent.event_type == "recording.delete_file"))
    db.execute(delete(OutboxEvent).where(OutboxEvent.entity_id.in_(ids + [SID])))
    db.execute(delete(AuditLog).where(AuditLog.entity_id.in_(ids + [SID])))
    db.execute(delete(JoinEvent).where(JoinEvent.session_id == SID))
    db.execute(delete(SessionAttendance).where(SessionAttendance.session_id == SID))
    db.execute(delete(LiveMeeting).where(LiveMeeting.session_id == SID))
    db.execute(delete(SessionItem).where(SessionItem.id == SID))
    db.commit()


def _drain():
    return outbox.dispatch_pending(SessionLocal, limit=100_000)


def _rec(rid=None) -> Recording:
    db = SessionLocal()
    try:
        q = select(Recording).where(Recording.session_id == SID)
        if rid:
            q = q.where(Recording.id == rid)
        return db.scalars(q).first()
    finally:
        db.close()


def _meeting() -> LiveMeeting:
    db = SessionLocal()
    try:
        return db.scalar(select(LiveMeeting).where(LiveMeeting.session_id == SID))
    finally:
        db.close()


def _hook(event: str, info: dict, *, signed: bool = True):
    body = json.dumps({"event": event, "id": f"EV_{event}_{info.get('status', '')}", "egressInfo": info}).encode()
    headers = {"Authorization": livekit.sign_webhook(body)} if signed else {}
    return client.post("/api/v1/webhooks/livekit", content=body, headers=headers)


def _start_and_run(egress):
    r = client.post(f"/api/v1/live/{SID}/recording/start", headers=ARUN)
    assert r.status_code == 200, r.text
    _drain()
    return r.json()["recording_id"]


ENDED = {"egressId": "EG_rec1", "roomName": ROOM, "status": "EGRESS_COMPLETE",
         "fileResults": [{"filename": "x.mp4", "size": "314572800", "duration": "2700000000000",
                          "location": "s3://irep-recordings/x.mp4"}]}            # 300 MB, 45 min (nanoseconds)


def test_class_view_shows_recording_state_to_the_trainer_and_only_rec_to_students(rec_env, monkeypatch):
    """PR 7: Record is offered from the server; students see only whether the recorder runs."""
    view = lambda h: client.get(f"/api/v1/live/{SID}", headers=h).json()["recording"]
    assert view(ARUN) == {"on": False, "available": True, "active": None}
    assert view(PRIYA) == {"on": False}
    rid = _start_and_run(rec_env[0])
    t = view(ARUN)
    assert t["active"]["id"] == rid and t["active"]["status"] == "starting" and t["on"] is False
    assert view(PRIYA) == {"on": False}                                   # not until the recorder reports
    _hook("egress_started", {"egressId": "EG_rec1", "roomName": ROOM, "status": "EGRESS_ACTIVE"})
    assert view(ARUN)["active"]["status"] == "recording" and view(PRIYA) == {"on": True}
    monkeypatch.setattr(settings, "LIVE_RECORDING_ENABLED", False)
    assert view(ARUN)["available"] is False


@pytest.mark.link("L36")
def test_start_webhooks_ready_and_the_batch_gets_a_signed_link(rec_env):
    egress, bucket = rec_env
    assert _meeting().is_recording is False
    rid = _start_and_run(egress)
    rec = _rec(rid)
    assert rec.status == "starting" and rec.storage == "s3" and rec.egress_id == "EG_rec1"
    assert rec.storage_key == f"recordings/col_demo_001/{SID}/{rid}.mp4"
    assert rec.expires_on == datetime.date.today() + datetime.timedelta(days=settings.RECORDING_RETENTION_DAYS)
    (listed,), (started,) = egress.method_calls("ListEgress"), egress.method_calls("StartRoomCompositeEgress")
    assert listed == {"room_name": ROOM, "active": True}
    assert started == {"room_name": ROOM, "custom_base_url": TEMPLATE,
                       "file_outputs": [{"file_type": "MP4", "filepath": rec.storage_key}],
                       "advanced": {"width": 1280, "height": 720, "framerate": 15, "video_bitrate": 900, "audio_bitrate": 64}}

    assert _hook("egress_started", {"egressId": "EG_rec1", "roomName": ROOM, "status": "EGRESS_ACTIVE"}).status_code == 200
    assert _rec(rid).status == "recording" and _meeting().is_recording is True        # REC follows the recorder
    assert client.get(f"/api/v1/live/{SID}", headers=PRIYA).json()["meeting"]["is_recording"] is True

    assert client.post(f"/api/v1/live/{SID}/recording/stop", headers=ARUN).status_code == 200
    _drain()
    assert egress.method_calls("StopEgress") == [{"egress_id": "EG_rec1"}]
    assert _rec(rid).status == "processing"

    assert _hook("egress_ended", ENDED).status_code == 200
    rec = _rec(rid)
    assert rec.status == "ready" and rec.size_mb == 300 and rec.duration_min == 45 and _meeting().is_recording is False
    db = SessionLocal()
    try:
        told = db.scalars(select(Notification).where(Notification.title_en == "Recording ready: Recording IT: RAG review")).all()
        assert "usr_priya_01" in {n.user_id for n in told}
        actions = {a.action for a in db.scalars(select(AuditLog).where(AuditLog.entity_id == rid))}
        assert {"live.recording_start", "live.recording_stop"} <= actions
    finally:
        db.close()

    r = client.get(f"/api/v1/student/recordings/{rid}/url", headers=PRIYA)
    assert r.status_code == 200
    q = parse_qs(urlparse(r.json()["url"]).query)
    assert r.json()["url"].startswith(f"https://bucket.example.in/irep-recordings/{rec.storage_key}") and q["X-Amz-Expires"] == ["900"]
    t = client.get(f"/api/v1/trainer/recordings/{rid}/url", headers=ARUN)
    assert t.status_code == 200 and t.json()["expires_in"] == 900


def test_a_student_of_another_batch_and_another_college_get_404(rec_env):
    egress, _ = rec_env
    rid = _start_and_run(egress)
    _hook("egress_ended", ENDED)
    db = SessionLocal()
    try:
        other = db.execute(select(Student.user_id).where(Student.college_id == "col_demo_001", Student.batch_id != BATCH,
                                                         Student.batch_id.is_not(None))).first()
    finally:
        db.close()
    assert client.get(f"/api/v1/student/recordings/{rid}/url", headers=_h(other[0], "student")).status_code == 404
    assert client.get(f"/api/v1/trainer/recordings/{rid}/url", headers=OTHER_COLLEGE_TRAINER).status_code == 404
    assert client.post(f"/api/v1/live/{SID}/recording/start", headers=OTHER_COLLEGE_TRAINER).status_code == 404


def test_students_cannot_record(rec_env):
    assert client.post(f"/api/v1/live/{SID}/recording/start", headers=PRIYA).status_code == 403
    assert client.post(f"/api/v1/live/{SID}/recording/stop", headers=PRIYA).status_code == 403
    assert client.get("/api/v1/trainer/recordings/rec_x/url", headers=PRIYA).status_code == 403


def test_double_start_and_a_retried_event_make_one_recording(rec_env):
    egress, _ = rec_env
    rid = _start_and_run(egress)
    r = client.post(f"/api/v1/live/{SID}/recording/start", headers=ARUN)
    assert r.status_code == 409 and r.json()["detail"] == "This class is already being recorded"
    # the start went through but the event is delivered again (a crash before it was marked done)
    db = SessionLocal()
    try:
        db.get(Recording, rid).egress_id = None
        ev = db.scalar(select(OutboxEvent).where(OutboxEvent.event_type == "livekit.egress_start", OutboxEvent.entity_id == rid))
        ev.status, ev.attempts = "pending", 0
        db.commit()
    finally:
        db.close()
    _drain()
    assert len(egress.method_calls("StartRoomCompositeEgress")) == 1           # ListEgress found the running job
    assert _rec(rid).egress_id == "EG_rec1"
    db = SessionLocal()
    try:
        assert db.scalars(select(Recording).where(Recording.session_id == SID)).all().__len__() == 1
    finally:
        db.close()


def test_repeated_webhook_changes_nothing_and_a_bad_signature_is_401(rec_env):
    egress, _ = rec_env
    rid = _start_and_run(egress)
    assert _hook("egress_ended", ENDED).status_code == 200
    first = _rec(rid)
    assert _hook("egress_ended", {**ENDED, "fileResults": [{"size": "1048576", "duration": "60000000000"}]}).json()["applied"] is False
    again = _rec(rid)
    assert (again.status, again.size_mb, again.duration_min) == (first.status, first.size_mb, first.duration_min)
    assert _hook("egress_ended", ENDED, signed=False).status_code == 401


@pytest.mark.parametrize("enabled,template,adapter", [(False, TEMPLATE, "livekit"), (True, "", "livekit")])
def test_start_refused_when_recording_is_off_or_has_no_template(rec_env, monkeypatch, enabled, template, adapter):
    monkeypatch.setattr(settings, "LIVE_RECORDING_ENABLED", enabled)
    monkeypatch.setattr(settings, "RECORDING_TEMPLATE_URL", template)
    r = client.post(f"/api/v1/live/{SID}/recording/start", headers=ARUN)
    assert r.status_code == 409 and r.json()["detail"] == "Recording is not available for this class"
    assert _rec() is None


def test_start_refused_when_the_class_is_not_live_or_storage_is_full(rec_env, monkeypatch):
    from services import quotas
    monkeypatch.setattr(quotas, "storage_mb", lambda db, college_id: quotas.recordings_mb(db, college_id) + 100)
    r = client.post(f"/api/v1/live/{SID}/recording/start", headers=ARUN)
    assert r.status_code == 409 and r.json()["detail"] == "Your college's recording storage is full"
    assert client.post(f"/api/v1/sessions/{SID}/end", headers=ARUN).status_code == 200
    monkeypatch.undo()
    monkeypatch.setattr(settings, "LIVE_RECORDING_ENABLED", True)
    monkeypatch.setattr(settings, "LIVE_CLASS_ADAPTER", "livekit")
    monkeypatch.setattr(settings, "RECORDING_TEMPLATE_URL", TEMPLATE)
    r = client.post(f"/api/v1/live/{SID}/recording/start", headers=ARUN)
    assert r.status_code == 409 and r.json()["detail"] == "The class is not live"


def test_over_quota_at_the_end_deletes_the_file(rec_env, monkeypatch):
    egress, bucket = rec_env
    rid = _start_and_run(egress)
    from services import quotas
    monkeypatch.setattr(quotas, "storage_mb", lambda db, college_id: quotas.recordings_mb(db, college_id) + 100)
    _hook("egress_ended", ENDED)                                                # 300 MB > 100 MB left
    rec = _rec(rid)
    assert rec.status == "over_quota"
    _drain()
    assert bucket.deleted == [rec.storage_key]
    assert client.get(f"/api/v1/student/recordings/{rid}/url", headers=PRIYA).status_code == 409


def test_a_failed_recorder_tells_the_trainer(rec_env):
    egress, _ = rec_env
    rid = _start_and_run(egress)
    _hook("egress_started", {"egressId": "EG_rec1", "roomName": ROOM, "status": "EGRESS_ACTIVE"})
    _hook("egress_ended", {"egressId": "EG_rec1", "roomName": ROOM, "status": "EGRESS_FAILED", "error": "chrome crashed"})
    rec = _rec(rid)
    assert rec.status == "failed" and "chrome crashed" in rec.error and _meeting().is_recording is False
    db = SessionLocal()
    try:
        n = db.scalar(select(Notification).where(Notification.user_id == "usr_arun_01",
                                                 Notification.title_en == "Recording failed: Recording IT: RAG review"))
        assert n is not None
    finally:
        db.close()


@pytest.mark.link("L04")
def test_screen_08_row_shows_processing_then_failed(rec_env):
    """PR 7: screen 08 shows a class recording that is not ready yet, or failed, on the class row."""
    row = lambda: next((r for r in client.get("/api/v1/student/live", headers=PRIYA).json()["week_sessions"] if r["id"] == SID), None)
    if row() is None:
        pytest.skip("the test class falls outside the week screen 08 shows today")
    assert row()["recording_state"] is None
    _start_and_run(rec_env[0])
    assert row()["recording_state"] == "processing" and row()["recording_id"] is None
    _hook("egress_ended", {"egressId": "EG_rec1", "roomName": ROOM, "status": "EGRESS_FAILED", "error": "chrome crashed"})
    assert row()["recording_state"] == "failed"


def test_a_recorder_that_refuses_to_start_fails_once_without_retries(rec_env):
    egress, _ = rec_env
    egress.start_status = 400
    rid = _start_and_run(egress)
    assert _rec(rid).status == "failed" and "refused" in _rec(rid).error
    _drain()
    assert len(egress.method_calls("StartRoomCompositeEgress")) == 1


def test_stuck_recordings_are_settled_by_the_sweep(rec_env):
    egress, _ = rec_env
    rid = _start_and_run(egress)
    egress.by_id["EG_rec1"] = ENDED                                            # the egress_ended webhook was lost
    db = SessionLocal()
    try:
        out = recording.sweep_stuck(db, datetime.datetime.now())
        db.commit()
    finally:
        db.close()
    assert out["changed"] == [rid] and _rec(rid).status == "ready" and _rec(rid).size_mb == 300

    # a recording whose recorder never answered fails after 10 minutes
    db = SessionLocal()
    try:
        rec = db.get(Recording, rid)
        rec.status, rec.egress_id, rec.started_at = "starting", None, datetime.datetime.now() - datetime.timedelta(minutes=11)
        db.commit()
        out = recording.sweep_stuck(db, datetime.datetime.now())
        db.commit()
    finally:
        db.close()
    assert out["changed"] == [rid] and _rec(rid).status == "failed"


def test_expired_recordings_lose_their_file(rec_env):
    egress, bucket = rec_env
    rid = _start_and_run(egress)
    _hook("egress_ended", ENDED)
    db = SessionLocal()
    try:
        db.get(Recording, rid).expires_on = datetime.date.today() - datetime.timedelta(days=1)
        db.commit()
        out = recording.expire_old(db, datetime.date.today())
        db.commit()
    finally:
        db.close()
    assert out["expired"] == [rid] and _rec(rid).status == "expired"
    _drain()
    assert bucket.deleted == [_rec(rid).storage_key]
    assert client.get(f"/api/v1/student/recordings/{rid}/url", headers=PRIYA).status_code == 410


def test_no_key_appears_in_any_outbox_payload(rec_env):
    egress, _ = rec_env
    rid = _start_and_run(egress)
    client.post(f"/api/v1/live/{SID}/recording/stop", headers=ARUN)
    db = SessionLocal()
    try:
        events = db.scalars(select(OutboxEvent).where(OutboxEvent.entity_id == rid)).all()
    finally:
        db.close()
    assert {e.event_type for e in events} >= {"livekit.egress_start", "livekit.egress_stop"}
    for e in events:
        text = json.dumps(e.payload)
        for secret in (S3_SECRET, "AKIAEXAMPLE", settings.LIVEKIT_API_SECRET):
            assert secret not in text, e.event_type
        if not e.event_type.startswith("audit."):
            assert set(e.payload) <= {"recording_id", "room", "key"}, e.event_type      # ids and the object name only


def test_production_requires_the_bucket_and_template_when_recording_is_on():
    found = problems(settings.model_copy(update={"ENVIRONMENT": "production", "LIVE_RECORDING_ENABLED": True,
                                                 "LIVE_CLASS_ADAPTER": "livekit", "RECORDING_S3_ENDPOINT": "",
                                                 "RECORDING_TEMPLATE_URL": ""}))
    msg = "\n".join(found)
    assert "LIVE_RECORDING_ENABLED needs RECORDING_S3_ENDPOINT" in msg and "RECORDING_TEMPLATE_URL" in msg
    found = problems(settings.model_copy(update={"ENVIRONMENT": "production", "LIVE_RECORDING_ENABLED": False}))
    assert not any("RECORDING" in p for p in found)


def test_s3_storage_signs_links_offline_and_talks_s3():
    from botocore.stub import Stubber
    s3 = storage.S3Storage(endpoint="https://bucket.example.in", bucket="irep-recordings", region="ap-mumbai-1",
                           access_key="AKIAEXAMPLE", secret_key=S3_SECRET)
    url = s3.signed_url("recordings/col_demo_001/s/rec_1.mp4", 900)
    parts = urlparse(url)
    q = parse_qs(parts.query)
    assert parts.netloc == "bucket.example.in" and parts.path == "/irep-recordings/recordings/col_demo_001/s/rec_1.mp4"
    assert q["X-Amz-Expires"] == ["900"] and q["X-Amz-Algorithm"] == ["AWS4-HMAC-SHA256"] and S3_SECRET not in url
    with pytest.raises(ValueError):
        s3.signed_url("../etc/passwd")
    with Stubber(s3.client) as stub:
        stub.add_response("head_object", {"ContentLength": 42}, {"Bucket": "irep-recordings", "Key": "a/b.mp4"})
        stub.add_client_error("head_object", "404", http_status_code=404, expected_params={"Bucket": "irep-recordings", "Key": "a/c.mp4"})
        stub.add_response("delete_object", {}, {"Bucket": "irep-recordings", "Key": "a/b.mp4"})
        assert s3.size("a/b.mp4") == 42
        assert s3.exists("a/c.mp4") is False
        s3.delete("a/b.mp4")
        stub.assert_no_pending_responses()
