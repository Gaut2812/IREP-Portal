"""Labs v1.5 Lab board (screen 50) and the student side of its links (apps/web/contracts/labs.openapi.yaml).

- L42 live: the board's rows, read-only views (spectate) and view requests, message, extend, stop, broadcast; the
  session events socket that carries all of it to the student's lab (labs.ws.md §1).
- L40 builder: create, edit, test run (a trainer's preview machine), publish (the assessment appears for the batch).
- Requests: extra practice time and multi-node clusters (lab_requests) next to Cyber Range access (lab_approvals, L08).
- L43 usage: practice and assessment minutes, launches and failures per batch.

Trainers act only on students of batches they teach; anything else is 404, like another college's rows. Lab text is
English only (CLAUDE.md rule 9 exception).
"""
import datetime
import math
import time
import uuid
from typing import Dict, List, Optional

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import (
    Batch, BatchTrainer, LabApproval, LabAssessment, LabAssessmentAttempt, LabAssessmentBatch, LabAssessmentTask,
    LabRequest, LabSelfCheck, LabSession, LabSessionEvent, LabSubmission, LabTaskResult, LabView, Student, Trainer,
    VirtualLabItem,
)
from services import labs_portal as lp
from services.cohort_naming import group_label
from services.labs_portal import LIVE_STATUSES, LabsError, iso, now


def _audit(db: Session, user, action: str, entity_type: str, entity_id: str, **detail) -> None:
    from services.audit import record_audit
    record_audit(db, user, action, entity_type, entity_id, detail)


def _notify(db: Session, user_id: Optional[str], title: str, body: str, link: str, college_id: str, **kw) -> None:
    from services.notifications import notify_user
    if user_id:
        notify_user(db, user_id, title, body, kind="lab", link=link, college_id=college_id, **kw)


def _batches(db: Session, trainer: Trainer) -> List[str]:
    from core.tenant import get_trainer_batch_ids
    return get_trainer_batch_ids(trainer, db)


def _scope(db: Session, trainer: Trainer, batch_id: Optional[str]) -> List[str]:
    mine = _batches(db, trainer)
    if batch_id:
        if batch_id not in mine:
            raise LabsError(404, "NOT_FOUND", "This batch was not found.")
        return [batch_id]
    return mine


def trainer_name(db: Session, trainer: Trainer) -> str:
    return lp._set_by(db, trainer.id)


def trainer_batches(db: Session, trainer: Trainer) -> List[dict]:
    rows = db.execute(select(Batch).where(Batch.id.in_(_batches(db, trainer) or ["_"]), Batch.college_id == trainer.college_id)
                      .order_by(Batch.name)).scalars().all()
    return [{"batchId": b.id, "name": group_label(b)} for b in rows]


def _lab_ids(db: Session, college_id: str) -> Dict[str, str]:
    """lab id -> kind, for the two contract labs."""
    return {lab.id: kind for kind, lab in lp.lab_items(db, college_id).items()}


# ------------------------------------------------------------------ L42: live board

FAILED_SHOWN_MIN = 30


def trainer_session(db: Session, trainer: Trainer, session_id: str) -> LabSession:
    """A practice or assessment lab of a student the trainer teaches; anything else is 404."""
    s = db.execute(select(LabSession).where(LabSession.id == session_id, LabSession.college_id == trainer.college_id)
                   ).scalar_one_or_none()
    st = db.get(Student, s.student_id) if s is not None and s.student_id else None
    if s is None or s.mode not in ("practice", "assessment") or st is None or st.batch_id not in _batches(db, trainer):
        raise LabsError(404, "SESSION_NOT_FOUND", "This lab session does not exist or has ended.")
    return s


def _left_min(end: Optional[datetime.datetime], t: datetime.datetime) -> int:
    return max(0, math.ceil((end - t).total_seconds() / 60)) if end else 0


def live_rows(db: Session, trainer: Trainer, batch_id: Optional[str]) -> List[dict]:
    students = {st.id: st for st in lp._students_in(db, trainer.college_id, _scope(db, trainer, batch_id))}
    labs = _lab_ids(db, trainer.college_id)
    t = now()
    rows = db.execute(select(LabSession).where(
        LabSession.college_id == trainer.college_id, LabSession.student_id.in_(list(students) or ["_"]),
        LabSession.lab_id.in_(list(labs) or ["_"]), LabSession.mode.in_(["practice", "assessment"]),
        LabSession.status.in_(LIVE_STATUSES) | ((LabSession.status == "failed")
                                                & (LabSession.started_at >= t - datetime.timedelta(minutes=FAILED_SHOWN_MIN))),
    ).order_by(LabSession.started_at.desc())).scalars().all()
    for s in rows:
        lp.settle(db, s)                     # the board shows each lab's real state (auto-submits included)
    viewed = set(db.execute(select(LabView.session_id).where(LabView.session_id.in_([s.id for s in rows] or ["_"]),
                                                             LabView.status == "active")).scalars().all())
    out, names = [], {}
    for s in rows:
        if s.status not in LIVE_STATUSES and s.status != "failed":
            continue
        st = students[s.student_id]
        names.setdefault(st.id, lp._student_name(db, st))
        end = s.expires_at
        row = {"studentId": st.id, "name": names[st.id], "sessionId": s.id, "kind": labs.get(s.lab_id, "linux"),
               "mode": s.mode, "state": lp._STATE.get(s.status, "stopped"),
               "idleMin": int((t - s.last_active_at).total_seconds() // 60) if s.status == "running" else 0,
               "beingViewed": s.id in viewed}
        if s.status == "failed":
            row["failReason"] = "spawn_error"
        att = db.get(LabAssessmentAttempt, s.attempt_id) if s.attempt_id else None
        if att is not None:
            a = db.get(LabAssessment, att.assessment_id)
            tasks = lp._tasks(db, a)
            row.update({"assessmentTitle": a.title, "attemptId": att.id, "attemptState": att.state,
                        "tasksTotal": len(tasks), "totalPoints": sum(x.points for x in tasks)})
            end = att.deadline_at or end
            sub = db.execute(select(LabSubmission).where(LabSubmission.attempt_id == att.id)).scalar_one_or_none()
            last = db.execute(select(LabSelfCheck).where(LabSelfCheck.attempt_id == att.id)
                              .order_by(LabSelfCheck.checked_at.desc())).scalars().first()
            if sub is not None:
                row["score"] = sub.score
                row["tasksPassed"] = sum(r["status"] == "pass" for r in lp._results(db, LabTaskResult.submission_id, sub.id))
            elif last is not None:
                row["tasksPassed"] = sum(r["status"] == "pass" for r in lp._results(db, LabTaskResult.self_check_id, last.id))
        row["leftMin"] = _left_min(end, t) if s.status in LIVE_STATUSES else 0
        out.append(row)
    return sorted(out, key=lambda r: (r["name"].lower(), r["sessionId"]))


# read-only views (labs.ws.md §4, rule 6, decision 4: practice labs only after the student allows it)

SPECTATE_TTL_MIN = 30
VIEW_REQUEST_SEC = 60


def _spectate_key() -> str:
    return settings.JWT_SECRET_KEY + ":lab-spectate"


def spectate_ticket(v: LabView, exp: datetime.datetime) -> str:
    from jose import jwt
    return jwt.encode({"typ": "lab_spectate", "sid": v.session_id, "vid": v.id,
                       "exp": exp.astimezone(datetime.timezone.utc)}, _spectate_key(), algorithm=settings.ALGORITHM)


def read_spectate_ticket(ticket: str) -> Optional[dict]:
    from jose import JWTError, jwt
    try:
        claims = jwt.decode(ticket or "", _spectate_key(), algorithms=[settings.ALGORITHM])
    except JWTError:
        return None
    return claims if claims.get("typ") == "lab_spectate" else None


def _read_only_ok() -> bool:
    try:
        return lp.get_lab_agent().supports_read_only()
    except lp.LabsUnavailable:
        return False


def _link(v: LabView, ws_url: str) -> dict:
    exp = now() + datetime.timedelta(minutes=SPECTATE_TTL_MIN)
    return {"linkId": v.id, "adapter": "agent", "wsUrl": ws_url, "ticket": spectate_ticket(v, exp), "expiresAt": iso(exp),
            "readOnly": True}


def _start_view(db: Session, v: LabView, s: LabSession, name: str, user) -> None:
    lp.record_event(db, s, "spectate_started", trainerName=name, linkId=v.id, startedAt=iso(v.started_at))
    _audit(db, user, "lab.spectate_start", "lab_session", s.id, student_id=s.student_id, view_id=v.id, mode=v.mode)


def _unavailable() -> LabsError:
    return LabsError(503, "SPECTATE_READONLY_UNAVAILABLE", "Live view unavailable: the lab could not confirm a read-only view.")


def spectate(db: Session, trainer: Trainer, user, session_id: str, ws_url: str) -> dict:
    """Assessments: viewed without asking (the student sees a banner). Practice: only through a view request."""
    s = trainer_session(db, trainer, session_id)
    lp.settle(db, s)
    if s.status != "running":
        raise LabsError(409, "CONFLICT", "The lab is not running.")
    if s.mode == "practice":
        raise LabsError(409, "VIEW_REQUEST_NEEDED", "This is a practice lab. Ask the student to allow viewing.")
    if not _read_only_ok():
        raise _unavailable()
    t = now()
    v = LabView(id=f"lv_{uuid.uuid4().hex[:16]}", college_id=s.college_id, session_id=s.id, trainer_id=trainer.id,
                student_id=s.student_id, mode="assessment", status="active", started_at=t)
    db.add(v)
    _start_view(db, v, s, trainer_name(db, trainer), user)
    return _link(v, ws_url)


def _view(db: Session, s: LabSession, view_id: str) -> LabView:
    v = db.execute(select(LabView).where(LabView.id == view_id, LabView.session_id == s.id)).scalar_one_or_none()
    if v is None:
        raise LabsError(404, "NOT_FOUND", "This view was not found.")
    return v


def end_view(db: Session, s: LabSession, v: LabView, user) -> None:
    if v.status != "active":
        return
    v.status, v.ended_at = "ended", now()
    lp.record_event(db, s, "spectate_ended", linkId=v.id)
    _audit(db, user, "lab.spectate_end", "lab_session", s.id, student_id=s.student_id, view_id=v.id)


def end_spectate(db: Session, trainer: Trainer, user, session_id: str, link_id: str) -> None:
    s = trainer_session(db, trainer, session_id)
    end_view(db, s, _view(db, s, link_id), user)


def view_is_live(db: Session, view_id: str, session_id: str) -> bool:
    v = db.get(LabView, view_id)
    s = db.get(LabSession, session_id)
    return v is not None and v.session_id == session_id and v.status == "active" and s is not None and s.status == "running"


def _expire(v: LabView) -> None:
    if v.status == "pending" and v.requested_at and now() > v.requested_at + datetime.timedelta(seconds=VIEW_REQUEST_SEC):
        v.status = "expired"


def _open_view_request(db: Session, s: LabSession, trainer: Trainer) -> Optional[LabView]:
    """The trainer's pending request for this lab, if any (requests past their time are marked expired on the way)."""
    for v in db.execute(select(LabView).where(LabView.session_id == s.id, LabView.trainer_id == trainer.id,
                                              LabView.status == "pending")).scalars().all():
        _expire(v)
        if v.status == "pending":
            return v
    return None


def create_view_request(db: Session, trainer: Trainer, user, session_id: str, note: Optional[str]) -> dict:
    s = trainer_session(db, trainer, session_id)
    lp.settle(db, s)
    if s.status != "running":
        raise LabsError(409, "CONFLICT", "The lab is not running.")
    if not _read_only_ok():
        raise _unavailable()
    open_request = _open_view_request(db, s, trainer)
    if open_request is not None:
        return {"requestId": open_request.id, "status": "pending"}
    db.flush()                                              # requests that just expired leave the unique index first
    t = now()
    note = (note or "").strip() or None
    v = LabView(id=f"lv_{uuid.uuid4().hex[:16]}", college_id=s.college_id, session_id=s.id, trainer_id=trainer.id,
                student_id=s.student_id, mode="requested", status="pending", note=note, requested_at=t)
    try:
        with db.begin_nested():
            db.add(v)
            db.flush()
    except IntegrityError:                                  # a request sent at the same moment was saved first: reuse it
        winner = _open_view_request(db, s, trainer)
        if winner is None:
            raise
        return {"requestId": winner.id, "status": "pending"}
    payload = {"requestId": v.id, "trainerName": trainer_name(db, trainer),
               "expiresAt": iso(t + datetime.timedelta(seconds=VIEW_REQUEST_SEC))}
    if note:
        payload["note"] = note
    lp.record_event(db, s, "view_request", **payload)
    _audit(db, user, "lab.view_request", "lab_session", s.id, student_id=s.student_id, view_id=v.id)
    return {"requestId": v.id, "status": "pending"}


def get_view_request(db: Session, trainer: Trainer, session_id: str, request_id: str, ws_url: str) -> dict:
    s = trainer_session(db, trainer, session_id)
    v = _view(db, s, request_id)
    if v.trainer_id != trainer.id or v.mode != "requested":
        raise LabsError(404, "NOT_FOUND", "This view request was not found.")
    _expire(v)
    if v.status == "active" and s.status == "running":
        return {"requestId": v.id, "status": "accepted", "linkId": v.id, "link": _link(v, ws_url)}
    status = {"pending": "pending", "declined": "declined"}.get(v.status, "expired")
    return {"requestId": v.id, "status": status}


def respond_view_request(db: Session, student: Student, user, request_id: str, accept: bool) -> None:
    v = db.execute(select(LabView).where(LabView.id == request_id, LabView.student_id == student.id,
                                         LabView.college_id == student.college_id)).scalar_one_or_none()
    if v is None:
        raise LabsError(404, "NOT_FOUND", "This request was not found.")
    _expire(v)
    s = db.get(LabSession, v.session_id)
    if v.status == "pending" and (s is None or s.status != "running"):
        v.status = "expired"
    if v.status != "pending":
        raise LabsError(409, "CONFLICT", "This request has already ended.")
    if not accept:
        v.status = "declined"
        return
    t = now()
    v.status, v.accepted_at, v.started_at = "active", t, t
    trainer = db.get(Trainer, v.trainer_id)
    _start_view(db, v, s, trainer_name(db, trainer) if trainer else "Your trainer", user)


# message, extend, stop, broadcast

def _live_or_409(db: Session, s: LabSession) -> None:
    lp.settle(db, s)
    if s.status not in LIVE_STATUSES:
        raise LabsError(409, "CONFLICT", "The lab is not running.")


def message(db: Session, trainer: Trainer, user, session_id: str, text: str) -> None:
    from services.chat_policy import can_send_lab_notice
    ok, why = can_send_lab_notice(user.role, "student")
    if not ok:
        raise LabsError(409, "CONFLICT", why or "Not allowed.")
    s = trainer_session(db, trainer, session_id)
    _live_or_409(db, s)
    lp.record_event(db, s, "trainer_message", **{"from": trainer_name(db, trainer), "text": text.strip()})


def _extend(db: Session, s: LabSession, minutes: int) -> datetime.datetime:
    """Practice moves expiresAt; an assessment moves the attempt's deadline, which may pass closesAt (rule 5)."""
    att = db.get(LabAssessmentAttempt, s.attempt_id) if s.mode == "assessment" and s.attempt_id else None
    if att is not None:
        if att.state != "in_progress" or att.deadline_at is None:
            raise LabsError(409, "CONFLICT", "This attempt is no longer running.")
        att.deadline_at += datetime.timedelta(minutes=minutes)
        att.extended_min = (att.extended_min or 0) + minutes
        s.expires_at = att.deadline_at + datetime.timedelta(minutes=lp.HARD_STOP_AFTER_MIN)
        return att.deadline_at
    s.expires_at += datetime.timedelta(minutes=minutes)
    return s.expires_at


def extend_by_trainer(db: Session, trainer: Trainer, user, session_id: str, minutes: int, reason: Optional[str]) -> dict:
    s = trainer_session(db, trainer, session_id)
    _live_or_409(db, s)
    until = _extend(db, s, minutes)
    name = trainer_name(db, trainer)
    lp.record_event(db, s, "deadline_extended", deadlineAt=iso(until), addedMin=minutes, by="trainer", trainerName=name)
    if s.mode == "practice":
        lp.record_event(db, s, "timer", expiresAt=iso(s.expires_at))
    _audit(db, user, "lab_session.extend", "lab_session", s.id, student_id=s.student_id, minutes=minutes, reason=reason)
    _notify(db, lp._student_user(db, s.student_id), f"{name} added {minutes} minutes to your lab",
            reason or "Your lab now ends later.", f"/student/labs/sessions/{s.id}", s.college_id)
    return lp.session_view(db, s, lp.lab_items(db, s.college_id))


def stop_by_trainer(db: Session, trainer: Trainer, user, session_id: str, note: Optional[str]) -> None:
    """Stops the lab. An assessment attempt becomes interrupted: the trainer then retries or grades it (rule 3)."""
    s = trainer_session(db, trainer, session_id)
    lp.settle(db, s)
    if s.status not in LIVE_STATUSES:
        return                               # already stopped: nothing to do (202 either way)
    name, note = trainer_name(db, trainer), (note or "").strip() or None
    lp.stop(db, s, "trainer")
    payload = {"by": name}
    if note:
        payload["note"] = note
    lp.record_event(db, s, "trainer_stop", **payload)
    for v in db.execute(select(LabView).where(LabView.session_id == s.id, LabView.status == "active")).scalars().all():
        end_view(db, s, v, user)
    att = db.get(LabAssessmentAttempt, s.attempt_id) if s.attempt_id else None
    if att is not None:
        lp.settle_attempt(db, att)
    _audit(db, user, "lab.stop_by_trainer", "lab_session", s.id, student_id=s.student_id, note=note, mode=s.mode)
    _notify(db, lp._student_user(db, s.student_id), f"{name} stopped your lab",
            note or "Your home folder is saved.", "/student/labs", s.college_id)


def broadcast(db: Session, trainer: Trainer, user, batch_id: str, text: Optional[str], add_minutes: Optional[int]) -> int:
    batches = _scope(db, trainer, batch_id)
    text = (text or "").strip() or None
    if not text and not add_minutes:
        raise LabsError(409, "CONFLICT", "Write a message or add minutes.")
    students = [st.id for st in lp._students_in(db, trainer.college_id, batches)]
    labs = _lab_ids(db, trainer.college_id)
    sessions = db.execute(select(LabSession).where(
        LabSession.college_id == trainer.college_id, LabSession.student_id.in_(students or ["_"]),
        LabSession.lab_id.in_(list(labs) or ["_"]), LabSession.mode.in_(["practice", "assessment"]),
        LabSession.status.in_(LIVE_STATUSES))).scalars().all()
    name, sent = trainer_name(db, trainer), 0
    for s in sessions:
        lp.settle(db, s)
        if s.status not in LIVE_STATUSES:
            continue
        payload = {"from": name}
        if text:
            payload["text"] = text
        if add_minutes:
            try:
                _extend(db, s, add_minutes)
            except LabsError:
                continue                     # a finished attempt is not extended
            payload["addMinutes"] = add_minutes
        lp.record_event(db, s, "broadcast", **payload)
        sent += 1
    _audit(db, user, "lab.broadcast", "batch", batch_id, labs=sent, add_minutes=add_minutes, has_text=bool(text))
    return sent


# ------------------------------------------------------------------ session events socket (labs.ws.md §1)

EVENTS_POLL_SEC = 1.0
RESOURCES_EVERY_SEC = 5.0
IDLE_WARN_MIN = 15
WARN_AT_SEC = (300, 60)
SOCKET_TYPES = {"trainer_message", "deadline_extended", "attempt_interrupted", "spectate_started", "spectate_ended",
                "view_request", "broadcast", "submitted", "notice", "timer"}


class EventsCursor:
    """What one socket has already sent."""

    def __init__(self, session_id: str):
        self.session_id = session_id
        self.since: Optional[datetime.datetime] = None
        self.seen: set = set()
        self.last_state: Optional[dict] = None
        self.warned: set = set()
        self.idle_warned_for: Optional[datetime.datetime] = None
        self.resources_at = 0.0


def _current_views(db: Session, s: LabSession) -> List[dict]:
    """On connect: views in progress and a view request still waiting (a reload must not lose them)."""
    frames = []
    for v in db.execute(select(LabView).where(LabView.session_id == s.id, LabView.status.in_(["active", "pending"]))
                        .order_by(LabView.created_at)).scalars().all():
        _expire(v)
        trainer = db.get(Trainer, v.trainer_id)
        name = trainer_name(db, trainer) if trainer else "Your trainer"
        if v.status == "active":
            frames.append({"t": "spectate_started", "trainerName": name, "linkId": v.id, "startedAt": iso(v.started_at)})
        elif v.status == "pending":
            frame = {"t": "view_request", "requestId": v.id, "trainerName": name,
                     "expiresAt": iso(v.requested_at + datetime.timedelta(seconds=VIEW_REQUEST_SEC))}
            if v.note:
                frame["note"] = v.note
            frames.append(frame)
    return frames


def poll_events(db: Session, cur: EventsCursor) -> tuple:
    """(frames to send, done). Applies the lab's clock first, so the socket also stops idle labs and auto-submits."""
    s = db.get(LabSession, cur.session_id)
    if s is None:
        return [], True
    lp.settle(db, s)
    t = now()
    frames: List[dict] = []
    if cur.since is None:
        cur.since = t
        frames += _current_views(db, s)
    for ev in db.execute(select(LabSessionEvent).where(LabSessionEvent.session_id == s.id, LabSessionEvent.at >= cur.since)
                         .order_by(LabSessionEvent.at, LabSessionEvent.id)).scalars().all():
        if ev.id in cur.seen:
            continue
        cur.seen.add(ev.id)
        if ev.type in SOCKET_TYPES:
            frames.append({"t": ev.type, **(ev.payload or {})})
    # the whole session after the one-off events, so the server's view is what the client keeps
    view = lp.session_view(db, s, lp.lab_items(db, s.college_id))
    key = {k: v for k, v in view.items() if k not in ("serverNow", "eventsTicket", "resources")}
    if key != cur.last_state:
        cur.last_state = key
        frames.append({"t": "state", "session": view})
    if s.status == "running":
        res = view.get("resources")
        if res and time.monotonic() - cur.resources_at >= RESOURCES_EVERY_SEC:
            cur.resources_at = time.monotonic()
            frames.append({"t": "resources", "cpuPct": res["cpuPct"], "memMb": res["memMb"], "diskMb": res["diskMb"]})
        if s.mode == "practice":
            idle = t - s.last_active_at
            if idle >= datetime.timedelta(minutes=IDLE_WARN_MIN) and cur.idle_warned_for != s.last_active_at:
                cur.idle_warned_for = s.last_active_at
                frames.append({"t": "idle_warning", "idleMin": int(idle.total_seconds() // 60),
                               "stopsAt": iso(s.last_active_at + datetime.timedelta(minutes=lp.IDLE_STOP_MIN))})
        elif s.mode == "assessment" and s.attempt_id:
            att = db.get(LabAssessmentAttempt, s.attempt_id)
            if att is not None and att.state == "in_progress" and att.deadline_at:
                left = (att.deadline_at - t).total_seconds()
                reached = [m for m in WARN_AT_SEC if 0 < left <= m]
                if reached and (att.deadline_at, min(reached)) not in cur.warned:
                    cur.warned.update((att.deadline_at, m) for m in reached)
                    frames.append({"t": "auto_submit_warning", "secondsLeft": int(left)})
    return frames, s.status not in LIVE_STATUSES


# ------------------------------------------------------------------ L40: builder, test run, publish

def _p(name: str, label: str, example: str) -> dict:
    return {"name": name, "label": label, "example": example}


CHECK_TEMPLATES: List[dict] = [
    {"type": "script", "label": "Custom script (pass = exit 0)", "params": []},
    {"type": "user_exists", "label": "User exists", "params": [_p("user", "User name", "ravi"), _p("home", "Home folder (optional)", "/home/ravi")]},
    {"type": "user_in_group", "label": "User in group", "params": [_p("user", "User name", "ravi"), _p("group", "Group", "devs")]},
    {"type": "file_exists", "label": "File exists", "params": [_p("path", "Path", "/opt/app/config.yml")]},
    {"type": "file_contains", "label": "File contains text", "params": [_p("path", "Path", "/etc/motd"), _p("text", "Text", "Welcome")]},
    {"type": "file_permissions", "label": "File permissions", "params": [_p("path", "Path", "/srv/project"), _p("group", "Group (optional)", "devs"), _p("mode", "Mode", "2770")]},
    {"type": "service_running", "label": "Service is running", "params": [_p("service", "Service", "nginx")]},
    {"type": "service_enabled", "label": "Service starts at boot", "params": [_p("service", "Service", "nginx")]},
    {"type": "port_listening", "label": "Port is listening", "params": [_p("port", "Port", "8080")]},
    {"type": "http_ok", "label": "URL answers 200", "params": [_p("url", "URL", "http://localhost:8080/health")]},
    {"type": "docker_image_exists", "label": "Docker image exists", "params": [_p("image", "Image", "myapp:1.0")]},
    {"type": "docker_container_running", "label": "Docker container running", "params": [_p("name", "Container name", "web")]},
    {"type": "k8s_deployment_replicas", "label": "Deployment has replicas", "params": [_p("name", "Deployment", "web"), _p("replicas", "Replicas", "3")]},
    {"type": "k8s_deployment_image", "label": "Deployment uses image", "params": [_p("name", "Deployment", "web"), _p("image", "Image", "nginx:1.27")]},
    {"type": "k8s_service_port", "label": "Service exposes port", "params": [_p("name", "Service", "web"), _p("type", "Type", "NodePort"), _p("nodePort", "Node port", "30080")]},
    {"type": "k8s_probe_present", "label": "Container has a probe", "params": [_p("name", "Deployment", "web"), _p("probe", "Probe", "readiness")]},
]
_TEMPLATE = {x["type"]: x for x in CHECK_TEMPLATES}
PREVIEW_MIN = 60


def _required(check_type: str) -> List[str]:
    return [p["name"] for p in _TEMPLATE[check_type]["params"] if "(optional)" not in p["label"]]


def effective_status(a: LabAssessment, t: Optional[datetime.datetime] = None) -> str:
    t = t or now()
    if a.status == "draft":
        return "draft"
    if a.status == "closed" or t >= a.closes_at:
        return "closed"
    return "scheduled" if t < a.opens_at else "open"


def _batch_ids(db: Session, a: LabAssessment) -> List[str]:
    return db.execute(select(LabAssessmentBatch.batch_id).where(LabAssessmentBatch.assessment_id == a.id)
                      .order_by(LabAssessmentBatch.batch_id)).scalars().all()


def def_view(db: Session, a: LabAssessment) -> dict:
    """AssessmentDef: the trainer's whole assessment, scripts included (never sent to students)."""
    tasks = []
    for x in lp._tasks(db, a):
        check = {"type": x.check_type, "params": {k: str(v) for k, v in (x.check_params or {}).items()}, "timeoutSec": x.timeout_sec}
        if x.check_script:
            check["script"] = x.check_script
        tasks.append({"taskId": x.id, "ordinal": x.ordinal, "textMd": x.text_md, "points": x.points, "check": check,
                      "failMessage": x.fail_message or ""})
    out = {"assessmentId": a.id, "title": a.title, "kind": a.kind, "batchIds": _batch_ids(db, a), "briefMd": a.brief_md or "",
           "opensAt": iso(a.opens_at), "closesAt": iso(a.closes_at), "timeLimitMin": a.time_limit_min,
           "selfChecksAllowed": a.self_checks_allowed, "tasks": tasks, "status": effective_status(a)}
    if a.setup_script:
        out["setupScript"] = a.setup_script
    if a.last_test_run_ok is not None:
        out["lastTestRunOk"] = bool(a.last_test_run_ok)
    return out


def _local(value: datetime.datetime) -> datetime.datetime:
    """The tables hold naive local times."""
    return value.astimezone().replace(tzinfo=None) if value.tzinfo else value


def _check_tasks(tasks: List[dict]) -> None:
    for i, td in enumerate(tasks, 1):
        check = td["check"]
        if check["type"] not in _TEMPLATE:
            raise LabsError(409, "CONFLICT", f"Task {i}: unknown check type.")
        if not (td.get("textMd") or "").strip():
            raise LabsError(409, "CONFLICT", f"Task {i}: write what the student must do.")
        if check["type"] == "script" and not (check.get("script") or "").strip():
            raise LabsError(409, "CONFLICT", f"Task {i}: the custom check needs a script.")
        missing = [n for n in _required(check["type"]) if not str((check.get("params") or {}).get(n) or "").strip()]
        if missing:
            raise LabsError(409, "CONFLICT", f"Task {i}: fill in \"{missing[0]}\".")


def save_assessment(db: Session, trainer: Trainer, body: dict, a: Optional[LabAssessment] = None) -> dict:
    """Create (a None) or replace a draft or scheduled assessment. Locked once it opens (duplicate it to change it)."""
    mine = set(_batches(db, trainer))
    batch_ids = list(dict.fromkeys(body["batchIds"]))
    if not batch_ids:
        raise LabsError(409, "CONFLICT", "Choose at least one batch.")
    if any(b not in mine for b in batch_ids):
        raise LabsError(404, "NOT_FOUND", "A batch was not found.")
    opens, closes = _local(body["opensAt"]), _local(body["closesAt"])
    if closes <= opens:
        raise LabsError(409, "CONFLICT", "The assessment must close after it opens.")
    _check_tasks(body["tasks"])
    if a is None:
        a = LabAssessment(id=f"la_{uuid.uuid4().hex[:16]}", college_id=trainer.college_id, created_by=trainer.id,
                          status="draft", version=1)
        db.add(a)
    else:
        started = db.execute(select(func.count(LabAssessmentAttempt.id)).where(LabAssessmentAttempt.assessment_id == a.id)).scalar()
        if effective_status(a) in ("open", "closed") or started:
            raise LabsError(409, "CONFLICT", "Editing is locked once the assessment opens. Duplicate it to change it.")
        a.version = (a.version or 1) + 1
    a.title, a.kind, a.brief_md = body["title"].strip(), body["kind"], body.get("briefMd") or ""
    a.setup_script = (body.get("setupScript") or "").strip() or None
    a.opens_at, a.closes_at = opens, closes
    a.time_limit_min, a.self_checks_allowed = body["timeLimitMin"], body["selfChecksAllowed"]
    a.last_test_run_ok = None                # any change needs a new test run
    db.flush()
    for row in db.execute(select(LabAssessmentBatch).where(LabAssessmentBatch.assessment_id == a.id)).scalars().all():
        db.delete(row)
    db.flush()
    for b in batch_ids:
        db.add(LabAssessmentBatch(id=f"lab_{uuid.uuid4().hex[:16]}", college_id=a.college_id, assessment_id=a.id, batch_id=b))
    old = {x.id: x for x in lp._tasks(db, a)}
    keep = set()
    for i, td in enumerate(sorted(body["tasks"], key=lambda x: x["ordinal"]), 1):
        x = old.get(td.get("taskId") or "")
        if x is None:
            x = LabAssessmentTask(id=f"ltk_{uuid.uuid4().hex[:16]}", college_id=a.college_id, assessment_id=a.id)
            db.add(x)
        keep.add(x.id)
        check = td["check"]
        x.ordinal, x.text_md, x.points = i, td["textMd"], int(round(td["points"]))
        x.check_type = check["type"]
        x.check_params = {k: str(v) for k, v in (check.get("params") or {}).items() if str(v).strip()}
        x.check_script = (check.get("script") or "").strip() or None
        x.timeout_sec = check.get("timeoutSec") or 10
        x.fail_message = (td.get("failMessage") or "").strip()[:512]
    for tid, x in old.items():
        if tid not in keep:
            db.delete(x)
    db.flush()
    return def_view(db, a)


def assessment_summaries(db: Session, trainer: Trainer, batch_id: Optional[str]) -> List[dict]:
    batches = _scope(db, trainer, batch_id)
    rows = db.execute(select(LabAssessment).where(LabAssessment.college_id == trainer.college_id)
                      .order_by(LabAssessment.opens_at.desc())).scalars().all()
    out = []
    for a in rows:
        mine = [b for b in _batch_ids(db, a) if b in batches]
        if not mine and not (a.created_by == trainer.id and not batch_id):
            continue
        tasks = lp._tasks(db, a)
        students = lp._students_in(db, a.college_id, mine)
        scores = []
        for st in students:
            att = lp._latest_attempt(db, a.id, st.id)
            sub = db.execute(select(LabSubmission).where(LabSubmission.attempt_id == att.id)).scalar_one_or_none() if att else None
            if sub is not None:
                scores.append(sub.score)
        out.append({"assessmentId": a.id, "title": a.title, "kind": a.kind, "opensAt": iso(a.opens_at), "closesAt": iso(a.closes_at),
                    "status": effective_status(a), "submitted": len(scores), "total": len(students),
                    "avgScore": round(sum(scores) / len(scores)) if scores else None, "tasks": len(tasks),
                    "points": sum(x.points for x in tasks), "timeLimitMin": a.time_limit_min})
    return out


def own_assessment_def(db: Session, trainer: Trainer, assessment_id: str) -> LabAssessment:
    a, _ = lp.trainer_assessment(db, trainer, assessment_id)
    return a


def _previews(db: Session, trainer: Trainer) -> List[LabSession]:
    return db.execute(select(LabSession).where(LabSession.trainer_id == trainer.id, LabSession.mode == "preview",
                                               LabSession.college_id == trainer.college_id)
                      .order_by(LabSession.started_at.desc())).scalars().all()


def _preview_assessment(db: Session, s: LabSession) -> Optional[str]:
    ev = lp.last_event(db, s.id, "test_run")
    return (ev.payload or {}).get("assessmentId") if ev else None


def own_preview(db: Session, trainer: Trainer, session_id: str) -> LabSession:
    """The trainer's own test-run machine (the builder's test sheet reads it like a student reads a lab)."""
    for s in _previews(db, trainer):
        if s.id == session_id:
            return s
    raise LabsError(404, "SESSION_NOT_FOUND", "This lab session does not exist or has ended.")


def test_run(db: Session, trainer: Trainer, assessment_id: str) -> LabSession:
    """A fresh machine with the assessment's setup script, as a student would get it. One per trainer at a time."""
    from services.outbox import emit
    a = own_assessment_def(db, trainer, assessment_id)
    try:
        agent = lp.get_lab_agent()
    except lp.LabsUnavailable:
        raise LabsError(503, "LABS_UNAVAILABLE", "Labs are not available right now.", retryAfterSec=600)
    lab = lp.lab_items(db, trainer.college_id).get(a.kind)
    if lab is None:
        raise LabsError(503, "LABS_UNAVAILABLE", "This lab is not set up for your college yet.", retryAfterSec=600)
    for old in _previews(db, trainer):
        if old.status in LIVE_STATUSES:
            lp.stop(db, old, "user")
    t = now()
    s = LabSession(id=f"ls_{uuid.uuid4().hex[:16]}", college_id=trainer.college_id, lab_id=lab.id, student_id=None,
                   trainer_id=trainer.id, status="starting", provider=agent.name, mode="preview",
                   idempotency_key=f"preview:{uuid.uuid4().hex[:24]}", started_at=t, last_active_at=t,
                   expires_at=t + datetime.timedelta(minutes=PREVIEW_MIN))
    db.add(s)
    db.flush()
    lp.record_event(db, s, "test_run", assessmentId=a.id)
    emit(db, "labs.start", {"session_id": s.id, "kind": a.kind, "assessment_id": a.id}, college_id=s.college_id,
         entity_type="lab_session", entity_id=s.id)
    return s


def test_checks(db: Session, trainer: Trainer, assessment_id: str) -> dict:
    """The assessment's checks on the trainer's test machine. The trainer sees why a check broke."""
    a = own_assessment_def(db, trainer, assessment_id)
    s = next((p for p in _previews(db, trainer) if _preview_assessment(db, p) == a.id), None)
    if s is not None:
        lp.settle(db, s)
    if s is None or s.status not in LIVE_STATUSES:
        raise LabsError(409, "CONFLICT", "Start a test run first.")
    if s.status != "running":
        raise LabsError(409, "CONFLICT", "The test lab is still starting. Try again in a moment.")
    try:
        results = lp._evaluate(db, a, s)
    except KeyError:
        raise LabsError(409, "CONFLICT", "The test lab stopped. Start a new test run.")
    out = []
    for r in results:
        detail = r.get("_detail")
        r = {k: v for k, v in r.items() if not k.startswith("_")}
        if r["status"] == "error" and detail:
            r["message"] = f"The check could not run: {detail}"
        out.append(r)
    a.last_test_run_ok = all(r["status"] == "pass" for r in out)
    s.last_active_at = now()
    return {"tasks": out}


def publish(db: Session, trainer: Trainer, user, assessment_id: str) -> dict:
    """L40: the assessment appears under "Assigned by your trainer" for its batches, and each student is told."""
    a = own_assessment_def(db, trainer, assessment_id)
    t = now()
    if a.status != "draft":
        raise LabsError(409, "CONFLICT", "This assessment is already published.")
    if not lp._tasks(db, a):
        raise LabsError(409, "CONFLICT", "Add at least one task before publishing.")
    batches = _batch_ids(db, a)
    if not batches:
        raise LabsError(409, "CONFLICT", "Choose at least one batch before publishing.")
    if a.closes_at <= t:
        raise LabsError(409, "CONFLICT", "The closing time has passed. Change it before publishing.")
    a.status = "scheduled" if t < a.opens_at else "open"
    students = lp._students_in(db, a.college_id, batches)
    _audit(db, user, "lab_assessment.publish", "lab_assessment", a.id, batches=batches, students=len(students),
           last_test_run_ok=a.last_test_run_ok)
    when = a.opens_at.strftime("%d %b, %I:%M %p")
    for st in students:
        _notify(db, st.user_id, f"New lab assessment: {a.title}",
                f"Opens {when}. {a.time_limit_min} minutes once you start.", f"/student/labs/assessments/{a.id}",
                a.college_id, title_ta=f"புதிய லேப் மதிப்பீடு: {a.title}")
    return def_view(db, a)


# ------------------------------------------------------------------ requests: extra time, multi-node, Cyber Range

def _iso_utc(dt: Optional[datetime.datetime]) -> Optional[str]:
    """created_at (TenantModel) and the L08 decision times are naive UTC."""
    return iso(dt.replace(tzinfo=datetime.timezone.utc)) if dt else None


def _minor(st: Student) -> bool:
    from services.consent import is_minor
    return is_minor(st)


def _request_view(db: Session, r: LabRequest, st: Student, name: str) -> dict:
    out = {"requestId": r.id, "studentId": st.id, "name": name, "type": r.type, "detail": r.reason, "status": r.status,
           "createdAt": iso(r.requested_at)}
    if r.decided_at:
        out["decidedAt"] = iso(r.decided_at)
    if r.expires_at and r.status == "approved":
        out["expiresAt"] = iso(r.expires_at)
    if r.extra_min:
        out["extraMin"] = r.extra_min
    if r.note:
        out["note"] = r.note
    if r.type == "extra_time":
        usage = lp.lab_usage(db, st)["weekly"]
        out["meta"] = {"weeklyUsedMin": usage["usedMin"], "weeklyLimitMin": usage["limitMin"]}
    else:
        out["meta"] = {k: lp.MULTI_NODE[k] for k in ("vcpu", "memGb", "durationMin")}
    return out


def _approval_view(ap: LabApproval, st: Student, name: str, lab_name: str) -> dict:
    out = {"requestId": ap.id, "studentId": st.id, "name": name, "type": "cyber_range", "detail": lab_name,
           "status": ap.status, "createdAt": _iso_utc(ap.created_at),
           "meta": {"rulesSigned": ap.aup_accepted_at is not None, "minor": _minor(st)}}
    if ap.decided_at:
        out["decidedAt"] = _iso_utc(ap.decided_at)
        if ap.reason and ap.status != "pending":
            out["note"] = ap.reason
    if ap.status == "approved" and ap.decided_at:
        out["expiresAt"] = _iso_utc(ap.decided_at + datetime.timedelta(days=settings.LAB_APPROVAL_DAYS))
    return out


def _requests_of(db: Session, college_id: str, students: Dict[str, Student], status: Optional[str]) -> List[dict]:
    names = {sid: lp._student_name(db, st) for sid, st in students.items()}
    q = select(LabRequest).where(LabRequest.college_id == college_id, LabRequest.student_id.in_(list(students) or ["_"]))
    if status:
        q = q.where(LabRequest.status == status)
    out = [_request_view(db, r, students[r.student_id], names[r.student_id]) for r in db.execute(q).scalars().all()]
    q = (select(LabApproval, VirtualLabItem.name).join(VirtualLabItem, VirtualLabItem.id == LabApproval.lab_id)
         .where(LabApproval.college_id == college_id, LabApproval.student_id.in_(list(students) or ["_"])))
    if status:
        q = q.where(LabApproval.status == status)
    out += [_approval_view(ap, students[ap.student_id], names[ap.student_id], lab_name) for ap, lab_name in db.execute(q).all()]
    return sorted(out, key=lambda r: r["createdAt"] or "", reverse=True)


def my_requests(db: Session, student: Student) -> List[dict]:
    return _requests_of(db, student.college_id, {student.id: student}, None)


def _batch_trainer_users(db: Session, student: Student) -> List[str]:
    return db.execute(select(Trainer.user_id).join(BatchTrainer, BatchTrainer.trainer_id == Trainer.id)
                      .where(BatchTrainer.batch_id == student.batch_id, BatchTrainer.college_id == student.college_id)
                      ).scalars().all()


def create_request(db: Session, student: Student, user, kind: str, reason: str, extra_min: Optional[int]) -> dict:
    reason = reason.strip()
    name = lp._student_name(db, student)
    if kind == "cyber_range":
        from services.training_scope import lock_decision
        from services.lab_orchestrator import access_block, approval_for, approval_expired
        lock_decision(db, student)
        lab = db.execute(select(VirtualLabItem).where(VirtualLabItem.college_id == student.college_id,
                                                      VirtualLabItem.requires_approval.is_(True))).scalars().first()
        if lab is None:
            raise LabsError(409, "CONFLICT", "Cyber Range is not open for your college.")
        if block := access_block(db, student, lab):
            raise LabsError(409, "CONFLICT", block)
        previous = approval_for(db, student, lab)
        if previous and previous.status == "approved" and not approval_expired(previous):
            raise LabsError(409, "CONFLICT", "You already have access to this lab.")
        if db.execute(select(LabApproval.id).where(LabApproval.student_id == student.id, LabApproval.lab_id == lab.id,
                                                   LabApproval.status == "pending")).first():
            raise LabsError(409, "CONFLICT", "You already have a request waiting for your trainer.")
        ap = LabApproval(id=f"lap_{uuid.uuid4().hex[:16]}", college_id=student.college_id, lab_id=lab.id,
                         student_id=student.id, status="pending", reason=reason, student_reason=reason)
        db.add(ap)
        db.flush()
        view, what = _approval_view(ap, student, name, lab.name), f"access to {lab.name}"
        entity, entity_id = "lab_approval", ap.id
    else:
        if db.execute(select(LabRequest.id).where(LabRequest.student_id == student.id, LabRequest.type == kind,
                                                  LabRequest.status == "pending")).first():
            raise LabsError(409, "CONFLICT", "You already have a request waiting for your trainer.")
        if kind == "multi_node" and "docker_k8s" not in lp.lab_items(db, student.college_id):
            raise LabsError(409, "CONFLICT", "The Docker & Kubernetes lab is not open for your college yet.")
        r = LabRequest(id=f"lrq_{uuid.uuid4().hex[:16]}", college_id=student.college_id, student_id=student.id, type=kind,
                       reason=reason, extra_min=(extra_min or 60) if kind == "extra_time" else None, status="pending",
                       requested_at=now())
        db.add(r)
        db.flush()
        view = _request_view(db, r, student, name)
        what = f"{r.extra_min} more practice minutes" if kind == "extra_time" else "a multi-node cluster"
        entity, entity_id = "lab_request", r.id
    from models.schema import User
    from services.student_requests import request_link, reviewers
    recipients = [account.id for _, account in reviewers(db, student)] if kind == "cyber_range" else _batch_trainer_users(db, student)
    if kind == "cyber_range" and not recipients:
        raise LabsError(409, "CONFLICT", "No active trainer assigned.")
    for uid in recipients:
        link = request_link(entity_id) if kind == "cyber_range" else "/trainer/labs?tab=requests"
        _notify(db, uid, f"Lab request from {name}", f"{name} asks for {what}.", link,
                db.get(User, uid).college_id, title_ta=f"லேப் கோரிக்கை: {name}")
    _audit(db, user, "lab.request", entity, entity_id, type=kind)
    return view


def trainer_requests(db: Session, trainer: Trainer, status: Optional[str]) -> List[dict]:
    students = {st.id: st for st in lp._students_in(db, trainer.college_id, _batches(db, trainer))}
    return _requests_of(db, trainer.college_id, students, status)


def decide_request(db: Session, trainer: Trainer, user, request_id: str, decision: str,
                   expires_at: Optional[datetime.datetime], extra_min: Optional[int], note: Optional[str]) -> dict:
    """Release rule (§5.1): the request changes state only here, with the trainer's decision; audited, student told."""
    batches = set(_batches(db, trainer))
    note = (note or "").strip() or None
    approve = decision == "approve"
    r = db.execute(select(LabRequest).where(LabRequest.id == request_id, LabRequest.college_id == trainer.college_id)
                   ).scalar_one_or_none()
    ap = None if r else db.execute(select(LabApproval).where(LabApproval.id == request_id,
                                                             LabApproval.college_id == trainer.college_id)).scalar_one_or_none()
    st = db.get(Student, (r or ap).student_id) if (r or ap) else None
    if st is None or st.batch_id not in batches:
        raise LabsError(404, "NOT_FOUND", "This request was not found.")
    from services.training_scope import lock_decision, trainer_learners
    row = r or ap
    if ap and not db.scalar(trainer_learners(trainer).where(Student.id == st.id, Student.college_id == ap.college_id)):
        raise LabsError(404, "NOT_FOUND", "This request was not found.")
    lock_decision(db, row)
    if row.status != "pending":
        raise LabsError(409, "CONFLICT", "This request was already decided.")
    name = lp._student_name(db, st)
    if ap is not None:                       # Cyber Range: the same decision as the L08 queue
        if not approve and not note:
            raise LabsError(409, "CONFLICT", "Give a reason to deny access.")
        lab = db.get(VirtualLabItem, ap.lab_id)
        from services.lab_orchestrator import access_block
        from services.student_requests import resolved
        if not lab or lab.college_id != st.college_id:
            raise LabsError(404, "NOT_FOUND", "Lab unavailable.")
        if approve and (block := access_block(db, st, lab)):
            raise LabsError(409, "CONFLICT", block)
        resolved(db, ap.id)
        ap.student_reason = ap.student_reason or ap.reason
        ap.status = "approved" if approve else "denied"
        ap.reason = note
        ap.decided_by, ap.decided_at = user.sub, datetime.datetime.utcnow()
        _audit(db, user, f"lab.access_{ap.status}", "lab_approval", ap.id, lab_id=ap.lab_id, student_id=st.id)
        title = f"Access {'approved' if approve else 'declined'}: {lab.name}"
        _notify(db, st.user_id, title, "Availability and quota are checked on launch." if approve else (ap.reason or ""), "/student/labs",
                st.college_id)
        return _approval_view(ap, st, name, lab.name)
    t = now()
    r.status, r.decided_by, r.decided_at, r.note = ("approved" if approve else "denied"), user.sub, t, note
    if approve and r.type == "extra_time":
        r.extra_min = extra_min or r.extra_min or 60
        reset = lp.week_start(t) + datetime.timedelta(days=7)
        r.expires_at = min(_local(expires_at), reset) if expires_at else reset
    elif approve:
        r.expires_at = _local(expires_at) if expires_at else t + datetime.timedelta(days=7)
    _audit(db, user, f"lab_request.{'approve' if approve else 'deny'}", "lab_request", r.id, type=r.type, student_id=st.id,
           extra_min=r.extra_min if approve else None)
    if r.type == "extra_time":
        title = f"{r.extra_min} more practice minutes this week" if approve else "Your request for more lab time was declined"
    else:
        title = "Multi-node cluster approved" if approve else "Your request for a multi-node cluster was declined"
    _notify(db, st.user_id, title, note or ("Start a lab to use it." if approve else ""), "/student/labs", st.college_id)
    return _request_view(db, r, st, name)


# ------------------------------------------------------------------ L43: usage

def _overlap(s: LabSession, start: datetime.datetime, end: datetime.datetime, t: datetime.datetime) -> float:
    stop = s.stopped_at or min(t, s.expires_at)
    a, b = max(s.started_at, start), min(stop, end)
    return max(0.0, (b - a).total_seconds())


def batch_usage(db: Session, trainer: Trainer, batch_id: Optional[str]) -> dict:
    students = lp._students_in(db, trainer.college_id, _scope(db, trainer, batch_id))
    ids = [st.id for st in students]
    labs = _lab_ids(db, trainer.college_id)
    t = now()
    month = t.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    today = t.replace(hour=0, minute=0, second=0, microsecond=0)
    week_ago = today - datetime.timedelta(days=6)
    sessions = db.execute(select(LabSession).where(
        LabSession.college_id == trainer.college_id, LabSession.student_id.in_(ids or ["_"]),
        LabSession.lab_id.in_(list(labs) or ["_"]), LabSession.mode.in_(["practice", "assessment"]),
        LabSession.started_at < t, (LabSession.stopped_at.is_(None)) | (LabSession.stopped_at >= min(month, week_ago)),
    )).scalars().all()
    pending = set(db.execute(select(LabRequest.student_id).where(
        LabRequest.student_id.in_(ids or ["_"]), LabRequest.type == "extra_time", LabRequest.status == "pending")).scalars().all())
    week = lp.week_start(t)
    by_student = []
    for st in students:
        mine = [s for s in sessions if s.student_id == st.id]
        minutes = lambda mode, since: int(sum(_overlap(s, since, t, t) for s in mine if s.mode == mode) // 60)  # noqa: E731
        by_student.append({"studentId": st.id, "name": lp._student_name(db, st), "practiceMin": minutes("practice", month),
                           "assessmentMin": minutes("assessment", month), "weeklyUsedMin": minutes("practice", week),
                           "weeklyLimitMin": lp.weekly_limit(db, st.id, t), "requestOpen": st.id in pending})
    per_day = []
    for i in range(7):
        start = week_ago + datetime.timedelta(days=i)
        end = start + datetime.timedelta(days=1)
        hours = {"linux": 0.0, "docker_k8s": 0.0}
        for s in sessions:
            hours[labs.get(s.lab_id, "linux")] += _overlap(s, start, end, t) / 3600
        per_day.append({"date": start.date().isoformat(), "linuxHours": round(hours["linux"], 1),
                        "dockerHours": round(hours["docker_k8s"], 1)})
    launched = [s for s in sessions if s.started_at >= month]
    edges = []
    for s in sessions:
        if _overlap(s, month, t, t) > 0:
            edges += [(max(s.started_at, month), 1), (s.stopped_at or min(t, s.expires_at), -1)]
    peak, peak_at, running = 0, today, 0
    for at, step in sorted(edges, key=lambda e: (e[0], e[1])):
        running += step
        if running > peak:
            peak, peak_at = running, at
    return {"byStudent": by_student, "perDay": per_day,
            "failedLaunches": sum(1 for s in launched if s.status == "failed"), "launches": len(launched),
            "monthHours": round(sum(_overlap(s, month, t, t) for s in sessions) / 3600, 1),
            "peak": {"count": peak, "date": peak_at.date().isoformat()}}
