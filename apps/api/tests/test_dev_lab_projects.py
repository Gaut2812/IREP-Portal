"""The demo exchange cannot stand in for real assessment evidence."""
import datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import AuditLog, LabPractical, LabPracticalWork, ReadinessConfig, Student

client = TestClient(app)
base = "/api/v1/dev/labs/projects"


def auth(sub, role):
    claims = dict(sub=sub, role=role, college_id="col_demo_001", name="Demo")
    return {"Authorization": f"Bearer {create_access_token(claims)}"}


def test_assignment_scope_snapshot_and_resubmission():
    teacher = auth("usr_arun_01", "trainer")
    other = auth("usr_meena_01", "trainer")
    student = auth("usr_priya_01", "student")
    batch = client.get(base, headers=student).json()["batch"]
    fields = dict(batch=batch, title="Demo", lab="py", tech="Python", program="Software",
                  runtime="", due=str(datetime.date.today()), difficulty="Beginner",
                  instructions="Try this.", criteria="Explain the result.",
                  files=[dict(path="main.py", text="# Starter")])
    assert client.post(base, headers=student, json=fields).status_code == 403
    assert client.post(base, headers=teacher, json=dict(fields, batch="invalid")).status_code == 404
    key = client.post(base, headers=teacher, json=fields).json()["id"]
    assert not client.get(base, headers=other).json()["assignments"]
    url = f"{base}/{key}"
    assert client.post(url + "/start", headers=student).json()["files"] == fields["files"]
    submission = dict(name="Test", project="x", description="Practice", outcomes="Demo only",
                      files=[dict(path="main.py", text="# First")])
    first = client.post(url + "/submit", headers=student, json=submission).json()["id"]
    assert client.post(url + "/submit", headers=student, json=submission).status_code == 409
    row = client.get(base, headers=teacher).json()["progress"]
    row = next(p for p in row if p["assignment"] == key)
    assert "files" not in row["versions"][0]
    evidence = f"{url}/{row['student']}/{first}"
    assert client.get(evidence, headers=other).status_code == 404
    assert client.get(evidence, headers=student).status_code == 403
    review = dict(status="Changes requested", marks=60, feedback="Please revise")
    assert client.post(evidence + "/review", headers=other, json=review).status_code == 404
    assert client.post(evidence + "/review", headers=teacher, json=review).status_code == 200
    submission["files"][0]["text"] = "# Second"
    second = client.post(url + "/submit", headers=student, json=submission).json()["id"]
    assert client.get(evidence, headers=teacher).json()["files"][0]["text"] == "# First"
    assert client.post(evidence + "/review", headers=teacher, json=review).status_code == 409
    approved = f"{url}/{row['student']}/{second}/review"
    assert client.post(approved, headers=teacher, json=dict(review, status="Approved")).status_code == 200
    progress = client.get(base, headers=student).json()["progress"]
    history = next(p for p in progress if p["assignment"] == key)["versions"]
    assert [r["status"] for r in history] == ["Changes requested", "Approved"]
    with SessionLocal() as db:
        db.query(LabPracticalWork).filter_by(practical_id=key).delete()
        db.query(LabPractical).filter_by(id=key).delete()
        db.commit()


def brief(**more):
    batch = client.get(base, headers=auth("usr_priya_01", "student")).json()["batch"]
    return dict(dict(batch=batch, title="Life cycle", lab="py", tech="Python", program="Software", runtime="", due=str(datetime.date.today()),
                     difficulty="Beginner", instructions="Try this.", criteria="Explain.", files=[dict(path="main.py", text="1")]), **more)


@pytest.fixture
def made():
    keys = []
    yield keys
    with SessionLocal() as db:
        db.query(LabPracticalWork).filter(LabPracticalWork.practical_id.in_(keys)).delete(synchronize_session=False)
        db.query(LabPractical).filter(LabPractical.id.in_(keys)).delete(synchronize_session=False)
        db.commit()


teacher, other, student = auth("usr_arun_01", "trainer"), auth("usr_meena_01", "trainer"), auth("usr_priya_01", "student")
work = dict(name="W", project="x", description="d", outcomes="o", files=[dict(path="main.py", text="# mine")])


def test_change_close_reopen_archive_delete(made):
    key = client.post(base, headers=teacher, json=brief()).json()["id"]
    made.append(key)
    url, edit = f"{base}/{key}", {k: v for k, v in brief(title="Better title", instructions="New text").items() if k in ("title", "due", "difficulty", "instructions", "criteria")}
    for who, code in ((student, 403), (other, 404)):
        assert client.put(url, headers=who, json=edit).status_code == code
        assert client.post(url + "/state", headers=who, json=dict(status="closed")).status_code == code
        assert client.delete(url, headers=who).status_code == code
        assert client.get(url + "/history", headers=who).status_code == code
    assert client.put(url, headers=teacher, json=edit).json()["revision"] == 2
    history = client.get(url + "/history", headers=teacher).json()
    assert history["revisions"][0]["brief"]["title"] == "Life cycle" and "files_key" not in history["revisions"][0]
    mine = next(a for a in client.get(base, headers=student).json()["assignments"] if a["id"] == key)
    assert mine["title"] == "Better title" and mine["trainer"] and "students" not in mine
    assert client.post(url + "/state", headers=teacher, json=dict(status="closed")).status_code == 200
    assert client.post(url + "/start", headers=student).status_code == 409
    yesterday = str(datetime.date.today() - datetime.timedelta(days=1))
    assert client.post(url + "/state", headers=teacher, json=dict(status="open", due=yesterday)).status_code == 422
    assert client.post(url + "/state", headers=teacher, json=dict(status="open")).status_code == 200
    assert client.post(url + "/start", headers=student).json()["files"][0]["text"] == "1"  # The starter files stayed.
    done = client.post(url + "/submit", headers=student, json=work).json()["id"]
    assert client.delete(url, headers=teacher).status_code == 409  # Submitted work is never deleted.
    row = next(p for p in client.get(base, headers=teacher).json()["progress"] if p["assignment"] == key)
    review = f"{url}/{row['student']}/{done}/review"
    assert client.post(review, headers=teacher, json=dict(status="Changes requested", marks=55, feedback="Add tests")).status_code == 200
    client.post(url + "/state", headers=teacher, json=dict(status="closed"))
    assert client.post(url + "/submit", headers=student, json=work).status_code == 200  # Asked for, so it is still accepted.
    versions = next(p for p in client.get(base, headers=student).json()["progress"] if p["assignment"] == key)["versions"]
    assert (versions[0]["marks"], versions[0]["feedback"], versions[0]["revision"]) == (55, "Add tests", 2) and versions[0]["reviewed"]
    assert client.post(url + "/state", headers=teacher, json=dict(status="archived")).status_code == 200
    assert client.put(url, headers=teacher, json=edit).status_code == 409
    assert any(a["id"] == key for a in client.get(base, headers=student).json()["assignments"])  # Own work stays visible.
    with SessionLocal() as db:
        actions = set(db.scalars(select(AuditLog.action).where(AuditLog.entity_id == key)))
    assert {"lab.practical_changed", "lab.practical_closed", "lab.practical_reopened", "lab.practical_archived"} <= actions


def test_delete_without_submissions_and_selected_students(made):
    batch = brief()["batch"]
    assert client.get(f"{base}/students/{batch}", headers=student).status_code == 403
    assert client.get(f"{base}/students/{batch}", headers=auth("usr_trainer_01", "trainer")).status_code == 404
    names = client.get(f"{base}/students/{batch}", headers=teacher).json()["students"]
    priya = "std_priya_01"
    assert any(s["id"] == priya and s["name"] for s in names) and len(names) > 1
    someone = next(s["id"] for s in names if s["id"] != priya)
    assert client.post(base, headers=teacher, json=brief(students=["std_unknown"])).status_code == 422
    hidden = client.post(base, headers=teacher, json=brief(students=[someone])).json()["id"]
    shown = client.post(base, headers=teacher, json=brief(students=[priya], limits=dict(cpu=1, ram=1, minutes=30, gpu=False))).json()["id"]
    made += [hidden, shown]
    mine = {a["id"]: a for a in client.get(base, headers=student).json()["assignments"]}
    assert shown in mine and hidden not in mine and mine[shown]["limits"]["minutes"] == 30
    assert client.post(f"{base}/{hidden}/start", headers=student).status_code == 404
    assert client.post(f"{base}/{shown}/start", headers=student).status_code == 200
    assert client.delete(f"{base}/{shown}", headers=teacher).status_code == 200
    assert shown not in {a["id"] for a in client.get(base, headers=student).json()["assignments"]}


def test_index_needs_the_same_number_of_queries_for_many_assignments(made):
    from sqlalchemy import event
    from core.database import engine

    def count():
        seen = []
        listen = lambda *a: seen.append(a[2])  # noqa: E731
        event.listen(engine, "before_cursor_execute", listen)
        try:
            assert client.get(base, headers=teacher).status_code == 200
        finally:
            event.remove(engine, "before_cursor_execute", listen)
        return len(seen)
    made.append(client.post(base, headers=teacher, json=brief()).json()["id"])
    count()
    first = count()
    made += [client.post(base, headers=teacher, json=brief()).json()["id"] for _ in range(5)]
    assert count() == first


def test_lab_marks_count_for_readiness_only_when_an_administrator_says_so(made):
    from services import readiness
    with SessionLocal() as db:
        st = db.get(Student, "std_priya_01")
        cfg = ReadinessConfig(id="t", college_id=st.college_id, weights=dict(readiness.DEFAULT_WEIGHTS), version=1)
        assert readiness.PRACTICALS not in readiness.scoring_inputs(db, st, cfg)[1]
        cfg.weights = readiness.rebalance(cfg.weights, 0.2)
        assert abs(sum(cfg.weights.values()) - 1) < 1e-4 and cfg.weights[readiness.PRACTICALS] == 0.2
        # Undoing gives the old weights back.
        assert all(abs(v - readiness.DEFAULT_WEIGHTS[k]) < 1e-4 for k, v in readiness.rebalance(cfg.weights, 0).items())
        had = readiness.practical_marks(db, st)
        key = client.post(base, headers=teacher, json=brief()).json()["id"]
        made.append(key)
        row = dict(college_id=st.college_id, practical_id=key, student_id=st.id, evidence={})
        db.add(LabPracticalWork(id="t1", version=1, status="Changes requested", marks=20, **row))
        db.add(LabPracticalWork(id="t2", version=2, status="Submitted", **row))
        db.flush()
        assert readiness.practical_marks(db, st) == had  # Not approved yet.
        db.get(LabPracticalWork, "t2").status, db.get(LabPracticalWork, "t2").marks = "Approved", 90
        db.flush()
        marks = readiness.practical_marks(db, st)
        assert sorted(marks) == sorted([*had, 90])  # One mark per assignment, the newest version.
        skills, weights = readiness.scoring_inputs(db, st, cfg)
        assert skills[readiness.PRACTICALS] == round(sum(marks) / len(marks)) and weights[readiness.PRACTICALS] == 0.2
        db.rollback()
