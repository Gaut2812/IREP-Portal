import datetime

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select, func
from sqlalchemy.orm import Session
from starlette.requests import Request

from core.database import Base
from core.config import settings
from core.security import PLATFORM_TENANT, TokenPayload
from models.schema import (AtRiskFlag, FlagAction, Batch, BatchTrainer, Branch, College, InterviewBooking, LiveMeeting,
                           Notification, Recording, RecordingView, SessionAttendance, SessionItem, Student,
                           StudentApplication, Trainer, User)
from routers import portfolio, admin_colleges, assessments, content_library, discussions, interviews, live, placement_readiness, projects, schedule, syllabus
from routers import student as student_routes
from routers import student_onboarding, trainer_batches, trainer_courses, training_administration, trainer as trainer_routes
from services.courses import visible_courses
from services.portfolio import portfolio as portfolio_for
from services.live_sessions import build_student_live
from services.readiness import refresh_readiness
from services import livekit, recording as live_recording, storage as storage_service


class _Bucket:
    def signed_url(self, key, expires_seconds=900):
        return f"https://bucket.invalid/{key}?X-Amz-Expires={expires_seconds}"


@pytest.fixture(scope="session", autouse=True)
def token_test_users():
    yield


@pytest.mark.link("L16")
def test_cross_college_onboarding_courses_and_discussions(monkeypatch):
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
        college_actor = TokenPayload(sub="coordinator", college_id="college_b", role="college_admin")
        report = placement_readiness.readiness(batch_id=batch_id, band=None, current_user=college_actor, db=db)
        assert [row["id"] for row in report["students"]] == [students[1].id]
        assert report["summary"]["not_evaluated"] == 1
        assert report["students"][0]["score"] is None
        assert refresh_readiness(db, students[1]) is False
        with pytest.raises(HTTPException) as error:
            trainer_batches.roster(batch_id, outsider, db)
        assert error.value.status_code == 404

        target = students[1]
        target.readiness_score, target.readiness_band = 0, "Needs Support"
        db.commit()
        group = next(row for row in trainer_batches.my_batches(trainer, db)["batches"] if row["id"] == batch_id)
        assert group["avg_readiness"] is None
        assert all(row["readiness_score"] is None for row in trainer_batches.roster(batch_id, trainer, db)["students"])
        learner = TokenPayload(sub=target.user_id, college_id=target.college_id, role="student")
        assessment_id = assessments.create_test(assessments.TestIn(
            title="Shared cohort assessment", duration_min=10, questions=[assessments.QuestionIn(
                question_text="Which integer is even?", option_a="2", option_b="3", option_c="5",
                option_d="7", correct_option="A",
            )],
        ), trainer, db)["id"]
        assessments.publish("test", assessment_id, assessments.PublishIn(batch_ids=[batch_id]), trainer, db)
        assert [item["id"] for item in assessments.student_tests(learner, db)["tests"]] == [assessment_id]
        attempt_id = student_routes.start_or_resume_attempt(assessment_id, learner, db)["attempt_id"]
        result = student_routes.submit_practice_test(
            attempt_id, student_routes.SubmitTestRequest(answers={"1": "A"}), learner, db,
        )
        assert result["score"] == 1 and result["questions_review"] == []
        assert assessments.results("test", assessment_id, trainer, db)["summary"]["done"] == 1
        with pytest.raises(HTTPException) as error:
            assessments.results("test", assessment_id, outsider, db)
        assert error.value.status_code == 404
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
        assert db.scalar(select(func.count(Notification.id)).where(Notification.user_id == learner.sub,
            Notification.kind == "info", Notification.title_en == "New discussion group")) == 1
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
        module_id = syllabus.add_module(batch_id, syllabus.EntryIn(title="Problem solving", position=1), trainer, db)["id"]
        topic_id = syllabus.add_topic(batch_id, module_id, syllabus.EntryIn(title="Define the inputs", position=1), trainer, db)["id"]
        assert syllabus.student_syllabus(learner, db)["syllabus"]["modules"][0]["topics"][0]["id"] == topic_id
        with pytest.raises(HTTPException) as denied:
            syllabus.trainer_syllabus(batch_id, outsider, db)
        assert denied.value.status_code == 404
        monkeypatch.setattr(settings, "LIVE_CLASS_ADAPTER", "livekit")
        monkeypatch.setattr(settings, "LIVEKIT_API_KEY", "test-key")
        monkeypatch.setattr(settings, "LIVEKIT_API_SECRET", "test-secret-0123456789abcdef0123456789")
        monkeypatch.setattr(settings, "LIVEKIT_WS_URL", "wss://live.invalid")
        monkeypatch.setattr("services.quotas.can_store_recording", lambda *args: True)
        monkeypatch.setattr(storage_service, "_recording_factory", lambda: _Bucket())
        start = (datetime.datetime.now() + datetime.timedelta(days=1)).replace(hour=9, minute=0)
        proposal = schedule.ProposalIn(
            kind="new", batch_id=batch_id, title="Engineering workshop", start=start,
            end=start + datetime.timedelta(hours=1), reason="Scheduled workshop", syllabus_topic_id=topic_id,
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
        assert db.get(SessionItem, session_id).syllabus_topic_id == topic_id
        live.join_session(session_id, trainer, db)
        meeting = db.scalar(select(LiveMeeting).where(LiveMeeting.session_id == session_id))
        session = db.get(SessionItem, session_id)
        # the trainer pressed Record; the recorder (LiveKit Egress) reports it is running
        recording, _ = live_recording.start(db, session, meeting, trainer.sub, datetime.datetime.now())
        recording.egress_id = "EG_workshop"
        live_recording.apply_egress(db, recording, {"egressId": "EG_workshop", "status": "EGRESS_ACTIVE"})
        db.commit()
        assert recording.status == "recording"
        publish = syllabus.RecordingIn(title="Workshop replay", description="Worked examples", publish=True)
        with pytest.raises(HTTPException) as processing:
            syllabus.manage_recording(recording.id, publish, trainer, db)
        assert processing.value.status_code == 409
        db.rollback()
        live_recording.apply_egress(db, recording, {"egressId": "EG_workshop", "status": "EGRESS_COMPLETE",
                                                    "fileResults": [{"size": "1048576", "duration": "60000000000"}]})
        db.commit()
        with pytest.raises(HTTPException) as unpublished:
            student_routes.get_recording_url(recording.id, learner, db)
        assert unpublished.value.status_code == 404
        def replays():
            modules = syllabus.student_syllabus(learner, db)["syllabus"]["modules"]
            return modules[0]["topics"][0]["sessions"][0]["recordings"]

        assert replays() == []
        assert syllabus.manage_recording(recording.id, publish, trainer, db)["published"]
        replay = student_routes.get_recording_url(recording.id, learner, db)
        assert replay["url"].startswith("https://bucket.invalid/recordings/")
        assert replays()[0]["published_at"].endswith("Z") and replays()[0]["duration_seconds"] == 60
        assert not replays()[0]["completed"]
        student_routes.update_recording_progress(recording.id, student_routes.RecordingProgressIn(position_seconds=24),
                                                 learner, db)
        assert replays()[0]["position_seconds"] == 24
        student_routes.update_recording_progress(recording.id, student_routes.RecordingProgressIn(position_seconds=60, ended=True),
                                                 learner, db)
        view = db.scalar(select(RecordingView).where(RecordingView.recording_id == recording.id))
        assert view.completed and view.watched_seconds == 60
        assert db.scalar(select(SessionAttendance).where(SessionAttendance.session_id == session_id)) is None
        assert recording.id in str(build_student_live(db, target))

        starts_at = datetime.datetime.now() + datetime.timedelta(minutes=4)
        slot = interviews.create_slot(interviews.SlotCreate(
            starts_at=starts_at, batch_id=batch_id, student_id=target.id), trainer, db)["slot_id"]
        other = TokenPayload(sub=students[0].user_id, college_id=students[0].college_id, role="student")
        assert not interviews.get_my_interviews(current_user=other, db=db)["available_slots"]
        booked = interviews.book(slot, learner, db)
        iv_id = db.get(InterviewBooking, booked["booking_id"]).interview_id
        assert db.scalar(select(Notification.id).where(Notification.user_id == learner.sub,
                                                       Notification.link == "/student/interviews"))
        with pytest.raises(HTTPException) as waiting:
            interviews.interview_room(iv_id, learner, db)
        assert waiting.value.status_code == 409
        db.rollback()
        private_id = interviews.interview_room(iv_id, trainer, db)["session_id"]
        for unauthorized in (other, outsider):
            with pytest.raises(HTTPException) as denied:
                live.get_live_state(private_id, unauthorized, db)
            assert denied.value.status_code == 404
        trainer_join = live.join_session(private_id, trainer, db)
        assert interviews.interview_room(iv_id, learner, db)["session_id"] == private_id
        learner_join = live.join_session(private_id, learner, db)
        assert trainer_join["livekit"]["token"] != learner_join["livekit"]["token"]
        private_meeting = db.scalar(select(LiveMeeting).where(LiveMeeting.session_id == private_id))
        # only the interview's own student and trainer count; anyone else in the room is ignored
        for identity, sid in ((learner.sub, "PA_learner"), (other.sub, "PA_other")):
            livekit.handle_webhook(db, {"event": "participant_joined", "id": f"EV_{sid}",
                                        "room": {"name": private_meeting.external_meeting_id},
                                        "participant": {"identity": identity, "sid": sid}})
        db.commit()
        assert live.end_session(private_id, trainer, db)["attendance"]["present"] == 1
        assert db.scalar(select(SessionAttendance).where(SessionAttendance.session_id == private_id)) is None
        criteria = interviews.trainer_interviews(current_user=trainer, db=db)["rubric"]["criteria"]
        interviews.submit_scores(iv_id, interviews.SubmitScores(
            scores={criterion["key"]: 4 for criterion in criteria}, feedback_en="Clear and structured response."), trainer, db)
        assert interviews.get_my_interviews(current_user=learner, db=db)["latest_interview"]["id"] == iv_id
        flag = AtRiskFlag(id="cross_college_support", college_id=target.college_id, student_id=target.id,
                          batch_id=batch_id, reason_key="low_attendance", reason_text="Attendance 60%",
                          suggested_action="extra_saturday")
        db.add(flag)
        db.commit()
        assert flag.id in {row["id"] for row in trainer_routes.list_at_risk_flags(current_user=trainer, db=db)["flags"]}
        result = trainer_routes.add_flag_action(flag.id, trainer_routes.FlagActionRequest(action_type="note", note="Private support note"), trainer, db)
        assert result["success"] is True
        assert db.get(FlagAction, result["action_id"]).college_id == target.college_id
        assert trainer_routes.get_flag(flag.id, current_user=trainer, db=db)["actions"][-1]["note"] == "Private support note"
        with pytest.raises(HTTPException) as error:
            trainer_routes.get_flag(flag.id, current_user=outsider, db=db)
        assert error.value.status_code == 404
        target.batch_id = None
        db.commit()
        with pytest.raises(HTTPException) as error:
            trainer_routes.get_flag(flag.id, current_user=trainer, db=db)
        assert error.value.status_code == 404
        with pytest.raises(HTTPException) as error:
            discussions.get_messages(group_id, current_user=learner, db=db)
        assert error.value.status_code == 404
        assert draft["id"] not in {course.id for course in visible_courses(db, target)}
        with pytest.raises(HTTPException) as error:
            live._session_for_user(session_id, learner, db)
        assert error.value.status_code == 404
        assert assessments.student_tests(learner, db)["tests"] == []
        with pytest.raises(HTTPException) as denied:
            student_routes.get_recording_url(recording.id, learner, db)
        assert denied.value.status_code == 404
    engine.dispose()


def test_directory_can_open_without_mou_and_assessment_has_a_single_attempt():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        staff = TokenPayload(sub="staff", college_id=PLATFORM_TENANT, role="irep_admin")
        cid = admin_colleges.create_college(admin_colleges.CollegeIn(
            name="Fictional New College", code="NEW", city="Example City", state="Example State",
        ), staff, db)["id"]
        assert student_onboarding.directory(db)["colleges"] == []
        department = admin_colleges.create_department(cid, admin_colleges.DepartmentIn(
            name="Engineering", code="ENG", track="Engineering",
        ), staff, db)
        admin_colleges.set_directory(cid, admin_colleges.DirectoryIn(enabled=True), staff, db)
        assert [college["id"] for college in student_onboarding.directory(db)["colleges"]] == [cid]
        assert db.get(College, cid).status == "onboarding"
        db.add_all([User(id="teacher", college_id=cid, name="Trainer", role="trainer",
                         email="teacher@fixture.invalid", hashed_password="fixture"),
                    User(id="learner", college_id=cid, name="Student", role="student",
                         email="learner@fixture.invalid", hashed_password="fixture"),
                    Batch(id="local_batch", college_id=cid, branch_id=department["id"], name="Batch", short_name="BAT")])
        db.flush()
        db.add_all([Trainer(id="tr", college_id=cid, user_id="teacher"),
                    Student(id="st", college_id=cid, user_id="learner", batch_id="local_batch", register_no="LEARNER")])
        db.flush()
        db.add(BatchTrainer(id="bt", college_id=cid, trainer_id="tr", batch_id="local_batch"))
        db.commit()
        teacher = TokenPayload(sub="teacher", college_id=cid, role="trainer")
        learner = TokenPayload(sub="learner", college_id=cid, role="student")
        test_id = assessments.create_test(assessments.TestIn(
            title="Fictional graded test", duration_min=10, questions=[assessments.QuestionIn(
                question_text="Which number is even?", option_a="2", option_b="3", option_c="5",
                option_d="7", correct_option="A",
            )],
        ), teacher, db)["id"]
        assessments.publish("test", test_id, assessments.PublishIn(batch_ids=["local_batch"]), teacher, db)
        initial = student_routes.start_or_resume_attempt(test_id, learner, db)
        resumed = student_routes.start_or_resume_attempt(test_id, learner, db)
        assert initial["attempt_id"] == resumed["attempt_id"]
        assert "correct_option" not in student_routes.get_practice_test(test_id, learner, db)["questions"][0]
        result = student_routes.submit_practice_test(
            initial["attempt_id"], student_routes.SubmitTestRequest(answers={"1": "A"}), learner, db,
        )
        assert result["score"] == 1 and result["questions_review"] == []
        assert student_routes.submit_practice_test(
            initial["attempt_id"], student_routes.SubmitTestRequest(answers={"1": "B"}), learner, db,
        )["score"] == 1
        with pytest.raises(HTTPException) as error:
            student_routes.start_or_resume_attempt(test_id, learner, db)
        assert error.value.status_code == 409
        db.rollback()

        team = projects.create_project(projects.ProjectIn(
            name="Fictional project team", project_title="Prototype a service", member_ids=["st"]
        ), teacher, db)

        def assigned():
            entries = portfolio_for(db, db.get(Student, "st"))["projects"]
            matching = [p for p in entries if p["team_id"] == team["id"]]
            assert len(matching) == 1
            return matching[0]

        project_id = assigned()["id"]
        assert assigned()["id"] == project_id
        evidence = portfolio.Submission(evidence="Implemented the prototype and tested it.")
        with pytest.raises(HTTPException) as error:
            portfolio.submit_project(project_id, evidence, learner, db)
        assert error.value.status_code == 409
        db.rollback()
        task_id = projects.add_task(team["id"], projects.TaskIn(
            title="Write a prototype", due_on=datetime.date.today(), assignee_student_id="st"
        ), teacher, db)["task_id"]
        projects.move(task_id, projects.MoveRequest(column="in_progress"), learner, db)
        with pytest.raises(HTTPException) as error:
            projects.move(task_id, projects.MoveRequest(column="code_review"), learner, db)
        assert error.value.status_code == 422
        db.rollback()
        projects.move(task_id, projects.MoveRequest(column="code_review", submission="Implemented the prototype."), learner, db)
        with pytest.raises(HTTPException) as error:
            projects.move(task_id, projects.MoveRequest(column="done"), learner, db)
        assert error.value.status_code == 409
        db.rollback()
        projects.move(task_id, projects.MoveRequest(column="done", feedback="The prototype meets the requirements."), teacher, db)
        board = projects.get_board(team["id"], learner, db)
        task = next(column for column in board["columns"] if column["key"] == "done")["tasks"][0]
        assert task["due_on"] == datetime.date.today().isoformat()
        assert task["work_submissions"][0]["feedback"] == "The prototype meets the requirements."
        portfolio.submit_project(project_id, evidence, learner, db)
        assert assigned()["review_state"] == "pending"
        review = portfolio.review_queue(teacher, db)["reviews"][0]
        assert review["project"]["tasks"][0]["submissions"][0]["note"] == "Implemented the prototype."
        portfolio.review_project(project_id, portfolio.Review(
            submission_id=review["submission_id"], score=91, decision="approved", feedback="Well tested."
        ), teacher, db)
        assert assigned()["score_percent"] == 91 and assigned()["trainer_verified"]
        with pytest.raises(HTTPException) as error:
            portfolio.delete_portfolio_project(project_id, learner, db)
        assert error.value.status_code == 403
    engine.dispose()
