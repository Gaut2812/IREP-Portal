"""L41 down (plan M8) and L34: the trainer's results, feedback and score override, retry and the resolution of an
interrupted attempt, the files kept with a submission, and graded lab assessments in the readiness score."""
import datetime
import io
import sys
import zipfile
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from core.database import SessionLocal
from main import app
from models.schema import AuditLog, LabAssessment, LabAssessmentAttempt, Notification, Student
from services import readiness
from services.lab_agent import get_lab_agent
from tests.labs_contract import assert_matches
from tests.test_labs_v15_assessments import (  # noqa: F401  (the fixture is used by name)
    BASE, PRIYA, PRIYA_ID, _err, _h, _running, _sh, _start, assessment,
)

client = TestClient(app)
ARUN = _h("usr_arun_01", "trainer")
MEENA = _h("usr_meena_01", "trainer")                     # teaches other batches
KAVITHA = _h("usr_kavitha_01", "college_admin")
PRIYA_USER = "usr_priya_01"


@pytest.fixture(autouse=True)
def forget_notifications():
    since = datetime.datetime.now() - datetime.timedelta(seconds=1)
    yield
    db = SessionLocal()
    db.execute(delete(Notification).where(Notification.user_id == PRIYA_USER, Notification.created_at >= since,
                                          Notification.kind == "lab"))
    db.commit()
    db.close()


def _submit_all_done(aid):
    sid = _running(aid)
    _sh(sid, "echo '#!/bin/bash' > work/hello.sh && chmod 755 work/hello.sh")
    r = client.post(f"{BASE}/assessments/{aid}/submit", headers=PRIYA)
    assert r.status_code == 200, r.text
    return sid, r.json()


def _priya_row(aid, headers=ARUN):
    r = client.get(f"{BASE}/trainer/assessments/{aid}/results", headers=headers)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "AssessmentResults")
    return next(x for x in r.json()["byStudent"] if x["studentId"] == PRIYA_ID), r.json()


def _notes(title_part):
    db = SessionLocal()
    try:
        return [n.title_en for n in db.execute(select(Notification).where(Notification.user_id == PRIYA_USER)).scalars()
                if title_part in n.title_en]
    finally:
        db.close()


@pytest.mark.link("L41")
def test_results_feedback_and_a_score_change_reach_the_student(assessment):
    _sid, sub = _submit_all_done(assessment)
    row, res = _priya_row(assessment)
    assert row["state"] == "graded" and row["submissionId"] == sub["submissionId"] and row["score"] == 40
    assert [t["status"] for t in row["tasks"]] == ["pass"] * 4
    assert {t["taskId"]: t["passRate"] for t in res["byTask"]}[f"{assessment}_t1"] == 1.0
    others = [x for x in res["byStudent"] if x["studentId"] != PRIYA_ID]
    assert others and all(x["state"] == "open" for x in others)                       # the rest of the batch

    url = f"{BASE}/trainer/submissions/{sub['submissionId']}"
    r = client.patch(url, json={"feedback": "Clean script. Add a usage line next time."}, headers=ARUN)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "SubmissionResult")
    mine = client.get(f"{BASE}/assessments/{assessment}/my-result", headers=PRIYA).json()
    assert mine["trainerFeedback"] == "Clean script. Add a usage line next time." and mine["feedbackBy"] == "Arun Kumar"
    assert _notes("Feedback on your lab assessment")

    _err(client.patch(url, json={"score": 35}, headers=ARUN), 409, "CONFLICT")          # a reason is required
    _err(client.patch(url, json={"score": 99, "reason": "x"}, headers=ARUN), 409, "CONFLICT")
    r = client.patch(url, json={"score": 35, "reason": "Task 3 was done with chmod 777 first"}, headers=ARUN)
    assert r.json()["score"] == 35 and r.json()["overriddenBy"] == "Arun Kumar"
    assert client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["score"] == 35
    assert _notes("score changed")
    db = SessionLocal()
    try:
        att = db.execute(select(LabAssessmentAttempt).where(LabAssessmentAttempt.assessment_id == assessment)).scalar_one()
        assert db.execute(select(AuditLog).where(AuditLog.entity_id == att.id, AuditLog.action == "lab_assessment.override")).first()
    finally:
        db.close()

    z = client.get(f"{url}/files", headers=ARUN)                                    # the files kept at submit
    assert z.status_code == 200 and z.headers["content-type"] == "application/zip"
    names = zipfile.ZipFile(io.BytesIO(z.content)).namelist()
    assert "work/hello.sh" in names and "work/README.md" in names


@pytest.mark.link("L41")
def test_retry_after_a_graded_attempt(assessment):
    _submit_all_done(assessment)
    r = client.post(f"{BASE}/trainer/assessments/{assessment}/retry", json={"studentId": PRIYA_ID}, headers=ARUN)
    assert r.status_code == 204, r.text
    assert client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["state"] == "open"
    assert _notes("take your lab assessment again")
    s = _start(assessment)
    assert s.status_code == 202, s.text
    view = client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()
    assert view["state"] == "in_progress" and view["selfChecksUsed"] == 0
    _err(client.post(f"{BASE}/trainer/assessments/{assessment}/retry", json={"studentId": PRIYA_ID}, headers=ARUN), 409, "CONFLICT")


def test_retry_for_a_student_who_missed_it(assessment):
    db = SessionLocal()
    a = db.get(LabAssessment, assessment)
    a.opens_at, a.closes_at = datetime.datetime.now() - datetime.timedelta(days=2), datetime.datetime.now() - datetime.timedelta(hours=1)
    db.commit()
    db.close()
    assert client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["state"] == "missed"
    assert client.post(f"{BASE}/trainer/assessments/{assessment}/retry", json={"studentId": PRIYA_ID}, headers=ARUN).status_code == 204
    assert client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["state"] == "open"
    r = _start(assessment)                                                          # past closes_at, full time
    assert r.status_code == 202, r.text
    left = datetime.datetime.fromisoformat(r.json()["deadlineAt"]) - datetime.datetime.fromisoformat(r.json()["startedAt"])
    assert left.total_seconds() / 60 >= 44


@pytest.mark.link("L41")
def test_an_interrupted_attempt_is_graded_from_the_last_check(assessment):
    sid = _running(assessment)
    _sh(sid, "echo '#!/bin/bash' > work/hello.sh")
    client.post(f"{BASE}/assessments/{assessment}/self-check", headers=PRIYA)       # tasks 1, 2 and 4 pass: 25
    get_lab_agent().stop(sid)                                                         # the lab is lost
    assert client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["state"] == "interrupted"
    row, _ = _priya_row(assessment)
    assert row["state"] == "interrupted"
    att_id = client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()["attemptId"]

    r = client.post(f"{BASE}/trainer/attempts/{att_id}/resolve", json={"action": "grade_last_check"}, headers=ARUN)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "Attempt")
    assert r.json()["state"] == "graded" and r.json()["resolution"] == "grade_last_check"
    result = client.get(f"{BASE}/assessments/{assessment}/my-result", headers=PRIYA).json()
    assert result["score"] == 25 and [t["status"] for t in result["tasks"]] == ["pass", "pass", "fail", "pass"]
    assert _notes("was graded")
    _err(client.post(f"{BASE}/trainer/attempts/{att_id}/resolve", json={"action": "retry"}, headers=ARUN), 409, "CONFLICT")


def test_grade_from_last_check_needs_a_check_and_retry_resolves_instead(assessment):
    sid = _running(assessment)
    get_lab_agent().stop(sid)
    client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA)
    att_id = client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()["attemptId"]
    _err(client.post(f"{BASE}/trainer/attempts/{att_id}/resolve", json={"action": "grade_last_check"}, headers=ARUN), 409, "CONFLICT")
    r = client.post(f"{BASE}/trainer/attempts/{att_id}/resolve", json={"action": "retry", "note": "Server restart"}, headers=ARUN)
    assert r.json() == {**r.json(), "state": "interrupted", "resolution": "retry"}
    assert _start(assessment).status_code == 202


def test_trainer_actions_are_for_their_own_batches_only(assessment):
    _sid, sub = _submit_all_done(assessment)
    for method, path, body in [("get", f"/trainer/assessments/{assessment}/results", None),
                               ("patch", f"/trainer/submissions/{sub['submissionId']}", {"feedback": "x"}),
                               ("post", f"/trainer/assessments/{assessment}/retry", {"studentId": PRIYA_ID}),
                               ("get", f"/trainer/submissions/{sub['submissionId']}/files", None)]:
        kw = {"json": body} if body is not None else {}
        assert getattr(client, method)(BASE + path, headers=MEENA, **kw).status_code == 404, path       # not 403
        assert getattr(client, method)(BASE + path, headers=PRIYA, **kw).status_code == 403, path       # wrong role
        assert getattr(client, method)(BASE + path, headers=_h("usr_other_01", "trainer", "col_other_999"), **kw).status_code == 404


@pytest.mark.link("L34")
def test_graded_lab_assessments_feed_readiness(assessment):
    db = SessionLocal()
    try:
        priya = db.get(Student, PRIYA_ID)
        base_cloud = readiness.student_skills(db, priya)["cloud"]
        before = readiness.lab_assessment_pcts(db, priya)
    finally:
        db.close()
    r = client.get(f"{BASE}/students/{PRIYA_ID}/lab-readiness-input", headers=PRIYA)
    assert_matches(r.json(), "LabReadinessInput")
    assert r.json()["gradedCount"] == len(before)

    _submit_all_done(assessment)                                                    # 40 of 40
    after = client.get(f"{BASE}/students/{PRIYA_ID}/lab-readiness-input", headers=PRIYA).json()
    assert after["gradedCount"] == len(before) + 1
    assert after["avgPct"] == round((sum(before) + 100) / (len(before) + 1), 1)
    assert client.get(f"{BASE}/students/{PRIYA_ID}/lab-readiness-input", headers=ARUN).json() == after
    assert client.get(f"{BASE}/students/{PRIYA_ID}/lab-readiness-input", headers=KAVITHA).status_code == 403   # college: readiness screens only (master 6b74867)
    assert client.get(f"{BASE}/students/{PRIYA_ID}/lab-readiness-input", headers=MEENA).status_code == 404
    assert client.get(f"{BASE}/students/{PRIYA_ID}/lab-readiness-input", headers=_h("usr_cse_2_001_6c05", "student")).status_code == 404

    db = SessionLocal()
    try:
        priya = db.get(Student, PRIYA_ID)
        snap = readiness.compute_snapshot(db, priya, persist=False)
        cloud = next(r for r in snap.breakdown if r["key"] == "cloud")["value"]
        assert cloud == round((2 * base_cloud + after["avgPct"]) / 3)                 # labs are a third of Cloud & DevOps
        db.rollback()
    finally:
        db.close()


def test_practice_labs_and_the_seeded_demo_keep_readiness_as_it_was():
    db = SessionLocal()
    try:
        priya = db.get(Student, PRIYA_ID)
        assert readiness.lab_assessment_pcts(db, priya) == [84.0]                     # Shell scripting basics, 42/50
        snap = readiness.compute_snapshot(db, priya, persist=False)
        assert (snap.score, snap.band) == (74, "Nearly Ready")
        db.rollback()
    finally:
        db.close()
