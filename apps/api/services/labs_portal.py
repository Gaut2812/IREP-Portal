"""Labs v1.5 contract views (apps/web/contracts/labs.openapi.yaml, mounted at /api/v1/labs).

Builds the contract's JSON shapes from the portal's tables for the Linux Sandbox and Docker & Kubernetes
labs. Lab text is English only (CLAUDE.md rule 9 exception). Everything is scoped to one student, whose
row the caller resolved from the verified token.

Times: the tables hold naive local times (datetime.now()); the contract wants ISO times with an offset,
so `iso()` attaches the server's zone.
"""
import datetime
import re
import uuid
from typing import Dict, List, Optional, Tuple

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import (
    LabAssessment, LabAssessmentAttempt, LabAssessmentBatch, LabAssessmentTask, LabRequest, LabSelfCheck, LabSession,
    LabSessionEvent, LabSubmission, LabTaskResult, Student, Trainer, UsageLedger, User, VirtualLabItem,
)
from services.lab_agent import PROFILE_TO_KIND, LabsUnavailable, get_lab_agent

KINDS = ("linux", "docker_k8s")
IDLE_STOP_MIN = 20
KIND_TO_PROFILE = {v: k for k, v in PROFILE_TO_KIND.items()}

# What the Virtual Labs cards and the "Your Linux Sandbox" spec card show (UI reference p2, p3)
ENV_INFO: Dict[str, Dict] = {
    "linux": {
        "title": "Linux Sandbox",
        "summary": "A full Ubuntu 24.04 server with sudo and systemd. Commands, scripting, services, users, networking.",
        "tracks": ["Software Engineering", "Cloud & DevOps"],
        "spec": {"os": "Ubuntu 24.04, sudo", "vcpu": 1, "memMb": 512, "diskLimitMb": 2048},
        "home_limit_mb": 2048,
    },
    "docker_k8s": {
        "title": "Docker & Kubernetes Lab",
        "summary": "Your own Docker engine and a real k3s cluster, with kubectl and helm. Build, run, deploy, break and fix.",
        "tracks": ["Cloud & DevOps"],
        "spec": {"os": "Ubuntu 24.04, Docker 28, k3s v1.37", "vcpu": 2, "memMb": 3072, "diskLimitMb": 10240},
        "home_limit_mb": 2048,
    },
}
LIVE_STATUSES = ("starting", "running")


class LabsError(Exception):
    """An error in the contract's shape: {"error": {"code", "message"}}."""

    def __init__(self, status: int, code: str, message: str, **extra):
        super().__init__(message)
        self.status, self.code, self.message, self.extra = status, code, message, extra

    def body(self) -> dict:
        return {"error": {"code": self.code, "message": self.message, **self.extra}}


def iso(dt: Optional[datetime.datetime]) -> Optional[str]:
    if dt is None:
        return None
    if dt.tzinfo is None:
        dt = dt.astimezone()                 # naive = server local time
    return dt.replace(microsecond=0).isoformat()


def now() -> datetime.datetime:
    return datetime.datetime.now()


def home_key(student_id: str, kind: str) -> str:
    return f"home:{student_id}:{kind}"


def shell_user(db: Session, student_id: str) -> str:
    """The Linux user name in the lab: the first name, lower case ("priya")."""
    name = db.execute(select(User.name).join(Student, Student.user_id == User.id).where(Student.id == student_id)).scalar() or ""
    first = "".join(ch for ch in (name.split() or ["student"])[0].lower() if ch.isalnum())
    return first or "student"


def lab_items(db: Session, college_id: str) -> Dict[str, VirtualLabItem]:
    """The college's catalogue rows for the two contract labs, by kind."""
    rows = db.execute(select(VirtualLabItem).where(
        VirtualLabItem.college_id == college_id, VirtualLabItem.profile.in_(list(PROFILE_TO_KIND)))).scalars().all()
    out: Dict[str, VirtualLabItem] = {}
    for lab in rows:
        out.setdefault(PROFILE_TO_KIND[lab.profile], lab)
    return out


def _kind_of(labs: Dict[str, VirtualLabItem], lab_id: str) -> Optional[str]:
    return next((k for k, lab in labs.items() if lab.id == lab_id), None)


# ------------------------------------------------------------------ practice environments and usage

def lock_message(student: Student, lab: VirtualLabItem) -> Optional[str]:
    if (student.semester or 0) < (lab.min_semester or 0):
        return f"Opens in semester {lab.min_semester}."
    if lab.allowed_tracks and student.track not in lab.allowed_tracks:
        return "Not part of your track."
    return None


def practice_envs(db: Session, student: Student) -> List[dict]:
    labs = lab_items(db, student.college_id)
    try:
        agent = get_lab_agent()
    except LabsUnavailable:
        agent = None
    out = []
    for kind in KINDS:
        lab = labs.get(kind)
        if lab is None:
            continue
        info = ENV_INFO[kind]
        lock = lock_message(student, lab)
        last = db.execute(select(func.max(LabSession.started_at)).where(
            LabSession.student_id == student.id, LabSession.lab_id == lab.id)).scalar()
        active = db.execute(select(LabSession.id).where(
            LabSession.student_id == student.id, LabSession.lab_id == lab.id, LabSession.mode == "practice",
            LabSession.status.in_(LIVE_STATUSES)).order_by(LabSession.started_at.desc())).scalars().first()
        env = {
            "kind": kind, "title": info["title"], "summary": info["summary"], "tracks": info["tracks"],
            "spec": {**info["spec"], "sessionMaxMin": lab.session_minutes or 120, "idleStopAfterMin": IDLE_STOP_MIN},
            "minSemester": lab.min_semester or 0, "locked": lock is not None,
            "homeUsedMb": agent.home_used_mb(home_key(student.id, kind)) if agent else 0.0,
            "homeLimitMb": info["home_limit_mb"],
        }
        if lock:
            env["lockMessage"] = lock
        if last:
            env["lastUsedAt"] = iso(last)
        if active:
            env["activeSessionId"] = active
        out.append(env)
    return out


def week_start(at: datetime.datetime) -> datetime.datetime:
    """The weekly practice limit resets on Monday at 06:00 (local)."""
    monday = (at - datetime.timedelta(days=at.weekday())).replace(hour=6, minute=0, second=0, microsecond=0)
    return monday if at >= monday else monday - datetime.timedelta(days=7)


def _minutes(db: Session, student_id: str, lab_ids: List[str], modes: List[str],
             since: datetime.datetime, until: datetime.datetime) -> int:
    rows = db.execute(select(LabSession).where(
        LabSession.student_id == student_id, LabSession.lab_id.in_(lab_ids or ["_"]), LabSession.mode.in_(modes),
        LabSession.started_at < until)).scalars().all()
    total = 0.0
    for s in rows:
        end = s.stopped_at or min(until, s.expires_at or until)
        start = max(s.started_at, since)
        if end > start:
            total += (min(end, until) - start).total_seconds()
    return int(total // 60)


def extra_minutes(db: Session, student_id: str, at: Optional[datetime.datetime] = None) -> int:
    """Extra practice minutes a trainer approved this week (Requests, screen 50). They count until the weekly
    reset, or the trainer's own expiry if sooner."""
    t = at or now()
    rows = db.execute(select(LabRequest.extra_min).where(
        LabRequest.student_id == student_id, LabRequest.type == "extra_time", LabRequest.status == "approved",
        LabRequest.decided_at >= week_start(t), (LabRequest.expires_at.is_(None)) | (LabRequest.expires_at > t))).scalars().all()
    return int(sum(x or 0 for x in rows))


def weekly_limit(db: Session, student_id: str, at: Optional[datetime.datetime] = None) -> int:
    return settings.LAB_WEEKLY_PRACTICE_MIN + extra_minutes(db, student_id, at)


def lab_usage(db: Session, student: Student) -> dict:
    """fix: the weekly practice limit is the only limit; `month` is a display total. Assessments never count
    against `weekly`. The limit includes extra time the trainer approved this week."""
    t = now()
    lab_ids = [lab.id for lab in lab_items(db, student.college_id).values()]
    start = week_start(t)
    month_start = t.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return {
        "weekly": {"usedMin": _minutes(db, student.id, lab_ids, ["practice"], start, t),
                   "limitMin": weekly_limit(db, student.id, t), "resetsAt": iso(start + datetime.timedelta(days=7))},
        "month": {"practiceMin": _minutes(db, student.id, lab_ids, ["practice"], month_start, t),
                  "assessmentMin": _minutes(db, student.id, lab_ids, ["assessment"], month_start, t)},
    }


def labs_status() -> dict:
    until = (settings.LABS_MAINTENANCE_UNTIL or "").strip()
    if not until:
        return {}
    try:
        at = datetime.datetime.fromisoformat(until.replace("Z", "+00:00"))
    except ValueError:
        return {}
    if at.astimezone() <= datetime.datetime.now().astimezone():
        return {}
    return {"maintenance": {"until": iso(at), "message": settings.LABS_MAINTENANCE_MESSAGE}}


# ------------------------------------------------------------------ session events (labs.ws.md §1)
# Rows in lab_session_events; the events socket sends new rows to the student. Written in the same transaction
# as the change they describe.

EVENTS_TICKET_TTL_SEC = 300


def record_event(db: Session, s: LabSession, kind: str, **payload) -> LabSessionEvent:
    ev = LabSessionEvent(id=f"lse_{uuid.uuid4().hex[:16]}", college_id=s.college_id, session_id=s.id, type=kind,
                         payload=payload, at=now())
    db.add(ev)
    return ev


def _events_key() -> str:
    return settings.JWT_SECRET_KEY + ":lab-events"


def events_ticket(s: LabSession) -> str:
    from jose import jwt
    exp = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=EVENTS_TICKET_TTL_SEC)
    return jwt.encode({"typ": "lab_events", "sid": s.id, "exp": exp}, _events_key(), algorithm=settings.ALGORITHM)


def read_events_ticket(ticket: str) -> Optional[dict]:
    from jose import JWTError, jwt
    try:
        claims = jwt.decode(ticket or "", _events_key(), algorithms=[settings.ALGORITHM])
    except JWTError:
        return None
    return claims if claims.get("typ") == "lab_events" else None


# ------------------------------------------------------------------ sessions

_STATE = {"starting": "spawning", "running": "running", "stopped": "stopped", "expired": "stopped", "failed": "failed"}
_END = {"user": "user_stop", "expired": "max_age", "idle": "idle", "trainer": "trainer_stop", "submitted": "submitted",
        "time_up": "time_up", "host_lost": "host_lost"}


def _terminals(s: LabSession) -> List[dict]:
    if s.status != "running":
        return []
    try:
        return get_lab_agent().terminals(s.id)
    except Exception:                       # agent unreachable: the session view still answers
        return []


def _resources(s: LabSession, kind: str) -> Optional[dict]:
    if s.status != "running":
        return None
    try:
        r = get_lab_agent().resources(s.id)
    except Exception:                       # agent unreachable or machine gone: the view still answers
        return None
    if not r:
        return None
    spec = ENV_INFO[kind]["spec"]
    return {"cpuPct": r["cpuPct"], "memMb": r["memMb"], "memLimitMb": spec["memMb"], "diskMb": r["diskMb"],
            "diskLimitMb": spec["diskLimitMb"]}


def last_event(db: Session, session_id: str, kind: str) -> Optional[LabSessionEvent]:
    return db.execute(select(LabSessionEvent).where(LabSessionEvent.session_id == session_id, LabSessionEvent.type == kind)
                      .order_by(LabSessionEvent.at.desc())).scalars().first()


def session_view(db: Session, s: LabSession, labs: Dict[str, VirtualLabItem]) -> dict:
    """A LabSession in the contract's shape, with a short-lived ticket for its events socket while it is live."""
    kind = _kind_of(labs, s.lab_id) or "linux"
    timed = s.mode in ("assessment", "preview")
    view = {
        "sessionId": s.id, "kind": kind, "mode": s.mode, "state": _STATE.get(s.status, "stopped"),
        "idleStopAfterMin": None if timed else IDLE_STOP_MIN, "canExtend": s.mode == "practice" and s.status == "running",
        "terminals": _terminals(s), "serverNow": iso(now()), "startedAt": iso(s.started_at), "expiresAt": iso(s.expires_at),
    }
    if s.status in LIVE_STATUSES:
        view["eventsTicket"] = events_ticket(s)
    res = _resources(s, kind)
    if res:
        view["resources"] = res
    msg = last_event(db, s.id, "trainer_message") if s.mode != "preview" else None
    if msg:
        view["trainerMessage"] = {"from": msg.payload.get("from", ""), "text": msg.payload.get("text", ""), "at": iso(msg.at)}
    if s.attempt_id:
        view["attemptId"] = s.attempt_id
        att = db.get(LabAssessmentAttempt, s.attempt_id)
        if att:
            view["assessmentId"] = att.assessment_id
            if att.deadline_at:
                view["deadlineAt"] = iso(att.deadline_at)
    if s.stopped_at:
        view["endedAt"] = iso(s.stopped_at)
        if s.stop_reason in _END:
            view["endReason"] = _END[s.stop_reason]
        if s.stop_reason == "trainer":
            ev = last_event(db, s.id, "trainer_stop")
            if ev:
                view["endedBy"] = ev.payload.get("by", "")
                if ev.payload.get("note"):
                    view["endNote"] = ev.payload["note"]
    if s.status == "failed":
        view["failReason"] = view["endReason"] = "spawn_error"
    return view


def active_sessions(db: Session, student: Student) -> List[dict]:
    labs = lab_items(db, student.college_id)
    rows = db.execute(select(LabSession).where(
        LabSession.student_id == student.id, LabSession.lab_id.in_([lab.id for lab in labs.values()] or ["_"]),
        LabSession.mode.in_(["practice", "assessment"]), LabSession.status.in_(LIVE_STATUSES),
    ).order_by(LabSession.started_at.desc())).scalars().all()
    return [session_view(db, s, labs) for s in rows]


# ------------------------------------------------------------------ assessments (student side)

def _set_by(db: Session, trainer_id: str) -> str:
    name = db.execute(select(User.name).join(Trainer, Trainer.user_id == User.id).where(Trainer.id == trainer_id)).scalar()
    return name or "Your trainer"


def _latest_attempt(db: Session, assessment_id: str, student_id: str) -> Optional[LabAssessmentAttempt]:
    return db.execute(select(LabAssessmentAttempt).where(
        LabAssessmentAttempt.assessment_id == assessment_id, LabAssessmentAttempt.student_id == student_id,
    ).order_by(LabAssessmentAttempt.started_at.desc())).scalars().first()


def _results(db: Session, column, ref_id: str) -> List[dict]:
    rows = db.execute(select(LabTaskResult).join(LabAssessmentTask, LabAssessmentTask.id == LabTaskResult.task_id)
                      .where(column == ref_id).order_by(LabAssessmentTask.ordinal)).scalars().all()
    return [{"taskId": r.task_id, "status": r.status, "points": r.points, **({"message": r.message} if r.message else {})}
            for r in rows]


def assessment_for_student(db: Session, a: LabAssessment, student: Student) -> dict:
    """AssessmentForStudent. NEVER includes check parameters, check scripts or the setup script: the client
    parses this strictly and rejects extra fields."""
    t = now()
    tasks = db.execute(select(LabAssessmentTask).where(LabAssessmentTask.assessment_id == a.id)
                       .order_by(LabAssessmentTask.ordinal)).scalars().all()
    att = _latest_attempt(db, a.id, student.id)
    sub = db.execute(select(LabSubmission).where(LabSubmission.attempt_id == att.id)).scalar_one_or_none() if att else None

    if att and att.resolution == "retry" and att.state != "in_progress":
        state = "open"                       # the trainer gave a retry (fresh full time, may pass closes_at)
    elif att and att.state in ("submitted", "graded"):
        state = att.state
    elif att and att.state in ("in_progress", "interrupted"):
        state = att.state
    elif t < a.opens_at:
        state = "upcoming"
    elif t > a.closes_at or a.status == "closed":
        state = "missed"
    else:
        state = "open"

    out = {
        "assessmentId": a.id, "title": a.title, "kind": a.kind, "setBy": _set_by(db, a.created_by), "briefMd": a.brief_md or "",
        "opensAt": iso(a.opens_at), "closesAt": iso(a.closes_at), "timeLimitMin": a.time_limit_min,
        "totalPoints": sum(x.points for x in tasks), "selfChecksAllowed": a.self_checks_allowed,
        "selfChecksUsed": att.self_checks_used if att else 0,
        "tasks": [{"taskId": x.id, "ordinal": x.ordinal, "textMd": x.text_md, "points": x.points} for x in tasks],
        "state": state, "serverNow": iso(t), "attemptsAllowed": 1,
    }
    if student.batch_name:
        out["batchName"] = student.batch_name
    if att:
        if att.session_id:
            out["sessionId"] = att.session_id
        if att.deadline_at:
            out["deadlineAt"] = iso(att.deadline_at)
        last = db.execute(select(LabSelfCheck).where(LabSelfCheck.attempt_id == att.id)
                          .order_by(LabSelfCheck.checked_at.desc())).scalars().first()
        if last:
            out["lastCheck"] = _results(db, LabTaskResult.self_check_id, last.id)
    if sub:
        out["submittedAt"] = iso(sub.submitted_at)
        out["tasksPassed"] = sum(1 for r in _results(db, LabTaskResult.submission_id, sub.id) if r["status"] == "pass")
        out["hasFeedback"] = bool(sub.feedback)
        if state == "graded":
            out["score"] = sub.score
    return out


def settle_mine(db: Session, student: Student, assessments: List[LabAssessment]) -> None:
    """Auto-submit (or interrupt) the student's attempts whose time is up, before showing them."""
    for a in assessments:
        att = _latest_attempt(db, a.id, student.id)
        if att is not None and att.state == "in_progress":
            settle_attempt(db, att)


def assessments_for(db: Session, student: Student) -> List[LabAssessment]:
    """Published assessments set for the student's batch (drafts are the trainer's only)."""
    if not student.batch_id:
        return []
    return db.execute(select(LabAssessment).join(LabAssessmentBatch, LabAssessmentBatch.assessment_id == LabAssessment.id)
                      .where(LabAssessment.college_id == student.college_id, LabAssessmentBatch.batch_id == student.batch_id,
                             LabAssessment.status != "draft")
                      .order_by(LabAssessment.opens_at)).scalars().all()


# ------------------------------------------------------------------ practice session lifecycle (M2)
# State changes happen in the request; the lab-agent is called after commit through the outbox
# (labs.start, labs.stop, labs.reset), whose handlers are idempotent (CLAUDE.md rule 3).

START_RATE_PER_MIN = 5
EXTEND_MIN = 30
# a trainer-approved multi-node Docker & K8s lab (Requests, screen 50)
MULTI_NODE = {"nodes": 3, "vcpu": 4, "memGb": 6, "durationMin": 120}


def has_multi_node(db: Session, student_id: Optional[str]) -> bool:
    if not student_id:
        return False
    t = now()
    return db.execute(select(LabRequest.id).where(
        LabRequest.student_id == student_id, LabRequest.type == "multi_node", LabRequest.status == "approved",
        (LabRequest.expires_at.is_(None)) | (LabRequest.expires_at > t))).first() is not None


HOST_BUSY_RETRY_SEC = 120


def check_host_capacity(db: Session, kind: str, student_id: str) -> None:
    """LAB_MAX_RUNNING / LAB_MAX_RUNNING_DOCKER: live labs on the whole host, every college (one machine runs them).
    The caller's own live labs do not count: starting again stops them first. A full host is 503 LABS_UNAVAILABLE."""
    total_cap, docker_cap = settings.LAB_MAX_RUNNING, settings.LAB_MAX_RUNNING_DOCKER
    if total_cap <= 0 and docker_cap <= 0:
        return
    rows = db.execute(select(VirtualLabItem.profile).join(LabSession, LabSession.lab_id == VirtualLabItem.id).where(
        LabSession.status.in_(LIVE_STATUSES), LabSession.mode.in_(["practice", "assessment"]),
        LabSession.student_id != student_id)).scalars().all()
    kinds = [PROFILE_TO_KIND.get(p) for p in rows]
    full = (0 < total_cap <= len(kinds)) or (kind == "docker_k8s" and 0 < docker_cap <= kinds.count("docker_k8s"))
    if full:
        raise LabsError(503, "LABS_UNAVAILABLE", "All lab machines are in use right now. Try again in a few minutes.",
                        retryAfterSec=HOST_BUSY_RETRY_SEC)


def _live(db: Session, student_id: str, lab_ids: List[str]) -> List[LabSession]:
    return db.execute(select(LabSession).where(
        LabSession.student_id == student_id, LabSession.lab_id.in_(lab_ids or ["_"]),
        LabSession.mode.in_(["practice", "assessment"]), LabSession.status.in_(LIVE_STATUSES),
    ).order_by(LabSession.started_at.desc())).scalars().all()


def _record_minutes(db: Session, s: LabSession) -> None:
    """Lab-hour quotas (L36) read the usage ledger; one row per session (fixed id, so never twice)."""
    if s.student_id is None or db.get(UsageLedger, f"ul_{s.id}") is not None:
        return                               # a trainer's test run is not a student's usage
    minutes = int(((s.stopped_at or now()) - s.started_at).total_seconds() // 60)
    # assessment minutes have their own kind: never counted for the quota, never billed (6.11 rule 4)
    kind = "lab_minutes_assessment" if s.mode == "assessment" else "lab_minutes"
    db.add(UsageLedger(id=f"ul_{s.id}", college_id=s.college_id, student_id=s.student_id, kind=kind,
                       amount=float(max(0, minutes)), period=s.started_at.strftime("%Y-%m"), ref_type="lab_session", ref_id=s.id))


def stop(db: Session, s: LabSession, reason: str, at: Optional[datetime.datetime] = None) -> None:
    """End a live session (reason: user, idle, expired, trainer, submitted, time_up, host_lost). Idempotent."""
    from services.outbox import emit
    if s.status not in LIVE_STATUSES:
        return
    t = at or now()
    s.status = "expired" if reason in ("expired", "idle") else "stopped"
    s.stop_reason, s.stopped_at = reason, t
    _record_minutes(db, s)
    emit(db, "labs.stop", {"session_id": s.id}, college_id=s.college_id, entity_type="lab_session", entity_id=s.id)


def _machine_lost(s: LabSession) -> bool:
    """A running session whose machine the agent no longer has (e.g. the fake after an API restart, D6)."""
    if s.status != "running":
        return False
    try:
        return not get_lab_agent().has(s.id)
    except Exception:                       # agent unreachable or not deployed: do not guess
        return False


def settle(db: Session, s: LabSession) -> None:
    """Apply the session's own clock on read: a lost machine, the assessment deadline (auto-submit), max age,
    then (practice) the idle stop. Assessments never stop for idling (6.11 rule 1)."""
    t = now()
    if s.status not in LIVE_STATUSES:
        return
    if s.mode == "assessment" and s.attempt_id:
        att = db.get(LabAssessmentAttempt, s.attempt_id)
        if att is not None and att.state == "in_progress":
            settle_attempt(db, att)
            if s.status not in LIVE_STATUSES:
                return
    if _machine_lost(s):
        stop(db, s, "host_lost")
        return
    if t >= s.expires_at:
        stop(db, s, "expired", s.expires_at)
    elif s.mode == "practice" and s.status == "running" and t - s.last_active_at >= datetime.timedelta(minutes=IDLE_STOP_MIN):
        stop(db, s, "idle", s.last_active_at + datetime.timedelta(minutes=IDLE_STOP_MIN))


def start_practice(db: Session, student: Student, kind: str, stop_active: bool, key: str) -> LabSession:
    """POST /lab-sessions. The same Idempotency-Key returns the same session."""
    from services.outbox import emit
    known = db.execute(select(LabSession).where(LabSession.student_id == student.id, LabSession.idempotency_key == key)).scalars().first()
    if known:
        return known
    if labs_status():
        raise LabsError(503, "LABS_UNAVAILABLE", "Labs are down for maintenance. Everything else in the portal works.", retryAfterSec=600)
    try:
        agent = get_lab_agent()
    except LabsUnavailable:
        raise LabsError(503, "LABS_UNAVAILABLE", "Labs are not available right now.", retryAfterSec=600)
    labs = lab_items(db, student.college_id)
    lab = labs.get(kind)
    if lab is None:
        raise LabsError(403, "NOT_ENTITLED", "This lab is not open for your college yet.")
    lock = lock_message(student, lab)
    if lock:
        raise LabsError(403, "NOT_ENTITLED", lock)
    t = now()
    recent = db.execute(select(func.count(LabSession.id)).where(
        LabSession.student_id == student.id, LabSession.lab_id.in_([x.id for x in labs.values()]),
        LabSession.mode == "practice", LabSession.started_at >= t - datetime.timedelta(minutes=1))).scalar() or 0
    if recent >= START_RATE_PER_MIN:
        raise LabsError(429, "RATE_LIMITED", "Too many launches. Try again in a moment.", retryAfterSec=30)
    weekly = lab_usage(db, student)["weekly"]
    left = weekly["limitMin"] - weekly["usedMin"]
    if left <= 0:
        raise LabsError(403, "QUOTA_EXHAUSTED", "You have used this week's practice time. Ask your trainer for more time.")
    check_host_capacity(db, kind, student.id)
    for s in _live(db, student.id, [x.id for x in labs.values()]):
        settle(db, s)
    running = _live(db, student.id, [x.id for x in labs.values()])
    if running:
        if not stop_active or running[0].mode != "practice":
            raise LabsError(409, "PRACTICE_RUNNING", "You already have a lab running.", activeSessionId=running[0].id)
        stop(db, running[0], "user")
    minutes = min(lab.session_minutes or 120, left)
    s = LabSession(id=f"ls_{uuid.uuid4().hex[:16]}", college_id=student.college_id, lab_id=lab.id,
                   student_id=student.id, status="starting", provider=agent.name, mode="practice", idempotency_key=key,
                   started_at=t, expires_at=t + datetime.timedelta(minutes=minutes), last_active_at=t)
    db.add(s)
    db.flush()
    emit(db, "labs.start", {"session_id": s.id, "kind": kind}, college_id=s.college_id, entity_type="lab_session", entity_id=s.id)
    return s


def own_session(db: Session, student: Student, session_id: str) -> LabSession:
    """The caller's own session, or 404 SESSION_NOT_FOUND (another student's or college's included)."""
    s = db.execute(select(LabSession).where(LabSession.id == session_id, LabSession.student_id == student.id,
                                            LabSession.college_id == student.college_id)).scalar_one_or_none()
    if s is None or s.mode == "preview":
        raise LabsError(404, "SESSION_NOT_FOUND", "This lab session does not exist or has ended.")
    return s


def extend(db: Session, s: LabSession) -> None:
    if s.mode != "practice" or s.status != "running" or (s.extended_min or 0) > 0:
        raise LabsError(409, "CONFLICT", "This lab cannot be extended.")
    s.extended_min = EXTEND_MIN
    s.expires_at = s.expires_at + datetime.timedelta(minutes=EXTEND_MIN)


def reset(db: Session, s: LabSession) -> None:
    from services.outbox import emit
    if s.mode != "practice" or s.status != "running":
        raise LabsError(409, "CONFLICT", "Reset is only for a running practice lab.")
    emit(db, "labs.reset", {"session_id": s.id}, college_id=s.college_id, entity_type="lab_session", entity_id=s.id)


def notify_when_ready(db: Session, s: LabSession) -> None:
    from services.outbox import emit
    emit(db, "labs.notify_ready", {"session_id": s.id}, college_id=s.college_id, entity_type="lab_session", entity_id=s.id)


# ------------------------------------------------------------------ outbox handlers (idempotent)

def _register_handlers() -> None:
    from services.outbox import handler

    @handler("labs.start")
    def _start(db: Session, ev) -> None:
        """Bring the machine up. A session that is no longer starting is left alone."""
        s = db.get(LabSession, (ev.payload or {}).get("session_id"))
        if s is None or s.status != "starting":
            return
        kind = (ev.payload or {}).get("kind") or "linux"
        user = shell_user(db, s.student_id) if s.student_id else "student"
        key, setup, nodes = (home_key(s.student_id, kind) if s.student_id else f"fresh:{s.id}"), None, 1
        if s.mode == "assessment":                         # a clean home plus the trainer's setup script
            att = db.get(LabAssessmentAttempt, s.attempt_id) if s.attempt_id else None
            a = db.get(LabAssessment, att.assessment_id) if att else None
            key, setup = f"fresh:{s.id}", (a.setup_script if a else None)
        elif s.mode == "preview":                          # the trainer's test run: what a student would get
            a = db.get(LabAssessment, (ev.payload or {}).get("assessment_id"))
            key, setup = f"fresh:{s.id}", (a.setup_script if a else None)
        elif kind == "docker_k8s" and has_multi_node(db, s.student_id):
            nodes = MULTI_NODE["nodes"]
        try:
            agent = get_lab_agent()
            agent.start(s.id, kind, key, setup, user=user, nodes=nodes)
            if not agent.terminals(s.id):
                agent.open_terminal(s.id, "Terminal 1", user)
        except Exception:
            if ev.attempts + 1 >= settings.OUTBOX_MAX_ATTEMPTS:
                s.status, s.stop_reason, s.stopped_at = "failed", "spawn_error", now()
                return
            raise
        s.status, s.last_active_at = "running", now()

    @handler("labs.stop")
    def _stop(db: Session, ev) -> None:
        get_lab_agent().stop((ev.payload or {}).get("session_id"))

    @handler("labs.reset")
    def _reset(db: Session, ev) -> None:
        s = db.get(LabSession, (ev.payload or {}).get("session_id"))
        if s is not None and s.status == "running":
            get_lab_agent().reset(s.id)

    @handler("labs.notify_ready")
    def _notify_ready(db: Session, ev) -> None:
        """Waits (retries) while the lab is starting; notifies once it runs; drops it if the lab ended."""
        from services.notifications import notify_user
        s = db.get(LabSession, (ev.payload or {}).get("session_id"))
        if s is None or s.status not in LIVE_STATUSES:
            return
        if s.status == "starting":
            raise RuntimeError("lab still starting")        # retried with backoff
        user_id = db.execute(select(Student.user_id).where(Student.id == s.student_id)).scalar()
        if user_id:
            notify_user(db, user_id, "Your lab is ready", "Open it from Virtual Labs.", title_ta="உங்கள் லேப் தயார்",
                        body_ta="Virtual Labs-இல் திறக்கவும்.", kind="lab", link=f"/student/labs/sessions/{s.id}",
                        college_id=s.college_id)


_register_handlers()


# ------------------------------------------------------------------ terminals (M3)

TICKET_TTL_SEC = 60


def _ticket_key() -> str:
    # its own key: a ticket can never pass as an access token, nor the other way round
    return settings.JWT_SECRET_KEY + ":lab-terminal"


def terminal_ticket(s: LabSession, terminal_id: str) -> str:
    from jose import jwt
    exp = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=TICKET_TTL_SEC)
    return jwt.encode({"typ": "lab_terminal", "sid": s.id, "tid": terminal_id, "stu": s.student_id, "exp": exp},
                      _ticket_key(), algorithm=settings.ALGORITHM)


def read_ticket(ticket: str) -> Optional[dict]:
    from jose import JWTError, jwt
    try:
        claims = jwt.decode(ticket or "", _ticket_key(), algorithms=[settings.ALGORITHM])
    except JWTError:
        return None
    return claims if claims.get("typ") == "lab_terminal" else None


def open_terminal(db: Session, s: LabSession, name: Optional[str], terminal_id: Optional[str], ws_url: str) -> dict:
    """A TerminalGrant: a new terminal, or a fresh grant for one the machine already has (reload, reconnect)."""
    if s.status != "running":
        raise LabsError(404, "SESSION_NOT_FOUND", "This lab session does not exist or has ended.")
    agent = get_lab_agent()
    if terminal_id:
        if terminal_id not in {t["terminalId"] for t in agent.terminals(s.id)}:
            raise LabsError(404, "NOT_FOUND", "No such terminal.")
    else:
        terminal_id = agent.open_terminal(s.id, (name or "").strip()[:40], shell_user(db, s.student_id))
    s.last_active_at = now()
    return {"terminalId": terminal_id, "adapter": "agent", "wsUrl": ws_url, "ticket": terminal_ticket(s, terminal_id),
            "expiresIn": TICKET_TTL_SEC}


# ------------------------------------------------------------------ files (M4)

MAX_EDIT_BYTES = 1024 * 1024
MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_BATCH_BYTES = 100 * 1024 * 1024
MAX_BATCH_FILES = 2000
MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024
HOME_LIMIT_BYTES = 2048 * 1024 * 1024
LINK_TTL_SEC = 60
ON_CLASH = ("replace", "keep_both", "skip")


def _no_session() -> LabsError:
    return LabsError(404, "SESSION_NOT_FOUND", "This lab session does not exist or has ended.")


def _not_found(what: str) -> LabsError:
    return LabsError(404, "NOT_FOUND", f"{what} was not found.")


def _transfer_off() -> LabsError:
    return LabsError(403, "TRANSFER_DISABLED_IN_ASSESSMENT", "File transfer is off during assessments.")


def _agent_for(s: LabSession, transfer: bool = False):
    """The agent of a running session. `transfer` (upload, download, links, changes) is refused in assessments."""
    if s.status != "running":
        raise _no_session()
    if transfer and s.mode == "assessment":
        raise _transfer_off()
    try:
        agent = get_lab_agent()
    except LabsUnavailable:
        raise LabsError(503, "LABS_UNAVAILABLE", "Labs are not available right now.", retryAfterSec=600)
    if not agent.has(s.id):
        raise _no_session()                       # the machine is gone (host lost)
    return agent


def _call(fn, what: str):
    """Run one agent file call: a path outside the home folder or a missing one is 404 NOT_FOUND."""
    try:
        return fn()
    except KeyError:
        raise _no_session()
    except (ValueError, FileNotFoundError, NotADirectoryError, IsADirectoryError):
        raise _not_found(what)


def _rel(path: Optional[str]) -> str:
    """Home-relative path as the agent takes it; '..' that leaves the home folder fails in the agent."""
    return (path or "").strip().lstrip("/")


def _join(folder: str, name: str) -> str:
    folder = _rel(folder).rstrip("/")
    return f"{folder}/{name}" if folder else name


def safe_name(name: str) -> str:
    """One path segment as given by the browser: separators and control characters become '_'."""
    out = "".join("_" if (c == "\\" or ord(c) < 32) else c for c in name)
    return "_" if out == ".." else out


def tree(s: LabSession, path: str) -> dict:
    agent = _agent_for(s)
    if not _call(lambda: agent.is_dir(s.id, path), "The folder"):
        raise _not_found("The folder")
    entries = _call(lambda: agent.tree(s.id, path), "The folder")
    return {"entries": [{"name": e["name"], "type": e["type"], "sizeBytes": int(e["size_bytes"]),
                         **({"mtime": e["mtime"]} if e.get("mtime") else {})} for e in entries]}


def read_text(s: LabSession, path: str) -> bytes:
    agent = _agent_for(s)
    data = _call(lambda: agent.read_bytes(s.id, path), "The file")
    if len(data) > MAX_EDIT_BYTES:
        raise LabsError(413, "FILE_TOO_LARGE", "This file is over 1 MB. Download it instead.")
    return data


def _room(agent, s: LabSession, add: int) -> None:
    if agent.home_bytes(s.id) + add > HOME_LIMIT_BYTES:
        raise LabsError(507, "HOME_QUOTA_FULL", "Your home folder is full (2 GB).")


def write_text(s: LabSession, path: str, data: bytes) -> None:
    agent = _agent_for(s)
    if len(data) > MAX_EDIT_BYTES:
        raise LabsError(413, "FILE_TOO_LARGE", "Files edited here can be at most 1 MB.")
    _room(agent, s, len(data))
    _call(lambda: agent.write_bytes(s.id, path, data), "The folder")
    s.last_active_at = now()


def upload(s: LabSession, folder: str, name: str, data: bytes) -> None:
    agent = _agent_for(s, transfer=True)
    if len(data) > MAX_UPLOAD_BYTES:
        raise LabsError(413, "FILE_TOO_LARGE", "Files can be at most 10 MB.")
    _room(agent, s, len(data))
    clean = safe_name(name.replace("/", "_")) or "upload"
    path = _join(folder, clean)
    if _call(lambda: agent.exists(s.id, path), "The folder"):
        raise LabsError(409, "CONFLICT", f"{name} already exists.")
    _call(lambda: agent.write_bytes(s.id, path, data), "The folder")
    s.last_active_at = now()


def keep_both_name(agent, s: LabSession, path: str) -> str:
    """'a/b.txt' -> 'a/b (2).txt', counting up past names that exist."""
    slash, dot = path.rfind("/"), path.rfind(".")
    stem, ext = (path[:dot], path[dot:]) if dot > slash + 1 else (path, "")
    i = 2
    while agent.exists(s.id, f"{stem} ({i}){ext}"):
        i += 1
    return f"{stem} ({i}){ext}"


def batch_limits(count: int, total: int) -> None:
    if count > MAX_BATCH_FILES or total > MAX_BATCH_BYTES:
        raise LabsError(413, "FILE_TOO_LARGE", "A folder upload can be at most 100 MB and 2,000 files.")


def upload_batch(s: LabSession, folder: str, parts: List[tuple], on_clash: str) -> dict:
    """`parts` = [(relative name, bytes)]. Bad parts are skipped with a reason; the rest are saved."""
    agent = _agent_for(s, transfer=True)
    batch_limits(len(parts), sum(len(d) for _, d in parts))
    _room(agent, s, sum(len(d) for _, d in parts))
    on_clash = on_clash if on_clash in ON_CLASH else "skip"
    saved, skipped = 0, []
    for name, data in parts:
        rel = _join(folder, "/".join(safe_name(seg) for seg in name.split("/")))
        if len(data) > MAX_UPLOAD_BYTES:
            skipped.append({"path": rel, "reason": "too_large"})
            continue
        try:
            target = rel
            if agent.exists(s.id, rel):
                if on_clash == "skip":
                    skipped.append({"path": rel, "reason": "clash"})
                    continue
                if on_clash == "keep_both":
                    target = keep_both_name(agent, s, rel)
            agent.write_bytes(s.id, target, data)
            saved += 1
        except KeyError:
            raise _no_session()
        except (ValueError, NotADirectoryError, IsADirectoryError):
            skipped.append({"path": name, "reason": "outside_home"})
    if saved:
        s.last_active_at = now()
    return {"saved": saved, "skipped": skipped}


def _zip(files: List[Dict], base: str) -> bytes:
    """Zip of agent `files()` entries, with paths relative to `base` (a home-relative folder)."""
    import io
    import zipfile
    prefix = base.strip("/") + "/" if base.strip("/") else ""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        for f in files:
            z.writestr(f["path"][len(prefix):], f["data"])
    return buf.getvalue()


def _folder_name(path: str) -> str:
    rel = _canonical(path)
    return (rel.rsplit("/", 1)[-1] if rel else "home") + ".zip"


def download(s: LabSession, what: str, path: str = "") -> tuple:
    """(bytes, media type, file name) for one file, one folder (zip) or the whole home folder (zip)."""
    agent = _agent_for(s, transfer=True)
    if what == "file":
        data = _call(lambda: agent.read_bytes(s.id, path), "The file")
        if len(data) > MAX_DOWNLOAD_BYTES:
            raise LabsError(413, "FILE_TOO_LARGE", "Files can be downloaded up to 100 MB.")
        return data, "application/octet-stream", _rel(path).rsplit("/", 1)[-1]
    folder = "" if what == "home" else path
    if not _call(lambda: agent.is_dir(s.id, folder), "The folder"):
        raise _not_found("The folder")
    files = _call(lambda: agent.files(s.id, folder), "The folder")
    return _zip(files, _canonical(folder)), "application/zip", "home.zip" if what == "home" else _folder_name(path)


def _canonical(folder: str) -> str:
    """The folder as the agent names it ('~/a/../b' -> 'b'), so zip entries are relative to it."""
    import posixpath
    p = posixpath.normpath("/" + _rel(folder).lstrip("~").lstrip("/")).lstrip("/")
    return "" if p == "." else p


def _utc_stamp(value: Optional[str]) -> Optional[str]:
    """A client time as the agent writes mtimes (UTC, fixed width), so strings compare in time order."""
    if not value:
        return None
    v = value.strip().replace("Z", "+00:00")
    # Python 3.10 parses only 3 or 6 fraction digits
    v = re.sub(r"\.(\d+)", lambda m: "." + (m.group(1) + "000000")[:6], v, count=1)
    try:
        t = datetime.datetime.fromisoformat(v)
    except ValueError:
        return None
    if t.tzinfo is None:
        t = t.astimezone()
    return t.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def changes(s: LabSession, since: Optional[str]) -> dict:
    """Files changed after `since` (all files without it), for the browser's folder link."""
    import hashlib
    agent = _agent_for(s, transfer=True)
    after = _utc_stamp(since)
    out = []
    for f in _call(lambda: agent.files(s.id, ""), "The folder"):
        if f["path"].endswith("/") or (after and f["mtime"] <= after):
            continue
        out.append({"path": f["path"], "sizeBytes": len(f["data"]), "mtime": f["mtime"],
                    "sha256": hashlib.sha256(f["data"]).hexdigest()})
    return {"files": out}


def saved_home(student: Student, kind: str) -> tuple:
    """Zip of a saved practice home (no lab needs to be running)."""
    try:
        agent = get_lab_agent()
    except LabsUnavailable:
        raise LabsError(503, "LABS_UNAVAILABLE", "Labs are not available right now.", retryAfterSec=600)
    return _zip(agent.saved_home_files(home_key(student.id, kind), kind), ""), "application/zip", "home.zip"


# Signed download links: a browser link cannot carry the bearer token. The link names what to send and
# whose it is; redeeming it checks the session again, so a stopped lab or an assessment gets nothing.

def _link_key() -> str:
    return settings.JWT_SECRET_KEY + ":lab-download"


def download_link(student: Student, what: str, path: str = "", s: Optional[LabSession] = None,
                  kind: Optional[str] = None) -> tuple:
    """(token, expiresAt). Checks now what the redeemed link will check again."""
    from jose import jwt
    if s is not None:
        agent = _agent_for(s, transfer=True)
        if what == "file":
            if _call(lambda: agent.is_dir(s.id, path), "The file") or not _call(lambda: agent.exists(s.id, path), "The file"):
                raise _not_found("The file")
        elif what == "folder" and not _call(lambda: agent.is_dir(s.id, path), "The folder"):
            raise _not_found("The folder")
    exp = datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=LINK_TTL_SEC)
    claims = {"typ": "lab_download", "stu": student.id, "what": what, "path": path or "", "exp": exp}
    claims.update({"sid": s.id} if s is not None else {"kind": kind})
    token = jwt.encode(claims, _link_key(), algorithm=settings.ALGORITHM)
    return token, iso(exp)


def redeem_link(db: Session, token: str) -> tuple:
    from jose import JWTError, jwt
    try:
        c = jwt.decode(token or "", _link_key(), algorithms=[settings.ALGORITHM])
    except JWTError:
        c = {}
    if c.get("typ") != "lab_download":
        raise LabsError(404, "NOT_FOUND", "This download link has expired. Start the download again.")
    student = db.get(Student, c.get("stu"))
    if student is None:
        raise LabsError(404, "NOT_FOUND", "This download link has expired. Start the download again.")
    if c.get("sid"):
        return download(own_session(db, student, c["sid"]), c.get("what"), c.get("path") or "")
    if c.get("kind") in KINDS:
        return saved_home(student, c["kind"])
    raise LabsError(404, "NOT_FOUND", "This download link has expired. Start the download again.")



# ------------------------------------------------------------------ assessments: start, self-check, submit (M6)
# Plan v1.6 §6.4, §6.5 and rules 1-4. The deadline is the server's: min(start + time limit, closes_at). At the
# deadline the attempt is submitted automatically (on the next read, the dispatcher tick in development, Celery
# beat in production). A lost machine interrupts the attempt instead: nothing is graded, the trainer is told.
# Checks run on the lab-agent; students see the trainer's fail message, never the check.

HARD_STOP_AFTER_MIN = 5
CHECK_ERROR_MESSAGE = "This check could not run. Your trainer has been told."


def own_assessment(db: Session, student: Student, assessment_id: str) -> LabAssessment:
    for a in assessments_for(db, student):
        if a.id == assessment_id:
            return a
    raise LabsError(404, "NOT_FOUND", "This assessment was not found.")


def _session_of(db: Session, att: LabAssessmentAttempt) -> Optional[LabSession]:
    return db.get(LabSession, att.session_id) if att.session_id else None


def _trainer_user(db: Session, trainer_id: str) -> Optional[str]:
    return db.execute(select(Trainer.user_id).where(Trainer.id == trainer_id)).scalar()


def _audit(db: Session, action: str, att: LabAssessmentAttempt, **detail) -> None:
    from services.audit import record_audit
    record_audit(db, None, action, entity_type="lab_assessment_attempt", entity_id=att.id, college_id=att.college_id,
                 detail={"assessment_id": att.assessment_id, "student_id": att.student_id, **detail})


def start_assessment(db: Session, student: Student, assessment_id: str, stop_active: bool, key: str) -> LabSession:
    """POST /assessments/{id}/start. A fresh lab; Continue returns the running one; never blocked by the quota."""
    from services.outbox import emit
    known = db.execute(select(LabSession).where(LabSession.student_id == student.id, LabSession.idempotency_key == key)).scalars().first()
    if known:
        return known
    a = own_assessment(db, student, assessment_id)
    att = _latest_attempt(db, a.id, student.id)
    if att is not None:
        if att.state == "in_progress":
            settle_attempt(db, att)
        if att.resolution == "retry":
            pass                                             # the trainer's retry: a fresh attempt below
        elif att.state in ("submitted", "graded"):
            raise LabsError(409, "ALREADY_SUBMITTED", "You have already submitted this assessment.")
        elif att.state == "interrupted":
            raise LabsError(409, "ATTEMPT_INTERRUPTED", "Your trainer will give you a retry or grade your last check.")
        live = _session_of(db, att)
        if att.state == "in_progress" and live is not None and live.status in LIVE_STATUSES:
            return live                                      # Continue
    t = now()
    retry = att is not None and att.resolution == "retry"
    if t < a.opens_at:
        raise LabsError(409, "ASSESSMENT_NOT_OPEN", "This assessment is not open yet.")
    if (t >= a.closes_at or a.status == "closed") and not retry:      # a retry may pass closes_at (rule 3)
        raise LabsError(409, "ASSESSMENT_CLOSED", "This assessment has closed.")
    if labs_status():
        raise LabsError(503, "LABS_UNAVAILABLE", "Labs are down for maintenance. Everything else in the portal works.", retryAfterSec=600)
    try:
        agent = get_lab_agent()
    except LabsUnavailable:
        raise LabsError(503, "LABS_UNAVAILABLE", "Labs are not available right now.", retryAfterSec=600)
    labs = lab_items(db, student.college_id)
    lab = labs.get(a.kind)
    if lab is None:
        raise LabsError(503, "LABS_UNAVAILABLE", "This lab is not set up for your college yet. Tell your trainer.", retryAfterSec=600)
    check_host_capacity(db, a.kind, student.id)
    for p in _live(db, student.id, [x.id for x in labs.values()]):
        if p.mode == "assessment":
            raise LabsError(409, "CONFLICT", "Finish your other assessment first.")
        if not stop_active:
            raise LabsError(409, "PRACTICE_RUNNING", "Your practice lab will stop. Your home folder is saved.", activeSessionId=p.id)
        stop(db, p, "user")

    deadline = t + datetime.timedelta(minutes=a.time_limit_min)
    if not retry:
        deadline = min(deadline, a.closes_at)                # late starters get the real time left (rule 2)
    att = LabAssessmentAttempt(id=f"lat_{uuid.uuid4().hex[:16]}", college_id=student.college_id, assessment_id=a.id,
                               student_id=student.id, started_at=t, deadline_at=deadline, self_checks_used=0, state="in_progress")
    s = LabSession(id=f"ls_{uuid.uuid4().hex[:16]}", college_id=student.college_id, lab_id=lab.id, student_id=student.id,
                   status="starting", provider=agent.name, started_at=t, last_active_at=t,
                   expires_at=deadline + datetime.timedelta(minutes=HARD_STOP_AFTER_MIN),
                   mode="assessment", attempt_id=att.id, idempotency_key=key)
    att.session_id = s.id
    db.add(att)
    db.add(s)
    db.flush()
    _audit(db, "lab_assessment.start", att, deadline_at=deadline.isoformat())
    emit(db, "labs.start", {"session_id": s.id, "kind": a.kind}, college_id=s.college_id, entity_type="lab_session", entity_id=s.id)
    return s


def _tasks(db: Session, a: LabAssessment) -> List[LabAssessmentTask]:
    return db.execute(select(LabAssessmentTask).where(LabAssessmentTask.assessment_id == a.id)
                      .order_by(LabAssessmentTask.ordinal)).scalars().all()


def _evaluate(db: Session, a: LabAssessment, s: LabSession) -> List[dict]:
    """TaskResult rows for the student. Raises KeyError when the machine is gone."""
    tasks = _tasks(db, a)
    raw = {r["task_id"]: r for r in get_lab_agent().run_checks(s.id, [
        {"id": t.id, "check_type": t.check_type, "check_params": t.check_params or {}, "check_script": t.check_script}
        for t in tasks])}
    out = []
    for t in tasks:
        r = raw.get(t.id) or {"status": "error"}
        if r["status"] == "pass":
            out.append({"taskId": t.id, "status": "pass", "points": t.points})
        elif r["status"] == "fail":
            out.append({"taskId": t.id, "status": "fail", "points": 0, "message": t.fail_message or "Not done yet."})
        else:
            out.append({"taskId": t.id, "status": "error", "points": 0, "message": CHECK_ERROR_MESSAGE, "_detail": r.get("message")})
    return out


def _store_results(db: Session, results: List[dict], college_id: str, *, self_check_id=None, submission_id=None) -> None:
    for r in results:
        db.add(LabTaskResult(id=f"ltr_{uuid.uuid4().hex[:16]}", college_id=college_id, self_check_id=self_check_id,
                             submission_id=submission_id, task_id=r["taskId"], status=r["status"],
                             message=r.get("message"), points=r["points"]))
    db.flush()


def _public(results: List[dict]) -> List[dict]:
    return [{k: v for k, v in r.items() if not k.startswith("_")} for r in results]


def _live_attempt(db: Session, student: Student, a: LabAssessment) -> LabAssessmentAttempt:
    """The attempt a self-check or submit acts on, after the clock and the machine are applied."""
    att = _latest_attempt(db, a.id, student.id)
    if att is None:
        raise LabsError(409, "CONFLICT", "Start the assessment first.")
    if att.state == "in_progress":
        settle_attempt(db, att)
    if att.state == "interrupted":
        raise LabsError(409, "ATTEMPT_INTERRUPTED", "Your lab stopped because of a server problem. This won't count against you.")
    if att.state in ("submitted", "graded"):
        raise LabsError(409, "ALREADY_SUBMITTED", "You have already submitted this assessment.")
    s = _session_of(db, att)
    if s is None or s.status != "running":
        raise LabsError(409, "CONFLICT", "Your lab is still starting. Try again in a moment.")
    return att


def self_check(db: Session, student: Student, assessment_id: str) -> dict:
    a = own_assessment(db, student, assessment_id)
    att = _live_attempt(db, student, a)
    if att.self_checks_used >= a.self_checks_allowed:
        raise LabsError(429, "SELF_CHECKS_EXHAUSTED", "You have used all your checks.")
    s = _session_of(db, att)
    try:
        results = _evaluate(db, a, s)
    except KeyError:
        interrupt(db, att, "host_lost")
        raise LabsError(409, "ATTEMPT_INTERRUPTED", "Your lab stopped because of a server problem. This won't count against you.")
    check = LabSelfCheck(id=f"lsc_{uuid.uuid4().hex[:16]}", college_id=att.college_id, attempt_id=att.id, checked_at=now())
    db.add(check)
    db.flush()
    _store_results(db, results, att.college_id, self_check_id=check.id)
    att.self_checks_used += 1
    s.last_active_at = now()
    return {"tasks": _public(results), "selfChecksUsed": att.self_checks_used}


def _submit(db: Session, att: LabAssessmentAttempt, auto: bool) -> Optional[LabSubmission]:
    """Grade from the machine and stop it. A machine that is gone interrupts the attempt instead (None)."""
    a = db.get(LabAssessment, att.assessment_id)
    s = _session_of(db, att)
    try:
        if s is None or s.status != "running":
            raise KeyError("no machine")
        results = _evaluate(db, a, s)
    except KeyError:
        interrupt(db, att, "host_lost")
        return None
    t = now()
    at = min(t, att.deadline_at) if auto and att.deadline_at else t
    sub = LabSubmission(id=f"lsub_{uuid.uuid4().hex[:16]}", college_id=att.college_id, attempt_id=att.id, submitted_at=at,
                        auto=auto, score=sum(r["points"] for r in results), total_points=sum(x.points for x in _tasks(db, a)))
    sub.files_key = _keep_files(s, sub)
    db.add(sub)
    db.flush()
    _store_results(db, results, att.college_id, submission_id=sub.id)
    att.state = "graded"                 # checks grade it at once; the trainer may still override (L41)
    stop(db, s, "time_up" if auto else "submitted", at)
    record_event(db, s, "submitted", result=submission_view(db, a, att, sub), auto=auto)
    _audit(db, "lab_assessment.auto_submit" if auto else "lab_assessment.submit", att, submission_id=sub.id,
           score=sub.score, total_points=sub.total_points,
           check_errors=[r["_detail"] for r in results if r.get("_detail")])
    return sub


def _keep_files(s: LabSession, sub: LabSubmission) -> Optional[str]:
    """A zip of the lab's home folder at submit, for the trainer (L41). A failure never blocks the submit."""
    import logging
    from services.storage import get_storage
    try:
        data = _zip(get_lab_agent().files(s.id, ""), "")
        key = f"labs/submissions/{s.college_id}/{sub.id}.zip"
        get_storage().put(key, data, "application/zip")
        return key
    except Exception:  # noqa: BLE001
        logging.getLogger(__name__).exception("could not keep the files of submission %s", sub.id)
        return None


def submit(db: Session, student: Student, assessment_id: str) -> dict:
    a = own_assessment(db, student, assessment_id)
    att = _live_attempt(db, student, a)
    sub = _submit(db, att, auto=False)
    if sub is None:
        raise LabsError(409, "ATTEMPT_INTERRUPTED", "Your lab stopped because of a server problem. This won't count against you.")
    return submission_view(db, a, att, sub)


def interrupt(db: Session, att: LabAssessmentAttempt, reason: str) -> None:
    """Rule 3, lost lab: the clock stops, nothing is graded, the trainer is told."""
    from services.notifications import notify_user
    if att.state != "in_progress":
        return
    att.state, att.interrupted_at = "interrupted", now()
    s = _session_of(db, att)
    lost = reason in ("host_lost", "spawn_error")
    if s is not None:
        stop(db, s, "host_lost")
        if lost:
            record_event(db, s, "attempt_interrupted", reason="host_lost")
    a = db.get(LabAssessment, att.assessment_id)
    _audit(db, "lab_assessment.interrupt", att, reason=reason)
    if reason == "trainer":
        return                               # the trainer who stopped it knows; the board shows it to resolve
    trainer_user = _trainer_user(db, a.created_by) if a else None
    name = db.execute(select(User.name).join(Student, Student.user_id == User.id).where(Student.id == att.student_id)).scalar()
    why = "the lab stopped because of a server problem" if lost else "the lab stopped before it was submitted"
    if trainer_user:
        notify_user(db, trainer_user, f"{name or 'A student'}'s lab assessment was interrupted",
                    f"{a.title}: {why}. Give a retry or grade the last check.",
                    kind="lab", link=f"/trainer/labs?assessment={a.id}", college_id=att.college_id)


def settle_attempt(db: Session, att: LabAssessmentAttempt) -> None:
    """Apply the attempt's clock and machine: a lost machine interrupts it, the deadline submits it."""
    if att.state != "in_progress":
        return
    s = _session_of(db, att)
    if s is not None and s.status == "failed":
        interrupt(db, att, "spawn_error")
        return
    if s is not None and s.status not in LIVE_STATUSES:
        interrupt(db, att, s.stop_reason or "stopped")        # stopped without a submit (e.g. a trainer stop)
        return
    if _machine_lost(s) if s is not None else False:
        interrupt(db, att, "host_lost")
        return
    if att.deadline_at and now() >= att.deadline_at and s is not None and s.status == "running":
        _submit(db, att, auto=True)


def auto_submit_due(db: Session) -> int:
    """The scheduled sweep: every attempt past its deadline is submitted (or interrupted). Returns the count."""
    due = db.execute(select(LabAssessmentAttempt).where(LabAssessmentAttempt.state == "in_progress",
                                                        LabAssessmentAttempt.deadline_at <= now())).scalars().all()
    for att in due:
        settle_attempt(db, att)
    return len(due)


def settle_live(db: Session) -> int:
    """Apply every live v1.5 lab's clock (idle stop, max age, lost machine) without waiting for a read.
    v1.5 sessions carry an Idempotency-Key; the older labs keep their own culler. Returns how many stopped."""
    stopped = 0
    for s in db.execute(select(LabSession).where(LabSession.status.in_(LIVE_STATUSES),
                                                 LabSession.idempotency_key.isnot(None))).scalars().all():
        settle(db, s)
        stopped += s.status not in LIVE_STATUSES
    return stopped


def submission_view(db: Session, a: LabAssessment, att: LabAssessmentAttempt, sub: LabSubmission) -> dict:
    out = {
        "submissionId": sub.id, "submittedAt": iso(sub.submitted_at), "auto": bool(sub.auto), "score": sub.score,
        "totalPoints": sub.total_points, "tasks": _results(db, LabTaskResult.submission_id, sub.id),
        "timeLimitMin": a.time_limit_min,
    }
    if att.started_at:
        out["minutesUsed"] = max(1, min(a.time_limit_min, int((sub.submitted_at - att.started_at).total_seconds() // 60)))
    if sub.feedback:
        out["trainerFeedback"] = sub.feedback
        out["feedbackBy"] = _set_by(db, a.created_by)
    if sub.overridden_by:
        out["overriddenBy"] = sub.overridden_by
    return out


def my_result(db: Session, student: Student, assessment_id: str) -> dict:
    a = own_assessment(db, student, assessment_id)
    att = _latest_attempt(db, a.id, student.id)
    if att is not None and att.state == "in_progress":
        settle_attempt(db, att)
    sub = db.execute(select(LabSubmission).where(LabSubmission.attempt_id == att.id)).scalar_one_or_none() if att else None
    if sub is None:
        raise LabsError(404, "NOT_FOUND", "A result was not found.")
    return submission_view(db, a, att, sub)


def _register_tick() -> None:
    from services.outbox import on_tick

    def _sweep(session_factory) -> None:
        with session_factory() as db:
            if auto_submit_due(db) + settle_live(db):
                db.commit()

    on_tick("labs.auto_submit", _sweep)


_register_tick()



# ------------------------------------------------------------------ Docker & K8s tabs (M5)

def cluster(s: LabSession, namespace: Optional[str]) -> dict:
    agent = _agent_for(s)
    view = _call(lambda: agent.cluster(s.id, namespace or None), "The cluster")
    if view is None:
        raise LabsError(409, "CONFLICT", "This lab has no Kubernetes cluster.")
    return view


def validate_yaml(s: LabSession, text: str) -> dict:
    agent = _agent_for(s)
    if len(text.encode()) > MAX_EDIT_BYTES:
        raise LabsError(413, "FILE_TOO_LARGE", "YAML checked here can be at most 1 MB.")
    return _call(lambda: agent.validate_yaml(s.id, text), "The lab")


def logs(s: LabSession, pod: str, tail: int) -> dict:
    agent = _agent_for(s)
    lines = _call(lambda: agent.pod_logs(s.id, pod, max(1, min(tail, 5000))), "The pod")
    if lines is None:
        raise _not_found("The pod")
    return {"lines": lines}



# ------------------------------------------------------------------ readiness input (L34)

def lab_readiness_input(db: Session, student: Student) -> dict:
    from services.readiness import lab_assessment_pcts
    pcts = lab_assessment_pcts(db, student)
    return {"studentId": student.id, "gradedCount": len(pcts),
            "avgPct": round(sum(pcts) / len(pcts), 1) if pcts else None, "includedInReadiness": True}



# ------------------------------------------------------------------ trainer: results, feedback, retry, resolve (L41)
# Plan v1.6 §13.5: a score change, retry or resolution takes effect only when the trainer saves it, with an audit
# entry and a notification to the student. Trainers act only on students of their own batches (others: 404).

def _trainer_scope(db: Session, trainer: Trainer, a: LabAssessment) -> List[str]:
    """The batches of this assessment that the trainer teaches; 404 when there are none."""
    from core.tenant import get_trainer_batch_ids
    mine = set(get_trainer_batch_ids(trainer, db))
    batches = db.execute(select(LabAssessmentBatch.batch_id).where(LabAssessmentBatch.assessment_id == a.id)).scalars().all()
    shared = [b for b in batches if b in mine]
    if not shared and a.created_by != trainer.id:
        raise LabsError(404, "NOT_FOUND", "This assessment was not found.")
    return shared or batches


def trainer_assessment(db: Session, trainer: Trainer, assessment_id: str) -> Tuple[LabAssessment, List[str]]:
    a = db.execute(select(LabAssessment).where(LabAssessment.id == assessment_id,
                                               LabAssessment.college_id == trainer.college_id)).scalar_one_or_none()
    if a is None:
        raise LabsError(404, "NOT_FOUND", "This assessment was not found.")
    return a, _trainer_scope(db, trainer, a)


def _students_in(db: Session, college_id: str, batch_ids: List[str]) -> List[Student]:
    return db.execute(select(Student).where(Student.college_id == college_id, Student.batch_id.in_(batch_ids or ["_"]))
                      .order_by(Student.id)).scalars().all()


def _student_name(db: Session, st: Student) -> str:
    return db.execute(select(User.name).where(User.id == st.user_id)).scalar() or st.id


def results(db: Session, trainer: Trainer, assessment_id: str) -> dict:
    a, batches = trainer_assessment(db, trainer, assessment_id)
    rows, passes, graded = [], {}, 0
    tasks = _tasks(db, a)
    for st in _students_in(db, a.college_id, batches):
        att = _latest_attempt(db, a.id, st.id)
        if att is not None and att.state == "in_progress":
            settle_attempt(db, att)
        view = assessment_for_student(db, a, st)
        row = {"studentId": st.id, "name": _student_name(db, st), "state": view["state"], "tasks": view.get("lastCheck", [])}
        sub = db.execute(select(LabSubmission).where(LabSubmission.attempt_id == att.id)).scalar_one_or_none() if att else None
        if sub is not None:
            row.update({"submissionId": sub.id, "submittedAt": iso(sub.submitted_at), "auto": bool(sub.auto), "score": sub.score,
                        "tasks": _results(db, LabTaskResult.submission_id, sub.id)})
            if sub.feedback:
                row["feedback"] = sub.feedback
            graded += 1
            for r in row["tasks"]:
                passes[r["taskId"]] = passes.get(r["taskId"], 0) + (r["status"] == "pass")
        rows.append(row)
    return {"byStudent": rows,
            "byTask": [{"taskId": t.id, "passRate": round(passes.get(t.id, 0) / graded, 3) if graded else 0.0} for t in tasks]}


def _student_user(db: Session, student_id: str) -> Optional[str]:
    return db.execute(select(Student.user_id).where(Student.id == student_id)).scalar()


def _tell_student(db: Session, att: LabAssessmentAttempt, a: LabAssessment, title: str, body: str, link: str) -> None:
    from services.notifications import notify_user
    uid = _student_user(db, att.student_id)
    if uid:
        notify_user(db, uid, title, body, kind="lab", link=link, college_id=att.college_id)


def _trainer_audit(db: Session, user, action: str, entity_id: str, **detail) -> None:
    from services.audit import record_audit
    record_audit(db, user, action, entity_type="lab_assessment_attempt", entity_id=entity_id, detail=detail)


def update_submission(db: Session, trainer: Trainer, user, submission_id: str, score: Optional[float],
                      feedback: Optional[str], reason: Optional[str]) -> dict:
    sub = db.execute(select(LabSubmission).where(LabSubmission.id == submission_id,
                                                 LabSubmission.college_id == trainer.college_id)).scalar_one_or_none()
    att = db.get(LabAssessmentAttempt, sub.attempt_id) if sub else None
    if att is None:
        raise LabsError(404, "NOT_FOUND", "This submission was not found.")
    a, batches = trainer_assessment(db, trainer, att.assessment_id)
    st = db.get(Student, att.student_id)
    if st is None or st.batch_id not in batches:
        raise LabsError(404, "NOT_FOUND", "This submission was not found.")
    changes = {}
    if score is not None and round(score) != sub.score:
        if score > sub.total_points:
            raise LabsError(409, "CONFLICT", f"The score can be at most {sub.total_points}.")
        if not (reason or "").strip():
            raise LabsError(409, "CONFLICT", "Give a reason for changing the score.")
        changes["score"] = {"from": sub.score, "to": round(score)}
        sub.score, sub.overridden_by, sub.override_reason = round(score), _set_by(db, trainer.id), reason.strip()
    if feedback is not None and feedback != (sub.feedback or ""):
        changes["feedback"] = True
        sub.feedback = feedback.strip() or None
    if changes:
        _trainer_audit(db, user, "lab_assessment.override" if "score" in changes else "lab_assessment.feedback", att.id,
                       submission_id=sub.id, student_id=att.student_id, reason=reason, **({"score": changes["score"]} if "score" in changes else {}))
        title = "Your lab assessment score changed" if "score" in changes else "Feedback on your lab assessment"
        _tell_student(db, att, a, title, f"{a.title}: {sub.score} of {sub.total_points}.", f"/student/labs/assessments/{a.id}/result")
    return submission_view(db, a, att, sub)


def _fresh_retry(db: Session, att: LabAssessmentAttempt, user, by: Trainer, a: LabAssessment, note: Optional[str]) -> None:
    att.resolution, att.retry_granted_by = "retry", by.id
    _trainer_audit(db, user, "lab_assessment.retry", att.id, student_id=att.student_id, note=note)
    _tell_student(db, att, a, "You can take your lab assessment again",
                  f"{a.title}: your trainer gave you a retry with the full {a.time_limit_min} minutes.", f"/student/labs/assessments/{a.id}")


def grant_retry(db: Session, trainer: Trainer, user, assessment_id: str, student_id: str) -> None:
    """For graded, missed or interrupted students: a fresh attempt with the full time (may pass closes_at)."""
    a, batches = trainer_assessment(db, trainer, assessment_id)
    st = db.execute(select(Student).where(Student.id == student_id, Student.college_id == trainer.college_id)).scalar_one_or_none()
    if st is None or st.batch_id not in batches:
        raise LabsError(404, "NOT_FOUND", "This student was not found.")
    att = _latest_attempt(db, a.id, st.id)
    if att is not None and att.state == "in_progress":
        settle_attempt(db, att)
    state = assessment_for_student(db, a, st)["state"]
    if state not in ("graded", "submitted", "missed", "interrupted"):
        raise LabsError(409, "CONFLICT", "A retry is for students who finished, missed or lost their attempt.")
    if att is None:                                  # missed: a placeholder attempt carries the retry
        att = LabAssessmentAttempt(id=f"lat_{uuid.uuid4().hex[:16]}", college_id=st.college_id, assessment_id=a.id,
                                   student_id=st.id, started_at=now(), state="interrupted", self_checks_used=0)
        db.add(att)
        db.flush()
    _fresh_retry(db, att, user, trainer, a, None)


def resolve_attempt(db: Session, trainer: Trainer, user, attempt_id: str, action: str, note: Optional[str]) -> dict:
    """Rule 3: an interrupted attempt gets a retry, or is graded from its last self-check."""
    att = db.execute(select(LabAssessmentAttempt).where(LabAssessmentAttempt.id == attempt_id,
                                                        LabAssessmentAttempt.college_id == trainer.college_id)).scalar_one_or_none()
    if att is None:
        raise LabsError(404, "NOT_FOUND", "This attempt was not found.")
    a, batches = trainer_assessment(db, trainer, att.assessment_id)
    st = db.get(Student, att.student_id)
    if st is None or st.batch_id not in batches:
        raise LabsError(404, "NOT_FOUND", "This attempt was not found.")
    if att.state != "interrupted" or att.resolution:
        raise LabsError(409, "CONFLICT", "Only an interrupted attempt that is not resolved yet can be resolved.")
    if action == "retry":
        _fresh_retry(db, att, user, trainer, a, note)
    else:
        last = db.execute(select(LabSelfCheck).where(LabSelfCheck.attempt_id == att.id)
                          .order_by(LabSelfCheck.checked_at.desc())).scalars().first()
        if last is None:
            raise LabsError(409, "CONFLICT", "There is no self-check to grade from. Give a retry instead.")
        checked = db.execute(select(LabTaskResult).where(LabTaskResult.self_check_id == last.id)).scalars().all()
        sub = LabSubmission(id=f"lsub_{uuid.uuid4().hex[:16]}", college_id=att.college_id, attempt_id=att.id,
                            submitted_at=last.checked_at, auto=False, score=sum(r.points for r in checked),
                            total_points=sum(t.points for t in _tasks(db, a)), overridden_by=_set_by(db, trainer.id),
                            override_reason=(note or "Graded from the last check after the lab was lost.")[:512])
        db.add(sub)
        db.flush()
        _store_results(db, [{"taskId": r.task_id, "status": r.status, "points": r.points, "message": r.message} for r in checked],
                       att.college_id, submission_id=sub.id)
        att.state, att.resolution = "graded", "grade_last_check"
        _trainer_audit(db, user, "lab_assessment.resolve", att.id, resolution=action, student_id=att.student_id, note=note,
                       submission_id=sub.id, score=sub.score)
        _tell_student(db, att, a, "Your lab assessment was graded",
                      f"{a.title}: graded from your last check, {sub.score} of {sub.total_points}.", f"/student/labs/assessments/{a.id}/result")
    out = {"attemptId": att.id, "state": att.state, "resolution": att.resolution}
    if att.deadline_at:
        out["deadlineAt"] = iso(att.deadline_at)
    return out


def remind(db: Session, trainer: Trainer, assessment_id: str, student_ids: List[str]) -> int:
    from services.notifications import notify_user
    a, batches = trainer_assessment(db, trainer, assessment_id)
    sent = 0
    for st in _students_in(db, a.college_id, batches):
        if st.id in student_ids and assessment_for_student(db, a, st)["state"] == "open":
            notify_user(db, st.user_id, "Reminder: your lab assessment is open",
                        f"{a.title} closes {a.closes_at.strftime('%d %b, %I:%M %p')}.", kind="lab",
                        link=f"/student/labs/assessments/{a.id}", college_id=a.college_id)
            sent += 1
    return sent


def submission_files(db: Session, trainer: Trainer, submission_id: str) -> tuple:
    from services.storage import get_storage
    sub = db.execute(select(LabSubmission).where(LabSubmission.id == submission_id,
                                                 LabSubmission.college_id == trainer.college_id)).scalar_one_or_none()
    att = db.get(LabAssessmentAttempt, sub.attempt_id) if sub else None
    if att is None:
        raise LabsError(404, "NOT_FOUND", "This submission was not found.")
    _a, batches = trainer_assessment(db, trainer, att.assessment_id)
    st = db.get(Student, att.student_id)
    if st is None or st.batch_id not in batches:
        raise LabsError(404, "NOT_FOUND", "This submission was not found.")
    if not sub.files_key or not get_storage().exists(sub.files_key):
        raise LabsError(404, "NOT_FOUND", "No files were kept with this submission.")
    return get_storage().get(sub.files_key), "application/zip", f"{st.id}-{sub.id}.zip"
