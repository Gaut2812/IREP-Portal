"""Screen 19: college overview aggregated by SQL from cohort rows."""
import datetime
from typing import Optional

from sqlalchemy import select, func, case
from sqlalchemy.orm import Session

from models.schema import Student, Branch, Certificate, Internship, Event, ReportRun, ReadinessSnapshot
from services.readiness import get_config

MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
MONTHS_TA = ["ஜன", "பிப்", "மார்", "ஏப்", "மே", "ஜூன்", "ஜூலை", "ஆக", "செப்", "அக்", "நவ", "டிச"]
BAND_TA = {"Placement Ready": "வேலைவாய்ப்புக்கு தயார்", "Nearly Ready": "கிட்டத்தட்ட தயார்", "Needs Support": "ஆதரவு தேவை"}


def build_college_overview(db: Session, college_id: str, semester: Optional[int] = None, lang: str = "en",
                           today: Optional[datetime.date] = None) -> dict:
    today = today or datetime.date.today()
    cfg = get_config(db, college_id)

    def scoped(q):
        q = q.where(Student.college_id == college_id)
        if semester:
            q = q.where(Student.semester == semester)
        return q

    total = db.execute(scoped(select(func.count(Student.id)))).scalar_one()
    sem_min, sem_max = db.execute(scoped(select(func.min(Student.semester), func.max(Student.semester)))).one()
    branch_count = db.execute(scoped(select(func.count(func.distinct(Student.branch_id))))).scalar_one()
    avg_att = db.execute(scoped(select(func.avg(Student.attendance_pct)))).scalar_one()
    avg_att = int(round(avg_att)) if avg_att is not None else 0

    # Band distribution
    bands = db.execute(scoped(select(Student.readiness_band, func.count(Student.id))).group_by(Student.readiness_band)).all()
    band_counts = {b: c for b, c in bands}
    order = ["Placement Ready", "Nearly Ready", "Needs Support"]
    colors = {"Placement Ready": "green", "Nearly Ready": "amber", "Needs Support": "red"}
    distribution = [
        {"band": b, "label": BAND_TA[b] if lang == "ta" else b, "count": band_counts.get(b, 0),
         "percentage": int(round(band_counts.get(b, 0) * 100 / total)) if total else 0, "color": colors[b]}
        for b in order
    ]

    # Branch table with trend = avg(current snapshot) - avg(previous snapshot)
    branch_rows = db.execute(
        scoped(select(Branch.id, Branch.name, func.count(Student.id), func.avg(Student.attendance_pct), func.avg(Student.readiness_score))
               .join(Student, Student.branch_id == Branch.id)).group_by(Branch.id, Branch.name).order_by(func.count(Student.id).desc())
    ).all()
    trend_rows = db.execute(
        scoped(select(Student.branch_id, func.avg(Student.readiness_delta))).group_by(Student.branch_id)
    ).all()
    trend = {bid: round(v or 0) for bid, v in trend_rows}
    branches = [
        {"branch_id": bid, "branch": name, "students": n, "attendance": int(round(att or 0)), "avg_score": int(round(score or 0)), "trend": trend.get(bid, 0)}
        for bid, name, n, att, score in branch_rows
    ]

    # Certifications: earned total (college-wide, optionally semester-scoped via student) and cumulative by month
    cert_q = select(Certificate).join(Student, Student.id == Certificate.student_id).where(
        Certificate.college_id == college_id, Certificate.status == "earned"
    )
    if semester:
        cert_q = cert_q.where(Student.semester == semester)
    certs = db.execute(cert_q).scalars().all()
    by_month = {}
    for c in certs:
        if c.issued_on:
            by_month[(c.issued_on.year, c.issued_on.month)] = by_month.get((c.issued_on.year, c.issued_on.month), 0) + 1
    cumulative = []
    running = 0
    for key in sorted(by_month):
        running += by_month[key]
        label = (MONTHS_TA if lang == "ta" else MONTHS)[key[1] - 1]
        cumulative.append({"month": label, "year": key[0], "count": running, "new": by_month[key]})
    this_sem_start = datetime.date(today.year, 6, 1) if today.month >= 6 else datetime.date(today.year, 1, 1)
    certs_this_sem = len([c for c in certs if c.issued_on and c.issued_on >= this_sem_start and c.issued_on.month >= 9])

    # Internships
    intern_q = select(func.count(Internship.id)).join(Student, Student.id == Internship.student_id).where(Internship.college_id == college_id)
    sem6_total = db.execute(select(func.count(Student.id)).where(Student.college_id == college_id, Student.semester == 6)).scalar_one()
    if semester:
        intern_q = intern_q.where(Student.semester == semester)
    internships = db.execute(intern_q).scalar_one()
    intern_pct = int(round(internships * 100 / sem6_total)) if sem6_total else 0

    # Upcoming events visible to the college
    events = db.execute(
        select(Event).where(Event.college_id == college_id, Event.status == "published", Event.starts_at >= datetime.datetime.combine(today, datetime.time.min),
                            Event.audience.in_(["all", "college", "parents", "students"]), Event.student_id.is_(None))
        .order_by(Event.starts_at).limit(6)
    ).scalars().all()

    reports = db.execute(
        select(ReportRun).where(ReportRun.college_id == college_id, ReportRun.status == "ready").order_by(ReportRun.generated_at.desc()).limit(6)
    ).scalars().all()

    semesters = db.execute(select(func.distinct(Student.semester)).where(Student.college_id == college_id).order_by(Student.semester)).scalars().all()

    # Labs track S14: lab hours this month in the college view (aggregates, from the 47 meter)
    from services.quotas import college_usage
    from models.schema import UsageLedger
    lab = college_usage(db, college_id)["usage"]["lab_minutes"]
    period = today.strftime("%Y-%m")
    lab_users = db.execute(select(func.count(func.distinct(UsageLedger.student_id))).where(
        UsageLedger.college_id == college_id, UsageLedger.kind == "lab_minutes", UsageLedger.period == period)).scalar_one()
    labs = {"hours_this_month": round(lab["used"] / 60, 1), "quota_hours": round((lab["quota"] or 0) / 60), "pct": lab["pct"],
            "students_using": lab_users}

    return {
        "labs": labs,
        "college": {"name": "Demo Engineering College", "title": "Program Overview"},
        "filters": {"semester": semester, "semesters": list(semesters)},
        "kpis": {
            "students_enrolled": {"value": total, "semesters": f"Sem {sem_min} to {sem_max}" if sem_min else "", "branches": branch_count},
            "avg_attendance": {"value": avg_att, "target": 85, "above_target": avg_att >= 85},
            "certifications": {"value": len(certs), "this_semester": certs_this_sem},
            "internships": {"value": internships, "sem6_pct": intern_pct, "sem6_total": sem6_total},
        },
        "readiness_distribution": distribution,
        "readiness_total": total,
        "branch_readiness": branches,
        "cumulative_certifications": cumulative,
        "upcoming_events": [
            {"id": e.id, "title": e.title_ta if lang == "ta" and e.title_ta else e.title_en, "kind": e.kind,
             "date": e.starts_at.strftime("%b %d"), "starts_at": e.starts_at.isoformat(), "audience": e.audience, "rsvp_enabled": e.rsvp_enabled}
            for e in events
        ],
        "mou_reports": [
            {"id": r.id, "title": r.title_ta if lang == "ta" and r.title_ta else r.title_en, "type": r.report_type, "period": r.period_label,
             "generated_at": r.generated_at.isoformat() if r.generated_at else None, "data_as_of": r.data_as_of.isoformat() if r.data_as_of else None,
             "size_kb": r.file_size_kb, "download_url": f"/api/v1/college/reports/{r.id}/download"}
            for r in reports
        ],
        "thresholds": {"ready_min": cfg.band_ready_min, "nearly_min": cfg.band_nearly_min},
    }


def build_college_monitoring(db: Session, college_id: str, semester: Optional[int] = None, lang: str = "en") -> dict:
    """College-facing readiness only. Use the same active affiliation scope as drill-down."""
    from models.schema import College, User, Batch, ProgramBatch, TrainingProgram
    from core.security import PLATFORM_TENANT
    cfg = get_config(db, college_id)
    college = db.get(College, college_id)
    base = select(Student).join(User, User.id == Student.user_id).where(
        Student.college_id == college_id, User.college_id == college_id,
        User.role == "student", User.is_active.is_(True),
    )
    semesters = list(db.scalars(base.with_only_columns(Student.semester).distinct().order_by(Student.semester)))
    rows = list(db.scalars(base.where(Student.semester == semester) if semester else base))
    total = len(rows)
    bands = ["Placement Ready", "Nearly Ready", "Needs Support", "Not evaluated"]
    colors = ["green", "amber", "red", "neutral"]
    counts = dict.fromkeys(bands, 0)
    for st in rows:
        counts[st.readiness_band if st.readiness_band in counts else "Not evaluated"] += 1
    distribution = [{"band": b, "label": (BAND_TA.get(b, "மதிப்பிடப்படவில்லை") if lang == "ta" else b),
                     "count": counts[b], "percentage": round(counts[b] * 100 / total) if total else 0,
                     "color": color} for b, color in zip(bands, colors)]
    names = dict(db.execute(select(Branch.id, Branch.name).where(Branch.college_id == college_id)).all())
    groups = {}
    for st in rows:
        groups.setdefault(st.branch_id, []).append(st)
    branches = []
    for bid, members in groups.items():
        scored = [st for st in members if st.readiness_band in bands[:3]]
        branches.append({"branch_id": bid, "branch": names.get(bid, "Unassigned"), "students": len(members),
                         "attendance": round(sum(st.attendance_pct or 0 for st in members) / len(members)),
                         "avg_score": round(sum(st.readiness_score for st in scored) / len(scored)) if scored else None,
                         "trend": round(sum(st.readiness_delta or 0 for st in scored) / len(scored)) if scored else None})
    branches.sort(key=lambda x: (-x["students"], x["branch"]))
    # Read only names for batches that contain this college’s own students.
    batch_ids = {st.batch_id for st in rows if st.batch_id}
    batch_meta = {b.id: (b,p) for b,p in db.execute(select(Batch,TrainingProgram.name)
        .outerjoin(ProgramBatch,ProgramBatch.batch_id==Batch.id)
        .outerjoin(TrainingProgram,TrainingProgram.id==ProgramBatch.program_id)
        .where(Batch.id.in_(batch_ids))) if b.college_id==college_id or (b.college_id==PLATFORM_TENANT and p is not None)}
    batch_groups = {}
    for st in rows:
        batch_groups.setdefault(st.batch_id if st.batch_id in batch_meta else None,[]).append(st)
    batch_readiness = []
    for bid,members in batch_groups.items():
        b,p = batch_meta.get(bid,(None,None))
        scored=[st for st in members if st.readiness_band in bands[:3]]
        batch_readiness.append({"batch_id":bid,"batch":b.name if b else "Unassigned", "program":p,
            "legacy":bool(b and p is None), "students":len(members),
            "attendance":round(sum(st.attendance_pct or 0 for st in members)/len(members)),
            "avg_score":round(sum(st.readiness_score for st in scored)/len(scored)) if scored else None,
            "trend":round(sum(st.readiness_delta or 0 for st in scored)/len(scored)) if scored else None})
    batch_readiness.sort(key=lambda x:(x["batch_id"] is None,-x["students"],x["batch"]))
    actual_semesters = [st.semester for st in rows if st.semester is not None]
    return {
        "college": {"name": college.name if college else "", "title": "Program Overview"},
        "filters": {"semester": semester, "semesters": semesters},
        "kpis": {"students_enrolled": {"value": total, "branches": len(groups), "batches": len([bid for bid in batch_groups if bid is not None]),
                 "semesters": f"Sem {min(actual_semesters)} to {max(actual_semesters)}" if actual_semesters else ""}},
        "readiness_distribution": distribution, "readiness_total": total, "branch_readiness": branches, "batch_readiness":batch_readiness,
        "thresholds": {"ready_min": cfg.band_ready_min, "nearly_min": cfg.band_nearly_min},
    }
