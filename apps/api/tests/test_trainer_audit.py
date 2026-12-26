"""Trainer integration checks. Use only a disposable migrated and seeded database."""
import datetime
import uuid

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from core.database import SessionLocal, get_db
from core.security import TokenPayload, create_access_token
from main import app
from models.schema import (
    AtRiskFlag, Batch, BatchTrainer, Notification, SessionAttendance,
    SessionItem, Student, Trainer, User, SprintTask,
)
from services import at_risk, readiness
from services.trainer_dashboard import build_trainer_dashboard
from services.training_scope import assigned_batches, batch_students

client = TestClient(app)
arun = TokenPayload(sub="usr_arun_01", role="trainer", college_id="col_demo_001", name="Arun Kumar")
base = "/api/v1/trainer/"


def headers(user=arun, *, expired=False):
    ttl = datetime.timedelta(minutes=-5 if expired else 5)
    return {"Authorization": "Bearer " + create_access_token(user.model_dump(), expires_delta=ttl)}


@pytest.fixture
def db(monkeypatch):
    with SessionLocal() as session:
        monkeypatch.setitem(app.dependency_overrides, get_db, lambda: session)
        monkeypatch.setattr(session, "commit", session.flush)
        yield session


def get(path):
    r = client.get(base + path, headers=headers())
    assert r.status_code == 200, r.text
    return r.json()


def test_permissions_and_counts(db):
    assert client.get(base + "dashboard", headers=headers(expired=True)).status_code == 401
    assert client.get("/api/v1/admin/training/directory/students", headers=headers()).status_code == 403
    trainer = db.get(Trainer, "trn_arun_01")
    ids = set(db.scalars(assigned_batches(trainer).with_only_columns(Batch.id)))
    other = db.scalar(select(Batch.id).where(Batch.id.not_in(ids), Batch.is_active.is_(True)))
    assert other and client.get(base + f"batches/{other}/roster", headers=headers()).status_code == 404
    groups = get("batches")["batches"]
    assert {b["id"] for b in groups} == ids
    roster = list(db.scalars(batch_students().where(Student.batch_id.in_(ids))))
    k = get("dashboard")["kpis"]
    assert k["active_batches"] == {"value": len(ids), "students": len({s.id for s in roster}),
                                   "colleges": len({s.college_id for s in roster})}
    assert k["pending_code_reviews"]["value"] == get("reviews")["counts"]["pending"]
    assert len(get("approvals/labs")["approvals"]) == get("approvals")["counts"]["lab_access"]
    assert {s["student_id"] for s in get("reports")["students"]} == {s.id for s in roster}


def test_single_empty_and_unassigned_groups(db):
    trainer = db.get(Trainer, "trn_arun_01")
    for link in db.scalars(select(BatchTrainer).filter_by(trainer_id=trainer.id)):
        if link.batch_id != "batch_fictional_foundations":
            db.delete(link)
    db.flush()
    group = db.get(Batch, "batch_fictional_foundations")
    assert get("dashboard")["kpis"]["active_batches"]["value"] == 1
    for st in db.scalars(select(Student).filter_by(batch_id=group.id)):
        st.batch_id = None
    db.flush()
    assert get("dashboard")["batch_readiness"][0]["score"] is None
    assert get("batches/" + group.id + "/roster")["students"] == []
    group.is_active = False
    db.flush()
    dashboard = get("dashboard")
    assert dashboard["kpis"]["active_batches"]["value"] == 0
    assert not dashboard["today_schedule"]["items"] and not get("reports")["students"]


def test_no_phantom_scores_or_notifications(db):
    dashboard = get("dashboard")
    flags = get("at-risk")
    risk = dashboard["kpis"]["at_risk_students"]
    assert risk["value"] == len({r["student_id"] for r in flags["flags"]})
    for row in flags["flags"]:
        st = db.get(Student, row["student_id"])
        snap = readiness.latest_snapshot(db, st)
        assert row["score"] == (snap.score if snap else None)
    links = ["/parent/messages?flag_id=" + row["id"] for row in flags["flags"]]
    count = db.scalar(select(func.count(func.distinct(Notification.user_id))).where(
        Notification.link.in_(links), Notification.kind == "alert", Notification.delivery_status == "delivered"))
    assert risk["parents_notified"] == flags["summary"]["parents_alerted"] == count


def test_real_date_and_cancelled_sessions(db):
    from routers.attendance import override, OverrideIn
    trainer = db.get(Trainer, "trn_arun_01")
    st = db.get(Student, "std_priya_01")
    before = readiness.attendance_counts(db, st)
    when = datetime.datetime(2044, 7, 6, 10)
    d = build_trainer_dashboard(db, trainer, arun, now=when)
    assert d["today_schedule"]["date"] == "2044-07-06" and not d["today_schedule"]["items"]
    item = SessionItem(id="audit_" + uuid.uuid4().hex, college_id=st.college_id, batch_id=st.batch_id,
                       title="Cancelled", status="Cancelled", scheduled_start=when,
                       scheduled_end=when + datetime.timedelta(hours=1))
    db.add(item)
    db.flush()
    db.add(SessionAttendance(id="att_" + uuid.uuid4().hex, student_id=st.id, college_id=st.college_id,
                             session_id=item.id, status="Absent", minutes_present=0))
    db.flush()
    assert readiness.attendance_counts(db, st) == before
    assert build_trainer_dashboard(db, trainer, arun, now=when)["kpis"]["today_attendance"]["sessions"] == 0
    with pytest.raises(HTTPException) as denial:
        override(item.id, OverrideIn(student_id=st.id, status="Present", reason="Correction"), arun, db)
    assert denial.value.status_code in (404, 409)


def test_parent_call_needs_consent_even_on_deferred_delivery(db):
    from services.consent import record
    st = db.get(Student, "std_priya_01")
    flag = AtRiskFlag(id="audit_" + uuid.uuid4().hex, student_id=st.id, college_id=st.college_id,
                      batch_id=st.batch_id, status="open", reason_key="missed_sessions", reason_text="Check attendance",
                      severity="medium", suggested_action="parent_call", flagged_on=datetime.date.today())
    db.add(flag)
    db.flush()
    record(db, college_id=st.college_id, student_id=st.id, purpose="parent_data_processing",
           granted_by="usr_ramesh_01", status="withdrawn", method="in_app")
    db.flush()
    assert at_risk._deliver_parent_call(db, flag, arun.sub) == 0
    assert not flag.parent_notified
    record(db, college_id=st.college_id, student_id=st.id, purpose="parent_data_processing",
           granted_by="usr_ramesh_01", status="granted", method="in_app")
    db.flush()
    assert at_risk._deliver_parent_call(db, flag, arun.sub) == 1
    db.flush()
    assert at_risk._deliver_parent_call(db, flag, arun.sub) == 0
    assert "usr_ramesh_01" in at_risk.delivered_parents(db, [flag])[flag.id]
    from types import SimpleNamespace
    from services.notifications import _deliver_queued_notification
    sms = db.scalar(select(Notification).filter_by(channel="sms", link="/parent/messages?flag_id=" + flag.id))
    sms.delivery_status = "queued"
    record(db, college_id=st.college_id, student_id=st.id, purpose="parent_data_processing",
           granted_by="usr_ramesh_01", status="withdrawn", method="in_app")
    db.flush()
    _deliver_queued_notification(db, SimpleNamespace(payload={"notification_id": sms.id}))
    assert sms.delivery_status == "suppressed"


def test_missing_inputs_and_unrelated_task_are_not_risk_evidence(db):
    st = db.scalar(select(Student).filter_by(user_id="usr_fictional_harbour"))
    now = datetime.datetime.utcnow()
    st.readiness_score, st.attendance_pct = 0, 0
    task = db.scalar(select(SprintTask).filter_by(column_name="in_progress"))
    task.assignee_initials = db.get(User, st.user_id).avatar_initials
    task.updated_at = now - datetime.timedelta(days=100)
    task.college_id = st.college_id
    db.flush()
    assert at_risk.evaluate_student(db, st, at_risk.get_rules(db, st.college_id), now) == []


def test_project_cross_college_membership_and_review(db):
    learner = db.scalar(select(Student).filter_by(user_id="usr_fictional_harbour"))
    assert learner.college_id != arun.college_id
    assert learner.id in {row["student_id"] for row in get("projects")["students"]}
    member = headers(TokenPayload(sub=learner.user_id, role="student", college_id=learner.college_id, name="Member"))
    outsider = headers(TokenPayload(sub="usr_priya_01", role="student", college_id=arun.college_id, name="Other"))
    team = client.post(base + "projects", headers=headers(), json={
        "name": "Audit", "project_title": "Register checks", "member_ids": [learner.id]})
    assert team.status_code == 201, team.text
    url = "/api/v1/teams/" + team.json()["id"]
    assert client.get(url + "/board", headers=member).status_code == 200
    assert client.get(url + "/board", headers=outsider).status_code == 404
    data = {"title": "Submit checks", "assignee_student_id": learner.id}
    res = client.post(url + "/tasks", headers=headers(), json=data)
    assert res.status_code == 201, res.text
    task = res.json()["task_id"]
    move = f"/api/v1/tasks/{task}/move"
    assert client.patch(move, headers=outsider, json={"column": "in_progress"}).status_code == 404
    assert client.patch(move, headers=member, json={"column": "in_progress"}).status_code == 200
    evidence = {"column": "code_review", "submission": "Check record 123"}
    assert client.patch(move, headers=member, json=evidence).status_code == 200
    assert client.patch(move, headers=member, json=evidence).status_code == 409
    assert client.patch(move, headers=headers(), json={"column": "done", "feedback": "Validated"}).status_code == 200
    assert db.get(SprintTask, task).work_submissions[-1]["feedback"] == "Validated"
    assert next(p for p in get("projects")["projects"] if p["id"] == team.json()["id"])["progress_pct"] == 100
    learner.batch_id = None
    db.flush()
    assert client.get(url + "/board", headers=member).status_code == 404


def test_zero_is_a_score_and_improvement_removes_the_trigger(db):
    st = db.get(Student, "std_priya_01")
    snap = readiness.latest_snapshot(db, st)
    cfg = at_risk.get_rules(db, st.college_id)
    for value in (0, 100):
        snap.score = value
        db.flush()
        roster = get(f"batches/{st.batch_id}/roster")["students"]
        assert next(s for s in roster if s["id"] == st.id)["readiness_score"] == value
        hits = at_risk.evaluate_student(db, st, cfg, datetime.datetime.utcnow())
        assert any(hit["reason"] == "low_score" for hit in hits) == (value < cfg.score_below)

def test_report_respects_period_and_distinguishes_zero_from_missing(db):
    from routers.monthly_cards import _rows_from_data
    st = db.get(Student, "std_priya_01")
    snapshot = readiness.latest_snapshot(db, st)
    snapshot.score = 0
    db.flush()
    latest = snapshot.snapshot_date
    current = _rows_from_data(db, st, None, latest.year, latest.month)
    assert current[1]["curr"] == "0"
    previous = _rows_from_data(db, st, None, 1990, 1)
    for row in previous[1:]:
        assert row["curr"] == "-" and row["status_en"] == "Not evaluated"
    assert client.get(base + "reports?month=9999-12", headers=headers()).status_code == 422

def test_trainer_alert_follows_assignment_and_parent_needs_delivery(db):
    st = db.scalar(select(Student).filter_by(user_id="usr_fictional_harbour"))
    flag = AtRiskFlag(id="audit_" + uuid.uuid4().hex, student_id=st.id, college_id=st.college_id,
                      batch_id=st.batch_id, status="open", reason_key="low_attendance", reason_text="Attendance 62.5%",
                      severity="medium", suggested_action="mentor", flagged_on=datetime.date.today())
    db.add(flag)
    db.flush()
    assert at_risk.notify_batch_trainers(db, [flag]) >= 1
    db.flush()
    assert db.scalar(select(Notification.id).filter_by(user_id=arun.sub, college_id=arun.college_id,
                     body_en=flag.reason_text, link="/trainer/at-risk"))
    assert "62.5%" in at_risk.reason_text(flag.reason_key, flag.reason_text, "ta")
    st.batch_id = None
    db.flush()
    assert at_risk.notify_batch_trainers(db, [flag]) == 0
    priya = db.get(Student, "std_priya_01")
    flag.student_id, flag.college_id, flag.batch_id = priya.id, priya.college_id, priya.batch_id
    flag.parent_notified = True
    db.flush()
    parent = headers(TokenPayload(sub="usr_ramesh_01", role="parent", college_id=priya.college_id, name="Ramesh"))
    alerts = client.get("/api/v1/parent/overview", headers=parent).json()["support_alerts"]
    assert flag.id not in {a["id"] for a in alerts}
