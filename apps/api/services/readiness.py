"""Readiness score engine (Screen 12 / P09).

score = Σ weight_i × component_i, where the components are the six skill
scores plus attendance. Graded lab assessments (Linux, Docker & K8s; screen 29, set on 50) are part of the
Cloud & DevOps component: one third of it, the course skill the rest (L34, decided 2026-12-12). Practice labs
never count. Weights and band thresholds live in `readiness_config`
per college so a college can tune them without a deploy. The nightly job is
`run_nightly` (Celery beat `irep.readiness.nightly`, 01:30 IST; also
POST /admin/jobs/readiness).
"""
import datetime
import uuid
from typing import Dict, List, Optional

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from models.schema import ReadinessConfig, ReadinessSnapshot, SessionAttendance, SkillScore, Student

DEFAULT_WEIGHTS: Dict[str, float] = {
    "dsa": 0.25,
    "aptitude": 0.15,
    "cloud": 0.10,
    "track": 0.20,
    "future_skills": 0.10,
    "communication": 0.15,
    "attendance": 0.05,
}

SKILL_LABELS: Dict[str, Dict[str, str]] = {
    "dsa": {"en": "DSA patterns", "ta": "DSA வடிவங்கள்", "color": "teal"},
    "aptitude": {"en": "Aptitude & reasoning", "ta": "திறனறிவு & தர்க்கம்", "color": "blue"},
    "cloud": {"en": "Cloud & DevOps", "ta": "கிளவுட் & DevOps", "color": "purple"},
    "track": {"en": "AI & Data Science track", "ta": "AI & டேட்டா சயின்ஸ் பாதை", "color": "teal"},
    "future_skills": {"en": "Future Skills: AI engineering", "ta": "எதிர்காலத் திறன்கள்: AI பொறியியல்", "color": "orange"},
    "communication": {"en": "Communication", "ta": "தொடர்புத் திறன்", "color": "blue"},
}
COMPONENT_LABELS = {**{k: v for k, v in SKILL_LABELS.items()}, "attendance": {"en": "Attendance", "ta": "வருகை", "color": "green"}}


def get_config(db: Session, college_id: str) -> ReadinessConfig:
    cfg = db.execute(select(ReadinessConfig).filter_by(college_id=college_id)).scalars().first()
    if not cfg:
        # every caller only reads it: hand back the defaults without writing, so a page view never opens a
        # write transaction (on SQLite that blocked the super-admin request audit and failed the request)
        cfg = ReadinessConfig(id=f"rcfg_{college_id}", college_id=college_id, weights=dict(DEFAULT_WEIGHTS),
                              band_ready_min=75, band_nearly_min=60, version=1)
    return cfg


def band_for(score: int, cfg: Optional[ReadinessConfig] = None) -> str:
    ready_min = cfg.band_ready_min if cfg else 75
    nearly_min = cfg.band_nearly_min if cfg else 60
    if score >= ready_min:
        return "Placement Ready"
    if score >= nearly_min:
        return "Nearly Ready"
    return "Needs Support"


def compute_breakdown(skills: Dict[str, int], attendance_pct: int, weights: Dict[str, float]) -> List[dict]:
    rows = []
    for key, weight in weights.items():
        value = attendance_pct if key == "attendance" else skills.get(key, 0)
        rows.append({
            "key": key,
            "label_en": COMPONENT_LABELS.get(key, {}).get("en", key),
            "label_ta": COMPONENT_LABELS.get(key, {}).get("ta", key),
            "value": int(value),
            "weight": weight,
            "contribution": round(value * weight, 2),
        })
    return rows


def compute_score(skills: Dict[str, int], attendance_pct: int, weights: Dict[str, float]) -> int:
    total = sum(r["contribution"] for r in compute_breakdown(skills, attendance_pct, weights))
    return int(round(total))


def latest_snapshot(db: Session, student: Student) -> Optional[ReadinessSnapshot]:
    return db.execute(
        select(ReadinessSnapshot)
        .filter_by(student_id=student.id, college_id=student.college_id)
        .order_by(ReadinessSnapshot.snapshot_date.desc(), ReadinessSnapshot.created_at.desc())
    ).scalars().first()


def student_skills(db: Session, student: Student) -> Dict[str, int]:
    rows = db.execute(select(SkillScore).filter_by(student_id=student.id, college_id=student.college_id)).scalars().all()
    return {r.skill_key: r.percentage for r in rows}


LAB_SKILL = "cloud"            # the component graded lab assessments feed
LAB_SHARE = 1 / 3              # their share of it; the course skill keeps the rest


def lab_assessment_pcts(db: Session, student: Student) -> List[float]:
    """One percentage per lab assessment: its latest graded submission (a trainer's override included).
    Interrupted, in-progress and practice labs never count."""
    from models.schema import LabAssessmentAttempt, LabSubmission
    rows = db.execute(select(LabAssessmentAttempt.assessment_id, LabSubmission.score, LabSubmission.total_points)
                      .join(LabSubmission, LabSubmission.attempt_id == LabAssessmentAttempt.id)
                      .where(LabAssessmentAttempt.student_id == student.id, LabAssessmentAttempt.college_id == student.college_id,
                             LabAssessmentAttempt.state == "graded")
                      .order_by(LabSubmission.submitted_at)).all()
    latest: Dict[str, float] = {}
    for assessment_id, score, total in rows:          # later submissions replace earlier ones (a retry)
        if total:
            latest[assessment_id] = 100.0 * float(score) / float(total)
    return list(latest.values())


def with_lab_assessments(skills: Dict[str, int], pcts: List[float]) -> Dict[str, int]:
    if not pcts:
        return skills
    avg = sum(pcts) / len(pcts)
    out = dict(skills)
    out[LAB_SKILL] = int(round((1 - LAB_SHARE) * skills.get(LAB_SKILL, 0) + LAB_SHARE * avg))
    return out


def has_complete_inputs(db: Session, student: Student, cfg: Optional[ReadinessConfig] = None) -> bool:
    """Apply the existing readiness disclosure evidence requirements to new calculations."""
    config = cfg or get_config(db, student.college_id)
    weights = config.weights or DEFAULT_WEIGHTS
    skills = with_lab_assessments(student_skills(db, student), lab_assessment_pcts(db, student))   # what compute_snapshot scores (L34)
    if any(not 0 <= skills.get(key, -1) <= 100 for key in weights if key != "attendance"):
        return False
    return "attendance" not in weights or bool(db.scalar(
        select(SessionAttendance.id).where(
            SessionAttendance.student_id == student.id, SessionAttendance.college_id == student.college_id,
            SessionAttendance.status.in_(["Present", "Absent", "Partial"]),
        ).limit(1)
    ))


def refresh_readiness(db: Session, student: Student, today: Optional[datetime.date] = None) -> bool:
    """Publish a score only after its configured components have evidence."""
    if not has_complete_inputs(db, student):
        return False
    compute_snapshot(db, student, today)
    return True


DELTA_DAYS = 30


def recompute_attendance(db: Session, student: Student) -> Optional[int]:
    """L34 attendance input: Present / (Present + Absent + Partial) over the register.
    Excused (approved leave, screen 43) is left out; trainer overrides count as finally
    marked. Returns None (and keeps the stored value) when nothing is marked yet."""
    rows = dict(db.execute(select(SessionAttendance.status, func.count(SessionAttendance.id))
                           .where(SessionAttendance.student_id == student.id, SessionAttendance.college_id == student.college_id)
                           .group_by(SessionAttendance.status)).all())
    marked = rows.get("Present", 0) + rows.get("Absent", 0) + rows.get("Partial", 0)
    if not marked:
        return None
    pct = int(round(100 * rows.get("Present", 0) / marked))
    student.attendance_pct = pct
    return pct


def _month_ago_score(db: Session, student: Student, day: datetime.date) -> Optional[int]:
    """The score about a month ago: latest snapshot on or before day - 30, else the oldest earlier one."""
    base = select(ReadinessSnapshot.score).where(ReadinessSnapshot.student_id == student.id,
                                                 ReadinessSnapshot.college_id == student.college_id)
    row = db.execute(base.where(ReadinessSnapshot.snapshot_date <= day - datetime.timedelta(days=DELTA_DAYS))
                     .order_by(ReadinessSnapshot.snapshot_date.desc())).first()
    if row is None:
        row = db.execute(base.where(ReadinessSnapshot.snapshot_date < day).order_by(ReadinessSnapshot.snapshot_date)).first()
    return row[0] if row else None


def compute_snapshot(db: Session, student: Student, snapshot_date: Optional[datetime.date] = None,
                     persist: bool = True) -> ReadinessSnapshot:
    """Today's snapshot for one student from skill_scores + attendance.
    One snapshot per student per day: a re-run the same day replaces it.
    The delta is against about a month ago ("+6 this month" on 12 and 15)."""
    cfg = get_config(db, student.college_id)
    weights = cfg.weights or DEFAULT_WEIGHTS
    day = snapshot_date or datetime.date.today()
    skills = with_lab_assessments(student_skills(db, student), lab_assessment_pcts(db, student))
    breakdown = compute_breakdown(skills, student.attendance_pct, weights)
    score = int(round(sum(r["contribution"] for r in breakdown)))
    before = _month_ago_score(db, student, day)
    delta = score - before if before is not None else 0
    snap = ReadinessSnapshot(
        id=f"rs_{uuid.uuid4().hex[:20]}",
        college_id=student.college_id,
        student_id=student.id,
        snapshot_date=day,
        score=score,
        band=band_for(score, cfg),
        delta=delta,
        breakdown=breakdown,
        config_version=cfg.version,
    )
    if persist:
        db.execute(delete(ReadinessSnapshot).where(ReadinessSnapshot.student_id == student.id,
                                                   ReadinessSnapshot.college_id == student.college_id,
                                                   ReadinessSnapshot.snapshot_date == day))
        db.add(snap)
        student.readiness_score = score
        student.readiness_band = snap.band
        student.readiness_delta = delta
    return snap


def run_readiness_job(db: Session, college_id: str) -> int:
    """Recompute one snapshot per student (no attendance recompute). Returns the count."""
    students = db.execute(select(Student).filter_by(college_id=college_id)).scalars().all()
    count = sum(refresh_readiness(db, st) for st in students)
    db.commit()
    return count


def run_nightly(db: Session, college_id: str, today: Optional[datetime.date] = None) -> dict:
    """Readiness v1 (L34), nightly per college: attendance from the register, then the
    score, band and monthly delta, then the at-risk rules on the new numbers; trainers
    hear about new flags (`at_risk.flagged`). Does not commit."""
    from services.at_risk import notify_batch_trainers, run_rules
    from services.audit import record_audit

    students = db.execute(select(Student).filter_by(college_id=college_id)).scalars().all()
    attendance = 0
    for st in students:
        if recompute_attendance(db, st) is not None:
            attendance += 1
        refresh_readiness(db, st, today)
    db.flush()
    new_flags: List = []
    run_rules(db, college_id, created_out=new_flags)
    for f in new_flags:
        record_audit(db, None, "at_risk.flagged", "at_risk_flag", f.id,
                     {"student_id": f.student_id, "reason": f.reason_key}, college_id=college_id)
    trainer_alerts = notify_batch_trainers(db, new_flags)
    return {"students": len(students), "attendance_recomputed": attendance, "flags_created": len(new_flags),
            "trainer_alerts": trainer_alerts}
