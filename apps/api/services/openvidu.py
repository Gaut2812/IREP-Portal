"""OpenVidu Meet (LIVE_CLASS_ADAPTER=openvidu): self-hosted OpenVidu Meet 3.10+ (docs/deploy/OPENVIDU.md).

- One OpenVidu room per class, created at the first join (never by just viewing the page). Its shared anonymous
  links are switched off, so a forwarded link cannot let a stranger in.
- Every trainer and student is a room member ("identified guest"): a personal link with a fixed name. Trainers are
  moderators, students speakers. The link is fetched from OpenVidu at each join and never stored or logged.
- Attendance comes from OpenVidu's signed webhooks: participantJoined / participantLeft name the member
  (participantIdentity == member id), which maps to exactly one portal user of one college.
- Ending the class is an outbox event (rule 3); the class is finalised (75% rule) when the trainer ends it, or when
  OpenVidu closes the meeting after the scheduled end.
"""
from __future__ import annotations

import datetime
import hashlib
import hmac
import re
import time
import uuid
from typing import Optional
from urllib.parse import urlsplit, urlunsplit

import httpx
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import JoinEvent, LiveMeeting, LiveMeetingMember, SessionItem, User
from services.outbox import emit, handler as outbox_handler

PROVIDER = "openvidu"
PENDING = "pending-"                 # external_meeting_id until the room exists in OpenVidu
WEBHOOK_MAX_AGE_MS = 120_000         # OpenVidu's advice: reject deliveries older than 2 minutes (replays)
TIMEOUT = 10.0


class OpenViduError(Exception):
    """OpenVidu Meet could not be reached or refused the request."""


def request(method: str, path: str, payload: Optional[dict] = None, *, missing_ok: bool = False):
    """One authenticated call to the OpenVidu Meet REST API. 404 returns None when missing_ok."""
    url = settings.OPENVIDU_MEET_API_URL.rstrip("/") + "/" + path.lstrip("/")
    try:
        with httpx.Client(timeout=TIMEOUT) as client:
            r = client.request(method, url, json=payload, headers={"x-api-key": settings.OPENVIDU_MEET_API_KEY})
    except httpx.HTTPError as e:
        raise OpenViduError(f"OpenVidu Meet is not reachable: {type(e).__name__}") from e
    if r.status_code == 404 and missing_ok:
        return None
    if r.status_code >= 400:
        raise OpenViduError(f"OpenVidu Meet answered {r.status_code} to {method} {path.split('?')[0]}")
    return r.json() if r.content else None


def public_url(url: str) -> str:
    """OpenVidu builds links from its own address; browsers may need another one (OPENVIDU_MEET_PUBLIC_URL)."""
    base = (settings.OPENVIDU_MEET_PUBLIC_URL or "").strip()
    if not base:
        return url
    src, dst = urlsplit(url), urlsplit(base)
    return urlunsplit((dst.scheme, dst.netloc, src.path, src.query, src.fragment))


def _room_name(title: str) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9 _-]", "", title or "").strip()
    return (cleaned[:50] or "IREP live class").strip()


def ensure_room(db: Session, session: SessionItem, meeting: LiveMeeting) -> str:
    """Create the OpenVidu room on the first join, with the shared anonymous links off."""
    if meeting.external_meeting_id and not meeting.external_meeting_id.startswith(PENDING):
        return meeting.external_meeting_id
    recording = {"enabled": bool(session.record_class)}
    if session.record_class:
        recording["autoStart"] = "when_second_participant_joins" if session.interview_id else "when_moderator_joins"
    config = {
        "roomName": _room_name(session.title),
        "config": {"recording": recording},
        "access": {"anonymous": {
            "moderator": {"enabled": False}, "speaker": {"enabled": False}, "recording": {"enabled": False}}},
    }
    if session.interview_id:
        config["config"]["maxParticipants"] = 2
    if session.record_class or session.interview_id:
        permissions = {
            "recordingList": False, "recordingPlay": False, "recordingDownload": False,
            "recordingDelete": False, "roomShareAccessLinks": False,
        }
        config["roles"] = {role: {"permissions": permissions} for role in ("moderator", "speaker")}
    if not session.record_class:
        config["autoDeletionPolicy"] = {"withMeeting": "force", "withRecordings": "force"}
    room = request("POST", "/rooms", config)
    room_id = room["roomId"]
    meeting.external_meeting_id = room_id
    db.flush()
    return room_id


def join_link(db: Session, session: SessionItem, meeting: LiveMeeting, user: User, role: str) -> str:
    """This person's own link into the class (created once per class, fetched fresh at each join)."""
    room_id = ensure_room(db, session, meeting)
    base_role = "moderator" if role == "trainer" else "speaker"
    member = db.execute(select(LiveMeetingMember).where(LiveMeetingMember.meeting_id == meeting.id,
                                                        LiveMeetingMember.user_id == user.id)).scalar_one_or_none()
    if member is not None:
        found = request("GET", f"/rooms/{room_id}/members/{member.provider_member_id}", missing_ok=True)
        if found and found.get("accessUrl"):
            return public_url(found["accessUrl"])
        db.delete(member)                                  # removed in OpenVidu: add them again below
        db.flush()
    created = request("POST", f"/rooms/{room_id}/members", {"name": (user.name or "Participant")[:50], "baseRole": base_role})
    db.add(LiveMeetingMember(id=f"lmm_{uuid.uuid4().hex[:20]}", college_id=session.college_id, meeting_id=meeting.id,
                             user_id=user.id, provider_member_id=created["memberId"], role=base_role))
    db.flush()
    return public_url(created["accessUrl"])


# ---- webhooks ----
def verify_webhook(raw: bytes, timestamp: Optional[str], signature: Optional[str], now_ms: Optional[int] = None) -> bool:
    """x-signature = hex HMAC-SHA256 of '<x-timestamp>.<raw body>', keyed with the API key; recent deliveries only."""
    key = settings.OPENVIDU_MEET_API_KEY
    if not key or not timestamp or not signature or not timestamp.isdigit():
        return False
    expected = hmac.new(key.encode(), timestamp.encode() + b"." + raw, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected, signature.strip().lower()):
        return False
    now_ms = int(time.time() * 1000) if now_ms is None else now_ms
    return abs(now_ms - int(timestamp)) < WEBHOOK_MAX_AGE_MS


def _at(ms) -> datetime.datetime:
    try:
        return datetime.datetime.fromtimestamp(int(ms) / 1000)     # campus-local naive, like session times
    except (TypeError, ValueError, OSError):
        return datetime.datetime.now()


def handle_webhook(db: Session, payload: dict) -> dict:
    """Apply one OpenVidu Meet webhook. Never raises for rooms or people we do not know (OpenVidu would retry)."""
    from services.audit import record_audit
    from services.live_class import finalize_session

    event = payload.get("event") or ""
    data = payload.get("data") or {}
    room_id = data.get("roomId") or (data.get("recording") or {}).get("roomId") or ""
    m = db.execute(select(LiveMeeting).where(LiveMeeting.external_meeting_id == room_id,
                                             LiveMeeting.provider == PROVIDER)).scalar_one_or_none() if room_id else None
    if m is None:
        return {"session_id": None, "event": event, "applied": False}
    s = db.execute(select(SessionItem).where(SessionItem.id == m.session_id,
                                             SessionItem.college_id == m.college_id)).scalar_one_or_none()
    if s is None:
        return {"session_id": None, "event": event, "applied": False}

    from services.provider_recordings import RECORDING_EVENTS, apply_event
    if event in RECORDING_EVENTS:
        return {"session_id": s.id, "event": event, "applied": apply_event(db, s, m, event, payload)}

    if event in ("participantJoined", "participantLeft"):
        p = data.get("participant") or {}
        member = db.execute(select(LiveMeetingMember).where(
            LiveMeetingMember.provider_member_id == (p.get("participantIdentity") or ""),
            LiveMeetingMember.meeting_id == m.id, LiveMeetingMember.college_id == m.college_id)).scalar_one_or_none()
        if member is None:
            return {"session_id": s.id, "event": event, "applied": False}      # not one of this class's members
        kind = "joined" if event == "participantJoined" else "left"
        at = _at(p.get("joinDate") if kind == "joined" else (p.get("leaveDate") or payload.get("creationDate")))
        ext_id = "ov_" + hashlib.sha1(f"{room_id}|{member.provider_member_id}|{kind}|{p.get('joinDate')}|{p.get('leaveDate')}".encode()).hexdigest()[:40]
        if db.execute(select(JoinEvent.id).where(JoinEvent.external_id == ext_id)).first():
            return {"session_id": s.id, "event": event, "applied": False}      # a retry of an event we already have
        if kind == "joined" and not m.started_at:
            m.started_at = at
        db.add(JoinEvent(id=f"je_{ext_id[:40]}", college_id=s.college_id, session_id=s.id, user_id=member.user_id,
                         event=kind, at=at, source=PROVIDER, external_id=ext_id))
        try:
            db.flush()
        except IntegrityError:                                                 # a concurrent retry won the race
            db.rollback()
            return {"session_id": s.id, "event": event, "applied": False}
        return {"session_id": s.id, "event": event, "applied": True}

    if event == "meetingEnded":
        # OpenVidu ends a meeting ~20 s after the last person leaves. Before the scheduled end that is a reload or
        # a dropped network, not the end of the class: the next join starts a new meeting in the same room.
        at = _at(payload.get("creationDate"))
        scheduled_end = s.scheduled_end or s.scheduled_start + datetime.timedelta(minutes=s.duration_min)
        if not m.ended_at and at < scheduled_end:
            return {"session_id": s.id, "event": event, "applied": False}
        if not m.ended_at:
            m.ended_at = at
        if not m.finalized:
            from services.provider_recordings import mark_processing
            mark_processing(db, s)
            summary = finalize_session(db, s, m, at)
            record_audit(db, None, "live.meeting_ended", "session", s.id, summary, college_id=s.college_id)
        return {"session_id": s.id, "event": event, "applied": True}

    return {"session_id": s.id, "event": event, "applied": False}


# ---- ending the class (outbox, rule 3) ----
def queue_end_meeting(db: Session, session: SessionItem, meeting: LiveMeeting) -> None:
    from services.provider_recordings import mark_processing
    mark_processing(db, session)
    if meeting.external_meeting_id and not meeting.external_meeting_id.startswith(PENDING):
        members = list(db.scalars(select(LiveMeetingMember.provider_member_id).where(
            LiveMeetingMember.meeting_id == meeting.id))) if session.interview_id else []
        payload = {"room": meeting.external_meeting_id}
        if members:
            payload["members"] = members
        emit(db, "openvidu.end_meeting", payload, college_id=session.college_id,
             entity_type="session", entity_id=session.id)


@outbox_handler("openvidu.end_meeting")
def _end_meeting(db: Session, event) -> None:
    """Idempotent: disconnects everyone; a meeting that is already over (404) is done."""
    request("DELETE", f"/meetings/{event.payload['room']}", missing_ok=True)
    if event.payload.get("members"):
        request("PUT", f"/rooms/{event.payload['room']}/status", {"status": "closed"}, missing_ok=True)
    for member_id in event.payload.get("members", []):
        request("DELETE", f"/rooms/{event.payload['room']}/members/{member_id}", missing_ok=True)
