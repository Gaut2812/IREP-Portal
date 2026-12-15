"""Add a fictional cross-college training demo without updating existing rows."""

import datetime

from sqlalchemy import select

from core.database import SessionLocal
from core.security import PLATFORM_TENANT, get_password_hash
from models.schema import (
    Batch, BatchTrainer, Branch, College, Course, DiscussionGroup, GroupMember, GroupMessage, Lesson,
    Notification, ProgramBatch, SessionItem, Student, Trainer, TrainingProgram, User,
)
from routers.training_administration import PROGRAM_BRANCH
from seed.repair_demo_profiles import DEMO_COLLEGE, local_demo_database


def seed_native_training(db):
    local_demo_database()
    original_college = db.get(College, DEMO_COLLEGE)
    trainer_user = db.get(User, "usr_arun_01")
    trainer = db.scalar(select(Trainer).where(
        Trainer.user_id == "usr_arun_01", Trainer.college_id == DEMO_COLLEGE,
    ))
    if not original_college or original_college.code != "DEC" or not trainer or not trainer_user or (
        trainer_user.email, trainer_user.role, trainer_user.college_id
    ) != ("arun.k@demo.edu", "trainer", DEMO_COLLEGE):
        raise RuntimeError("The original fictional college and trainer are required")

    def add(model, id, **fields):
        record = db.get(model, id)
        if record is None:
            record = model(id=id, **fields)
            db.add(record)
            db.flush()
        return record

    college_id = "col_fictional_harbour"
    college = add(College, college_id, college_id=college_id, name="Fictional Harbour Engineering College",
                  code="DEMOHARB", status="active")
    if college.code != "DEMOHARB":
        raise RuntimeError("The fictional college identifier is already in use")
    program_branch = add(Branch, PROGRAM_BRANCH, college_id=PLATFORM_TENANT, name="IREP training", code="IREP")
    if program_branch.college_id != PLATFORM_TENANT:
        raise RuntimeError("The platform branch identifier is already in use")
    program = add(TrainingProgram, "program_fictional_foundations", name="Fictional Engineering Foundations",
                  track="Software Engineering")
    bid = "batch_fictional_foundations"
    batch = add(Batch, bid, branch_id=program_branch.id, college_id=PLATFORM_TENANT,
                name="Fictional Cross-College Cohort", short_name="DEMO-FND", semester=5, academic_year="2026-27",
                track=program.track)
    if batch.college_id != PLATFORM_TENANT or batch.branch_id != program_branch.id:
        raise RuntimeError("The fictional batch identifier is already in use")
    if not db.get(ProgramBatch, batch.id):
        db.add(ProgramBatch(batch_id=batch.id, program_id=program.id, capacity=12))
        db.flush()
    add(BatchTrainer, "bt_fictional_foundations", college_id=PLATFORM_TENANT, batch_id=bid, trainer_id=trainer.id)
    group = add(DiscussionGroup, "grp_fictional_foundations", college_id=PLATFORM_TENANT, batch_id=bid,
                name="Fictional cohort discussion", kind="batch", moderators=trainer_user.name, members_count=3)
    add(GroupMember, "gm_fictional_trainer", college_id=PLATFORM_TENANT,
        group_id=group.id, user_id=trainer_user.id, role="moderator")

    for suffix, affiliation in (("coast", DEMO_COLLEGE), ("harbour", college_id)):
        branch = add(Branch, f"branch_fictional_{suffix}", college_id=affiliation, name="Fictional Software Engineering",
                     code=f"DEMO{suffix.upper()}", track=program.track)
        user_id = f"usr_fictional_{suffix}"
        email = f"learner.{suffix}@demo.invalid"
        account = db.get(User, user_id)
        if account is None:
            account = add(User, user_id, college_id=affiliation, name=f"Fictional Learner {suffix.title()}",
                          email=email, role="student", hashed_password=get_password_hash("password123"))
        if (account.email, account.college_id, account.role) != (email, affiliation, "student"):
            raise RuntimeError("A fictional demo account identifier is already in use")
        learner = add(Student, f"std_fictional_{suffix}", college_id=affiliation, user_id=user_id,
                      register_no=f"DEMO-{suffix.upper()}", branch_id=branch.id, branch=branch.name,
                      batch_id=bid, batch_name=batch.name, semester=5, track=program.track,
                      date_of_birth=datetime.date(2002, 1, 1), readiness_score=0, readiness_band="Not evaluated",
                      readiness_delta=0, attendance_pct=0, streak_days=0, problems_solved=0)
        if learner.user_id != user_id or learner.college_id != affiliation:
            raise RuntimeError("A fictional student identifier is already in use")
        if learner.batch_id == batch.id:
            add(GroupMember, f"gm_fictional_{suffix}", college_id=PLATFORM_TENANT,
                group_id=group.id, user_id=user_id, role="member")
            add(Notification, f"ntf_fictional_training_{suffix}", college_id=affiliation, user_id=user_id,
                kind="learning", title_en="Fictional learning course published", channel="in_app",
                delivery_status="delivered", link="/student/courses/course_fictional_foundations")

    for suffix, title, status in (("foundations", "Engineering problem solving", "published"),
                                  ("draft", "Planning a prototype", "draft")):
        course = add(Course, f"course_fictional_{suffix}", college_id=PLATFORM_TENANT, batch_id=bid,
                     author_trainer_id=trainer.id, title_en=title, description_en="Fictional training exercise.",
                     semester=5, track=program.track, skill_key="dsa", status=status,
                     published_at=datetime.datetime.utcnow() if status == "published" else None)
        add(Lesson, f"lesson_fictional_{suffix}", college_id=PLATFORM_TENANT, course_id=course.id,
            title_en="Define inputs and outputs", body_en="Write a short description of what the solution must produce.")
    add(GroupMessage, "msg_fictional_foundations", college_id=PLATFORM_TENANT, group_id=group.id,
        sender_user_id=trainer_user.id, sender_name=trainer_user.name, sender_role="Trainer",
        sender_initials=trainer_user.avatar_initials, message_text="Welcome to the fictional practice cohort.",
        timestamp_str=datetime.datetime.now().strftime("%I:%M %p"))
    tomorrow = (datetime.datetime.now() + datetime.timedelta(days=1)).replace(hour=10, minute=0, second=0, microsecond=0)
    add(SessionItem, "sess_fictional_foundations", college_id=PLATFORM_TENANT, batch_id=bid,
        title="Fictional engineering workshop", track=program.track, trainer_name=trainer_user.name,
        scheduled_start=tomorrow, scheduled_end=tomorrow + datetime.timedelta(hours=1), status="Scheduled")


def main():
    with SessionLocal.begin() as db:
        seed_native_training(db)
    print("Fictional training demo is available.")


if __name__ == "__main__":
    main()
