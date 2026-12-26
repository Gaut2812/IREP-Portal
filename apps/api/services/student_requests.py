"""Only expose assignments an active trainer can actually change."""
from datetime import datetime, time, timedelta
from fastapi import HTTPException
from sqlalchemy import select, update

from core.security import TokenPayload
from models.schema import (
    Batch, Interview, InterviewBooking, InterviewSlot, Notification, PracticeTest,
    SessionItem, ScheduleChange, SprintTask, Student, TestAttempt, Trainer,
)
from services.assessments import student_items, trainer_items
from services.interviews import check_schedule
from services.practice import deadline_overrides
from services.sprint_board import active_sprint, task_permissions, team_for_user
from services.training_scope import (
    active_batch_trainers, assigned_batches, lock_decision, student_batch_content, trainer_learners,
)

LABELS = {"project_extension": "Project task extension", "assessment_extension": "Assessment extension",
          "interview_reschedule": "Mock interview rescheduling"}
TARGETS = {"project_extension": SprintTask, "assessment_extension": PracticeTest, "interview_reschedule": InterviewSlot}
PAST_DAYS, AHEAD_DAYS = 7, 60


def request_link(key):
    return f"/trainer/approvals?request={key}"


def resolved(db, key):
    db.execute(update(Notification).where(Notification.link == request_link(key), Notification.channel == "in_app",
                                          Notification.read_at.is_(None)).values(read_at=datetime.utcnow()))


def reviewers(db, student):
    batch = db.get(Batch, student.batch_id) if student.batch_id else None
    if not batch or not batch.is_active:
        return []
    return [(tr, u) for tr, u in db.execute(active_batch_trainers(batch))
            if db.scalar(trainer_learners(tr).with_only_columns(Student.id).where(Student.id == student.id))]


def session_query(student):
    return select(SessionItem).where(student_batch_content(SessionItem, student), SessionItem.status != "Cancelled")


def valid_session(db, student, key, day):
    session = db.scalar(session_query(student).where(SessionItem.id == key))
    if not session or session.scheduled_start.date() != day:
        raise HTTPException(409, "The session has changed or is outside your learning group.")
    return session


def options(db, student, user):
    staff = reviewers(db, student)
    if not staff:
        return []
    now = datetime.now()
    today = datetime.combine(now.date(), time.min)
    result = []
    for row in db.scalars(session_query(student).where(
            SessionItem.scheduled_start >= today - timedelta(days=PAST_DAYS),
            SessionItem.scheduled_start < today + timedelta(days=AHEAD_DAYS + 1)).order_by(SessionItem.scheduled_start)):
        result.append(dict(kind="leave", target_id=row.id, title=row.title, original_at=row.scheduled_start))

    def add(kind, row, title, old, tr, limit=None):
        result.append(dict(kind=kind, target_id=row.id, title=title, original_at=old, trainer_id=tr.id, limit=limit))

    tasks = db.scalars(select(SprintTask).where(
        SprintTask.assignee_student_id == student.id, SprintTask.column_name != "done",
        SprintTask.due_on.is_not(None), SprintTask.team_id.is_not(None)))
    for task in tasks:
        try:
            team = team_for_user(db, task.team_id, user)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            continue
        sprint = active_sprint(db, team)
        if not sprint or task.sprint_id != sprint.id or task.college_id != team.college_id:
            continue
        if not task_permissions(task, None, True, True, bool(task.pr_number))["can_edit"]:
            continue
        if team.deadline and team.deadline <= max(now.date(), task.due_on):
            continue
        for tr, account in staff:
            try:
                team_for_user(db, team.id, TokenPayload(sub=account.id, role=account.role, college_id=account.college_id))
            except HTTPException as exc:
                if exc.status_code != 404:
                    raise
                continue
            add("project_extension", task, f"{team.project_title} · {task.title}",
                datetime.combine(task.due_on, time.min), tr, team.deadline)
            break

    attempted = set(db.scalars(select(TestAttempt.test_id).where(TestAttempt.student_id == student.id)))
    overrides = deadline_overrides(db, student.id)
    tests = [t for t in student_items(db, PracticeTest, student)
             if t.due_at and t.due_at > now and t.id not in attempted and (t.id, t.due_at) not in overrides]
    # Single-attempt publication rules freeze availability once any learner starts.
    started = set(db.scalars(select(TestAttempt.test_id).where(
        TestAttempt.test_id.in_([t.id for t in tests if t.single_attempt])).distinct()))
    tests = [t for t in tests if t.id not in started]
    for tr, account in staff:
        if not tests:
            break
        principal = TokenPayload(sub=account.id, role=account.role, college_id=account.college_id)
        editable = set(db.scalars(trainer_items(PracticeTest, principal).with_only_columns(PracticeTest.id)
                                  .where(PracticeTest.id.in_([t.id for t in tests]))))
        groups = set(db.scalars(assigned_batches(tr).with_only_columns(Batch.id)))
        editable = {t.id for t in tests if t.id in editable and t.batch_ids and set(t.batch_ids) <= groups}
        for test in tests:
            if test.id in editable:
                add("assessment_extension", test, test.title, test.due_at, tr)
        tests = [t for t in tests if t.id not in editable]

    owners = {tr.id: tr for tr, _ in staff}
    slots = select(InterviewSlot).join(InterviewBooking, InterviewBooking.slot_id == InterviewSlot.id).join(
        Interview, Interview.id == InterviewBooking.interview_id).where(
        InterviewSlot.trainer_id.in_(owners.keys()), InterviewSlot.status == "booked",
        InterviewSlot.starts_at > now, InterviewSlot.drive_round_id.is_(None),
        InterviewBooking.student_id == student.id, Interview.student_id == student.id,
        Interview.trainer_id == InterviewSlot.trainer_id, Interview.status == "scheduled", Interview.submitted_at.is_(None))
    for slot in db.scalars(slots):
        if slot.batch_id and slot.batch_id != student.batch_id:
            continue
        add("interview_reschedule", slot, f"{slot.round_type.replace('_', ' ').title()} · {slot.duration_min} min",
            slot.starts_at, owners[slot.trainer_id])
    return result


def validate(db, student, user, kind, target, proposed, *, pending=None):
    if not proposed or proposed.tzinfo or proposed <= datetime.now():
        raise HTTPException(422, "Choose a future date in the timetable time zone.")
    if kind == "interview_reschedule" and pending:
        lock_decision(db, db.get(Trainer, pending.trainer_id))
    row = db.get(TARGETS[kind], target)
    if not row:
        raise HTTPException(404, "Assignment unavailable.")
    if pending:
        lock_decision(db, row)
    lock_decision(db, student)
    choice = next((o for o in options(db, student, user) if o["kind"] == kind and o["target_id"] == target), None)
    if not choice:
        raise HTTPException(409, "This assignment is no longer eligible.")
    old = choice["original_at"]
    if pending and (old != pending.original_at or choice["trainer_id"] != pending.trainer_id or
                    student.batch_id != pending.batch_id):
        raise HTTPException(409, "The assignment has changed. Ask the student to submit a new request.")
    if proposed == old or (kind != "interview_reschedule" and proposed < old):
        raise HTTPException(422, "Choose a different interview time or a later deadline.")
    if kind == "project_extension":
        if proposed.time() != time.min or (choice["limit"] and proposed.date() > choice["limit"]):
            raise HTTPException(422, "Select a date within the project deadline.")
    if kind == "interview_reschedule":
        check_schedule(db, row.trainer_id, proposed, row.duration_min, student_id=student.id,
                       exclude_slot=row.id, publishing=True)
    if not pending and db.scalar(select(ScheduleChange.id).filter_by(
            student_id=student.id, kind=kind, target_id=target, status="pending")):
        raise HTTPException(409, "A request is already pending for this assignment.")
    return choice, row
