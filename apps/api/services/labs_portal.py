"""Labs v1.5 contract views (apps/web/contracts/labs.openapi.yaml, mounted at /api/v1/labs).

Builds the contract's JSON shapes from the portal's tables for the Linux Sandbox and Docker & Kubernetes
labs. Lab text is English only (CLAUDE.md rule 9 exception). Everything is scoped to one student, whose
row the caller resolved from the verified token.

Times: the tables hold naive local times (datetime.now()); the contract wants ISO times with an offset,
so `iso()` attaches the server's zone.
"""
import datetime
from typing import Dict, List, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import (
    LabAssessment, LabAssessmentAttempt, LabAssessmentBatch, LabAssessmentTask, LabSelfCheck, LabSession,
    LabSubmission, LabTaskResult, Student, Trainer, User, VirtualLabItem,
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


def lab_usage(db: Session, student: Student) -> dict:
    """fix: the weekly practice limit is the only limit; `month` is a display total. Assessments never count
    against `weekly`."""
    t = now()
    lab_ids = [lab.id for lab in lab_items(db, student.college_id).values()]
    start = week_start(t)
    month_start = t.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return {
        "weekly": {"usedMin": _minutes(db, student.id, lab_ids, ["practice"], start, t),
                   "limitMin": settings.LAB_WEEKLY_PRACTICE_MIN, "resetsAt": iso(start + datetime.timedelta(days=7))},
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


# ------------------------------------------------------------------ sessions

_STATE = {"starting": "spawning", "running": "running", "stopped": "stopped", "expired": "stopped"}
_END = {"user": "user_stop", "expired": "max_age", "idle": "idle", "trainer": "trainer_stop"}


def session_view(db: Session, s: LabSession, labs: Dict[str, VirtualLabItem]) -> dict:
    """A LabSession in the contract's shape. Terminals, resources and the events ticket come with M2 and M3."""
    kind = _kind_of(labs, s.lab_id) or "linux"
    assessment = s.mode == "assessment"
    view = {
        "sessionId": s.id, "kind": kind, "mode": s.mode, "state": _STATE.get(s.status, "stopped"),
        "idleStopAfterMin": None if assessment else IDLE_STOP_MIN, "canExtend": not assessment and s.status == "running",
        "terminals": [], "serverNow": iso(now()), "startedAt": iso(s.started_at), "expiresAt": iso(s.expires_at),
    }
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
    rows = db.execute(select(LabTaskResult).where(column == ref_id)).scalars().all()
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

    if att and att.state in ("submitted", "graded"):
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


def assessments_for(db: Session, student: Student) -> List[LabAssessment]:
    """Published assessments set for the student's batch (drafts are the trainer's only)."""
    if not student.batch_id:
        return []
    return db.execute(select(LabAssessment).join(LabAssessmentBatch, LabAssessmentBatch.assessment_id == LabAssessment.id)
                      .where(LabAssessment.college_id == student.college_id, LabAssessmentBatch.batch_id == student.batch_id,
                             LabAssessment.status != "draft")
                      .order_by(LabAssessment.opens_at)).scalars().all()
