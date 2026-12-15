"""Labs v1.5 contract, slice 5 (plan M6): lab assessments. Start (a fresh lab with the trainer's setup, deadline
min(start + limit, closes_at), Continue, PRACTICE_RUNNING), self-checks (limited, last check kept), submit
(graded from the lab's state, the lab stops), my-result, auto-submit at the deadline, and interruption when the
lab is lost (nothing graded, the trainer is told). Checks never reach the student."""
import datetime
import sys
import uuid
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import (
    AuditLog, LabAssessment, LabAssessmentAttempt, LabAssessmentBatch, LabAssessmentTask, LabSelfCheck, LabSession,
    LabSubmission, LabTaskResult, Notification, Student, Trainer, UsageLedger,
)
from services import labs_portal as lp
from services import outbox
from services.lab_agent import get_lab_agent
from services.lab_agent_fake import FakeLabAgent, MockMachine
from services.lab_agent_fake.checks import run_check
from tests.labs_contract import assert_matches

client = TestClient(app)
BASE = "/api/v1/labs"
PRIYA_ID = "std_priya_01"
ARUN_ID = "trn_arun_01"


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


PRIYA = _h("usr_priya_01", "student")
SETUP = "mkdir -p work\necho 'draft' > work/README.md"
TASKS = [  # id suffix, text, points, check_type, params, script, fail message
    ("1", "Create `~/work/hello.sh`.", 10, "file_exists", {"path": "~/work/hello.sh"}, None, "`~/work/hello.sh` was not found."),
    ("2", "Start it with a bash shebang.", 10, "file_contains", {"path": "~/work/hello.sh", "text": "#!/bin/bash"}, None,
     "The first line is not `#!/bin/bash`."),
    ("3", "Make it executable (755).", 15, "file_permissions", {"path": "/home/priya/work/hello.sh", "mode": "755"}, None,
     "`hello.sh` is not executable."),
    ("4", "Keep the README from the setup.", 5, "script", {}, "test -f ~/work/README.md && grep -q draft ~/work/README.md",
     "The README is gone."),
]


@pytest.fixture
def assessment():
    """A Linux assessment for Priya's batch, open now; everything made on it is removed afterwards."""
    aid = f"la_test_{uuid.uuid4().hex[:8]}"
    t = datetime.datetime.now()
    db = SessionLocal()
    for s in db.execute(select(LabSession).where(LabSession.student_id == PRIYA_ID, LabSession.status.in_(["starting", "running"]))).scalars():
        s.status, s.stopped_at, s.stop_reason = "stopped", t, "user"
    batch = db.get(Student, PRIYA_ID).batch_id
    db.add(LabAssessment(id=aid, college_id="col_demo_001", title="Test: a first script", kind="linux", created_by=ARUN_ID,
                         brief_md="Write a script.", setup_script=SETUP, opens_at=t - datetime.timedelta(minutes=5),
                         closes_at=t + datetime.timedelta(days=1), time_limit_min=45, self_checks_allowed=2, status="open"))
    db.flush()
    db.add(LabAssessmentBatch(id=f"{aid}_b", college_id="col_demo_001", assessment_id=aid, batch_id=batch))
    for sfx, text, pts, ctype, params, script, fail in TASKS:
        db.add(LabAssessmentTask(id=f"{aid}_t{sfx}", college_id="col_demo_001", assessment_id=aid, ordinal=int(sfx),
                                 text_md=text, points=pts, check_type=ctype, check_params=params, check_script=script,
                                 fail_message=fail))
    db.commit()
    db.close()
    yield aid
    db = SessionLocal()
    atts = db.execute(select(LabAssessmentAttempt).where(LabAssessmentAttempt.assessment_id == aid)).scalars().all()
    ids = [a.id for a in atts]
    sessions = [a.session_id for a in atts if a.session_id]
    sessions += db.execute(select(LabSession.id).where(LabSession.student_id == PRIYA_ID, LabSession.started_at >= t,
                                                       LabSession.idempotency_key.is_not(None))).scalars().all()
    for sid in sessions:
        get_lab_agent().stop(sid)
    if ids:
        subs = db.execute(select(LabSubmission.id).where(LabSubmission.attempt_id.in_(ids))).scalars().all()
        checks = db.execute(select(LabSelfCheck.id).where(LabSelfCheck.attempt_id.in_(ids))).scalars().all()
        db.execute(delete(LabTaskResult).where(LabTaskResult.submission_id.in_(subs or ["_"])))
        db.execute(delete(LabTaskResult).where(LabTaskResult.self_check_id.in_(checks or ["_"])))
        db.execute(delete(LabSubmission).where(LabSubmission.attempt_id.in_(ids)))
        db.execute(delete(LabSelfCheck).where(LabSelfCheck.attempt_id.in_(ids)))
        db.execute(delete(LabAssessmentAttempt).where(LabAssessmentAttempt.id.in_(ids)))
    if sessions:
        db.execute(delete(UsageLedger).where(UsageLedger.ref_id.in_(sessions)))
        db.execute(delete(LabSession).where(LabSession.id.in_(sessions)))
    db.execute(delete(LabAssessmentTask).where(LabAssessmentTask.assessment_id == aid))
    db.execute(delete(LabAssessmentBatch).where(LabAssessmentBatch.assessment_id == aid))
    db.execute(delete(LabAssessment).where(LabAssessment.id == aid))
    db.execute(delete(Notification).where(Notification.link == f"/trainer/labs?assessment={aid}"))
    db.commit()
    db.close()


def _start(aid, headers=PRIYA, **body):
    return client.post(f"{BASE}/assessments/{aid}/start", json=body or None,
                       headers={**headers, "Idempotency-Key": f"test-{uuid.uuid4().hex[:12]}"})


def _running(aid):
    r = _start(aid)
    assert r.status_code == 202, r.text
    outbox.dispatch_pending(SessionLocal, limit=100_000)
    return r.json()["sessionId"]


def _err(r, status, code):
    assert r.status_code == status, r.text
    assert r.json()["error"]["code"] == code, r.text


def _sh(sid, line):
    return get_lab_agent().shell(sid, "term-1").run(line)


def _attempt(aid):
    db = SessionLocal()
    try:
        return db.execute(select(LabAssessmentAttempt).where(LabAssessmentAttempt.assessment_id == aid)
                          .order_by(LabAssessmentAttempt.started_at.desc())).scalars().first()
    finally:
        db.close()


@pytest.mark.link("L41")
def test_start_check_fix_and_submit(assessment):
    r = _start(assessment)
    assert r.status_code == 202, r.text
    assert_matches(r.json(), "LabSession")
    s = r.json()
    assert s["mode"] == "assessment" and s["idleStopAfterMin"] is None and s["canExtend"] is False
    deadline = datetime.datetime.fromisoformat(s["deadlineAt"])
    assert 44 <= (deadline - datetime.datetime.fromisoformat(s["startedAt"])).total_seconds() / 60 <= 45
    outbox.dispatch_pending(SessionLocal, limit=100_000)
    sid = s["sessionId"]
    again = _start(assessment)                                                    # Continue: the same lab
    assert again.status_code == 202 and again.json()["sessionId"] == sid

    # a clean home plus the trainer's setup, never the practice home
    assert get_lab_agent().read_file(sid, "work/README.md") == "draft\n"
    view = client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()
    assert view["state"] == "in_progress" and view["sessionId"] == sid and view["selfChecksUsed"] == 0

    r = client.post(f"{BASE}/assessments/{assessment}/self-check", headers=PRIYA)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "SelfCheckResult")
    assert [t["status"] for t in r.json()["tasks"]] == ["fail", "fail", "fail", "pass"]
    assert r.json()["tasks"][0]["message"] == "`~/work/hello.sh` was not found."     # the trainer's words only
    assert "_detail" not in r.text and "file_exists" not in r.text

    _sh(sid, "echo '#!/bin/bash' > work/hello.sh && echo 'echo hi' >> work/hello.sh && chmod 755 work/hello.sh")
    r = client.post(f"{BASE}/assessments/{assessment}/self-check", headers=PRIYA)
    assert [t["status"] for t in r.json()["tasks"]] == ["pass"] * 4 and r.json()["selfChecksUsed"] == 2
    _err(client.post(f"{BASE}/assessments/{assessment}/self-check", headers=PRIYA), 429, "SELF_CHECKS_EXHAUSTED")
    view = client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()
    assert_matches(view, "AssessmentForStudent")
    assert [t["status"] for t in view["lastCheck"]] == ["pass"] * 4                 # survives a reload

    r = client.post(f"{BASE}/assessments/{assessment}/submit", headers=PRIYA)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "SubmissionResult")
    sub = r.json()
    assert sub["auto"] is False and sub["score"] == sub["totalPoints"] == 40 and sub["timeLimitMin"] == 45
    assert [t["taskId"] for t in sub["tasks"]] == [f"{assessment}_t{i}" for i in "1234"]
    assert client.get(f"{BASE}/assessments/{assessment}/my-result", headers=PRIYA).json() == sub

    ended = client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()
    assert ended["state"] == "stopped" and ended["endReason"] == "submitted"       # the workspace goes to the result
    outbox.dispatch_pending(SessionLocal, limit=100_000)
    assert not get_lab_agent().has(sid)
    view = client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()
    assert view["state"] == "graded" and view["score"] == 40 and view["tasksPassed"] == 4
    _err(client.post(f"{BASE}/assessments/{assessment}/submit", headers=PRIYA), 409, "ALREADY_SUBMITTED")
    _err(_start(assessment), 409, "ALREADY_SUBMITTED")

    db = SessionLocal()
    try:
        led = db.get(UsageLedger, f"ul_{sid}")
        assert led.kind == "lab_minutes_assessment"                                 # not quota, not billed
        actions = db.execute(select(AuditLog.action).where(AuditLog.entity_id == _attempt(assessment).id)).scalars().all()
        assert {"lab_assessment.start", "lab_assessment.submit"} <= set(actions)
    finally:
        db.close()


@pytest.mark.link("L41")
def test_time_up_submits_automatically(assessment):
    sid = _running(assessment)
    _sh(sid, "echo '#!/bin/bash' > work/hello.sh")
    db = SessionLocal()
    att = db.execute(select(LabAssessmentAttempt).where(LabAssessmentAttempt.session_id == sid)).scalar_one()
    att.deadline_at = datetime.datetime.now() - datetime.timedelta(seconds=5)
    db.commit()
    db.close()

    outbox.run_ticks(SessionLocal)                                               # the sweep (beat in production)
    sub = client.get(f"{BASE}/assessments/{assessment}/my-result", headers=PRIYA).json()
    assert sub["auto"] is True and sub["score"] == 25                            # tasks 1, 2 and 4
    assert [t["status"] for t in sub["tasks"]] == ["pass", "pass", "fail", "pass"]
    s = client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()
    assert s["state"] == "stopped" and s["endReason"] == "time_up"
    _err(client.post(f"{BASE}/assessments/{assessment}/self-check", headers=PRIYA), 409, "ALREADY_SUBMITTED")


def test_reading_after_the_deadline_also_submits(assessment):
    sid = _running(assessment)
    db = SessionLocal()
    db.execute(select(LabAssessmentAttempt).where(LabAssessmentAttempt.session_id == sid)).scalar_one().deadline_at = \
        datetime.datetime.now() - datetime.timedelta(seconds=1)
    db.commit()
    db.close()
    view = client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()
    assert view["state"] == "graded" and view["score"] == 5


@pytest.mark.link("L41")
def test_a_lost_lab_interrupts_the_attempt_and_tells_the_trainer(assessment):
    sid = _running(assessment)
    get_lab_agent().stop(sid)                                                    # the machine is gone (D6)
    _err(client.post(f"{BASE}/assessments/{assessment}/submit", headers=PRIYA), 409, "ATTEMPT_INTERRUPTED")
    view = client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()
    assert view["state"] == "interrupted" and "score" not in view
    s = client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()
    assert s["state"] == "stopped" and s["endReason"] == "host_lost"
    _err(_start(assessment), 409, "ATTEMPT_INTERRUPTED")
    _err(client.get(f"{BASE}/assessments/{assessment}/my-result", headers=PRIYA), 404, "NOT_FOUND")

    db = SessionLocal()
    try:
        trainer_user = db.get(Trainer, ARUN_ID).user_id
        note = db.execute(select(Notification).where(Notification.user_id == trainer_user,
                                                     Notification.link == f"/trainer/labs?assessment={assessment}")).scalars().first()
        assert note is not None and "interrupted" in note.title_en
        att = db.execute(select(LabAssessmentAttempt).where(LabAssessmentAttempt.session_id == sid)).scalar_one()
        old_attempt = att.id
        assert db.execute(select(AuditLog).where(AuditLog.entity_id == att.id, AuditLog.action == "lab_assessment.interrupt")).first()
        att.resolution = "retry"                                                 # the trainer's Give retry (M8)
        db.commit()
    finally:
        db.close()
    assert client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["state"] == "open"
    r = _start(assessment)
    assert r.status_code == 202 and r.json()["sessionId"] != sid
    assert r.json()["attemptId"] != old_attempt


def test_start_guards(assessment):
    _err(client.post(f"{BASE}/assessments/{assessment}/self-check", headers=PRIYA), 409, "CONFLICT")   # not started
    db = SessionLocal()
    a = db.get(LabAssessment, assessment)
    a.opens_at = datetime.datetime.now() + datetime.timedelta(hours=1)
    db.commit()
    _err(_start(assessment), 409, "ASSESSMENT_NOT_OPEN")
    a.opens_at, a.closes_at = datetime.datetime.now() - datetime.timedelta(hours=2), datetime.datetime.now() - datetime.timedelta(minutes=1)
    db.commit()
    _err(_start(assessment), 409, "ASSESSMENT_CLOSED")
    a.closes_at = datetime.datetime.now() + datetime.timedelta(minutes=10)            # a late starter
    db.commit()
    db.close()

    p = client.post(f"{BASE}/lab-sessions", json={"kind": "linux"}, headers={**PRIYA, "Idempotency-Key": f"test-{uuid.uuid4().hex[:12]}"})
    assert p.status_code == 202
    r = _start(assessment)
    _err(r, 409, "PRACTICE_RUNNING")
    assert r.json()["error"]["activeSessionId"] == p.json()["sessionId"]
    r = _start(assessment, stopActive=True)
    assert r.status_code == 202, r.text
    left = (datetime.datetime.fromisoformat(r.json()["deadlineAt"]) - datetime.datetime.fromisoformat(r.json()["startedAt"]))
    assert left.total_seconds() / 60 <= 10                                       # min(start + 45, closes_at)
    assert client.get(f"{BASE}/lab-sessions/{p.json()['sessionId']}", headers=PRIYA).json()["state"] == "stopped"


def test_assessment_actions_are_students_own(assessment):
    trainer = _h("usr_trainer_01", "trainer")
    for path in ("start", "self-check", "submit"):
        assert client.post(f"{BASE}/assessments/{assessment}/{path}", headers={**trainer, "Idempotency-Key": "test-12345678"}).status_code == 403
    other_college = _h("usr_other_01", "student", "col_other_999")
    assert client.post(f"{BASE}/assessments/{assessment}/self-check", headers=other_college).status_code == 404
    _err(client.post(f"{BASE}/assessments/la_nope/submit", headers=PRIYA), 404, "NOT_FOUND")


def test_fake_checks_cover_every_type():
    m = MockMachine("linux", {"a.sh": "#!/bin/bash\n", "d/.keep": ""}, user="priya")
    m.modes["a.sh"] = 0o755
    assert run_check(m, "priya", "file_exists", {"path": "/home/priya/a.sh"}, None) == ("pass", None)
    assert run_check(m, "priya", "file_exists", {"path": "d", "type": "dir"}, None)[0] == "pass"
    assert run_check(m, "priya", "file_exists", {"path": "/etc/nope"}, None)[0] == "fail"
    assert run_check(m, "priya", "file_permissions", {"path": "a.sh", "mode": "755"}, None)[0] == "pass"
    assert run_check(m, "priya", "file_permissions", {"path": "a.sh", "mode": "9z"}, None)[0] == "error"
    assert run_check(m, "priya", "user_exists", {}, None) == ("error", 'check parameter "user" is missing')
    assert run_check(m, "priya", "user_exists", {"user": "devuser"}, None)[0] == "fail"
    m.system["users"]["devuser"] = {}
    m.system["groups"]["developers"] = ["devuser"]
    assert run_check(m, "priya", "user_in_group", {"user": "devuser", "group": "developers"}, None)[0] == "pass"
    assert run_check(m, "priya", "script", {}, "getent group developers && id -nG devuser")[0] == "pass"
    assert run_check(m, "priya", "script", {}, "grep -qE '^#!' ~/a.sh && [ -x ~/a.sh ]")[0] == "pass"
    assert run_check(m, "priya", "script", {}, "bash ~/backup.sh | grep x")[0] == "error"      # needs the real agent
    assert run_check(m, "priya", "k8s_deployment_image", {"deployment": "web", "image": "nginx"}, None)[0] == "error"
    assert run_check(m, "priya", "no_such_type", {}, None)[0] == "error"

    k = MockMachine("docker_k8s", {}, user="priya")
    k.cluster["deployments"]["default/web"] = {"replicas": 3, "ready": 3,
                                               "containers": [{"image": "nginx:1.27", "probes": ["readiness"]}]}
    k.cluster["services"]["default/web"] = {"type": "NodePort", "ports": [{"port": 80, "nodePort": 30080}]}
    assert run_check(k, "priya", "k8s_deployment_image", {"deployment": "web", "image": "nginx:1.27"}, None)[0] == "pass"
    assert run_check(k, "priya", "k8s_deployment_replicas", {"deployment": "web", "replicas": "3"}, None)[0] == "pass"
    assert run_check(k, "priya", "k8s_service_port", {"service": "web", "type": "NodePort", "node_port": "30080"}, None)[0] == "pass"
    assert run_check(k, "priya", "k8s_probe_present", {"deployment": "web", "probe": "liveness"}, None)[0] == "fail"


def test_the_fake_shell_chmod():
    agent = FakeLabAgent()
    agent.start("s1", "linux", "fresh:s1", "touch run.sh", user="priya")
    sh_out = agent.open_terminal("s1", "", "priya")
    shell = agent.shell("s1", sh_out)
    assert shell.run("chmod +x run.sh") == "" and agent.machine("s1").modes["run.sh"] == 0o755
    assert shell.run("chmod u=rw,go= run.sh") == "" and agent.machine("s1").modes["run.sh"] == 0o600
    assert "invalid mode" in shell.run("chmod 9 run.sh")
    assert "Operation not permitted" in shell.run("chmod 777 /etc/passwd")
