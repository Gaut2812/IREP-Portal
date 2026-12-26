"""Native student audit. Run only on an isolated, freshly seeded database."""
import datetime
import uuid

from fastapi.testclient import TestClient
from sqlalchemy import select, func

from core.config import settings
from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import (Certificate, CodingSubmission, SessionAttendance, Student,
                           StudentProject, User)

client = TestClient(app)
root = "/api/v1/student"


def auth(uid="usr_priya_01", role="student", college="col_demo_001"):
    token = create_access_token({"sub": uid, "role": role, "college_id": college})
    return {"Authorization": "Bearer " + token}


def test_profile_ownership_and_role(monkeypatch):
    path = root + "/portfolio"
    with SessionLocal() as db:
        other = db.scalar(select(User).where(User.role == "student", User.id != "usr_priya_01",
                          User.college_id == "col_demo_001").join(Student, User.id == Student.user_id))
        project = StudentProject(id="audit_" + uuid.uuid4().hex, college_id="col_demo_001",
            student_id="std_priya_01", title="Owned", description="Student work", github_url="https://example.org")
        db.add(project)
        db.commit()
        url = path + "/projects/" + project.id
        try:
            assert client.put(url, headers=auth(other.id), json={"title": "Changed"}).status_code == 404
            assert client.delete(url, headers=auth(other.id)).status_code == 404
            assert client.get(path, headers=auth("usr_arun_01", "trainer")).status_code == 403
            expired = create_access_token({"sub": "usr_priya_01", "role": "student", "college_id": "col_demo_001"},
                                          expires_delta=datetime.timedelta(minutes=-1))
            assert client.get(path, headers={"Authorization": "Bearer " + expired}).status_code == 401
            # Anonymous local demo fallback is explicitly part of the development contract.
            monkeypatch.setattr(settings, "ENVIRONMENT", "production")
            assert client.get(path).status_code == 401
            db.refresh(project)
            assert project.title == "Owned"
        finally:
            db.delete(project)
            db.commit()


def test_unassessed_portfolio_and_program():
    headers = auth("usr_fictional_harbour", college="col_fictional_harbour")
    profile = client.get(root + "/portfolio", headers=headers).json()
    assert profile["student"]["college"] == "Fictional Harbour Engineering College"
    assert profile["student"]["readiness_score"] is None
    assert not profile["certifications"] and profile["stats"]["problems_solved"] == 0
    assert "priya" not in str(profile).lower()
    dashboard = client.get(root + "/dashboard", headers=headers).json()["student"]
    assert dashboard["program"] == "Fictional Engineering Foundations"
    assert dashboard["trainers"] and dashboard["readiness_score"] is None
    assert client.get(root + "/dashboard/why-score", headers=headers).json()["score"] is None


def test_student_project_is_not_a_trainer_decision():
    url = root + "/portfolio/projects"
    body = {"title": "Data project", "description": "Project details", "github_url": "https://github.com/example/repo"}
    created = client.post(url, headers=auth(), json=body).json()["project"]
    try:
        with SessionLocal() as db:
            project = db.get(StudentProject, created["id"])
            assert not project.trainer_verified and not project.trainer_name and not project.trainer_feedback
            project.trainer_verified, project.score_percent = True, 85
            db.commit()
            assert client.put(url + "/" + created["id"], headers=auth(), json={"description": "New evidence"}).is_success
            db.refresh(project)
            assert not project.trainer_verified
    finally:
        client.delete(url + "/" + created["id"], headers=auth())
    assert client.post(url, headers=auth(), json={**body, "github_url": "invalid"}).status_code == 422


def test_dashboard_matches_register_and_latest_data():
    data = client.get(root + "/dashboard", headers=auth()).json()["student"]
    details = client.get(root + "/dashboard/details", headers=auth()).json()
    with SessionLocal() as db:
        counts = dict(db.execute(select(SessionAttendance.status, func.count()).where(
            SessionAttendance.student_id == data["id"]).group_by(SessionAttendance.status)).all())
        total = sum(counts.get(key, 0) for key in ("Present", "Absent", "Partial"))
        assert data["sessions_total"] == total and data["sessions_attended"] == counts["Present"]
        assert data["attendance_pct"] == round(100 * counts["Present"] / total, 2)
        assert details["activity"]["current"] == data["streak_days"]
        assert details["problems"]["in_lab"] == data["problems_solved"]
        earned = set(db.scalars(select(Certificate.id).where(Certificate.student_id == data["id"],
                                                             Certificate.status == "earned")))
        portfolio = client.get(root + "/portfolio", headers=auth()).json()
        assert {c["id"] for c in portfolio["certifications"]} == earned
        assert portfolio["stats"]["problems_solved"] == data["problems_solved"]


def test_repeat_acceptance_counts_once(stub_judge0_result, monkeypatch):
    monkeypatch.setattr(settings, "SUBMISSION_RATE_LIMIT_SECONDS", 0)
    from routers import student
    from core.security import TokenPayload
    user = TokenPayload(sub="usr_priya_01", role="student", college_id="col_demo_001")
    with SessionLocal() as db:
        # Exercise both commits within a rollback-only transaction.
        monkeypatch.setattr(db, "commit", db.flush)
        before = db.scalar(select(func.count(func.distinct(CodingSubmission.problem_id))).where(
            CodingSubmission.student_id == "std_priya_01", CodingSubmission.status == "Accepted",
            CodingSubmission.problem_id != "prob_connected_components"))
        for _ in range(2):
            result = student.submit_code("prob_connected_components", student.CodeSubmitRequest(
                language="python", code="class Solution:\n    def countComponents(self, n, edges):\n        return n - len(edges)"), user, db)
            assert result["status"] == "Accepted"
        assert db.get(Student, "std_priya_01").problems_solved == before + 1


def test_parent_portfolio_respects_withdrawal():
    from core.security import TokenPayload
    from routers.parent import get_parent_portfolio
    from services.consent import record
    from fastapi import HTTPException
    import pytest
    parent = TokenPayload(sub="usr_ramesh_01", role="parent", college_id="col_demo_001")
    with SessionLocal() as db:
        from models.schema import SprintTask
        task = db.scalar(select(SprintTask).filter_by(sprint_id="sprint_phoenix_2", column_name="todo"))
        task.column_name = "done"
        db.flush()
        result = get_parent_portfolio(current_user=parent, db=db)
        assert result["milestone_progress"]["completed_points"] == 21 + task.story_points
        assert result["mentor_evaluation"]["remark"] in set(db.scalars(
            select(StudentProject.trainer_feedback).filter_by(student_id="std_priya_01", trainer_verified=True)))
        record(db, college_id=parent.college_id, student_id="std_priya_01", granted_by=parent.sub,
               purpose="parent_data_processing", status="withdrawn", method="in_app")
        db.flush()
        with pytest.raises(HTTPException) as denial:
            get_parent_portfolio(current_user=parent, db=db)
        assert denial.value.status_code == 403


def test_recruitment_private_summary_matches_student_sources():
    headers = auth("usr_fictional_harbour", college="col_fictional_harbour")
    profile = client.get("/api/v1/recruitment/student/profile", headers=headers).json()
    dash = client.get(root + "/dashboard", headers=headers).json()["student"]
    assert profile["summary"]["program"] == dash["program"]
    assert profile["summary"]["batch"] == dash["batch"]
    assert profile["summary"]["solved"] == dash["problems_solved"]
    assert profile["summary"]["readiness"] is None


def test_duplicate_external_credential():
    key = uuid.uuid4().hex
    body = {"title": "Audit proof", "issuer": "Test Academy", "issued_on": "2024-01-01", "credential_id": key}
    from services.reports import render_pdf
    def post():
        return client.post(root + "/certificates", headers=auth(), data=body,
                           files={"file": ("audit.pdf", render_pdf("Proof", []), "application/pdf")})
    try:
        first = post()
        assert first.status_code == 201 and first.json()["status"] == "pending_proof"
        body["issuer"] = " test academy "
        assert post().status_code == 409
    finally:
        with SessionLocal() as db:
            for proof in db.scalars(select(Certificate).filter_by(credential_id=key)):
                client.delete(root + "/certificates/" + proof.id, headers=auth())


def test_authorized_readiness_views_and_employer_withdrawal(monkeypatch):
    """Publish a new score in a rollback-only transaction and read the actual role endpoints."""
    from core.database import get_db
    from models.schema import SkillScore, RecruitmentProfile
    from services.readiness import refresh_readiness, recompute_attendance, latest_snapshot
    from tests.staff_helpers import management

    student = auth()
    employer = auth("usr_demo_employer", "employer", "irep_platform")
    parent = auth("usr_ramesh_01", "parent")
    college = auth("usr_kavitha_01", "college_admin")
    api = "/api/v1"
    sharing = api + "/recruitment/student"
    with SessionLocal() as db:
        monkeypatch.setitem(app.dependency_overrides, get_db, lambda: db)
        monkeypatch.setattr(db, "commit", db.flush)
        st = db.get(Student, "std_priya_01")
        old = latest_snapshot(db, st).score
        # Exercise a change to an approved scoring input, without inventing a conversion from submissions.
        skill = db.scalar(select(SkillScore).filter_by(student_id=st.id, skill_key="dsa"))
        skill.percentage = 0 if old >= 75 else 100
        st.date_of_birth = datetime.date(2000, 1, 1)
        db.flush()
        recompute_attendance(db, st)
        assert refresh_readiness(db, st)
        db.flush()
        expected = latest_snapshot(db, st).score
        assert expected != old
        dash = client.get(root + "/dashboard", headers=student).json()["student"]
        assert dash["readiness_score"] == expected
        trainer = auth("usr_arun_01", "trainer")
        roster = client.get(api + f"/trainer/batches/{st.batch_id}/roster", headers=trainer).json()
        assert next(s["readiness_score"] for s in roster["students"] if s["id"] == st.id) == expected
        profile = client.get(api + f"/trainer/students/{st.id}", headers=trainer).json()
        assert profile["student"]["readiness_score"] == expected
        assert dash["name"] == db.get(User, st.user_id).name
        parent_kpis = client.get(api + "/parent/overview", headers=parent).json()["kpis"]
        assert parent_kpis["readiness_score"] == expected
        assert parent_kpis["attendance_pct"] == dash["attendance_pct"]
        assert parent_kpis["problems_solved"] == dash["problems_solved"]
        live = client.get(root + "/live", headers=student).json()["attendance_summary"]
        assert live["overall_pct"] == dash["attendance_pct"]
        directory = api + "/admin/training/directory/students/" + st.id
        assert client.get(directory, headers=management()).json()["readiness"] == expected
        assert client.get(directory, headers=student).status_code == 403
        assert client.get(api + "/trainer/batches", headers=student).status_code == 403
        cohort = client.get(api + "/college/readiness", params={"batch_id": st.batch_id}, headers=college)
        assert next(row["score"] for row in cohort.json()["students"] if row["id"] == st.id) == expected
        res = client.post(sharing + "/share", headers=student, json={
            "skills": "Python, SQL", "consent": True, "share_readiness": True})
        assert res.is_success, res.text
        candidate = db.scalar(select(RecruitmentProfile).filter_by(student_id=st.id))
        url = api + "/recruitment/employer/candidates/" + candidate.candidate_id
        shared = client.get(url, headers=employer).json()
        assert shared["readiness"]["score"] == expected
        assert set(shared) == {"candidate_id", "college", "program", "skills", "readiness", "saved", "request_id"}
        assert client.post(sharing + "/revoke", headers=student).is_success
        assert client.get(url, headers=employer).status_code == 404


def test_join_click_does_not_count_and_reconnect_uses_actual_intervals():
    from types import SimpleNamespace
    from models.schema import SessionItem
    from services.live_class import record_join_event, user_presence, finalize_session
    from services.readiness import attendance_counts

    with SessionLocal() as db:
        st = db.get(Student, "std_priya_01")
        before = attendance_counts(db, st)
        start = datetime.datetime.now().replace(microsecond=0) - datetime.timedelta(hours=2)
        end = start + datetime.timedelta(hours=1)
        item = SessionItem(id="audit_" + uuid.uuid4().hex, college_id=st.college_id, batch_id=st.batch_id,
                           title="Attendance audit", scheduled_start=start, scheduled_end=end, duration_min=60)
        db.add(item)
        db.flush()
        meeting = SimpleNamespace(provider="openvidu", started_at=start, ended_at=end)
        record_join_event(db, item, st.user_id, "joined", start, source="portal")
        db.flush()
        assert user_presence(db, item, st.user_id, end, meeting)["minutes_present"] == 0
        assert attendance_counts(db, st) == before
        for event, minute in (("joined", 0), ("left", 23), ("joined", 32), ("left", 54)):
            record_join_event(db, item, st.user_id, event, start + datetime.timedelta(minutes=minute), source="openvidu")
        db.flush()
        presence = user_presence(db, item, st.user_id, end, meeting)
        assert presence["marked_present"] and presence["minutes_present"] == 45
        finalize_session(db, item, meeting, end)
        db.flush()
        assert attendance_counts(db, st) == (before[0] + 1, before[1] + 1)
