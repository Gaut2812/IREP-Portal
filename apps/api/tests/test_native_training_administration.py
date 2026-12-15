import datetime

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select, func
from sqlalchemy.orm import Session
from starlette.requests import Request

from core.database import Base
from core.security import PLATFORM_TENANT, TokenPayload
from models.schema import Branch, College, Notification, Student, StudentApplication, Trainer, User
from routers import content_library, discussions, live, schedule, student_onboarding, trainer_batches, trainer_courses, training_administration
from services.courses import visible_courses
from services.live_sessions import build_student_live


@pytest.fixture(scope="session", autouse=True)
def token_test_users():
    yield


def test_cross_college_onboarding_courses_and_discussions():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        for college_id in ("college_a", "college_b"):
            db.add(College(id=college_id, college_id=college_id, name=college_id, code=college_id, status="active"))
            db.add(Branch(id=f"{college_id}_branch", college_id=college_id, name="Engineering", code="ENG"))
        db.add_all([
            User(id="staff", college_id=PLATFORM_TENANT, name="Staff", email="staff@fixture.invalid",
                 role="irep_admin", hashed_password="fixture"),
            User(id="teacher_a", college_id="college_a", name="Trainer A", email="a@fixture.invalid",
                 role="trainer", hashed_password="fixture"),
            User(id="teacher_b", college_id="college_b", name="Trainer B", email="b@fixture.invalid",
                 role="trainer", hashed_password="fixture"),
        ])
        db.flush()
        db.add_all([
            Trainer(id="trainer_a", college_id="college_a", user_id="teacher_a"),
            Trainer(id="trainer_b", college_id="college_b", user_id="teacher_b"),
        ])
        db.commit()
        staff = TokenPayload(sub="staff", college_id=PLATFORM_TENANT, role="irep_admin")
        trainer = TokenPayload(sub="teacher_a", college_id="college_a", role="trainer", name="Trainer A")
        outsider = TokenPayload(sub="teacher_b", college_id="college_b", role="trainer")
        program = training_administration.create_program(
            training_administration.ProgramIn(name="Engineering foundations", track="Engineering"), staff, db
        )["id"]
        batch_id = training_administration.create_batch(
            program, training_administration.BatchIn(name="Shared batch", short_name="SHARED",
                semester=5, academic_year="2026-27", capacity=2), staff, db,
        )["id"]
        for _ in range(2):
            training_administration.assign_trainer(batch_id, "trainer_a", staff, db)
        request = Request({"type": "http", "method": "POST", "path": "/registration/applications",
                           "headers": [], "client": ("127.0.0.1", 1234)})
        students = []
        for index, college_id in enumerate(("college_a", "college_b", "college_b")):
            email = f"fictional-{index}@fixture.invalid"
            student_onboarding.apply(student_onboarding.ApplicationIn(
                name=f"Fictional learner {index}", email=email, college_id=college_id,
                branch_id=f"{college_id}_branch", semester=5, register_no=f"TEST{index}",
                date_of_birth=datetime.date(2001, 1, 1),
            ), request, db)
            application = db.scalar(select(StudentApplication).where(StudentApplication.email == email))
            student_onboarding.review(application.id, student_onboarding.ReviewIn(
                decision="verified", reason="Verified fictional affiliation"
            ), staff, db)
            if index == 2:
                assert student_onboarding.batches(application.id, staff, db)["items"] == []
                with pytest.raises(HTTPException) as error:
                    student_onboarding.allocate(application.id, student_onboarding.AllocateIn(batch_id=batch_id), staff, db)
                assert error.value.status_code == 409
                db.rollback()
                break
            result = student_onboarding.allocate(
                application.id, student_onboarding.AllocateIn(batch_id=batch_id), staff, db
            )
            student = db.get(Student, result["student_id"])
            assert student.college_id == college_id and student.branch_id == f"{college_id}_branch"
            students.append(student)

        assert {row["id"] for row in trainer_batches.roster(batch_id, trainer, db)["students"]} == {s.id for s in students}
        with pytest.raises(HTTPException) as error:
            trainer_batches.roster(batch_id, outsider, db)
        assert error.value.status_code == 404

        target = students[1]
        learner = TokenPayload(sub=target.user_id, college_id=target.college_id, role="student")
        draft = trainer_courses.create(trainer_courses.CourseIn(
            batch_id=batch_id, title="Structured problem solving", description="Engineering practice", skill_key="dsa",
        ), trainer, db)
        lesson = trainer_courses.add(draft["id"], trainer_courses.LessonIn(
            title="Decompose a problem", body="List inputs and expected output.", duration_min=20,
        ), trainer, db)
        assert draft["id"] not in {course.id for course in visible_courses(db, target)}
        assert content_library._library_lesson(db, lesson["id"]) is None
        trainer_courses.publish(draft["id"], trainer, db)
        assert draft["id"] in {course.id for course in visible_courses(db, target)}
        assert content_library.complete_lesson(lesson["id"], learner, db)["already"] is False
        assert content_library.complete_lesson(lesson["id"], learner, db)["already"] is True
        assert [row["completed"] for row in trainer_courses.detail(draft["id"], trainer, db)["progress"]] == [0, 1]

        group_id = discussions.create_group(discussions.GroupIn(name="Engineering discussion", batch_id=batch_id), trainer, db)["id"]
        msg = discussions.MessageIn(message_text="Read the first lesson.",
                                   client_message_id="5428a8b0-cdd5-4a43-98ec-830157227265")
        first = discussions.post_message(group_id, msg, trainer, db)
        assert first == discussions.post_message(group_id, msg, trainer, db)
        assert discussions.list_groups(learner, db)["groups"][0]["unread"] == 1
        assert discussions.get_messages(group_id, current_user=learner, db=db)["messages"][0]["sender_name"] == "Trainer A"
        assert discussions.list_groups(learner, db)["groups"][0]["unread"] == 0
        discussions.post_message(group_id, discussions.MessageIn(message_text="Lesson complete."), learner, db)
        assert len(discussions.get_messages(group_id, current_user=trainer, db=db)["messages"]) == 2
        assert db.scalar(select(func.count(Notification.id)).where(Notification.user_id == learner.sub,
                                                                  Notification.kind == "message")) == 1
        start = (datetime.datetime.now() + datetime.timedelta(days=1)).replace(hour=9, minute=0)
        proposal = schedule.ProposalIn(
            kind="new", batch_id=batch_id, title="Engineering workshop", start=start,
            end=start + datetime.timedelta(hours=1), reason="Scheduled workshop",
        )
        session_id = schedule.propose(proposal, trainer, db)["session_id"]
        assert live._session_for_user(session_id, learner, db).title == "Engineering workshop"
        assert session_id in str(build_student_live(db, target))
        with pytest.raises(HTTPException) as error:
            schedule.propose(proposal, trainer, db)
        assert error.value.status_code == 409
        db.rollback()
        with pytest.raises(HTTPException) as error:
            live._session_for_user(session_id, outsider, db)
        assert error.value.status_code == 404
        with pytest.raises(HTTPException) as error:
            discussions.get_messages(group_id, current_user=outsider, db=db)
        assert error.value.status_code == 404
        target.batch_id = None
        db.commit()
        with pytest.raises(HTTPException) as error:
            discussions.get_messages(group_id, current_user=learner, db=db)
        assert error.value.status_code == 404
        assert draft["id"] not in {course.id for course in visible_courses(db, target)}
        with pytest.raises(HTTPException) as error:
            live._session_for_user(session_id, learner, db)
        assert error.value.status_code == 404
    engine.dispose()
