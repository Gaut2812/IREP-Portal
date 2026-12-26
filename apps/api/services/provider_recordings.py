"""Store signed OpenVidu recording events and authorize portal playback."""
import math
import re
import uuid
from urllib.parse import quote

import httpx
from fastapi import HTTPException
from sqlalchemy import select, update
from starlette.background import BackgroundTask
from starlette.responses import StreamingResponse

from core.config import settings
from models.schema import Interview, LiveMeeting, Recording, SessionItem
from services.live_sessions import sign_url
from services.outbox import emit, handler
from services.training_scope import student_batch_content

RECORDING_EVENTS = {"recordingStarted", "recordingUpdated", "recordingEnded"}
PROVIDER_STATES = {
    "starting": "recording", "active": "recording", "recording": "recording",
    "ending": "processing", "stopping": "processing", "processing": "processing",
    "complete": "ready", "failed": "failed", "aborted": "failed", "limit_reached": "failed",
}


def apply_event(db, session, meeting, event, payload):
    if not session.record_class:
        return False
    data = payload.get("data") or {}
    metadata = data.get("recording") or data
    provider_id = metadata.get("recordingId") or data.get("recordingId")
    if not isinstance(provider_id, str) or not re.fullmatch(r"[\w.-]{1,255}", provider_id):
        return False
    status = PROVIDER_STATES.get(metadata.get("status"))
    if status is None:
        status = {"recordingStarted": "recording", "recordingEnded": "processing"}.get(event)
    if status is None:
        return False

    # Serialize webhook retries and concurrent state transitions for this room.
    db.execute(update(SessionItem).where(SessionItem.id == session.id).values(id=SessionItem.id))
    recording = db.scalar(select(Recording).where(Recording.provider_recording_id == provider_id))
    if recording and (recording.session_id != session.id or recording.status in {"ready", "failed", "over_quota"}):
        return False
    if recording is None:
        recording = Recording(id=f"ovr_{uuid.uuid4().hex}", session_id=session.id,
                              college_id=session.college_id, batch_id=session.batch_id, storage_key="",
                              title=session.title, duration_min=0, recorded_on=session.scheduled_start.date(),
                              provider_recording_id=provider_id, status=status)
        db.add(recording)
    if not (recording.status == "processing" and status == "recording"):
        recording.status = status
    duration = metadata.get("duration")
    if isinstance(duration, (int, float)) and math.isfinite(duration) and duration >= 0:
        recording.duration_seconds = round(duration)
        recording.duration_min = math.ceil(duration / 60)
    size = metadata.get("size")
    if isinstance(size, (int, float)) and math.isfinite(size) and size > 0:
        recording.size_mb = math.ceil(size / (1024 * 1024))
    meeting.is_recording = status == "recording" and meeting.ended_at is None
    if event == "recordingEnded" and recording.status == "processing":
        queue_status_check(db, recording)
    return True


def queue_status_check(db, recording):
    emit(db, "openvidu.recording_status", {}, college_id=recording.college_id,
         entity_type="recording", entity_id=recording.id, delay_seconds=15)


def mark_processing(db, session):
    for recording in db.scalars(select(Recording).where(
        Recording.session_id == session.id, Recording.provider_recording_id.is_not(None),
        Recording.status == "recording",
    )):
        recording.status = "processing"
        queue_status_check(db, recording)


@handler("openvidu.recording_status")
def check_status(db, event):
    from services import openvidu

    recording = db.get(Recording, event.entity_id)
    if not recording or recording.status in {"ready", "failed", "over_quota"}:
        return
    session = db.get(SessionItem, recording.session_id)
    meeting = db.scalar(select(LiveMeeting).where(LiveMeeting.session_id == session.id)) if session else None
    if meeting is None or meeting.provider != "openvidu":
        return
    result = openvidu.request("GET", f"/recordings/{quote(recording.provider_recording_id, safe='')}")
    metadata = result.get("recording") or result
    if metadata.get("recordingId") != recording.provider_recording_id or metadata.get("roomId") != meeting.external_meeting_id:
        raise openvidu.OpenViduError("Recording metadata did not match the requested room")
    status = PROVIDER_STATES.get(metadata.get("status"))
    if status not in {"ready", "failed"}:
        raise openvidu.OpenViduError("Recording processing has not finished")
    apply_event(db, session, meeting, "verifiedStatus", {"data": {"recording": metadata}})


def can_play(db, recording, student):
    if not recording or not student or recording.status != "ready" or not recording.provider_recording_id:
        return False
    session = db.get(SessionItem, recording.session_id)
    if not session:
        return False
    if session.interview_id:
        interview = db.get(Interview, session.interview_id)
        return bool(interview and interview.student_id == student.id
                    and interview.submitted_at and interview.recording_consent_at)
    from services.syllabus import topic_for_batch
    return bool(recording.published_at and recording.batch_id == session.batch_id == student.batch_id
                and recording.college_id == session.college_id and session.status != "Cancelled"
                and session.syllabus_topic_id and topic_for_batch(db, session.batch_id, session.syllabus_topic_id)
                and db.scalar(select(SessionItem.id).where(
        SessionItem.id == session.id, student_batch_content(SessionItem, student))))


def playback_key(recording_id, student_id):
    return f"protected-recording/{recording_id}/{student_id}"


def playback_url(recording, student, expires):
    return sign_url(playback_key(recording.id, student.id), expires).removeprefix("/media")


def stream(recording, range_header):
    base = settings.OPENVIDU_MEET_API_URL.rstrip("/")
    url = f"{base}/recordings/{quote(recording.provider_recording_id, safe='')}/media"
    headers = {"X-API-KEY": settings.OPENVIDU_MEET_API_KEY}
    if range_header:
        headers["Range"] = range_header
    client = httpx.Client(timeout=30.0)
    try:
        response = client.send(client.build_request("GET", url, headers=headers), stream=True)
    except httpx.HTTPError as exc:
        client.close()
        raise HTTPException(502, "The recording provider is unavailable") from exc

    def close():
        response.close()
        client.close()

    if response.status_code not in (200, 206, 416):
        close()
        raise HTTPException(502, "The recording provider is unavailable")
    headers = {name: response.headers[name] for name in ("content-length", "content-range", "accept-ranges")
               if name in response.headers}
    headers.update({"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})
    return StreamingResponse(response.iter_raw(), status_code=response.status_code, headers=headers,
                             media_type="video/mp4", background=BackgroundTask(close))
