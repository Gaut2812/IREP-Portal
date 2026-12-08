"""Coding lab, real execution (Phase 2): suites go to Judge0 as batches, a down or busy runner is never recorded as the
student's failure, no test or output is invented, and the demo runner says it does not execute code.
Judge0's HTTP API is faked here; tests/test_coding_terminal.py covers the terminal and the Python driver."""
import base64
import datetime
import sys
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, update

from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import CodingProblem, CodingSubmission, TestCase as TestCaseModel
from services import judge0_service
from services.judge0_service import UNAVAILABLE, Judge0HttpAdapter, summarise

client = TestClient(app)
b64 = lambda s: base64.b64encode(s.encode()).decode()
SOLUTION = "class Solution:\n    def countComponents(self, n, edges):\n        return n - len(edges)\n"


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


PRIYA = _h("usr_priya_01", "student")


class FakeBatchJudge0:
    """Stands in for httpx.Client and speaks Judge0's batch API. `outputs` maps a case's stdin to its stdout;
    `queued_polls` answers "In Queue" that many times before results; `down` refuses every call."""
    posts, gets = [], []
    outputs, queued_polls, down, status_id = {}, 0, False, 3

    def __init__(self, *a, **k): pass
    def __enter__(self): return self
    def __exit__(self, *a): return False

    def post(self, url, json=None, headers=None):
        if FakeBatchJudge0.down:
            raise httpx.ConnectError("connection refused")
        FakeBatchJudge0.posts.append(json)
        start = sum(len(p["submissions"]) for p in FakeBatchJudge0.posts[:-1])
        return httpx.Response(201, json=[{"token": f"tok{start + i}"} for i in range(len(json["submissions"]))],
                              request=httpx.Request("POST", url))

    def get(self, url, params=None, headers=None):
        FakeBatchJudge0.gets.append(params)
        stdins = [base64.b64decode(s["stdin"]).decode() for p in FakeBatchJudge0.posts for s in p["submissions"]]
        subs = []
        for t in params["tokens"].split(","):
            if FakeBatchJudge0.queued_polls > 0:
                subs.append({"token": t, "status": {"id": 1, "description": "In Queue"}})
                continue
            out = FakeBatchJudge0.outputs.get(stdins[int(t[3:])], "")
            subs.append({"token": t, "status": {"id": FakeBatchJudge0.status_id}, "stdout": b64(out),
                         "time": "0.01", "memory": 2048})
        FakeBatchJudge0.queued_polls = max(0, FakeBatchJudge0.queued_polls - 1)
        return httpx.Response(200, json={"submissions": subs}, request=httpx.Request("GET", url))


@pytest.fixture
def judge0(monkeypatch):
    FakeBatchJudge0.posts, FakeBatchJudge0.gets = [], []
    FakeBatchJudge0.outputs, FakeBatchJudge0.queued_polls, FakeBatchJudge0.down, FakeBatchJudge0.status_id = {}, 0, False, 3
    monkeypatch.setattr(httpx, "Client", FakeBatchJudge0)
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_ADAPTER", "judge0")
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_POLL_SECONDS", 0.0)
    return FakeBatchJudge0


@pytest.fixture
def no_cooldown():
    """Submit is rate limited per student and problem: start each test outside the window."""
    def reset():
        with SessionLocal() as db:
            db.execute(update(CodingSubmission).filter_by(student_id="std_priya_01")
                       .values(created_at=datetime.datetime.utcnow() - datetime.timedelta(seconds=60)))
            db.commit()
    reset()
    yield
    reset()


def _cases(n):
    return [{"id": f"c{i}", "name": f"Case {i}", "input_data": f"in{i}", "expected_output": f"out{i}",
             "is_hidden": i >= 2} for i in range(n)]


# --- the adapter --------------------------------------------------------------------------------------------------

def test_suite_is_sent_in_batches_and_results_keep_their_order(judge0, monkeypatch):
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_BATCH_SIZE", 20)
    judge0.outputs = {f"in{i}": f"out{i}" for i in range(25)}
    judge0.outputs["in7"] = "wrong"
    judge0.queued_polls = 2                                          # still judging on the first two polls
    s = Judge0HttpAdapter().execute_suite("print(1)", "python", _cases(25))
    assert [len(p["submissions"]) for p in judge0.posts] == [20, 5]   # Judge0's batch limit is respected
    assert len(judge0.gets) >= 3
    assert s.tests_total == 25 and s.tests_passed == 24 and s.status == "Wrong Answer"
    assert [c.test_case_id for c in s.cases] == [f"c{i}" for i in range(25)]
    assert s.cases[7].status == "Wrong Answer" and s.cases[7].actual_output is None     # hidden: no output leaks
    assert all(p["enable_network"] is False for b in judge0.posts for p in b["submissions"])


def test_judge0_down_is_unavailable_not_a_wrong_answer(judge0):
    judge0.down = True
    s = Judge0HttpAdapter().execute_suite("print(1)", "python", _cases(3))
    assert s.status == UNAVAILABLE and {c.status for c in s.cases} == {UNAVAILABLE}


def test_judge0_sandbox_failure_is_unavailable(judge0):
    judge0.status_id = 13                                            # Internal Error: e.g. isolate without cgroup v1
    s = Judge0HttpAdapter().execute_suite("print(1)", "python", _cases(2))
    assert s.status == UNAVAILABLE


def test_cases_still_queued_at_the_deadline_are_unavailable(judge0, monkeypatch):
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_SUITE_TIMEOUT_SECONDS", 1.0)
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_POLL_SECONDS", 0.05)
    judge0.queued_polls = 10_000
    s = Judge0HttpAdapter().execute_suite("print(1)", "python", _cases(2))
    assert s.status == UNAVAILABLE


def test_one_unavailable_case_makes_the_whole_suite_unavailable():
    ok = judge0_service.TestCaseResultDTO("a", "A", "Passed", 1, 1.0, False)
    gone = judge0_service.TestCaseResultDTO("b", "B", UNAVAILABLE, 0, 0.0, True)
    assert summarise([ok, gone]).status == UNAVAILABLE
    assert summarise([ok, ok]).status == "Accepted"


def test_busy_runner_raises_instead_of_queueing_forever(monkeypatch):
    import threading
    full = threading.BoundedSemaphore(1)
    full.acquire()
    monkeypatch.setattr(judge0_service, "_slots", full)
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_QUEUE_WAIT_SECONDS", 0.0)
    with pytest.raises(judge0_service.RunnerBusy):
        Judge0HttpAdapter().execute_suite("print(1)", "python", _cases(1))


# --- the routes ---------------------------------------------------------------------------------------------------

def test_run_with_judge0_down_is_503_with_tamil(judge0):
    judge0.down = True
    r = client.post("/api/v1/student/coding/prob_connected_components/run", headers=PRIYA,
                    json={"language": "python", "code": SOLUTION})
    assert r.status_code == 503 and r.headers["Retry-After"] == "30"
    d = r.json()["detail"]
    assert d["code"] == "runner_unavailable" and d["message"] and d["message_ta"]


def test_submit_with_judge0_down_saves_no_attempt(judge0, no_cooldown):
    judge0.down = True
    with SessionLocal() as db:
        before = db.query(CodingSubmission).filter_by(student_id="std_priya_01").count()
    r = client.post("/api/v1/student/coding/prob_connected_components/submit", headers=PRIYA,
                    json={"language": "python", "code": SOLUTION})
    assert r.status_code == 503 and r.json()["detail"]["code"] == "runner_unavailable"
    with SessionLocal() as db:
        assert db.query(CodingSubmission).filter_by(student_id="std_priya_01").count() == before


def test_busy_runner_is_429_with_retry_after(judge0, monkeypatch):
    import threading
    full = threading.BoundedSemaphore(1)
    full.acquire()
    monkeypatch.setattr(judge0_service, "_slots", full)
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_QUEUE_WAIT_SECONDS", 0.0)
    r = client.post("/api/v1/student/coding/prob_connected_components/run", headers=PRIYA,
                    json={"language": "python", "code": SOLUTION})
    assert r.status_code == 429 and r.headers["Retry-After"] == "3"
    assert r.json()["detail"]["code"] == "runner_busy" and r.json()["detail"]["message_ta"]


def test_submit_judges_only_the_real_tests(judge0, no_cooldown):
    with SessionLocal() as db:
        real = db.query(TestCaseModel).filter_by(problem_id="prob_connected_components").count()
    r = client.post("/api/v1/student/coding/prob_connected_components/submit", headers=PRIYA,
                    json={"language": "python", "code": SOLUTION})
    assert r.status_code == 200
    sent = [base64.b64decode(s["stdin"]).decode() for p in judge0.posts for s in p["submissions"]]
    assert len(sent) == real and r.json()["tests_total"] == real
    assert not any(s.startswith("graph_edge_") for s in sent)          # no invented hidden tests
    assert r.json()["simulated"] is False


@pytest.fixture
def bare_problem():
    """A published problem in Priya's college with no tests at all."""
    pid = "prob_test_no_cases"
    with SessionLocal() as db:
        db.add(CodingProblem(id=pid, college_id="col_demo_001", title="No tests yet", statement="s", constraints="c",
                             status="published"))
        db.commit()
    yield pid
    with SessionLocal() as db:
        db.execute(delete(CodingProblem).where(CodingProblem.id == pid))
        db.commit()


def test_no_sample_tests_is_said_not_invented(bare_problem):
    r = client.post(f"/api/v1/student/coding/{bare_problem}/run", headers=PRIYA, json={"language": "python", "code": "print(1)"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "no_sample_tests" and r.json()["detail"]["message_ta"]


def test_no_tests_cannot_be_submitted(bare_problem, no_cooldown):
    r = client.post(f"/api/v1/student/coding/{bare_problem}/submit", headers=PRIYA, json={"language": "python", "code": "print(1)"})
    assert r.status_code == 422 and r.json()["detail"]["code"] == "no_tests"


def test_demo_runner_says_it_does_not_execute_code(monkeypatch):
    monkeypatch.setattr(judge0_service.settings, "JUDGE0_ADAPTER", "fake")
    r = client.post("/api/v1/student/coding/prob_connected_components/run", headers=PRIYA,
                    json={"language": "python", "code": SOLUTION})
    assert r.status_code == 200 and r.json()["simulated"] is True
    assert "Demo runner" in r.json()["stdout"] and "Sandbox isolation: active" not in r.json()["stdout"]


def test_run_guards():
    body = {"language": "python", "code": SOLUTION}
    assert client.post("/api/v1/student/coding/prob_connected_components/run", headers=_h("usr_ramesh_01", "parent"),
                       json=body).status_code == 403
    assert client.post("/api/v1/student/coding/prob_connected_components/run",
                       headers=_h("usr_priya_01", "student", "col_other_999"), json=body).status_code == 404
