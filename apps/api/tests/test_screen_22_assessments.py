"""Screen 22 · Assessments: problems and tests down to 24 and 23 and results back (L13);
the IREP bank from 46 (L37). Spec: docs/screens/22-assessments.md"""
import datetime
import sys
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from core.database import SessionLocal
from core.security import PLATFORM_TENANT, create_access_token
from main import app
from models.schema import Notification, Student

client = TestClient(app)


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


ARUN, MEENA, PRIYA = _h("usr_arun_01", "trainer"), _h("usr_meena_01", "trainer"), _h("usr_priya_01", "student")
STAFF = _h("usr_irep_staff_01", "irep_admin", PLATFORM_TENANT)
PRIYA_BATCH = "bat_aids_s5_aids"
PROBLEM = {"title": "Count vowels", "statement": "Read a line and print how many vowels it has.", "constraints": "length <= 1000",
           "difficulty": "Easy", "topic": "Strings", "trainer_notes": "Remind them about uppercase vowels.",
           "cases": [{"name": "Sample", "input_data": "hello", "expected_output": "2"},
                     {"name": "Upper", "input_data": "AEIOU", "expected_output": "5", "is_hidden": True}]}
TEST = {"title": "Quick aptitude", "duration_min": 10, "questions": [
    {"question_text": "2 + 2 * 2 = ?", "option_a": "6", "option_b": "8", "option_c": "4", "option_d": "10", "correct_option": "A"},
    {"question_text": "Next in 2, 4, 8, ?", "option_a": "10", "option_b": "12", "option_c": "16", "option_d": "14", "correct_option": "C"}]}


def _other_batch_student():
    db = SessionLocal()
    try:
        st = db.execute(select(Student).where(Student.college_id == "col_demo_001", Student.batch_id == "bat_cse_s2")).scalars().first()
        return _h(st.user_id, "student")
    finally:
        db.close()


@pytest.fixture(autouse=True)
def restore():
    yield
    from seed.seed_screen22 import seed_screen22
    db = SessionLocal()
    try:
        seed_screen22(db)
        db.commit()
    finally:
        db.close()


@pytest.mark.link("L13")
def test_problem_goes_down_to_the_batch_and_results_come_back(stub_judge0_result):
    pid = client.post("/api/v1/trainer/assessments/problems", json=PROBLEM, headers=ARUN).json()["id"]
    assert all(p["id"] != pid for p in client.get("/api/v1/student/coding", headers=PRIYA).json()["problems"])   # draft
    assert client.get(f"/api/v1/student/coding/{pid}", headers=PRIYA).status_code == 404
    due = (datetime.datetime.now() + datetime.timedelta(days=3)).replace(microsecond=0).isoformat()
    pub = client.post(f"/api/v1/trainer/assessments/problem/{pid}/publish", json={"batch_ids": [PRIYA_BATCH], "due_at": due}, headers=ARUN)
    assert pub.status_code == 200 and pub.json()["status"] == "published" and pub.json()["notified"] > 0
    assert any(p["id"] == pid for p in client.get("/api/v1/student/coding", headers=PRIYA).json()["problems"])
    detail = client.get(f"/api/v1/student/coding/{pid}", headers=PRIYA).json()
    assert detail["trainer_notes"] == "Remind them about uppercase vowels."                          # notes travel down
    other = _other_batch_student()
    assert client.get(f"/api/v1/student/coding/{pid}", headers=other).status_code == 404               # not their batch
    assert client.post(f"/api/v1/student/coding/{pid}/submit", json={"code": "x", "language": "python"}, headers=other).status_code == 404

    client.put(f"/api/v1/trainer/assessments/problem/{pid}/notes", json={"trainer_notes": "Use str.lower()."}, headers=ARUN)
    assert client.get(f"/api/v1/student/coding/{pid}", headers=PRIYA).json()["trainer_notes"] == "Use str.lower()."
    before = client.get("/api/v1/student/dashboard", headers=PRIYA).json()["student"]["problems_solved"]
    sub = client.post(f"/api/v1/student/coding/{pid}/submit",
                      json={"code": "def solve():\n    s = input()\n    print(sum(c in 'aeiouAEIOU' for c in s))\n", "language": "python"}, headers=PRIYA)
    assert sub.status_code == 200
    # The fixed mock supports only the connected-components task and rejects this submission.
    assert sub.json()["status"] == "Wrong Answer"
    after = client.get("/api/v1/student/dashboard", headers=PRIYA).json()["student"]["problems_solved"]
    assert after == before
    res = client.get(f"/api/v1/trainer/assessments/problem/{pid}/results", headers=ARUN).json()
    priya = next(r for r in res["students"] if r["student_id"] == "std_priya_01")
    assert priya["attempts"] == 1 and priya["result"] and res["summary"]["attempted"] == 1
    assert all(r["batch"] for r in res["students"])
    db = SessionLocal()
    try:
        assert db.execute(select(Notification).where(Notification.user_id == "usr_priya_01", Notification.link == f"/student/coding/{pid}")).first()
    finally:
        db.close()

    assert client.post(f"/api/v1/trainer/assessments/problem/{pid}/unpublish", headers=ARUN).json()["status"] == "draft"
    assert client.get(f"/api/v1/student/coding/{pid}", headers=PRIYA).status_code == 404


@pytest.mark.link("L13")
def test_test_goes_down_and_the_score_comes_back():
    tid = client.post("/api/v1/trainer/assessments/tests", json=TEST, headers=ARUN).json()["id"]
    assert all(t["id"] != tid for t in client.get("/api/v1/student/tests", headers=PRIYA).json()["tests"])
    assert client.get(f"/api/v1/student/tests/{tid}", headers=PRIYA).status_code == 404
    client.post(f"/api/v1/trainer/assessments/test/{tid}/publish", json={"batch_ids": [PRIYA_BATCH]}, headers=ARUN)
    assert any(t["id"] == tid for t in client.get("/api/v1/student/tests", headers=PRIYA).json()["tests"])
    att = client.post(f"/api/v1/student/tests/{tid}/attempts", headers=PRIYA).json()
    out = client.post(f"/api/v1/student/tests/attempts/{att['attempt_id']}/submit", json={"answers": {"1": "A", "2": "B"}}, headers=PRIYA)
    assert out.status_code == 200
    res = client.get(f"/api/v1/trainer/assessments/test/{tid}/results", headers=ARUN).json()
    priya = next(r for r in res["students"] if r["student_id"] == "std_priya_01")
    assert priya["score"] == "1/2" and priya["done"]
    assert next(t for t in client.get("/api/v1/student/tests", headers=PRIYA).json()["tests"] if t["id"] == tid)["best_score"] == "1/2"


def test_publishing_guards():
    pid = client.post("/api/v1/trainer/assessments/problems", json=PROBLEM, headers=ARUN).json()["id"]
    assert client.post(f"/api/v1/trainer/assessments/problem/{pid}/publish", json={"batch_ids": [PRIYA_BATCH]}, headers=MEENA).status_code == 404
    past = (datetime.datetime.now() - datetime.timedelta(hours=1)).isoformat()
    assert client.post(f"/api/v1/trainer/assessments/problem/{pid}/publish", json={"batch_ids": [PRIYA_BATCH], "due_at": past}, headers=ARUN).status_code == 422
    assert client.get(f"/api/v1/trainer/assessments/problem/{pid}/results", headers=_h("usr_arun_01", "trainer", "col_other_test")).status_code in (403, 404)
    assert client.get("/api/v1/trainer/assessments", headers=PRIYA).status_code == 403
    assert client.post("/api/v1/trainer/assessments/problems", json={**PROBLEM, "cases": [{**PROBLEM["cases"][1]}]}, headers=ARUN).status_code == 422
    bad = {**TEST, "questions": [{**TEST["questions"][0], "correct_option": "E"}]}
    assert client.post("/api/v1/trainer/assessments/tests", json=bad, headers=ARUN).status_code == 422
    # a college-wide seeded problem: unpublishing removes only Arun's batches
    r = client.post("/api/v1/trainer/assessments/problem/prob_two_sum/unpublish", headers=ARUN).json()
    assert r["status"] == "published" and PRIYA_BATCH not in r["batch_ids"] and len(r["batch_ids"]) > 0
    assert client.get("/api/v1/student/coding/prob_two_sum", headers=PRIYA).status_code == 404
    assert client.get("/api/v1/student/coding/prob_two_sum", headers=_other_batch_student()).status_code == 200


def test_practice_test_never_falls_back_to_another_test():
    assert client.get("/api/v1/student/tests/test_does_not_exist", headers=PRIYA).status_code == 404
    assert client.post("/api/v1/student/tests/test_does_not_exist/attempts", headers=PRIYA).status_code == 404
    assert client.get("/api/v1/student/tests/bank_test_aptitude_core", headers=PRIYA).status_code == 404    # platform bank, not her college


@pytest.mark.link("L37")
def test_bank_items_import_into_the_college_as_drafts():
    bank = client.get("/api/v1/trainer/bank", headers=ARUN).json()
    assert any(p["id"] == "bank_prob_pair_sum" for p in bank["problems"]) and any(t["id"] == "bank_test_aptitude_core" for t in bank["tests"])
    imp = client.post("/api/v1/trainer/bank/problem/bank_prob_pair_sum/import", headers=ARUN)
    assert imp.status_code == 201 and imp.json()["status"] == "draft" and imp.json()["source_id"] == "bank_prob_pair_sum"
    assert client.post("/api/v1/trainer/bank/problem/bank_prob_pair_sum/import", headers=ARUN).status_code == 409
    t = client.post("/api/v1/trainer/bank/test/bank_test_aptitude_core/import", headers=ARUN).json()
    client.post(f"/api/v1/trainer/assessments/test/{t['id']}/publish", json={"batch_ids": [PRIYA_BATCH]}, headers=ARUN)
    assert len(client.get(f"/api/v1/student/tests/{t['id']}", headers=PRIYA).json()["questions"]) == 5
    assert next(p for p in client.get("/api/v1/admin/content/bank", headers=STAFF).json()["problems"] if p["id"] == "bank_prob_pair_sum")["imports"] == 1

    added = client.post("/api/v1/admin/content/bank/problems", json=PROBLEM, headers=STAFF)
    assert added.status_code == 201 and added.json()["status"] == "published"
    assert any(p["id"] == added.json()["id"] for p in client.get("/api/v1/trainer/bank", headers=ARUN).json()["problems"])
    assert all(p["id"] != added.json()["id"] for p in client.get("/api/v1/student/coding", headers=PRIYA).json()["problems"])   # bank is not live
    assert client.get("/api/v1/admin/content/bank", headers=ARUN).status_code == 403
    assert client.post("/api/v1/trainer/bank/problem/prob_two_sum/import", headers=ARUN).status_code == 404       # not a bank item


def test_practice_overview_scopes_attempts_feedback_and_weighted_topic_results():
    url = "/api/v1/student/tests"
    tid = client.post("/api/v1/trainer/assessments/tests", headers=ARUN, json=TEST).json()["id"]
    trainer = f"/api/v1/trainer/assessments/test/{tid}"
    assert client.post(trainer + "/publish", headers=ARUN, json={"batch_ids": [PRIYA_BATCH]}).is_success

    def overview():
        return client.get(url, headers=PRIYA).json()

    def row():
        return next(t for t in overview()["tests"] if t["id"] == tid)

    assert row()["action"] == "start" and row()["best_pct"] is None
    aid = client.post(f"{url}/{tid}/attempts", headers=PRIYA).json()["attempt_id"]
    assert row()["action"] == "resume" and row()["attempts"] == 1
    feedback = trainer + "/feedback/" + aid
    comment = {"feedback": "Review order of operations"}
    assert client.put(feedback, headers=ARUN, json=comment).status_code == 404
    assert client.post(f"{url}/attempts/{aid}/submit", headers=PRIYA, json={"answers": {"1": "B"}}).is_success
    assert row()["action"] == "limit" and row()["completed"] and row()["best_pct"] == 0
    assert client.post(f"{url}/{tid}/attempts", headers=PRIYA).status_code == 409
    assert client.put(feedback, headers=MEENA, json=comment).status_code == 404
    assert client.put(feedback, headers=PRIYA, json=comment).status_code == 403
    assert client.put(feedback, headers=ARUN, json=comment).json() == comment
    result = next(a for a in overview()["attempts"] if a["id"] == aid)
    assert result["feedback"] == comment["feedback"] and result["percentage"] == 0
    assert aid not in client.get(url, headers=_other_batch_student()).text
    assert client.post(trainer + "/unpublish", headers=ARUN).is_success
    assert aid not in str(overview())
    assert client.get(f"{url}/attempts/{aid}/result", headers=PRIYA).status_code == 404


def test_repeatable_test_uses_percentages_and_weights_questions():
    from models.schema import PracticeTest, TestAttempt, TopicScore
    from services.practice import practice_overview
    with SessionLocal() as db:
        student = db.get(Student, "std_priya_01")
        test = PracticeTest(id="overview-repeat", college_id=student.college_id, batch_ids=[student.batch_id],
                            title="Repeatable", single_attempt=False, status="published")
        db.add(test)
        db.flush()
        for index, (score, total) in enumerate([(1, 2), (2, 8)]):
            attempt = TestAttempt(id=f"overview-{index}", test_id=test.id, student_id=student.id,
                                  college_id=student.college_id, status="submitted", score=score, total_questions=total,
                                  ends_at=datetime.datetime.utcnow(), submitted_at=datetime.datetime.utcnow())
            db.add(attempt)
            db.flush()
            db.add(TopicScore(id=f"topic-{index}", attempt_id=attempt.id, college_id=student.college_id,
                              section_name="Math", topic="Overview ratios", score=score, total=total,
                              accuracy_pct=score * 100 / total, status_band="Good"))
        db.flush()
        data = practice_overview(db, student)
        row = next(t for t in data["tests"] if t["id"] == test.id)
        assert row["best_pct"] == 50 and row["action"] == "retake" and row["attempts"] == 2
        assert next(t for t in data["topics"] if t["topic"] == "Overview ratios")["percentage"] == 30
        test.due_at = datetime.datetime.now() - datetime.timedelta(minutes=1)
        db.flush()
        assert next(t for t in practice_overview(db, student)["tests"] if t["id"] == test.id)["action"] == "closed"


def test_assessment_scheduling_marks_and_historical_results():
    base = "/api/v1/trainer/assessments"
    start = (datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(hours=2)).isoformat()
    payload = {**TEST, "batch_ids": [PRIYA_BATCH], "starts_at": start, "marks_per_question": 3}
    tid = client.post(base + "/tests", json=payload, headers=ARUN).json()["id"]
    trainer, student = base + "/test/" + tid, "/api/v1/student/tests/" + tid
    assert client.get(trainer + "/content", headers=PRIYA).status_code == 403
    assert client.get(trainer + "/content", headers=MEENA).status_code == 404
    assignment = {"batch_ids": [PRIYA_BATCH]}
    assert client.put(trainer + "/assignment", json={"batch_ids": ["unknown"]}, headers=ARUN).status_code == 403
    assert client.get(student, headers=PRIYA).status_code == 404
    scheduled = client.post(trainer + "/publish", json=assignment, headers=ARUN).json()
    assert scheduled["availability"] == "scheduled" and scheduled["total_marks"] == 6
    assert client.get(student, headers=PRIYA).status_code == 404
    assert client.post(student + "/attempts", headers=PRIYA).status_code == 404
    assert tid not in client.get("/api/v1/student/tests", headers=PRIYA).text
    assert client.post(trainer + "/publish", json={**assignment, "starts_at": None}, headers=ARUN).json()["availability"] == "active"
    assert client.get(student, headers=_other_batch_student()).status_code == 404
    assert "correct_option" not in client.get(student, headers=PRIYA).text
    aid = client.post(student + "/attempts", headers=PRIYA).json()["attempt_id"]
    assert client.post(trainer + "/archive", headers=ARUN).status_code == 409
    submit = "/api/v1/student/tests/attempts/" + aid + "/submit"
    for answers in ({"1": "A"}, {"1": "A", "2": "C"}):
        result = client.post(submit, json={"answers": answers}, headers=PRIYA).json()
        assert result["score"] == 1 and result["questions_review"] == []
    assert client.post(student + "/attempts", headers=PRIYA).status_code == 409
    assert client.put(trainer, json=TEST, headers=ARUN).status_code == 409
    assert client.patch(trainer, json={"title": "Revised name"}, headers=ARUN).is_success
    row = next(t for t in client.get(base, headers=ARUN).json()["tests"] if t["id"] == tid)
    assert row["done"] == 1 and row["eligible"] > 0
    assert client.post(trainer + "/archive", headers=ARUN).json()["status"] == "archived"
    assert client.get(student, headers=PRIYA).status_code == 404
    report = client.get(trainer + "/results", headers=ARUN).json()
    assert report["summary"]["students"] == row["eligible"] and report["summary"]["done"] == 1
    assert next(r for r in report["students"] if r["done"])["score"] == "3/6"
    assert report["performance"][0]["correct"] == 1 and report["performance"][1]["skipped"] == 1
    copy = client.post(trainer + "/duplicate", headers=ARUN).json()
    assert copy["status"] == "draft" and copy["batch_ids"] == [] and copy["total_marks"] == 6


def test_coding_draft_edits_unique_solves_and_feedback(stub_judge0_result, monkeypatch):
    from core.config import settings
    monkeypatch.setattr(settings, "SUBMISSION_RATE_LIMIT_SECONDS", 0)
    base = "/api/v1/trainer/assessments"
    pid = client.post(base + "/problems", json=PROBLEM, headers=ARUN).json()["id"]
    trainer, student = base + "/problem/" + pid, "/api/v1/student/coding/" + pid
    payload = {**PROBLEM, "title": "Edited problem", "supported_languages": ["python"],
               "time_limit_ms": 1500, "batch_ids": [PRIYA_BATCH]}
    assert client.put(trainer, json=payload, headers=ARUN).is_success
    assert client.get(trainer + "/content", headers=ARUN).json()["time_limit_ms"] == 1500
    assert client.get(trainer + "/content", headers=MEENA).status_code == 404
    assert client.post(trainer + "/publish", json={"batch_ids": [PRIYA_BATCH]}, headers=ARUN).is_success
    detail = client.get(student, headers=PRIYA)
    assert "AEIOU" not in detail.text and detail.json()["judged_languages"] == ["python"]
    assert client.post(student + "/submit", json={"language": "cpp", "code": "x"}, headers=PRIYA).status_code == 422
    for _ in range(2):
        sub = client.post(student + "/submit", headers=PRIYA, json={"language": "python",
            "code": "class Solution:\n    def countComponents(self, n, edges):\n        return n - len(edges)"}).json()
        assert sub["status"] == "Accepted"
    row = next(p for p in client.get(base, headers=ARUN).json()["problems"] if p["id"] == pid)
    assert row["done"] == 1 and row["eligible"] >= 1
    feedback = trainer + "/feedback/" + sub["id"]
    assert client.put(feedback, json={"feedback": "Good work"}, headers=ARUN).is_success
    assert client.get(student, headers=PRIYA).json()["trainer_feedback"] == "Good work"
    assert client.post(trainer + "/archive", headers=ARUN).is_success
    assert client.get(student, headers=PRIYA).status_code == 404
    report = client.get(trainer + "/results", headers=ARUN).json()
    assert report["summary"]["done"] == 1
    assert next(r for r in report["students"] if r["done"])["attempts"] == 2
