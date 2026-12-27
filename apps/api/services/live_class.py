"""Screen 07 live classroom: video-platform adapter, presence and auto attendance.

`LIVE_CLASS_ADAPTER=livekit` adds open-source audio and video inside the same
page (services/livekit.py). `LIVE_CLASS_ADAPTER=fake` (default) keeps the whole classroom inside the
portal: the stage (shared notebook + flow panel), polls, Q&A and presence
all come from our tables. `LIVE_CLASS_ADAPTER=bbb` returns signed
BigBlueButton join URLs (BBB_URL / BBB_SECRET); BBB then calls
POST /webhooks/bbb with user-joined / user-left / meeting-ended /
rap-publish-ended events which land in the same tables.
"""
import datetime
import hashlib
import hmac
import urllib.parse
import uuid
from abc import ABC, abstractmethod
from typing import Dict, List, Optional, Tuple

from sqlalchemy import and_, select
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import (
    LiveMeeting, JoinEvent, SessionItem, SessionAttendance, Student, Trainer, User,
)

PRESENT_RATIO = 0.75
# LiveKit sweep (finalize_due): a class still occupied this long after its scheduled end is closed.
OVERRUN_LIMIT = datetime.timedelta(minutes=30)


# ---------------------------------------------------------------------------
# Adapters
# ---------------------------------------------------------------------------

class LiveClassAdapter(ABC):
    name = "abstract"

    @abstractmethod
    def create_meeting(self, session: SessionItem) -> str:
        """Create (or ensure) the remote meeting and return its id."""

    @abstractmethod
    def join_url(self, meeting_id: str, user_id: str, full_name: str, role: str) -> Optional[str]:
        """Signed URL that drops the user into the room, or None for the in-portal stage."""

    def end_meeting(self, meeting_id: str) -> None:
        return None


class FakeLiveClassAdapter(LiveClassAdapter):
    name = "fake"

    def create_meeting(self, session: SessionItem) -> str:
        return f"irep-{session.id}"

    def join_url(self, meeting_id, user_id, full_name, role):
        return None


class BBBAdapter(LiveClassAdapter):
    """BigBlueButton API: checksum = sha1(call + query + secret)."""
    name = "bbb"

    def __init__(self, base_url: str, secret: str):
        self.base_url = base_url.rstrip("/")
        self.secret = secret

    def _url(self, call: str, params: Dict[str, str]) -> str:
        query = urllib.parse.urlencode(params)
        checksum = hashlib.sha1(f"{call}{query}{self.secret}".encode()).hexdigest()
        return f"{self.base_url}/api/{call}?{query}&checksum={checksum}"

    def create_meeting(self, session: SessionItem) -> str:
        # The create call itself is issued by the worker; here we only return the deterministic id.
        return f"irep-{session.id}"

    def create_url(self, session: SessionItem) -> str:
        return self._url("create", {"meetingID": f"irep-{session.id}", "name": session.title, "record": "true",
                                    "meta_endCallbackUrl": f"{settings.PUBLIC_BASE_URL}/api/v1/webhooks/bbb"})

    def join_url(self, meeting_id, user_id, full_name, role):
        return self._url("join", {"meetingID": meeting_id, "fullName": full_name, "userID": user_id,
                                  "role": "MODERATOR" if role in ("trainer", "college_admin") else "VIEWER", "redirect": "true"})


class TeamsAdapter(LiveClassAdapter):
    """Microsoft Teams via Graph calendar events (services/teams.py).
    The event is created by the outbox worker; the join URL lives on LiveMeeting."""
    name = "teams"

    def create_meeting(self, session: SessionItem) -> str:
        return f"irep-{session.id}"          # also the Graph transactionId

    def join_url(self, meeting_id, user_id, full_name, role):
        return None                           # router returns LiveMeeting.join_url


class LiveKitAdapter(LiveClassAdapter):
    """Open-source LiveKit (services/livekit.py): the room is drawn inside the portal.
    The join route mints a token; there is no URL to open."""
    name = "livekit"

    def create_meeting(self, session: SessionItem) -> str:
        from services.livekit import room_name
        return room_name(session)            # tenant in the name: a token never reaches another college's room

    def join_url(self, meeting_id, user_id, full_name, role):
        return None
def get_live_adapter(provider: Optional[str] = None) -> LiveClassAdapter:
    name = (
        provider or getattr(settings, "LIVE_CLASS_ADAPTER", None) or "fake"
    ).lower()

    if name == "teams":
        return TeamsAdapter()

    if name == "livekit":
        return LiveKitAdapter()

    if name == "bbb" and settings.BBB_SECRET:
        return BBBAdapter(settings.BBB_URL, settings.BBB_SECRET)

    return FakeLiveClassAdapter()




def webhook_signature(body: bytes) -> str:
    return hmac.new(settings.BBB_SECRET.encode(), body, hashlib.sha256).hexdigest()


# ---------------------------------------------------------------------------
# Presence maths
# ---------------------------------------------------------------------------

def presence_intervals(events: List[Tuple[str, datetime.datetime]], until: datetime.datetime) -> List[Tuple[datetime.datetime, datetime.datetime]]:
    """Turn a time-ordered joined/left stream into closed intervals. A join
    without a matching leave stays open until `until`; duplicate joins are
    ignored; a leave without a join is ignored."""
    intervals = []
    open_at = None
    for kind, at in sorted(events, key=lambda e: e[1]):
        if kind == "joined":
            if open_at is None:
                open_at = at
        elif kind == "left":
            if open_at is not None:
                if at > open_at:
                    intervals.append((open_at, at))
                open_at = None
    if open_at is not None and until > open_at:
        intervals.append((open_at, until))
    return intervals


def connection_intervals(events: List[Tuple[str, datetime.datetime, Optional[str]]], until: datetime.datetime):
    """Presence intervals from (kind, at, connection id) events. Each connection is paired on its own, so a
    reconnect whose old connection's "left" arrives late does not close the new one. Events without a
    connection id (older rows, other providers) form one stream, as before."""
    streams: Dict[Optional[str], list] = {}
    for kind, at, conn in events:
        streams.setdefault(conn, []).append((kind, at))
    intervals = []
    for stream in streams.values():
        intervals.extend(presence_intervals(stream, until))
    return intervals


def is_connected(events: List[Tuple[str, datetime.datetime, Optional[str]]]) -> bool:
    """True if any of the user's connections is open: its last event is "joined"."""
    last: Dict[Optional[str], str] = {}
    for kind, at, conn in sorted(events, key=lambda e: e[1]):
        last[conn] = kind
    return any(kind == "joined" for kind in last.values())


def covered_minutes(intervals, window_start: datetime.datetime, window_end: datetime.datetime) -> float:
    """Minutes covered by the union of intervals, clipped to the window
    (overlapping intervals from duplicate tabs are not double counted)."""
    clipped = sorted((max(a, window_start), min(b, window_end)) for a, b in intervals if b > window_start and a < window_end)
    total = 0.0
    cur_a = cur_b = None
    for a, b in clipped:
        if cur_b is None or a > cur_b:
            if cur_b is not None:
                total += (cur_b - cur_a).total_seconds()
            cur_a, cur_b = a, b
        else:
            cur_b = max(cur_b, b)
    if cur_b is not None:
        total += (cur_b - cur_a).total_seconds()
    return total / 60.0


def session_window(session: SessionItem, meeting: Optional[LiveMeeting]) -> Tuple[datetime.datetime, datetime.datetime]:
    start = session.scheduled_start
    if meeting and meeting.started_at and meeting.started_at < start:
        start = meeting.started_at
    end = start + datetime.timedelta(minutes=session.duration_min)
    if meeting and meeting.ended_at and meeting.ended_at > end:
        end = meeting.ended_at
    return start, end


def user_presence(db: Session, session: SessionItem, user_id: str, now: datetime.datetime,
                  meeting: Optional[LiveMeeting] = None) -> dict:
    q = select(JoinEvent.event, JoinEvent.at, JoinEvent.participant_sid).where(JoinEvent.session_id == session.id,
                                                                               JoinEvent.user_id == user_id)
    if meeting is not None and meeting.provider in ("teams", "livekit"):
        q = q.where(JoinEvent.source == meeting.provider)   # a join click is not attendance; the provider's record is
    events = [tuple(e) for e in db.execute(q).all()]
    start, end = session_window(session, meeting)
    until = min(now, meeting.ended_at) if meeting and meeting.ended_at else now
    intervals = connection_intervals(events, until)
    minutes = covered_minutes(intervals, start, end)
    threshold = session.duration_min * PRESENT_RATIO
    joined_first = min((a for e, a, _ in events if e == "joined"), default=None)
    return {
        "minutes_present": int(minutes),
        "total_minutes": session.duration_min,
        "threshold_minutes": int(round(threshold)),
        "threshold_pct": int(PRESENT_RATIO * 100),
        "marked_present": minutes >= threshold,
        "joined_at": joined_first.isoformat() if joined_first else None,
        "is_in_room": is_connected(events) and not (meeting and meeting.ended_at),
    }


def finalize_session(db: Session, session: SessionItem, meeting: Optional[LiveMeeting], now: datetime.datetime) -> Dict[str, int]:
    """Meeting ended: compute presence for every student in the batch and upsert
    attendance (Present at >= 75% of scheduled time). Manual overrides win."""
    if session.interview_id:
        from services.interview_rooms import finish
        return finish(db, session, meeting, now)
    from core.security import PLATFORM_TENANT
    from services.training_scope import batch_students
    if session.college_id == PLATFORM_TENANT:
        students = db.scalars(batch_students().where(Student.batch_id == session.batch_id)).all()
    else:
        students = db.scalars(select(Student).filter_by(batch_id=session.batch_id,
                                                       college_id=session.college_id)).all()
    present = absent = excused = 0
    from services.leave import covered_by_leave
    for st in students:
        p = user_presence(db, session, st.user_id, now, meeting)
        status = "Present" if p["marked_present"] else "Absent"
        if status == "Absent" and covered_by_leave(db, st.id, session.scheduled_start.date()):
            status = "Excused"                      # approved leave (screen 43)
        row = db.execute(select(SessionAttendance).filter_by(session_id=session.id, student_id=st.id)).scalar_one_or_none()
        if row and row.source == "manual":
            continue
        source = "leave" if status == "Excused" else "auto"
        if row:
            row.status, row.minutes_present, row.source, row.marked_at = status, p["minutes_present"], source, now
        else:
            db.add(SessionAttendance(id=f"att_{uuid.uuid4().hex}", college_id=st.college_id, session_id=session.id,
                                     student_id=st.id, minutes_present=p["minutes_present"], status=status, source=source, marked_at=now))
        if status == "Present":
            present += 1
        elif status == "Excused":
            excused += 1
        else:
            absent += 1
    if meeting:
        meeting.finalized = True
    return {"present": present, "absent": absent, "excused": excused}


def class_member(db: Session, session: SessionItem, user_id: str) -> Optional[User]:
    """The user, if they may attend this class: a student of its batch (also in a shared-program class, which
    belongs to the platform tenant while the student keeps their college), or a trainer who teaches it.
    Anyone else is None (the caller answers 404)."""
    from core.security import normalize_role
    from services.training_scope import student_batch_content, trainer_session_scope
    user = db.get(User, user_id) if user_id else None
    if user is None:
        return None
    if session.interview_id:                  # a private interview room: only its student and trainer
        from models.schema import Interview
        interview = db.get(Interview, session.interview_id)
        student = db.get(Student, interview.student_id) if interview else None
        trainer = db.get(Trainer, interview.trainer_id) if interview else None
        return user if user.id in {p.user_id for p in (student, trainer) if p} else None
    role = normalize_role(user.role)
    if role == "student":
        student = db.scalar(select(Student).where(Student.user_id == user.id, Student.college_id == user.college_id))
        scope = student_batch_content(SessionItem, student, allow_unassigned=True) if student else None
    elif role == "trainer":
        trainer = db.scalar(select(Trainer).where(Trainer.user_id == user.id, Trainer.college_id == user.college_id))
        scope = trainer_session_scope(trainer) if trainer else None
    else:
        return None
    if scope is None or db.scalar(select(SessionItem.id).where(SessionItem.id == session.id, scope)) is None:
        return None
    return user


def scheduled_end(session: SessionItem) -> datetime.datetime:
    return session.scheduled_end or session.scheduled_start + datetime.timedelta(minutes=session.duration_min)


def finalize_due(db: Session, now: datetime.datetime) -> Dict[str, object]:
    """LiveKit classes nobody ended (the trainer did not press End and room_finished came early or never):
    - past the scheduled end with nobody connected: ended at the last "left", attendance written;
    - still occupied 30 minutes past the scheduled end: the room is closed (outbox) and attendance written.
    Audited as live.auto_finalize. Finalised meetings are skipped, so running it twice changes nothing."""
    from services.audit import record_audit
    from services.livekit import PROVIDER, queue_end_room
    rows = db.execute(
        select(LiveMeeting, SessionItem)
        .join(SessionItem, and_(SessionItem.id == LiveMeeting.session_id, SessionItem.college_id == LiveMeeting.college_id))
        .where(LiveMeeting.provider == PROVIDER, LiveMeeting.started_at.is_not(None), LiveMeeting.finalized.is_(False))
    ).all()
    finalized: List[str] = []
    closed = 0
    for m, s in rows:
        reason = "ended"
        if m.ended_at is None:
            if now < scheduled_end(s):
                continue
            events = db.execute(select(JoinEvent.user_id, JoinEvent.event, JoinEvent.at, JoinEvent.participant_sid)
                                .where(JoinEvent.session_id == s.id, JoinEvent.source == PROVIDER)).all()
            per_user: Dict[str, list] = {}
            for uid, kind, at, conn in events:
                per_user.setdefault(uid, []).append((kind, at, conn))
            if any(is_connected(evs) for evs in per_user.values()):
                if now < scheduled_end(s) + OVERRUN_LIMIT:
                    continue
                m.ended_at, reason = now, "overran"
                queue_end_room(db, s, m)            # disconnects everyone, after commit (rule 3)
                closed += 1
            else:
                last_left = max((at for _, kind, at, _ in events if kind == "left"), default=None)
                m.ended_at, reason = max(last_left or m.started_at, m.started_at), "emptied"
        summary = finalize_session(db, s, m, now)
        record_audit(db, None, "live.auto_finalize", "session", s.id, {**summary, "reason": reason}, college_id=s.college_id)
        finalized.append(s.id)
    return {"finalized": len(finalized), "rooms_closed": closed, "session_ids": finalized}


def _register_tick() -> None:
    """Development: the API's outbox thread runs the sweep about once a minute (production: Celery beat)."""
    import time
    from services.outbox import on_tick
    last = {"at": 0.0}

    def _sweep(session_factory) -> None:
        if time.monotonic() - last["at"] < 60:
            return
        last["at"] = time.monotonic()
        with session_factory() as db:
            out = finalize_due(db, datetime.datetime.now())
            db.commit()
        from services.realtime import publish_sync
        for sid in out["session_ids"]:
            publish_sync(f"live:{sid}", {"type": "ended", "session_id": sid})

    on_tick("live.finalize_due", _sweep)

    synced = {"at": 0.0}

    def _presence(session_factory) -> None:
        """LiveKit presence sync (services/livekit.sync_presence): fills in joins and leaves no webhook brought."""
        if time.monotonic() - synced["at"] < settings.LIVEKIT_PRESENCE_SYNC_SECONDS:
            return
        synced["at"] = time.monotonic()
        from services.livekit import sync_presence
        from services.realtime import publish_sync
        for sid in sync_presence(session_factory):
            publish_sync(f"live:{sid}", {"type": "participants", "session_id": sid})

    on_tick("live.presence_sync", _presence)


def record_join_event(db: Session, session: SessionItem, user_id: str, event: str, at: datetime.datetime, source: str = "portal") -> JoinEvent:
    je = JoinEvent(id=f"je_{uuid.uuid4().hex[:18]}", college_id=session.college_id, session_id=session.id,
                   user_id=user_id, event=event, at=at, source=source)
    db.add(je)
    return je


def ensure_meeting(db: Session, session: SessionItem) -> LiveMeeting:
    m = db.execute(select(LiveMeeting).filter_by(session_id=session.id)).scalar_one_or_none()
    if not m:
        adapter = get_live_adapter()
        m = LiveMeeting(id=f"lm_{session.id}"[:64], college_id=session.college_id, session_id=session.id,
                        provider=adapter.name, external_meeting_id=adapter.create_meeting(session), flow_steps=[],
                        unmatched_attendees=[], is_recording=adapter.name == "fake")
        db.add(m)
        db.flush()
        if adapter.name == "teams":
            from services.teams import queue_create
            queue_create(db, session, m)       # Graph call happens in the outbox worker
    return m


_register_tick()
