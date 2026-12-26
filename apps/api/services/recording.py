"""Live-class recording on LiveKit Egress (plan v1.2 PR 6; decisions D4-D6).

Flow
- The trainer presses Record (routers/live.py): a `Recording` row in `starting`, an audit entry, and the outbox
  event `livekit.egress_start` in the same transaction. The payload holds ids only: the bucket keys live in the
  recorder's own config on the media VM (infra/livekit/prod), never in a request or an event.
- The handler asks ListEgress first, so a retried event adopts the running job instead of starting a second one;
  then StartRoomCompositeEgress with the class template (RECORDING_TEMPLATE_URL, D4: trainer voice, camera and
  shared screen only), one MP4 file, 720p 15 fps about 1 Mbps (about 0.5 GB an hour).
- Webhooks egress_started / egress_updated / egress_ended (they carry `egressInfo.roomName`, not `room.name`;
  int64 numbers arrive as strings, `duration` in nanoseconds) move the row: recording -> processing -> ready
  (batch told), failed (trainer told) or over_quota (file deleted through the outbox, L36).
- Students and the trainer get 15-minute signed bucket links (`signed_url`): seeking works and the API never
  carries the video. Sweeps: stuck jobs every 5 minutes against ListEgress; expired files every night.

LiveKit marks StartRoomCompositeEgress as deprecated in favour of StartEgress; v1.15 still serves it. The plan
names it; moving to StartEgress is a follow-up once the template is final (PR 7).
"""
import datetime
import logging
import math
import time
import uuid
from typing import Optional

import httpx
from jose import jwt
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import LiveMeeting, Recording, SessionItem, Student
from services.outbox import emit, handler as outbox_handler

log = logging.getLogger("irep.recording")

ACTIVE = ("starting", "recording", "processing")            # one at a time per class
FINAL = ("ready", "failed", "over_quota", "expired")
LIVE_EGRESS = ("EGRESS_STARTING", "EGRESS_ACTIVE", "EGRESS_ENDING")
DONE_EGRESS = ("EGRESS_COMPLETE", "EGRESS_LIMIT_REACHED")    # a limit still leaves a usable file
FAILED_EGRESS = ("EGRESS_FAILED", "EGRESS_ABORTED")
STATUS_NUMBERS = {0: "EGRESS_STARTING", 1: "EGRESS_ACTIVE", 2: "EGRESS_ENDING", 3: "EGRESS_COMPLETE",
                  4: "EGRESS_FAILED", 5: "EGRESS_ABORTED", 6: "EGRESS_LIMIT_REACHED"}
MB_PER_HOUR = 500                                           # 720p 15 fps at about 1 Mbps
STUCK_STARTING = datetime.timedelta(minutes=10)
STUCK_PROCESSING = datetime.timedelta(minutes=60)
SIGNED_LINK_SECONDS = 15 * 60
ENCODING = {"width": 1280, "height": 720, "framerate": 15, "video_bitrate": 900, "audio_bitrate": 64}   # kbps


class EgressError(RuntimeError):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


# ---------------------------------------------------------------------------
# Egress API (Twirp, like services/livekit.RoomService)
# ---------------------------------------------------------------------------

class EgressClient:
    def __init__(self, base_url: str, client: Optional[httpx.Client] = None):
        self.base_url = base_url.rstrip("/")
        self.client = client or httpx.Client(timeout=15)

    def call(self, method: str, body: dict) -> dict:
        now = int(time.time())
        token = jwt.encode({"iss": settings.LIVEKIT_API_KEY, "nbf": now - 10, "exp": now + 300,
                            "video": {"roomRecord": True}}, settings.LIVEKIT_API_SECRET, algorithm="HS256")
        r = self.client.post(f"{self.base_url}/twirp/livekit.Egress/{method}", json=body,
                             headers={"Authorization": f"Bearer {token}"})
        if r.status_code >= 400:
            raise EgressError(f"LiveKit {method} failed: {r.status_code} {r.text[:200]}", r.status_code)
        return r.json() if r.content else {}


_factory = None


def get_egress_client() -> EgressClient:
    return _factory() if _factory else EgressClient(settings.LIVEKIT_URL)


def set_egress_client_factory(factory) -> None:
    """Tests swap in an EgressClient over httpx.MockTransport."""
    global _factory
    _factory = factory


# ---------------------------------------------------------------------------
# Reading Egress JSON (webhooks and ListEgress use protobuf JSON: camelCase, int64 as strings)
# ---------------------------------------------------------------------------

def _get(d: dict, camel: str, snake: str, default=None):
    if not isinstance(d, dict):
        return default
    v = d.get(camel)
    return d.get(snake, default) if v is None else v


def _int(v) -> int:
    try:
        return int(v or 0)
    except (TypeError, ValueError):
        return 0


def egress_status(info: dict) -> str:
    v = _get(info, "status", "status", 0)
    return STATUS_NUMBERS.get(v, "EGRESS_STARTING") if isinstance(v, int) else str(v)


def file_result(info: dict) -> dict:
    files = _get(info, "fileResults", "file_results") or []
    f = files[0] if files else (_get(info, "file", "file") or {})
    return {"size": _int(_get(f, "size", "size")), "duration_ns": _int(_get(f, "duration", "duration"))}


# ---------------------------------------------------------------------------
# Start / stop (called from routers/live.py, inside the request transaction)
# ---------------------------------------------------------------------------

def object_key(session: SessionItem, recording_id: str) -> str:
    return f"recordings/{session.college_id}/{session.id}/{recording_id}.mp4"


def active_recording(db: Session, session: SessionItem) -> Optional[Recording]:
    return db.scalar(select(Recording).where(Recording.session_id == session.id,
                                             Recording.college_id == session.college_id,
                                             Recording.status.in_(ACTIVE)).order_by(Recording.started_at.desc()))


def estimated_mb(session: SessionItem, now: datetime.datetime) -> int:
    from services.live_class import scheduled_end
    minutes = max(10, (scheduled_end(session) - now).total_seconds() / 60)
    return int(math.ceil(minutes / 60 * MB_PER_HOUR))


def start(db: Session, session: SessionItem, meeting: LiveMeeting, trainer_id: str, now: datetime.datetime):
    """The new row in `starting` and its outbox event (ids only: no storage or API keys)."""
    rid = f"rec_{uuid.uuid4().hex[:20]}"
    rec = Recording(id=rid, college_id=session.college_id, session_id=session.id, batch_id=session.batch_id,
                    title=session.title, storage_key=object_key(session, rid), storage="s3", status="starting",
                    duration_min=0, size_mb=0, chapters=[], recorded_on=now.date(), started_at=now,
                    started_by=trainer_id,
                    expires_on=now.date() + datetime.timedelta(days=settings.RECORDING_RETENTION_DAYS))
    db.add(rec)
    event = emit(db, "livekit.egress_start", {"recording_id": rid, "room": meeting.external_meeting_id},
                 college_id=session.college_id, entity_type="recording", entity_id=rid)
    return rec, event


def stop(db: Session, session: SessionItem, meeting: LiveMeeting, rec: Recording):
    if rec.status in ("starting", "recording"):
        rec.status = "processing"
    return emit(db, "livekit.egress_stop", {"recording_id": rec.id, "room": meeting.external_meeting_id},
                college_id=session.college_id, entity_type="recording", entity_id=rec.id)


# ---------------------------------------------------------------------------
# Outbox handlers (after commit; idempotent)
# ---------------------------------------------------------------------------

def _running_for_room(client: EgressClient, room: str) -> list:
    return client.call("ListEgress", {"room_name": room, "active": True}).get("items") or []


@outbox_handler("livekit.egress_start")
def _egress_start(db: Session, event) -> None:
    rid, room = event.payload["recording_id"], event.payload["room"]
    rec = db.get(Recording, rid)
    if rec is None or rec.status != "starting" or rec.egress_id:
        return                                              # already running, stopped or finished
    client = get_egress_client()
    running = _running_for_room(client, room)
    if running:                                             # a retry after the start went through
        rec.egress_id = _get(running[0], "egressId", "egress_id")
        return
    body = {"room_name": room, "custom_base_url": settings.RECORDING_TEMPLATE_URL,
            "file_outputs": [{"file_type": "MP4", "filepath": rec.storage_key}], "advanced": ENCODING}
    try:
        info = client.call("StartRoomCompositeEgress", body)
    except EgressError as e:
        if 400 <= e.status < 500:                           # refused (bad template, no recorder): do not retry
            _fail(db, rec, f"The recorder refused to start ({e.status}).")
            return
        raise                                               # network or 5xx: the outbox retries
    rec.egress_id = _get(info, "egressId", "egress_id")


@outbox_handler("livekit.egress_stop")
def _egress_stop(db: Session, event) -> None:
    rid, room = event.payload["recording_id"], event.payload["room"]
    rec = db.get(Recording, rid)
    if rec is None or rec.status in FINAL:
        return
    client = get_egress_client()
    ids = [rec.egress_id] if rec.egress_id else [_get(i, "egressId", "egress_id") for i in _running_for_room(client, room)]
    for egress_id in filter(None, ids):
        try:
            client.call("StopEgress", {"egress_id": egress_id})
        except EgressError as e:
            if e.status not in (404, 412):                  # already ended
                raise


@outbox_handler("recording.delete_file")
def _delete_file(db: Session, event) -> None:
    from services.storage import get_recording_storage
    get_recording_storage().delete(event.payload["key"])     # gone already = done


# ---------------------------------------------------------------------------
# Webhooks and sweeps
# ---------------------------------------------------------------------------

def _meeting_session(db: Session, room: str):
    m = db.scalar(select(LiveMeeting).where(LiveMeeting.external_meeting_id == room, LiveMeeting.provider == "livekit"))
    if m is None:
        return None, None
    s = db.scalar(select(SessionItem).where(SessionItem.id == m.session_id, SessionItem.college_id == m.college_id))
    return m, s


def _find(db: Session, info: dict) -> Optional[Recording]:
    egress_id = _get(info, "egressId", "egress_id")
    rec = db.scalar(select(Recording).where(Recording.egress_id == egress_id)) if egress_id else None
    if rec is not None:
        return rec
    # egress_started can arrive before the start handler saved the id: the class's starting recording
    _, s = _meeting_session(db, _get(info, "roomName", "room_name") or "")
    if s is None:
        return None
    rec = db.scalar(select(Recording).where(Recording.session_id == s.id, Recording.college_id == s.college_id,
                                            Recording.status == "starting", Recording.egress_id.is_(None)))
    if rec is not None and egress_id:
        rec.egress_id = egress_id
    return rec


def _set_badge(db: Session, rec: Recording, on: bool) -> None:
    m = db.scalar(select(LiveMeeting).where(LiveMeeting.session_id == rec.session_id,
                                            LiveMeeting.college_id == rec.college_id))
    if m is not None:
        m.is_recording = on                                 # B5: only the recorder's status changes REC


def _fail(db: Session, rec: Recording, reason: str) -> None:
    from services.notifications import notify_user
    rec.status, rec.error = "failed", reason[:500]
    _set_badge(db, rec, False)
    if rec.started_by:
        notify_user(db, rec.started_by, f"Recording failed: {rec.title}", reason,
                    title_ta=f"Recording failed: {rec.title}", body_ta=reason,          # classroom text: English only
                    kind="recording", link="/trainer/live", college_id=rec.college_id)


def _finish(db: Session, rec: Recording, info: dict) -> None:
    from services.notifications import notify_user
    from services.quotas import can_store_recording
    from services.training_scope import batch_students
    f = file_result(info)
    rec.size_mb = int(math.ceil(f["size"] / (1024 * 1024))) if f["size"] else 0
    rec.duration_min = int(round(f["duration_ns"] / 1e9 / 60)) if f["duration_ns"] else rec.duration_min
    _set_badge(db, rec, False)
    size, rec.size_mb = rec.size_mb, 0                      # not counted while checking against the others
    if not can_store_recording(db, rec.college_id, size):   # L36: the MoU's storage_gb
        rec.status, rec.size_mb = "over_quota", size
        rec.error = "The college's recording storage is full."
        emit(db, "recording.delete_file", {"recording_id": rec.id, "key": rec.storage_key},
             college_id=rec.college_id, entity_type="recording", entity_id=rec.id)
        if rec.started_by:
            notify_user(db, rec.started_by, f"Recording not kept: {rec.title}",
                        "Your college's recording storage is full, so this recording was deleted.",
                        title_ta=f"Recording not kept: {rec.title}",
                        body_ta="Your college's recording storage is full, so this recording was deleted.",
                        kind="recording", link="/trainer/live", college_id=rec.college_id)
        return
    rec.status, rec.size_mb = "ready", size
    rec.duration_seconds = int(round(f["duration_ns"] / 1e9)) if f["duration_ns"] else rec.duration_seconds
    from models.schema import ProgramBatch
    if rec.batch_id and db.get(ProgramBatch, rec.batch_id):
        # a training-program class: the trainer reviews it and presses Publish on the syllabus page first
        if rec.started_by:
            notify_user(db, rec.started_by, f"Recording ready to publish: {rec.title}",
                        "Review it in Courses, then publish it to the group.",
                        title_ta=f"Recording ready to publish: {rec.title}",
                        body_ta="Review it in Courses, then publish it to the group.",
                        kind="recording", link="/trainer/courses", college_id=rec.college_id)
        return
    rec.published_at = datetime.datetime.utcnow()          # an academic class: released when ready (plan v1.2 PR 6)
    if rec.batch_id:
        students = db.scalars(batch_students().where(Student.batch_id == rec.batch_id)).all()
        for st in students:
            notify_user(db, st.user_id, f"Recording ready: {rec.title}", "Watch it from Live sessions.",
                        title_ta=f"Recording ready: {rec.title}", body_ta="Watch it from Live sessions.",
                        kind="recording", link="/student/live", college_id=st.college_id)


def apply_egress(db: Session, rec: Recording, info: dict, event: str = "") -> bool:
    """Move one recording by the recorder's report. Returns True when something changed."""
    if rec.status in FINAL:
        return False                                        # repeated or late webhook
    status = egress_status(info)
    if event == "egress_ended" or status in DONE_EGRESS + FAILED_EGRESS:
        if status in FAILED_EGRESS:
            error = _get(info, "error", "error") or "The recorder stopped with an error."
            _fail(db, rec, f"The recording failed: {error}")
        else:
            _finish(db, rec, info)
        return True
    if status == "EGRESS_ACTIVE" and rec.status == "starting":
        rec.status = "recording"
        _set_badge(db, rec, True)
        return True
    if status == "EGRESS_ENDING" and rec.status in ("starting", "recording"):
        rec.status = "processing"
        _set_badge(db, rec, False)
        return True
    return False


def handle_egress_webhook(db: Session, payload: dict) -> dict:
    event = payload.get("event") or ""
    info = _get(payload, "egressInfo", "egress_info") or {}
    rec = _find(db, info)
    if rec is None:
        return {"session_id": None, "event": event, "applied": False}
    changed = apply_egress(db, rec, info, event)
    return {"session_id": rec.session_id, "event": event, "applied": changed, "recording_id": rec.id}


def sweep_stuck(db: Session, now: datetime.datetime, client: Optional[EgressClient] = None) -> dict:
    """Every 5 minutes: recordings still starting or processing are checked against ListEgress."""
    stuck = db.scalars(select(Recording).where(Recording.status.in_(ACTIVE), Recording.storage == "s3")).all()
    changed = []
    for rec in stuck:
        age = now - (rec.started_at or now)
        info = None
        if rec.egress_id:
            client = client or get_egress_client()
            try:
                items = client.call("ListEgress", {"egress_id": rec.egress_id}).get("items") or []
            except EgressError:
                continue                                     # try again next sweep
            info = items[0] if items else None
        if info is not None:
            if apply_egress(db, rec, info, "egress_ended" if egress_status(info) not in LIVE_EGRESS else ""):
                changed.append(rec.id)
            continue
        if rec.status == "starting" and age > STUCK_STARTING:
            _fail(db, rec, "The recorder did not start.")
            changed.append(rec.id)
        elif rec.status in ("recording", "processing") and age > STUCK_PROCESSING + _class_length(db, rec):
            _fail(db, rec, "The recorder's result was lost.")
            changed.append(rec.id)
    return {"changed": changed}


def _class_length(db: Session, rec: Recording) -> datetime.timedelta:
    s = db.get(SessionItem, rec.session_id) if rec.session_id else None
    return datetime.timedelta(minutes=(s.duration_min if s else 60) or 60)


def expire_old(db: Session, today: datetime.date) -> dict:
    """Every night: recordings past expires_on (D6) lose their file; the row stays as `expired`."""
    rows = db.scalars(select(Recording).where(Recording.status == "ready", Recording.storage == "s3",
                                              Recording.expires_on.is_not(None), Recording.expires_on < today)).all()
    for rec in rows:
        rec.status = "expired"
        emit(db, "recording.delete_file", {"recording_id": rec.id, "key": rec.storage_key},
             college_id=rec.college_id, entity_type="recording", entity_id=rec.id)
    return {"expired": [r.id for r in rows]}


def signed_link(rec: Recording) -> Optional[str]:
    if rec.storage != "s3":
        return None
    from services.storage import get_recording_storage
    return get_recording_storage().signed_url(rec.storage_key, SIGNED_LINK_SECONDS)
