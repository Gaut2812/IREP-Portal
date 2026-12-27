"""Screen 07 on LiveKit (LIVE_CLASS_ADAPTER=livekit): open-source audio, video and screen share.

- Join tokens are HS256 JWTs minted here (no network call). The room name carries the
  college id and identity is `users.id`, both from the verified caller, never the client.
- LiveKit calls POST /webhooks/livekit with a JWT in `Authorization` whose `sha256`
  claim is the base64 sha256 of the body. participant_joined/left (and connection_aborted,
  as a leave) become JoinEvents (source="livekit") keyed by the connection's participant sid;
  room_finished finalizes attendance (75% rule, L06). Only members of the class count
  (live_class.class_member), so shared-program classes work across colleges.
- Server calls (end the room, mute, remove, change screen-share permission) go through
  the outbox (rule 3) to LiveKit's RoomService (Twirp over HTTP). Handlers are idempotent.
"""
import base64
import datetime
import hashlib
import hmac
import json
import logging
import time
from typing import Optional

import httpx
from jose import jwt, JWTError
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import JoinEvent, LiveMeeting, SessionItem, User
from services.outbox import emit, handler as outbox_handler

log = logging.getLogger(__name__)

PROVIDER = "livekit"
WEBHOOK_CLOCK_LEEWAY = 60       # seconds
PRESENCE_EVENTS = {"participant_joined": "joined", "participant_left": "left",
                   "participant_connection_aborted": "left"}     # aborted: that connection is gone
STUDENT_SOURCES = ["camera", "microphone"]
SHARE_SOURCES = ["screen_share", "screen_share_audio"]
MODERATION_ACTIONS = ("mute", "remove", "grant_share", "revoke_share", "readmit")
JOIN_TOKEN_TTL = datetime.timedelta(minutes=10)   # only the first connection needs it; LiveKit refreshes it after
MUTE_MAX_AGE = datetime.timedelta(seconds=30)     # a mute that waited longer (outage, retries) is dropped


class LiveKitError(RuntimeError):
    pass


# ---------------------------------------------------------------------------
# Tokens
# ---------------------------------------------------------------------------

def room_name(session: SessionItem) -> str:
    return f"irep-{session.college_id}-{session.id}"[:128]


def _jwt(claims: dict, ttl_seconds: int) -> str:
    now = int(time.time())
    body = {"iss": settings.LIVEKIT_API_KEY, "nbf": now - 10, "exp": now + ttl_seconds, **claims}
    return jwt.encode(body, settings.LIVEKIT_API_SECRET, algorithm="HS256")


def join_token(session: SessionItem, meeting: LiveMeeting, user: User, role: str,
               now: Optional[datetime.datetime] = None) -> str:
    """Token for one person in one class. Trainers moderate and share; students get
    camera and mic, and screen share only when the trainer granted it. It expires after 10 minutes, so a
    token kept by someone the trainer then removed stops working soon (the webhook removes them meanwhile). An interview
    token never outlives the interview."""
    now = now or datetime.datetime.now()
    ttl = int(JOIN_TOKEN_TTL.total_seconds())
    if session.interview_id:
        end = session.scheduled_end or session.scheduled_start + datetime.timedelta(minutes=session.duration_min)
        ttl = max(1, min(ttl, int((end - now).total_seconds())))
    is_trainer = role == "trainer"
    sources = STUDENT_SOURCES + SHARE_SOURCES if is_trainer or session.interview_id or user.id in (meeting.share_grants or []) else STUDENT_SOURCES
    video = {"room": meeting.external_meeting_id, "roomJoin": True, "canSubscribe": True, "canPublish": True,
             "canPublishData": True, "canPublishSources": sources, "roomAdmin": is_trainer}
    metadata = {"role": "trainer" if is_trainer else "student", "initials": user.avatar_initials or ""}
    return _jwt({"sub": user.id, "name": user.name, "video": video, "metadata": json.dumps(metadata)},
                ttl)


def _admin_token(room: str, *, create: bool = False) -> str:
    video = {"room": room, "roomAdmin": True}
    if create:
        video["roomCreate"] = True             # DeleteRoom needs roomCreate
    return _jwt({"video": video}, 300)


# ---------------------------------------------------------------------------
# Webhook
# ---------------------------------------------------------------------------

def body_hash(body: bytes) -> str:
    return base64.b64encode(hashlib.sha256(body).digest()).decode()


def sign_webhook(body: bytes) -> str:
    """What livekit-server sends in `Authorization` (used by tests and the dev simulator)."""
    return _jwt({"sha256": body_hash(body)}, 300)


def verify_webhook(body: bytes, authorization: Optional[str]) -> bool:
    if not authorization:
        return False
    token = authorization[7:] if authorization.lower().startswith("bearer ") else authorization
    try:
        # 60 s for clock drift between the media server and the API, the leeway livekit-server allows our tokens
        claims = jwt.decode(token, settings.LIVEKIT_API_SECRET, algorithms=["HS256"],
                            options={"verify_aud": False, "verify_sub": False, "leeway": WEBHOOK_CLOCK_LEEWAY})
    except JWTError:
        return False
    if claims.get("iss") != settings.LIVEKIT_API_KEY:
        return False
    return hmac.compare_digest(str(claims.get("sha256", "")), body_hash(body))


def _event_time(payload: dict) -> datetime.datetime:
    raw = payload.get("createdAt") or payload.get("created_at")
    try:
        return datetime.datetime.fromtimestamp(int(raw))      # campus-local naive, like session times
    except (TypeError, ValueError):
        return datetime.datetime.now()


def handle_webhook(db: Session, payload: dict) -> dict:
    """Apply one LiveKit webhook. Returns {"session_id", "event", "applied"}; never raises for
    rooms or people we do not know (LiveKit would only retry)."""
    from services.live_class import class_member, finalize_session
    from services.audit import record_audit

    event = payload.get("event") or ""
    if event.startswith("egress_"):                 # recorder events carry egressInfo.roomName, not room.name
        from services.recording import handle_egress_webhook
        return handle_egress_webhook(db, payload)
    room = (payload.get("room") or {}).get("name") or ""
    m = db.execute(select(LiveMeeting).where(LiveMeeting.external_meeting_id == room,
                                             LiveMeeting.provider == PROVIDER)).scalar_one_or_none()
    if m is None:
        return {"session_id": None, "event": event, "applied": False}
    s = db.execute(select(SessionItem).where(SessionItem.id == m.session_id,
                                             SessionItem.college_id == m.college_id)).scalar_one_or_none()
    if s is None:
        return {"session_id": None, "event": event, "applied": False}
    at = _event_time(payload)
    ext_id = (payload.get("id") or "")[:64] or None

    if event in PRESENCE_EVENTS:
        participant = payload.get("participant") or {}
        identity = participant.get("identity") or ""
        conn = (participant.get("sid") or "")[:64] or None
        user = class_member(db, s, identity)
        if user is None:
            return {"session_id": s.id, "event": event, "applied": False}      # not a member of this class
        if ext_id and db.execute(select(JoinEvent.id).where(JoinEvent.external_id == ext_id)).first():
            return {"session_id": s.id, "event": event, "applied": False}      # retry of an event we already have
        kind = PRESENCE_EVENTS[event]
        if conn and _has_event(db, s.id, conn, kind):
            return {"session_id": s.id, "event": event, "applied": False}      # the presence sync wrote it already
        if kind == "joined" and not m.started_at:
            m.started_at = at
        kick = []
        if event == "participant_joined" and user.id in (m.removed_user_ids or []):
            kick.append(queue_moderation(db, s, m, user.id, "remove").id)   # joined with a token from before the removal
        db.add(JoinEvent(id=f"je_lk_{hashlib.sha1((ext_id or f'{identity}{conn}{at}{kind}').encode()).hexdigest()[:24]}",
                         college_id=s.college_id, session_id=s.id, user_id=user.id, event=kind, at=at,
                         source=PROVIDER, external_id=ext_id, participant_sid=conn))
        try:
            db.flush()
        except IntegrityError:                                                 # concurrent retry won the race
            db.rollback()
            return {"session_id": s.id, "event": event, "applied": False}
        return {"session_id": s.id, "event": event, "applied": True, "kick": kick}

    if event == "room_finished":
        # LiveKit closes a room ~20 s after the last person leaves. Before the scheduled end that is a
        # reload or a dropped network, not the end of the class: the room is recreated on the next join.
        # Only the trainer's End button, or the room closing after the scheduled end, ends the class.
        scheduled_end = s.scheduled_end or s.scheduled_start + datetime.timedelta(minutes=s.duration_min)
        if not m.ended_at and at < scheduled_end:
            return {"session_id": s.id, "event": event, "applied": False}
        if not m.ended_at:
            m.ended_at = at
        if not m.finalized:
            summary = finalize_session(db, s, m, at)
            record_audit(db, None, "live.room_finished", "session", s.id, summary, college_id=s.college_id)
        return {"session_id": s.id, "event": event, "applied": True}

    return {"session_id": s.id, "event": event, "applied": False}


def _has_event(db: Session, session_id: str, conn: str, kind: str) -> bool:
    return db.execute(select(JoinEvent.id).where(JoinEvent.session_id == session_id, JoinEvent.participant_sid == conn,
                                                 JoinEvent.event == kind, JoinEvent.source == PROVIDER)).first() is not None


# ---------------------------------------------------------------------------
# Presence sync: ListParticipants for each live class, as a safety net for webhooks
# ---------------------------------------------------------------------------

GONE_STATES = ("DISCONNECTED", 3)


def _joined_at(participant: dict, now: datetime.datetime) -> datetime.datetime:
    """LiveKit's own join time (Twirp JSON sends int64 as strings), campus-local naive like webhook times."""
    try:
        if participant.get("joinedAtMs"):
            return datetime.datetime.fromtimestamp(int(participant["joinedAtMs"]) / 1000).replace(microsecond=0)
        return datetime.datetime.fromtimestamp(int(participant["joinedAt"]))
    except (KeyError, TypeError, ValueError):
        return now


def _sync_row(s: SessionItem, user_id: str, conn: str, kind: str, at: datetime.datetime) -> JoinEvent:
    key = f"sync:{conn}:{kind}"[:64]          # unique external_id: two sync runs can never both write it
    return JoinEvent(id=f"je_lk_{hashlib.sha1(key.encode()).hexdigest()[:24]}", college_id=s.college_id, session_id=s.id,
                     user_id=user_id, event=kind, at=at, source=PROVIDER, external_id=key, participant_sid=conn)


def apply_presence(db: Session, meeting_id: str, participants: list, now: datetime.datetime) -> dict:
    """Bring one class's join events in line with LiveKit's participant list. Each connection (sid) gets at most
    one "joined" and one "left", whichever of the webhook and this sync writes it first. Returns
    {"session_id", "changed", "kick"}; "kick" holds remove events to run after commit."""
    from services.live_class import class_member

    out = {"session_id": None, "changed": False, "kick": []}
    m = db.get(LiveMeeting, meeting_id)
    if m is None or m.provider != PROVIDER or m.ended_at or m.finalized:
        return out
    s = db.execute(select(SessionItem).where(SessionItem.id == m.session_id,
                                             SessionItem.college_id == m.college_id)).scalar_one_or_none()
    if s is None:
        return out
    out["session_id"] = s.id
    present = {(p.get("sid") or "")[:64]: p for p in participants
               if p.get("sid") and p.get("state") not in GONE_STATES}
    rows = db.execute(select(JoinEvent.participant_sid, JoinEvent.event, JoinEvent.user_id).where(
        JoinEvent.session_id == s.id, JoinEvent.source == PROVIDER, JoinEvent.participant_sid.is_not(None))).all()
    seen: dict = {}
    for conn, kind, user_id in rows:
        seen.setdefault(conn, {"kinds": set(), "user_id": user_id})["kinds"].add(kind)
    removed = set(m.removed_user_ids or [])

    for conn, p in present.items():
        if conn in seen:
            continue                                        # this connection is already recorded
        user = class_member(db, s, p.get("identity") or "")
        if user is None:
            continue                                        # not a member of this class (or the recorder)
        at = _joined_at(p, now)
        db.add(_sync_row(s, user.id, conn, "joined", at))
        if not m.started_at:
            m.started_at = at
        if user.id in removed:
            out["kick"].append(queue_moderation(db, s, m, user.id, "remove").id)   # joined with a token from before the removal
        out["changed"] = True
    for conn, info in seen.items():
        if "joined" in info["kinds"] and "left" not in info["kinds"] and conn not in present:
            db.add(_sync_row(s, info["user_id"], conn, "left", now))
            out["changed"] = True
    if out["changed"]:
        try:
            db.flush()
        except IntegrityError:                              # another sync run wrote the same rows first
            db.rollback()
            return {"session_id": s.id, "changed": False, "kick": []}
    return out


def sync_presence(session_factory, now: Optional[datetime.datetime] = None) -> list:
    """One round for every live LiveKit class; returns the session ids whose presence changed. LiveKit is called
    with no database transaction open, and an error skips that class for this round: an unreachable server is
    not an empty room."""
    if settings.LIVE_CLASS_ADAPTER != PROVIDER or not settings.LIVEKIT_PRESENCE_SYNC:
        return []
    with session_factory() as db:
        rooms = [(m.id, m.external_meeting_id) for m in db.execute(select(LiveMeeting).where(
            LiveMeeting.provider == PROVIDER, LiveMeeting.started_at.is_not(None), LiveMeeting.ended_at.is_(None),
            LiveMeeting.finalized.is_not(True))).scalars()]
    if not rooms:
        return []
    from services.outbox import kick
    svc, changed = get_room_service(), []
    for meeting_id, room in rooms:
        try:
            listing = svc.call("ListParticipants", room, {"room": room})
        except (LiveKitError, httpx.HTTPError) as e:
            log.warning("presence sync: %s skipped (%s)", room, type(e).__name__)
            continue
        participants = [] if listing.get("not_found") else listing.get("participants") or []
        with session_factory() as db:
            result = apply_presence(db, meeting_id, participants, now or datetime.datetime.now())
            db.commit()
        for event_id in result["kick"]:
            kick(event_id)
        if result["changed"]:
            changed.append(result["session_id"])
    return changed


# ---------------------------------------------------------------------------
# RoomService (called from outbox handlers and the presence sync, never inside a request)
# ---------------------------------------------------------------------------

class RoomService:
    def __init__(self, base_url: str, client: Optional[httpx.Client] = None):
        self.base_url = base_url.rstrip("/")
        self.client = client or httpx.Client(timeout=10)

    def call(self, method: str, room: str, body: dict, *, create: bool = False) -> dict:
        r = self.client.post(f"{self.base_url}/twirp/livekit.RoomService/{method}", json=body,
                             headers={"Authorization": f"Bearer {_admin_token(room, create=create)}"})
        if r.status_code == 404 or (r.status_code >= 400 and _twirp_code(r) == "not_found"):
            return {"not_found": True}
        if r.status_code >= 400:
            raise LiveKitError(f"LiveKit {method} failed: {r.status_code} {r.text[:200]}")
        return r.json() if r.content else {}


def _twirp_code(r: httpx.Response) -> str:
    try:
        return (r.json() or {}).get("code", "")
    except ValueError:
        return ""


_factory = None


def get_room_service() -> RoomService:
    return _factory() if _factory else RoomService(settings.LIVEKIT_URL)


def set_room_service_factory(factory) -> None:
    """Tests swap in a RoomService over httpx.MockTransport."""
    global _factory
    _factory = factory


def queue_end_room(db: Session, session: SessionItem, meeting: LiveMeeting):
    return emit(db, "livekit.end_room", {"room": meeting.external_meeting_id}, college_id=session.college_id,
         entity_type="session", entity_id=session.id)


def queue_moderation(db: Session, session: SessionItem, meeting: LiveMeeting, user_id: str, action: str):
    return emit(db, "livekit.moderate", {"room": meeting.external_meeting_id, "identity": user_id, "action": action},
         college_id=session.college_id, entity_type="session", entity_id=session.id)


def queue_mute_all(db: Session, session: SessionItem, meeting: LiveMeeting, keep: list):
    """One event for the whole room: the handler lists who is connected and mutes the students' open mics."""
    return emit(db, "livekit.mute_all", {"room": meeting.external_meeting_id, "keep": sorted(set(keep))},
                college_id=session.college_id, entity_type="session", entity_id=session.id)


def _stale(event) -> bool:
    return event.created_at is not None and datetime.datetime.utcnow() - event.created_at > MUTE_MAX_AGE


def _is_mic(track: dict) -> bool:
    return track.get("source") in ("MICROPHONE", 2) or track.get("type") in ("AUDIO", 0)


def _role(participant: dict) -> str:
    try:
        return json.loads(participant.get("metadata") or "{}").get("role") or "student"
    except ValueError:
        return "student"


@outbox_handler("livekit.end_room")
def _end_room(db: Session, event) -> None:
    room = event.payload["room"]
    get_room_service().call("DeleteRoom", room, {"room": room}, create=True)      # gone already = done


@outbox_handler("livekit.moderate")
def _moderate(db: Session, event) -> None:
    p = event.payload
    room, identity, action = p["room"], p["identity"], p["action"]
    svc = get_room_service()
    if action == "remove":
        svc.call("RemoveParticipant", room, {"room": room, "identity": identity})
    elif action == "mute":
        if _stale(event):
            return                                  # muting someone long after the click would surprise them
        info = svc.call("GetParticipant", room, {"room": room, "identity": identity})
        for t in info.get("tracks") or []:
            if _is_mic(t) and not t.get("muted"):
                svc.call("MutePublishedTrack", room, {"room": room, "identity": identity, "track_sid": t["sid"], "muted": True})
    elif action in ("grant_share", "revoke_share"):
        sources = ["CAMERA", "MICROPHONE"] + (["SCREEN_SHARE", "SCREEN_SHARE_AUDIO"] if action == "grant_share" else [])
        svc.call("UpdateParticipant", room, {"room": room, "identity": identity, "permission": {
            "can_subscribe": True, "can_publish": True, "can_publish_data": True, "can_publish_sources": sources}})


@outbox_handler("livekit.mute_all")
def _mute_all(db: Session, event) -> None:
    if _stale(event):
        return
    room, keep = event.payload["room"], set(event.payload.get("keep") or [])
    svc = get_room_service()
    listing = svc.call("ListParticipants", room, {"room": room})
    for p in listing.get("participants") or []:
        if p.get("identity") in keep or _role(p) == "trainer":    # role comes from our own signed token metadata
            continue
        for t in p.get("tracks") or []:
            if _is_mic(t) and not t.get("muted"):
                svc.call("MutePublishedTrack", room, {"room": room, "identity": p["identity"], "track_sid": t["sid"], "muted": True})
