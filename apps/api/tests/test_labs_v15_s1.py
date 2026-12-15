"""Labs v1.5 contract at /api/v1/labs, first slice: what the Virtual Labs page (S1) and the assessment intro (S5)
read. Every response is checked against apps/web/contracts/labs.openapi.yaml (tests/labs_contract.py)."""
import datetime
import sys
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from core.config import settings
from core.database import SessionLocal
from core.security import create_access_token
from main import app
from services.lab_agent import get_lab_agent
from models.schema import LabSession
from services import labs_portal
from seed.seed_lab_assessments import seed_lab_assessments
from tests.labs_contract import assert_matches

client = TestClient(app)
BASE = "/api/v1/labs"


@pytest.fixture(scope="module", autouse=True)
def _seeded_today():
    """The seeded assessments' dates are relative to the day of the seed ("Users, groups and permissions" opens
    tomorrow at 10 AM). Re-seed them here, so a database seeded on an earlier day still gives today's states."""
    db = SessionLocal()
    try:
        seed_lab_assessments(db)
        db.commit()
    finally:
        db.close()


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


PRIYA = _h("usr_priya_01", "student")
ARUN = _h("usr_arun_01", "trainer")
OTHER_STUDENT = _h("usr_other_01", "student", "col_other_999")


def test_practice_envs_match_the_contract_and_lock_by_semester():
    r = client.get(f"{BASE}/me/practice-envs", headers=PRIYA)
    assert r.status_code == 200
    envs = r.json()
    assert_matches(envs, "PracticeEnv", many=True)
    by_kind = {e["kind"]: e for e in envs}
    assert set(by_kind) == {"linux", "docker_k8s"}
    assert by_kind["linux"]["title"] == "Linux Sandbox"
    assert by_kind["linux"]["spec"] == {"os": "Ubuntu 24.04, sudo", "vcpu": 1, "memMb": 512, "diskLimitMb": 2048,
                                        "sessionMaxMin": 120, "idleStopAfterMin": 20}
    assert by_kind["docker_k8s"]["minSemester"] == 5
    assert by_kind["docker_k8s"]["locked"] is False          # Priya is in semester 5


def test_lock_message_names_the_semester():
    class S:
        semester, track = 3, "AI & Data Science"

    class L:
        min_semester, allowed_tracks = 5, None

    assert labs_portal.lock_message(S, L) == "Opens in semester 5."


def test_weekly_usage_counts_practice_only_and_resets_monday_six():
    db = SessionLocal()
    t = datetime.datetime.now()
    start = labs_portal.week_start(t)
    try:
        before = client.get(f"{BASE}/me/lab-usage", headers=PRIYA).json()
        # 20 minutes of practice and 30 of an assessment, both this week
        begin = max(start, t - datetime.timedelta(minutes=50))
        db.add_all([
            LabSession(id="ls_test_v15_practice", college_id="col_demo_001", lab_id="lab_linux", student_id="std_priya_01",
                       status="stopped", mode="practice", started_at=begin, expires_at=begin + datetime.timedelta(hours=2),
                       last_active_at=begin, stopped_at=begin + datetime.timedelta(minutes=20), stop_reason="user"),
            LabSession(id="ls_test_v15_assess", college_id="col_demo_001", lab_id="lab_docker_k8s", student_id="std_priya_01",
                       status="stopped", mode="assessment", started_at=begin, expires_at=begin + datetime.timedelta(hours=1),
                       last_active_at=begin, stopped_at=begin + datetime.timedelta(minutes=30), stop_reason="user"),
        ])
        db.commit()
        r = client.get(f"{BASE}/me/lab-usage", headers=PRIYA)
        assert r.status_code == 200
        u = r.json()
        assert_matches(u, "LabUsage")
        assert u["weekly"]["limitMin"] == settings.LAB_WEEKLY_PRACTICE_MIN == 240
        assert u["weekly"]["usedMin"] - before["weekly"]["usedMin"] == 20       # the assessment does not count
        resets = datetime.datetime.fromisoformat(u["weekly"]["resetsAt"])
        assert (resets.weekday(), resets.hour, resets.minute) == (0, 6, 0)
        if begin.month == t.month:
            assert u["month"]["assessmentMin"] - before["month"]["assessmentMin"] == 30
    finally:
        db.execute(delete(LabSession).where(LabSession.id.in_(["ls_test_v15_practice", "ls_test_v15_assess"])))
        db.commit()
        db.close()


def test_week_start_is_monday_six_even_before_six_on_monday():
    monday_early = datetime.datetime(2026, 12, 14, 5, 59)           # a Monday
    assert labs_portal.week_start(monday_early) == datetime.datetime(2026, 12, 7, 6, 0)
    assert labs_portal.week_start(datetime.datetime(2026, 12, 14, 6, 0)) == datetime.datetime(2026, 12, 14, 6, 0)
    assert labs_portal.week_start(datetime.datetime(2026, 12, 13, 23, 0)) == datetime.datetime(2026, 12, 7, 6, 0)


def test_status_shows_maintenance_only_while_it_lasts(monkeypatch):
    r = client.get(f"{BASE}/status", headers=PRIYA)
    assert r.status_code == 200 and r.json() == {}
    until = (datetime.datetime.now().astimezone() + datetime.timedelta(hours=1)).isoformat()
    monkeypatch.setattr(settings, "LABS_MAINTENANCE_UNTIL", until)
    monkeypatch.setattr(settings, "LABS_MAINTENANCE_MESSAGE", "Labs are under maintenance until 2:00 PM.")
    body = client.get(f"{BASE}/status", headers=ARUN).json()
    assert_matches(body, "LabsStatus")
    assert body["maintenance"]["message"] == "Labs are under maintenance until 2:00 PM."
    monkeypatch.setattr(settings, "LABS_MAINTENANCE_UNTIL", "2020-01-01T00:00:00+05:30")
    assert client.get(f"{BASE}/status", headers=PRIYA).json() == {}


def test_my_assessments_match_the_strict_contract_and_carry_no_checks():
    r = client.get(f"{BASE}/me/assessments", headers=PRIYA)
    assert r.status_code == 200
    items = r.json()
    assert_matches(items, "AssessmentForStudent", many=True)        # additionalProperties: false
    by_id = {a["assessmentId"]: a for a in items}
    deploy = by_id["la_demo_deploy"]
    assert deploy["state"] == "open" and deploy["setBy"] == "Arun Kumar" and deploy["totalPoints"] == 50
    assert [t["ordinal"] for t in deploy["tasks"]] == [1, 2, 3, 4]
    assert by_id["la_demo_users"]["state"] == "upcoming"
    shell = by_id["la_demo_shell"]
    assert shell["state"] == "graded" and shell["score"] == 42 and shell["hasFeedback"] is True
    text = r.text
    for secret in ("check_type", "checkParams", "kind create cluster", "getent group", "setup"):
        assert secret not in text


def test_assessment_intro_and_its_guards():
    r = client.get(f"{BASE}/assessments/la_demo_deploy", headers=PRIYA)
    assert r.status_code == 200
    assert_matches(r.json(), "AssessmentForStudent")
    missing = client.get(f"{BASE}/assessments/la_nope", headers=PRIYA)
    assert missing.status_code == 404
    assert_matches(missing.json(), "Error")
    assert missing.json()["error"]["code"] == "NOT_FOUND"
    # another college's student cannot read it (404, not 403)
    assert client.get(f"{BASE}/assessments/la_demo_deploy", headers=OTHER_STUDENT).status_code == 404


def test_wrong_role_is_refused():
    for path in ("/me/practice-envs", "/me/lab-usage", "/me/lab-requests", "/lab-sessions/active", "/me/assessments"):
        assert client.get(f"{BASE}{path}", headers=ARUN).status_code == 403, path


def test_lab_requests_and_active_sessions_match_the_contract():
    r = client.get(f"{BASE}/me/lab-requests", headers=PRIYA)
    assert r.status_code == 200
    assert_matches(r.json(), "LabRequest", many=True)
    db = SessionLocal()
    t = datetime.datetime.now()
    try:
        db.add(LabSession(id="ls_test_v15_live", college_id="col_demo_001", lab_id="lab_linux", student_id="std_priya_01",
                          status="running", mode="practice", started_at=t, expires_at=t + datetime.timedelta(hours=2), last_active_at=t))
        db.commit()
        get_lab_agent().start("ls_test_v15_live", "linux", "fresh:ls_test_v15_live")   # a running row needs its machine (D6)
        live = client.get(f"{BASE}/lab-sessions/active", headers=PRIYA).json()
        assert_matches(live, "LabSession", many=True)
        mine = next(s for s in live if s["sessionId"] == "ls_test_v15_live")
        assert (mine["kind"], mine["mode"], mine["state"], mine["idleStopAfterMin"]) == ("linux", "practice", "running", 20)
        envs = {e["kind"]: e for e in client.get(f"{BASE}/me/practice-envs", headers=PRIYA).json()}
        assert envs["linux"]["activeSessionId"] == "ls_test_v15_live"
    finally:
        get_lab_agent().stop("ls_test_v15_live")
        db.execute(delete(LabSession).where(LabSession.id == "ls_test_v15_live"))
        db.commit()
        db.close()
