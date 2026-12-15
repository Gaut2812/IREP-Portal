"""Labs v1.6 M0: the fake lab-agent, its development presets, the assessment tables and the seed.
Spec: docs/labs/LABS_FRONTEND_PLAN.md §5 and §11.3."""
import sys
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient

from core.config import settings
from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import LabAssessment, LabAssessmentTask, LabSubmission
from services import lab_agent
from services.lab_agent import AgentClient, LabsUnavailable, get_lab_agent
from services.lab_agent_fake import FakeLabAgent
from services.lab_agent_fake.presets import PRESETS

client = TestClient(app)


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


PRIYA, ARUN, OTHER_ADMIN = _h("usr_priya_01", "student"), _h("usr_arun_01", "trainer"), _h("usr_x", "college_admin", "col_other_999")


# -- the fake machine ---------------------------------------------------------------------------

def test_practice_home_persists_and_assessment_home_starts_clean():
    agent = FakeLabAgent()
    agent.start("s1", "linux", "home:std_priya_01:linux")
    agent.write_file("s1", "~/projects/hello.sh", "echo hi\n")
    agent.stop("s1")
    agent.start("s2", "linux", "home:std_priya_01:linux")            # next practice session: same home
    assert agent.read_file("s2", "projects/hello.sh") == "echo hi\n"
    agent.start("s3", "linux", "fresh:attempt1")                       # assessment: clean machine
    with pytest.raises(FileNotFoundError):
        agent.read_file("s3", "projects/hello.sh")


def test_tree_lists_dirs_first_and_hides_keep_files():
    agent = FakeLabAgent()
    agent.start("s1", "docker_k8s", "home:x")
    names = [(e["name"], e["type"]) for e in agent.tree("s1", "~")]
    assert names[0] == ("projects", "dir")
    assert ("notes.md", "file") in names and (".keep", "file") not in names
    assert [e["name"] for e in agent.tree("s1", "projects")] == ["deploy.yaml"]


def test_paths_never_leave_the_home_folder():
    agent = FakeLabAgent()
    agent.start("s1", "linux", "home:x")
    for bad in ("../etc/passwd", "~/../../root/.ssh/id_rsa", "/../x"):
        with pytest.raises(ValueError):
            agent.write_file("s1", bad, "x")
    agent.write_file("s1", "/notes.md", "inside")                       # "/" means the home root
    assert agent.read_file("s1", "~/notes.md") == "inside"


def test_start_is_idempotent_and_reset_keeps_home():
    agent = FakeLabAgent()
    agent.start("s1", "linux", "home:x")
    agent.write_file("s1", "a.txt", "1")
    agent.machine("s1").system["users"]["devuser"] = {}
    agent.start("s1", "linux", "home:x")                                # second start changes nothing
    assert agent.machine("s1").system["users"] == {"devuser": {}}
    agent.reset("s1")
    assert agent.machine("s1").system["users"] == {} and agent.read_file("s1", "a.txt") == "1"


def test_a_lost_machine_reports_host_lost():
    agent = FakeLabAgent()
    with pytest.raises(KeyError, match="host_lost"):
        agent.tree("never-started", "~")


def test_production_never_gets_the_fake(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(settings, "LAB_ADAPTER", "jupyterhub")
    with pytest.raises(LabsUnavailable):
        get_lab_agent()
    monkeypatch.setattr(settings, "LAB_ADAPTER", "agent")
    agent = get_lab_agent()
    assert isinstance(agent, AgentClient)
    with pytest.raises(LabsUnavailable):                                # not built yet (§11)
        agent.start("s", "linux", "home:x")


def test_development_gets_one_shared_fake(monkeypatch):
    monkeypatch.setattr(settings, "ENVIRONMENT", "development")
    monkeypatch.setattr(settings, "LAB_ADAPTER", "fake")
    monkeypatch.setattr(lab_agent, "_fake", None)
    assert get_lab_agent() is get_lab_agent() and get_lab_agent().name == "fake"


# -- presets (development only) ---------------------------------------------------------------

@pytest.fixture
def fake_agent(monkeypatch):
    monkeypatch.setattr(settings, "LAB_ADAPTER", "fake")
    monkeypatch.setattr(lab_agent, "_fake", None)
    yield get_lab_agent()


def test_student_sets_own_preset_and_happy_clears_it(fake_agent):
    r = client.post("/api/v1/dev/labs/preset", json={"preset": "spawn-fail"}, headers=PRIYA)
    assert r.status_code == 200, r.text
    assert fake_agent.presets.get("col_demo_001", "std_priya_01") == "spawn-fail"
    client.post("/api/v1/dev/labs/preset", json={"preset": "happy"}, headers=PRIYA)
    assert fake_agent.presets.get("col_demo_001", "std_priya_01") is None


def test_preset_list_and_unknown_preset(fake_agent):
    assert client.get("/api/v1/dev/labs/presets", headers=PRIYA).json()["presets"] == list(PRESETS)
    assert client.post("/api/v1/dev/labs/preset", json={"preset": "nope"}, headers=PRIYA).status_code == 422


def test_student_cannot_set_another_students_preset(fake_agent):
    r = client.post("/api/v1/dev/labs/preset", json={"preset": "queue", "student_id": "std_other"}, headers=PRIYA)
    assert r.status_code == 404


def test_trainer_sets_preset_for_own_college_only(fake_agent):
    ok = client.post("/api/v1/dev/labs/preset", json={"preset": "queue", "student_id": "std_priya_01"}, headers=ARUN)
    assert ok.status_code == 200
    other = client.post("/api/v1/dev/labs/preset", json={"preset": "queue", "student_id": "std_priya_01"}, headers=OTHER_ADMIN)
    assert other.status_code == 403                                     # college monitoring accounts cannot set lab presets
    fake_agent.presets.clear()


def test_anonymous_preset_falls_back_to_the_demo_student_in_development(fake_agent):
    # core/security.demo_auth_allowed(): development without a token acts as the demo student
    r = client.post("/api/v1/dev/labs/preset", json={"preset": "queue"})
    assert r.status_code == 200 and r.json()["student_id"] == "std_priya_01"
    fake_agent.presets.clear()


def test_dev_routes_are_not_in_the_api_schema():
    assert not any(p.startswith("/api/v1/dev/") for p in app.openapi()["paths"])


# -- tables and seed ------------------------------------------------------------------------

def test_seeded_lab_assessments():
    db = SessionLocal()
    try:
        deploy = db.get(LabAssessment, "la_demo_deploy")
        assert deploy and deploy.kind == "docker_k8s" and deploy.status == "open" and deploy.time_limit_min == 60
        tasks = db.query(LabAssessmentTask).filter_by(assessment_id="la_demo_deploy").all()
        assert len(tasks) == 4 and sum(t.points for t in tasks) == 50
        assert db.get(LabAssessment, "la_demo_users").status == "scheduled"
        sub = db.get(LabSubmission, "lat_sub_shell_priya")
        assert sub and (sub.score, sub.total_points) == (42, 50) and sub.feedback
    finally:
        db.close()
