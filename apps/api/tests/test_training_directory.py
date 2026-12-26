"""Directory queries exercise real role checks, relationships and published snapshots."""
import datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import (
    ProgramBatch, ReadinessSnapshot, Student, SyllabusModule, SyllabusTopic, TrainingProgram, User,
)
from routers import student_onboarding
from services.readiness import compute_snapshot, latest_snapshot
from services.training_directory import directory
from tests.staff_helpers import management

client = TestClient(app)
base = "/api/v1/admin/training"
batch = "batch_fictional_foundations"
program = "program_fictional_foundations"
staff = management()


def get(path, **params):
    response = client.get(base + path, headers=staff, params=params)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("role,uid", [("student", "usr_priya_01"), ("trainer", "usr_arun_01"),
                                      ("college_admin", "usr_kavitha_01")])
def test_staff_scope(role, uid):
    token = create_access_token({"role": role, "sub": uid, "college_id": "col_demo_001"})
    headers = {"Authorization": "Bearer " + token}
    for path in ["/overview", "/directory-options"] + [
            "/directory/" + kind + suffix for kind in ("students", "trainers", "programs", "batches")
            for suffix in ("", "/missing")]:
        assert client.get(base + path, headers=headers).status_code == 403
    for path in (f"/programs/{program}/details", f"/batches/{batch}/dates"):
        assert client.put(base + path, json={}, headers=headers).status_code == 403


def test_totals_search_and_pagination():
    counts = get("/overview")
    with SessionLocal() as db:
        for kind, source in {
            "students": select(User.id).where(User.role == "student"),
            "trainers": select(User.id).where(User.role == "trainer"),
            "programs": select(TrainingProgram.id), "batches": select(ProgramBatch.batch_id),
        }.items():
            expected = db.scalar(select(func.count()).select_from(source.subquery()))
            assert get("/directory/" + kind, limit=1)["total"] == expected == counts[
                "program_batches" if kind == "batches" else kind]
    first = get("/directory/students", limit=2)
    second = get("/directory/students", limit=2, offset=2)
    assert len({r["id"] for r in first["items"] + second["items"]}) == 4
    assert not get("/directory/students", offset=first["total"])["items"]
    assert get("/directory/students", search="DEMO-HARBOUR", program_id=program,
               college_id="col_fictional_harbour", batch_id=batch)["total"] == 1
    assert get("/directory/students", search="DEMO-HARBOUR", college_id="col_demo_001")["total"] == 0
    assert get("/directory/batches", search="Batch 006")["total"] >= 1
    assert client.get(base + "/directory/students/missing", headers=staff).status_code == 404
    assert client.get(base + "/directory/students?min_score=50&max_score=20", headers=staff).status_code == 422
    assert client.get(base + "/directory/students?limit=101", headers=staff).status_code == 422


def test_program_trainer_and_shared_batch():
    group = get("/directory/batches/" + batch)
    teacher = get("/directory/trainers/trn_arun_01")
    course = get("/directory/programs/" + program)
    assert group["name"] == "Batch 006"
    assert any(t["id"] == teacher["id"] for t in group["trainers"])
    assert any(b["id"] == batch for b in teacher["batches"])
    assert any(b["id"] == batch for b in course["batches"])
    assert any(t["id"] == teacher["id"] for t in course["trainers"])
    assert group["classes"] and group["capacity"] >= group["enrolled"]
    for item, key in ((group, "batch_id"), (teacher, "trainer_id"), (course, "program_id")):
        roster = get("/directory/students", **{key: item["id"]})
        assert roster["total"] == item["enrolled"]
        assert len({s["college"] for s in roster["items"]}) >= 2
    with SessionLocal() as db:
        db.add(SyllabusModule(id="directory_m", title="Foundations", position=1, program_id=program))
        db.flush()
        db.add(SyllabusTopic(id="directory_t", title="Algorithms", position=1, module_id="directory_m"))
        db.flush()
        detail = directory(db, "programs", record_id=program)
        assert any(t["title"] == "Algorithms" for m in detail["syllabus"] for t in m["topics"])


def test_snapshot_breakdown_missing_profile_and_real_zero():
    with SessionLocal() as db:
        student = db.get(Student, "std_priya_01")
        snapshot = latest_snapshot(db, student)
        detail = get("/directory/students/" + student.id)
        assert detail["readiness"] == snapshot.score
        assert detail["snapshot"]["breakdown"] == snapshot.breakdown
        assert detail["coding"]["submissions"] >= detail["coding"]["accepted"]
        assert "projects" in detail and "interviews" in detail
        account = User(id="directory_test", name="No Profile", email="directory@test.invalid",
                       hashed_password="", role="student", college_id=student.college_id, is_active=False)
        db.add(account)
        db.flush()
        item = directory(db, "students", search=account.email)["items"][0]
        assert item["missing_profile"] and item["readiness"] is None and item["status"] == "Inactive"
        learner = Student(id="directory_student", user_id=account.id, register_no="DIR_TEST",
                          college_id=account.college_id, batch_id=batch, attendance_pct=0)
        db.add(learner)
        db.flush()
        assert directory(db, "students", search=account.email, unassessed=True)["total"] == 1
        db.add(ReadinessSnapshot(id="old_score", student_id=learner.id, college_id=learner.college_id,
                                 snapshot_date=datetime.date(2000, 1, 1), score=80))
        db.flush()
        assert compute_snapshot(db, learner).score == 0
        db.flush()
        assert directory(db, "students", search=account.email, unassessed=True)["total"] == 0
        assert directory(db, "students", search=account.email, max_score=0)["items"][0]["readiness"] == 0
        assert directory(db, "students", search=account.email, min_score=1)["total"] == 0


def test_program_choice_limits_eligible_batches():
    from types import SimpleNamespace
    with SessionLocal() as db:
        applicant = SimpleNamespace(semester=5, college_id="col_demo_001", branch_id="unused", program_id=program)
        assert batch in {b.id for b in db.scalars(student_onboarding.eligible_batches(db, applicant))}
        applicant.program_id = "unrelated"
        assert not list(db.scalars(student_onboarding.eligible_batches(db, applicant)))


def test_planning_fields_require_ordered_dates():
    for path in (f"/programs/{program}/details", f"/batches/{batch}/dates"):
        response = client.put(base + path, headers=staff,
                              json={"start_date": "2027-01-05", "end_date": "2027-01-04"})
        assert response.status_code == 422
