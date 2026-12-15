"""Project tracks: multi-milestone real-world projects (docs/labs/REAL_WORLD_LABS_SPEC.md v1.6, F4 and D5).

Phase P0 serves the catalogue, a track's page and enrolment. Milestone checks, hints and lab start come in P2.

Rules (spec section 0.1):
- R1: every query filters by the student's college; another college's track is 404 NOT_FOUND.
- R2: enrolments store students.id.
- R3: enrolment never calls the forge. It writes the enrolment as `provisioning` and emits `forge.fork_template`;
  the handler forks the starter repo and sets `repo_url` and `active` (idempotent).
- D5: a track unlocks when the student's semester is high enough, their track (programme) is in the audience,
  and the required tracks or milestones are complete. Trainer overrides come with batch settings (phase P3).
Lab text is English only (D8): no Tamil variants in these payloads or errors.
"""
import uuid
from typing import List, Optional

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from models.schema import (
    LabMilestoneProgress, LabMilestoneTask, LabTrack, LabTrackEnrolment, LabTrackMilestone, Student,
)
from services import outbox
from services.labs_portal import LabsError, iso, now, shell_user


def _track(db: Session, college_id: str, slug: str) -> LabTrack:
    t = db.execute(select(LabTrack).where(LabTrack.college_id == college_id, LabTrack.slug == slug,
                                          LabTrack.status == "published")).scalar_one_or_none()
    if t is None:
        raise LabsError(404, "NOT_FOUND", "The track was not found.")
    return t


def _milestones(db: Session, track_id: str) -> List[LabTrackMilestone]:
    return list(db.execute(select(LabTrackMilestone).where(LabTrackMilestone.track_id == track_id)
                           .order_by(LabTrackMilestone.ordinal)).scalars())


def _enrolment(db: Session, student: Student, track_id: str) -> Optional[LabTrackEnrolment]:
    return db.execute(select(LabTrackEnrolment).where(LabTrackEnrolment.college_id == student.college_id,
                                                      LabTrackEnrolment.track_id == track_id,
                                                      LabTrackEnrolment.student_id == student.id)).scalar_one_or_none()


def _completed_ordinals(db: Session, enrolment_id: str) -> List[int]:
    return list(db.execute(select(LabTrackMilestone.ordinal)
                           .join(LabMilestoneProgress, LabMilestoneProgress.milestone_id == LabTrackMilestone.id)
                           .where(LabMilestoneProgress.enrolment_id == enrolment_id,
                                  LabMilestoneProgress.state == "completed")).scalars())


def lock_reason(db: Session, student: Student, t: LabTrack) -> Optional[str]:
    """Why the student cannot start this track yet, or None. The same rule serves the catalogue and enrolment."""
    if (student.semester or 0) < (t.min_semester or 0):
        return f"Unlocks in semester {t.min_semester}."
    if t.audience and student.track not in t.audience:
        return "Not part of your track."
    for req in t.requires or []:
        other = db.execute(select(LabTrack).where(LabTrack.college_id == student.college_id,
                                                  LabTrack.slug == req.get("track"))).scalar_one_or_none()
        if other is None:
            continue                                   # a retired prerequisite never blocks
        e = _enrolment(db, student, other.id)
        need = req.get("milestone")
        done = e is not None and (e.state == "completed" if need is None else need in _completed_ordinals(db, e.id))
        if not done:
            return f"Finish {other.title} first." if need is None else f"Finish {other.title} milestone {need} first."
    return None


def _summary(db: Session, student: Student, t: LabTrack) -> dict:
    count = db.execute(select(func.count()).select_from(LabTrackMilestone)
                       .where(LabTrackMilestone.track_id == t.id)).scalar() or 0
    e = _enrolment(db, student, t.id)
    lock = None if e else lock_reason(db, student, t)
    return {
        "slug": t.slug, "title": t.title, "role": t.role, "level": t.level, "estHours": t.est_hours,
        "minSemester": t.min_semester, "milestones": count, "locked": lock is not None, "lockReason": lock,
        "enrolment": None if e is None else {"state": e.state, "completedMilestones": len(_completed_ordinals(db, e.id))},
    }


def catalogue(db: Session, student: Student) -> List[dict]:
    tracks = db.execute(select(LabTrack).where(LabTrack.college_id == student.college_id, LabTrack.status == "published")
                        .order_by(LabTrack.min_semester, LabTrack.title)).scalars()
    return [_summary(db, student, t) for t in tracks]


def track_detail(db: Session, student: Student, slug: str) -> dict:
    t = _track(db, student.college_id, slug)
    e = _enrolment(db, student, t.id)
    progress = {}
    if e is not None:
        progress = {p.milestone_id: p for p in db.execute(select(LabMilestoneProgress)
                                                          .where(LabMilestoneProgress.enrolment_id == e.id)).scalars()}
    milestones = []
    for m in _milestones(db, t.id):
        p = progress.get(m.id)
        tasks = db.execute(select(func.count()).select_from(LabMilestoneTask)
                           .where(LabMilestoneTask.milestone_id == m.id)).scalar() or 0
        milestones.append({
            "ordinal": m.ordinal, "title": m.title, "labKind": m.lab_kind, "estMinutes": m.est_minutes,
            "tasks": tasks, "state": p.state if p else "locked", "bestScore": p.best_score if p else None,
        })
    return {**_summary(db, student, t), "briefMd": t.brief_md,
            "repoUrl": e.repo_url if e else None, "milestoneList": milestones}


def _enrolment_out(t: LabTrack, e: LabTrackEnrolment) -> dict:
    return {"enrolmentId": e.id, "trackSlug": t.slug, "state": e.state, "repoUrl": e.repo_url, "startedAt": iso(e.started_at)}


def enrol(db: Session, student: Student, slug: str) -> tuple:
    """Returns (body, created). Enrolling twice returns the first enrolment."""
    t = _track(db, student.college_id, slug)
    e = _enrolment(db, student, t.id)
    if e is not None:
        return _enrolment_out(t, e), False
    lock = lock_reason(db, student, t)
    if lock:
        raise LabsError(409, "TRACK_LOCKED", lock)
    e = LabTrackEnrolment(id=f"tre_{uuid.uuid4().hex[:24]}", college_id=student.college_id, track_id=t.id,
                          student_id=student.id, batch_id=student.batch_id, state="provisioning", started_at=now())
    db.add(e)
    db.flush()                                         # no ORM relationships: the enrolment row first
    for m in _milestones(db, t.id):
        db.add(LabMilestoneProgress(id=f"tmp_{uuid.uuid4().hex[:24]}", college_id=student.college_id, enrolment_id=e.id,
                                    milestone_id=m.id, state="available" if m.ordinal == 1 else "locked", hints_revealed={}))
    outbox.emit(db, "forge.fork_template", {"enrolment_id": e.id}, college_id=student.college_id,
                entity_type="lab_track_enrolment", entity_id=e.id)
    db.commit()
    return _enrolment_out(t, e), True


# ------------------------------------------------------------------ outbox handlers (idempotent)

@outbox.handler("forge.fork_template")
def _fork_template(db: Session, ev) -> None:
    """Create the student's forge user and their copy of the track's starter repo."""
    from services.forge import get_forge

    e = db.get(LabTrackEnrolment, (ev.payload or {}).get("enrolment_id"))
    if e is None or e.state != "provisioning":
        return
    t = db.get(LabTrack, e.track_id)
    user = f"{shell_user(db, e.student_id)}-{e.student_id}"[:40]          # Forgejo: at most 40 characters
    forge = get_forge()
    forge.ensure_user(user, user)
    e.repo_url = forge.fork_template(f"irep-templates/{t.slug}", user, t.slug)
    e.state = "active"
