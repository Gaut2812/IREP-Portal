"""Each request exercises the same demo identities against a rolled-back transaction."""
from datetime import datetime, time, timedelta
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.database import engine, get_db
from core.security import create_access_token
from main import app
from models.schema import (AuditLog, Notification, SprintTask, Student, ScheduleChange, InterviewSlot,
                           Interview, InterviewBooking, PracticeTest, LabSession, UsageLedger, VirtualLabItem)

client = TestClient(app)
queue = "/api/v1/trainer/approvals"
submit = "/api/v1/student/requests"
sid = "std_priya_01"
college = "col_demo_001"
owner = "trn_arun_01"


def auth(uid, role="student"):
    token = create_access_token({"sub": uid, "role": role, "college_id": "col_demo_001"})
    return {"Authorization": "Bearer " + token}


student = auth("usr_priya_01")
trainer = auth("usr_arun_01", "trainer")
outsider = auth("usr_meena_01", "trainer")


@pytest.fixture()
def database():
    with engine.connect() as connection:
        transaction = connection.begin()
        if connection.dialect.name == "sqlite":
            connection.exec_driver_sql("BEGIN")

        def session():
            with Session(connection, autoflush=False, join_transaction_mode="create_savepoint") as db:
                yield db

        app.dependency_overrides[get_db] = session
        try:
            with Session(connection, join_transaction_mode="create_savepoint") as db:
                yield db
        finally:
            app.dependency_overrides.pop(get_db)
            transaction.rollback()


def peer(db):
    return auth(db.scalar(select(Student.user_id).where(
        Student.id != sid, Student.batch_id == db.get(Student, sid).batch_id)))


def assignment(db, kind):
    day = datetime.combine(datetime.now().date(), time.min) + timedelta(days=8)
    group = db.get(Student, sid).batch_id
    if kind == "project_extension":
        target = db.get(SprintTask, "task_04")
        target.due_on = day.date()
    elif kind == "assessment_extension":
        target = PracticeTest(id="extension-test", college_id=college, batch_ids=[group], title="Extension test",
                              due_at=day, total_questions=1, single_attempt=True)
        db.add(target)
    elif kind == "interview_reschedule":
        target = InterviewSlot(id="move-slot", college_id=college, trainer_id=owner, batch_id=group,
                               starts_at=day, status="booked")
        db.add(target)
        db.flush()
        db.add(Interview(id="move-interview", slot_id=target.id, trainer_id=owner, student_id=sid,
                         college_id=college, scheduled_at=day))
        db.add(InterviewBooking(id="move-booking", slot_id=target.id, student_id=sid,
                                college_id=college, interview_id="move-interview"))
    db.commit()
    return dict(kind=kind, target_id=target.id, requested_for=(day + timedelta(days=2)).isoformat(),
                reason="Request after medical leave")


def count():
    return client.get(queue + "/count", headers=trainer).json()["pending"]


def check(db, key, path, decision):
    url = queue + "/" + path + "/" + key
    params = {"decision": decision, "reason" if path == "labs" else "note": "Reviewed by trainer"}
    assert client.post(url, headers=outsider, json=params).status_code == 404
    assert client.post(url, headers=student, json=params).status_code == 403
    assert client.post(url, headers=trainer, json={"decision": "deny"}).status_code == 422
    notification = select(Notification).where(Notification.link == "/trainer/approvals?request=" + key,
                                                Notification.user_id == "usr_arun_01", Notification.channel == "in_app")
    assert db.scalar(notification).read_at is None
    before = count()
    response = client.post(url, headers=trainer, json=params)
    assert response.status_code == 200, response.text
    assert client.post(url, headers=trainer, json=params).status_code == 409
    assert count() == before - 1
    db.expire_all()
    assert db.scalar(notification).read_at
    assert db.scalar(select(AuditLog).where(AuditLog.entity_id == key, AuditLog.actor_user_id == "usr_arun_01"))
    items = client.get(submit, headers=student).json()["items"]
    item = next(i for i in items if i["id"] == key)
    assert item["decision_note"] == "Reviewed by trainer" and item["decided_at"] and item["decided_by"]
    assert item["status"] == ("approved" if decision == "approve" else "denied")
    assert key not in {i["id"] for i in client.get(submit, headers=peer(db)).json()["items"]}
    assert db.scalar(select(Notification).where(Notification.user_id == "usr_priya_01",
                                                Notification.created_at >= datetime.fromisoformat(item["decided_at"])))
    return item


@pytest.mark.parametrize("kind", ["project_extension", "assessment_extension", "interview_reschedule"])
@pytest.mark.parametrize("decision", ["approve", "deny"])
def test_schedule_request(database, kind, decision):
    db = database
    data = assignment(db, kind)
    key = data["target_id"]
    assert client.post(submit, headers=peer(db), json={**data, "target_id": "unknown"}).status_code == 404
    before = count()
    created = client.post(submit, headers=student, json=data)
    assert created.status_code == 201, created.text
    rid = created.json()["id"]
    assert count() == before + 1
    assert client.post(submit, headers=student, json=data).status_code == 409
    item = check(db, rid, "changes", decision)
    original = datetime.fromisoformat(item["detail"]["original_at"])
    requested = datetime.fromisoformat(data["requested_for"])
    effective = requested if decision == "approve" else original
    if kind == "project_extension":
        assert db.get(SprintTask, key).due_on == effective.date()
    elif kind == "assessment_extension":
        assert db.get(PracticeTest, key).due_at == original
        for user, deadline in ((student, effective), (peer(db), original)):
            tests = client.get("/api/v1/student/tests", headers=user).json()["tests"]
            due = next(t["due_at"] for t in tests if t["id"] == key)
            assert datetime.fromisoformat(due.replace("Z", "+00:00")) == deadline.astimezone()
    else:
        assert db.get(InterviewSlot, key).starts_at == effective
        assert db.get(Interview, "move-interview").scheduled_at == effective


@pytest.mark.parametrize("kind", ["project_extension", "interview_reschedule"])
def test_recheck_deadline_and_interviewer_conflict(database, kind):
    db = database
    data = assignment(db, kind)
    rid = client.post(submit, headers=student, json=data).json()["id"]
    if kind == "project_extension":
        db.get(SprintTask, data["target_id"]).due_on += timedelta(days=1)
    else:
        db.add(InterviewSlot(id="conflicting-slot", college_id=college, trainer_id=owner,
                             starts_at=datetime.fromisoformat(data["requested_for"])))
    db.commit()
    assert client.post(queue + "/changes/" + rid, headers=trainer, json={"decision": "approve"}).status_code == 409
    assert db.get(ScheduleChange, rid).status == "pending"


def test_leave_session_and_lab_quota(database):
    db = database
    options = client.get(submit, headers=student).json()["options"]
    data = dict(kind="leave", target_id="missing-session", reason="College event")
    assert client.post(submit, headers=student, json=data).status_code == 404
    data["target_id"] = next(o["target_id"] for o in options if o["kind"] == "leave")
    created = client.post(submit, headers=student, json=data)
    assert created.status_code == 201, created.text
    check(db, created.json()["id"], "leave", "approve")
    lab = db.get(VirtualLabItem, "lab_cyber_range")
    url = "/api/v1/student/labs/lab_cyber_range/request-access"
    created = client.post(url, headers=student, json={"accept_aup": True, "note": "CTF training"})
    key = created.json()["approval_id"]
    db.add(UsageLedger(id="exhaust", college_id=college, student_id=sid, kind=lab.meter, amount=100000,
                       period=datetime.now().strftime("%Y-%m")))
    db.commit()
    assert client.post(queue + "/labs/" + key, headers=trainer, json={"decision": "approve"}).status_code == 409
    item = check(db, key, "labs", "deny")
    assert item["detail"]["reason"] == "CTF training"
    assert not db.scalar(select(LabSession).filter_by(student_id=sid, lab_id=lab.id, status="running"))


@pytest.mark.skipif(engine.dialect.name != "sqlite", reason="Uses an isolated SQLite snapshot")
def test_two_approvals_apply_once(tmp_path):
    import sqlite3
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier
    from sqlalchemy import create_engine

    path = tmp_path / "race.db"
    with engine.connect() as source, sqlite3.connect(path) as dest:
        source.connection.driver_connection.backup(dest)
    dest.close()
    copy = create_engine("sqlite:///" + path.as_posix(), connect_args={"check_same_thread": False})

    def session():
        with Session(copy, autoflush=False) as db:
            yield db

    app.dependency_overrides[get_db] = session
    try:
        with Session(copy) as db:
            data = assignment(db, "project_extension")
        rid = client.post(submit, headers=student, json=data).json()["id"]
        gate = Barrier(2, timeout=10)

        def approve(_):
            gate.wait()
            return client.post(queue + "/changes/" + rid, headers=trainer, json={"decision": "approve"}).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(approve, range(2))) == [200, 409]
        with Session(copy) as db:
            assert len(db.scalars(select(AuditLog).filter_by(entity_id=rid, action="schedule.approved")).all()) == 1
            assert db.get(SprintTask, data["target_id"]).due_on == datetime.fromisoformat(data["requested_for"]).date()
    finally:
        app.dependency_overrides.pop(get_db)
        copy.dispose()
