"""Read-only training reports for platform staff. Page the identities before loading activity."""
import datetime
import re
from collections import defaultdict
from typing import Literal

from fastapi import HTTPException
from sqlalchemy import and_, case, func, literal, or_, select
from sqlalchemy.orm import Session

from core.security import PLATFORM_TENANT
from models.schema import (
    Batch, BatchTrainer, CodingProblem, CodingSubmission, College, Course, Interview,
    LabAssessment, LabAssessmentBatch, Lesson, LessonProgress, LiveMeeting, MockInterview,
    PracticeTest, ProgramBatch, ReadinessSnapshot, RubricConfig, SessionAttendance, SessionItem,
    SprintTask, Student, StudentProject, SyllabusModule, Team, TeamMember, TestAttempt, Trainer, TrainingProgram, User,
)
from services.cohort_naming import DEMO_NAMES, cohort_name, cohort_number, group_label, group_reference
from services.courses import course_visibility
from services.readiness import latest_snapshot_query
from services.syllabus import program_outline

Kind = Literal["students", "trainers", "programs", "batches"]


def batch_name(batch):
    label = group_label(batch)
    number = cohort_number(label)
    if number:
        return f"Batch {number:03d}"
    # Older academic groups can carry a department and semester as their name.
    if batch.college_id != PLATFORM_TENANT and not re.match(r"^Batch\s+\d+", label, re.I):
        return f"Batch {batch.id}"
    return label


def options(db):
    return {
        "colleges": [dict(r) for r in db.execute(select(College.id, College.name)
                     .where(College.id != PLATFORM_TENANT).order_by(College.name)).mappings()],
        "programs": [dict(r) for r in db.execute(select(TrainingProgram.id, TrainingProgram.name)
                     .order_by(TrainingProgram.name)).mappings()],
        "batches": [{"id": b.id, "name": batch_name(b), "program_id": pid}
                    for b, pid in db.execute(select(Batch, ProgramBatch.program_id)
                    .join(ProgramBatch).order_by(Batch.academic_year.desc(), Batch.name))],
    }


def page(db, query, order, offset, limit):
    total = db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    return total, db.execute(query.order_by(*order).offset(offset).limit(limit)).all()


def matches(search, *columns):
    return or_(*(func.lower(column).contains(search.lower(), autoescape=True) for column in columns))


def account_id(model):
    return func.coalesce(model.id, literal("account:") + User.id)


def accounts(model):
    return (select(User, model).outerjoin(model, and_(model.user_id == User.id, model.college_id == User.college_id))
            .where(User.role == ("student" if model is Student else "trainer")))


def account(user, profile):
    return {"id": profile.id if profile else f"account:{user.id}", "name": user.name, "email": user.email,
            "status": "Active" if user.is_active else "Inactive", "missing_profile": profile is None}


def assignments():
    return (select(BatchTrainer.batch_id, Trainer.id, User.name, User.email, Trainer.specialization, User.is_active)
            .select_from(BatchTrainer).join(Batch, Batch.id == BatchTrainer.batch_id)
            .join(ProgramBatch, ProgramBatch.batch_id == Batch.id)
            .join(Trainer, Trainer.id == BatchTrainer.trainer_id).join(User, User.id == Trainer.user_id)
            .where(BatchTrainer.college_id == Batch.college_id, User.role == "trainer",
                   User.college_id == Trainer.college_id))


def trainers_by_batch(db, ids):
    result = defaultdict(list)
    if ids:
        for bid, tid, name, email, skill, active in db.execute(
                assignments().where(Batch.id.in_(ids)).order_by(User.name, Trainer.id)):
            result[bid].append({"id": tid, "name": name, "email": email, "specialization": skill,
                                "status": "Active" if active else "Inactive"})
    return result


def assigned_ids(trainer_id):
    return assignments().with_only_columns(BatchTrainer.batch_id).where(Trainer.id == trainer_id)


def snapshot_id():
    return (latest_snapshot_query(Student).with_only_columns(ReadinessSnapshot.id)
            .correlate(Student).scalar_subquery())


def attendance(group):
    return (select(group, func.avg(case((SessionAttendance.status == "Present", 100.0), else_=0)))
            .select_from(Student).join(SessionAttendance, and_(SessionAttendance.student_id == Student.id,
                  SessionAttendance.college_id == Student.college_id))
            .where(SessionAttendance.status.in_(["Present", "Absent", "Partial"])).group_by(group))


def activity(db, ids):
    if not ids:
        return {}, {}, {}
    tests = select(TestAttempt.student_id, func.avg(TestAttempt.accuracy_pct)).where(
        TestAttempt.student_id.in_(ids), TestAttempt.status.in_(["submitted", "expired"])
    ).group_by(TestAttempt.student_id)
    lessons = (select(Student.id, 100.0 * func.count(LessonProgress.id) / func.count(Lesson.id))
               .select_from(Student).join(Course, course_visibility(Student)).join(Lesson, Lesson.course_id == Course.id)
               .outerjoin(LessonProgress, and_(LessonProgress.lesson_id == Lesson.id,
                          LessonProgress.student_id == Student.id))
               .where(Student.id.in_(ids)).group_by(Student.id))
    return tuple(dict(db.execute(q).all()) for q in (attendance(Student.id).where(Student.id.in_(ids)), tests, lessons))


def percent(value):
    return round(float(value), 1) if value is not None else None


def student_details(db, student, snapshot):
    sid = student.id
    submissions, accepted, solved = db.execute(select(
        func.count(CodingSubmission.id), func.count().filter(CodingSubmission.status == "Accepted"),
        func.count(func.distinct(CodingSubmission.problem_id)).filter(CodingSubmission.status == "Accepted")
    ).where(CodingSubmission.student_id == sid)).one()
    projects = db.scalars(select(StudentProject).where(StudentProject.student_id == sid)
                          .order_by(StudentProject.updated_at.desc()))
    tasks = (select(Team.project_title, func.count(SprintTask.id),
                    func.count(SprintTask.id).filter(SprintTask.column_name == "done"))
             .join(TeamMember, TeamMember.team_id == Team.id)
             .outerjoin(SprintTask, and_(SprintTask.team_id == Team.id, SprintTask.assignee_student_id == sid))
             .where(TeamMember.student_id == sid).group_by(Team.id, Team.project_title).order_by(Team.project_title))
    scale = db.scalar(select(RubricConfig.max_score).where(
        RubricConfig.college_id == student.college_id, RubricConfig.round_type == "technical"))
    rounds = db.scalars(select(Interview).where(Interview.student_id == sid).order_by(Interview.scheduled_at.desc()))
    legacy = db.scalars(select(MockInterview).where(MockInterview.student_id == sid))
    return {
        "phone": db.get(User, student.user_id).phone, "department": student.branch, "semester": student.semester,
        "academic_year": student.academic_year, "track": student.track, "date_of_birth": student.date_of_birth,
        "snapshot": {"date": snapshot.snapshot_date, "band": snapshot.band, "delta": snapshot.delta,
                     "breakdown": snapshot.breakdown if isinstance(snapshot.breakdown, list) else []} if snapshot else None,
        "coding": {"submissions": submissions, "accepted": accepted, "solved": solved},
        "team_projects": [{"title": title, "assigned": total, "done": done}
                          for title, total, done in db.execute(tasks)],
        "projects": [{"title": p.title, "status": p.status, "score": p.score_percent if p.trainer_verified else None,
                      "feedback": p.trainer_feedback} for p in projects],
        "interviews": [{"title": r.round_type, "date": r.scheduled_at, "status": r.status,
                        "score": r.overall_score, "max_score": scale or 5, "feedback": r.feedback_en} for r in rounds] +
                      [{"title": r.round_title, "date": r.interview_date, "status": "completed",
                        "score": r.overall_score, "max_score": 5, "feedback": r.feedback_text} for r in legacy],
    }


def students(db, search, offset, limit, record_id, college_id=None, program_id=None, batch_id=None, trainer_id=None,
             min_score=None, max_score=None, unassessed=False):
    query = (accounts(Student).add_columns(College.name, Batch, TrainingProgram.name,
                                          ReadinessSnapshot if record_id else ReadinessSnapshot.score)
             .outerjoin(College, College.id == User.college_id)
             .outerjoin(ProgramBatch, ProgramBatch.batch_id == Student.batch_id)
             .outerjoin(Batch, Batch.id == ProgramBatch.batch_id)
             .outerjoin(TrainingProgram, TrainingProgram.id == ProgramBatch.program_id)
             .outerjoin(ReadinessSnapshot, ReadinessSnapshot.id == snapshot_id()))
    if record_id:
        query = query.where(account_id(Student) == record_id)
    if search:
        query = query.where(matches(search, User.name, User.email, Student.register_no))
    if college_id:
        query = query.where(User.college_id == college_id)
    if program_id:
        query = query.where(ProgramBatch.program_id == program_id)
    if batch_id:
        query = query.where(ProgramBatch.batch_id == batch_id)
    if trainer_id:
        query = query.where(Student.batch_id.in_(assigned_ids(trainer_id)))
    if unassessed:
        query = query.where(ReadinessSnapshot.score.is_(None))
    if min_score is not None:
        query = query.where(ReadinessSnapshot.score >= min_score)
    if max_score is not None:
        query = query.where(ReadinessSnapshot.score <= max_score)
    total, rows = page(db, query, (User.name, User.id), offset, limit)
    trainers = trainers_by_batch(db, {b.id for _, _, _, b, _, _ in rows if b})
    present, tests, courses = activity(db, [s.id for _, s, *_ in rows if s])
    items = []
    for user, s, college, batch, program, result in rows:
        score = result.score if record_id and result else result
        item = dict(account(user, s), college=college, register_no=s.register_no if s else None, program=program,
                    batch=batch_name(batch) if batch else None, trainers=trainers[batch.id] if batch else [],
                    readiness=score, attendance=percent(present.get(s.id)) if s else None,
                    assessment=percent(tests.get(s.id)) if s else None, progress=percent(courses.get(s.id)) if s else None)
        if record_id and s:
            item.update(student_details(db, s, result))
        items.append(item)
    return total, items


def classes():
    return (select(SessionItem, LiveMeeting.ended_at).outerjoin(LiveMeeting, LiveMeeting.session_id == SessionItem.id)
            .where(SessionItem.interview_id.is_(None), SessionItem.status != "Cancelled"))


def completed():
    return or_(LiveMeeting.ended_at.is_not(None), SessionItem.status.in_(["Attended", "Completed"]))


def schedule(db, batches):
    return [{"title": row.title, "batch": batches[row.batch_id]["name"], "start": row.scheduled_start,
             "end": row.scheduled_end, "trainer": row.trainer_name, "status": "Completed" if ended else row.status}
            for row, ended in db.execute(classes().where(SessionItem.batch_id.in_(batches))
                                         .order_by(SessionItem.scheduled_start.desc()))]


def batch_summaries(db, rows):
    ids = [b.id for b, *_ in rows]
    if not ids:
        return {}
    counts = dict(db.execute(select(Student.batch_id, func.count()).where(Student.batch_id.in_(ids))
                             .group_by(Student.batch_id)).all())
    totals = classes().with_only_columns(SessionItem.batch_id, func.count(),
             func.count().filter(completed())).where(SessionItem.batch_id.in_(ids)).group_by(SessionItem.batch_id)
    stats = {bid: (n, done) for bid, n, done in db.execute(totals)}
    result = {}
    for b, pb, program in rows:
        n, done = stats.get(b.id, (0, 0))
        result[b.id] = {"id": b.id, "name": batch_name(b), "reference": group_reference(b),
                        "program": program, "program_id": pb.program_id, "enrolled": counts.get(b.id, 0),
                        "capacity": pb.capacity, "start_date": pb.start_date, "end_date": pb.end_date,
                        "status": "Active" if b.is_active else "Inactive", "scheduled": n - done, "completed": done,
                        "progress": percent(100 * done / n) if n else None}
    return result


def batch_query():
    return (select(Batch, ProgramBatch, TrainingProgram.name).select_from(ProgramBatch)
            .join(Batch, Batch.id == ProgramBatch.batch_id).join(TrainingProgram, TrainingProgram.id == ProgramBatch.program_id)
            .order_by(Batch.name, Batch.id))


def assessments(db, batch):
    items = []
    for model, kind in ((PracticeTest, "Test"), (CodingProblem, "Coding")):
        query = select(model.title, model.batch_ids, model.college_id).where(model.status == "published")
        for title, ids, owner in db.execute(query.order_by(model.title)):
            if batch.id in (ids or []) or (not ids and owner == batch.college_id and owner != PLATFORM_TENANT):
                items.append({"title": title, "kind": kind, "status": "Published"})
    labs = select(LabAssessment).join(LabAssessmentBatch).where(
        LabAssessmentBatch.batch_id == batch.id, LabAssessment.status != "draft")
    return items + [{"title": lab.title, "kind": "Lab", "status": lab.status} for lab in db.scalars(labs)]


def batches(db, search, offset, limit, record_id):
    query = batch_query()
    if record_id:
        query = query.where(Batch.id == record_id)
    if search:
        condition = matches(search, Batch.name, Batch.short_name, TrainingProgram.name, Batch.id)
        number = re.fullmatch(r"(?:batch\s*)?(\d{1,9})", search, re.I)
        if number:
            n = int(number[1])
            legacy = [bid for bid, (_, _, num) in DEMO_NAMES.items() if num == n]
            condition = or_(condition, Batch.id.in_(legacy),
                            Batch.short_name.in_([cohort_name(n), f"IREP Cohort {n:02d}"]))
        query = query.where(condition)
    total, rows = page(db, query, (), offset, limit)
    ids = [b.id for b, *_ in rows]
    summaries = batch_summaries(db, rows)
    trainers = trainers_by_batch(db, ids)
    scores = dict(db.execute(select(Student.batch_id, func.avg(ReadinessSnapshot.score)).select_from(Student)
                  .join(ReadinessSnapshot, ReadinessSnapshot.id == snapshot_id())
                  .where(Student.batch_id.in_(ids)).group_by(Student.batch_id)).all())
    present = dict(db.execute(attendance(Student.batch_id).join(SessionItem, SessionItem.id == SessionAttendance.session_id)
                   .where(Student.batch_id.in_(ids), SessionItem.batch_id == Student.batch_id,
                          SessionItem.interview_id.is_(None))).all())
    for b, *_ in rows:
        item = summaries[b.id]
        item.update(trainers=trainers[b.id], readiness=percent(scores.get(b.id)), attendance=percent(present.get(b.id)))
        if record_id:
            item.update(classes=schedule(db, summaries), assessments=assessments(db, b))
    return total, list(summaries.values())


def trainers(db, search, offset, limit, record_id):
    query = accounts(Trainer)
    if search:
        query = query.where(matches(search, User.name, User.email, Trainer.specialization))
    if record_id:
        query = query.where(account_id(Trainer) == record_id)
    total, rows = page(db, query, (User.name, User.id), offset, limit)
    links = defaultdict(list)
    ids = [t.id for _, t in rows if t]
    for bid, tid, *_ in db.execute(assignments().where(Trainer.id.in_(ids))):
        links[tid].append(bid)
    batch_ids = {bid for bids in links.values() for bid in bids}
    summaries = batch_summaries(db, db.execute(batch_query().where(Batch.id.in_(batch_ids))).all())
    items = []
    for user, trainer in rows:
        related = {bid: summaries[bid] for bid in links[trainer.id]} if trainer else {}
        groups = list(related.values())
        item = dict(account(user, trainer), batches=groups, specialization=trainer.specialization if trainer else None,
                    programs=sorted({b["program"] for b in groups}),
                    **{key: sum(b[key] for b in groups) for key in ("enrolled", "scheduled", "completed")})
        if record_id:
            item["classes"] = schedule(db, related)
        items.append(item)
    return total, items


def programs(db, search, offset, limit, record_id):
    query = select(TrainingProgram)
    if search:
        query = query.where(matches(search, TrainingProgram.name, TrainingProgram.track, TrainingProgram.description))
    if record_id:
        query = query.where(TrainingProgram.id == record_id)
    total, rows = page(db, query, (TrainingProgram.name, TrainingProgram.id), offset, limit)
    ids = [p.id for p, in rows]
    groups = batch_summaries(db, db.execute(batch_query().where(ProgramBatch.program_id.in_(ids))).all())
    staff = trainers_by_batch(db, list(groups))
    modules = defaultdict(list)
    for pid, title in db.execute(select(SyllabusModule.program_id, SyllabusModule.title)
            .where(SyllabusModule.program_id.in_(ids)).order_by(SyllabusModule.position, SyllabusModule.id)):
        modules[pid].append(title)
    items = []
    today = datetime.date.today()
    for p, in rows:
        related = [b for b in groups.values() if b["program_id"] == p.id]
        teachers = {t["id"]: t for b in related for t in staff[b["id"]]}
        status = ("Completed" if p.end_date and p.end_date < today else
                  "Upcoming" if p.start_date and p.start_date > today else
                  "Active" if any(b["status"] == "Active" for b in related) else "Inactive" if related else "Planned")
        item = {"id": p.id, "name": p.name, "track": p.track, "description": p.description,
                "start_date": p.start_date, "end_date": p.end_date, "status": status,
                "duration_days": (p.end_date - p.start_date).days + 1 if p.start_date and p.end_date else None,
                "trainers": list(teachers.values()), "modules": modules[p.id], "batches": related,
                "enrolled": sum(b["enrolled"] for b in related)}
        if record_id:
            item["syllabus"] = program_outline(db, p.id)
        items.append(item)
    return total, items


def directory(db: Session, kind: Kind, search="", offset=0, limit=20, record_id=None, **filters):
    handler = {"students": students, "trainers": trainers, "programs": programs, "batches": batches}[kind]
    total, items = handler(db, search.strip(), offset, limit, record_id, **(filters if kind == "students" else {}))
    if record_id:
        if not items:
            raise HTTPException(404, "Directory record not found")
        return items[0]
    return {"total": total, "items": items}
