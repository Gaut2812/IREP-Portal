"""Coding lab: projects on the server, problems, judged runs. The runner itself is tested in infra/workspaces/judge_checks.py."""
import json

import pytest
from fastapi.testclient import TestClient

from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import LabCodeProject, LabProblem, LabProblemAttempt, Student
from routers.dev_workspaces import provider
from seed.seed_lab_problems import PROBLEMS, seed_lab_problems

client = TestClient(app)
base = "/api/v1/dev/labs"
SECRET = "31337-hidden-input"


def auth(sub, role, college="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token(dict(sub=sub, role=role, college_id=college, name="Demo"))}


priya, teacher, other_teacher = auth("usr_priya_01", "student"), auth("usr_arun_01", "trainer"), auth("usr_meena_01", "trainer")


class Runner:
    """Answers like the lab manager. The "program" prints its input, or what the test tells it to."""
    asked = answer = None

    def request(self, action, **data):
        assert action == "judge"
        self.asked = data
        run = dict(code=0, late=False, ms=12, kb=9000, full=False, out="", err="")
        return dict(built=True, message="", runs=[dict(run, **(self.answer(i) if self.answer else {"out": i})) for i in data["inputs"]])


@pytest.fixture
def runner():
    fake = Runner()
    app.dependency_overrides[provider] = lambda: fake
    with SessionLocal() as db:
        seed_lab_problems(db)
        db.commit()
    yield fake
    app.dependency_overrides.pop(provider)
    with SessionLocal() as db:
        db.query(LabProblemAttempt).filter(LabProblemAttempt.student_id == "std_priya_01").delete()
        db.query(LabProblem).filter(LabProblem.author_id == "usr_arun_01").delete()
        db.query(LabCodeProject).filter(LabCodeProject.project.like("pytest%")).delete(synchronize_session=False)
        db.commit()


def meta(**more):
    return dict(name="Sorting", lab="dsa", mode="Coding Workspace", tech="Python", **more)


def test_projects_follow_the_student_and_saves_never_undo_each_other(runner):
    url, files = base + "/code/pytest-1", [dict(path="main.py", text="print(1)")]
    save = lambda n, text, who=priya: client.put(url, headers=who, json=dict(base=n, meta=meta(), files=[dict(path="main.py", text=text)]))
    assert client.put(url, headers=priya, json=dict(base=0, meta=meta(), files=files)).json() == {"version": 1}
    assert client.get(url, headers=priya).json()["files"][0]["text"] == "print(1)"  # A second browser signs in and reads it.
    assert save(1, "print(2)").json() == {"version": 2}
    late = save(1, "print(3)")
    assert late.status_code == 409 and late.json()["detail"]["version"] == 2
    assert save(1, "print(2)").json() == {"version": 2}  # A repeated request is no conflict.
    assert save(0, "print(4)").status_code == 409  # An import does not replace what is there.
    assert client.get(url, headers=priya).json()["files"][0]["text"] == "print(2)"
    assert any(p["id"] == "pytest-1" and "files" not in p for p in client.get(base + "/code", headers=priya).json()["projects"])
    assert client.get(url, headers=teacher).status_code == 403
    with SessionLocal() as db:
        other = db.query(Student).filter(Student.college_id == "col_demo_001", Student.id != "std_priya_01").first().user_id
    assert client.get(url, headers=auth(other, "student")).status_code == 404
    assert client.get(url, headers=auth("usr_other_99", "student", "col_other_999")).status_code == 404
    for path in ("../x", "/etc/passwd", "a//b", "a\\b"):
        assert client.put(base + "/code/pytest-2", headers=priya, json=dict(base=0, meta=meta(), files=[dict(path=path, text="")])).status_code == 422
    assert client.delete(url, headers=priya).status_code == 200
    assert client.get(url, headers=priya).status_code == 404 and save(2, "x").status_code == 404


def test_seeded_problems_are_complete_and_repeatable(runner):
    assert len(PROBLEMS) >= 12
    with SessionLocal() as db:
        assert seed_lab_problems(db) == 0 and not any(db.is_modified(r) for r in db.dirty)
        for row in db.query(LabProblem).filter(LabProblem.batch_id.is_(None)):
            assert len(row.samples) >= 2 and len(row.hidden) >= 4
            assert all(len(t["stdin"].encode()) <= 100000 and t["expected"].strip() for t in (*row.samples, *row.hidden)), row.id


def test_verdicts_and_history(runner):
    listed = client.get(base + "/problems", headers=priya).json()["problems"]
    assert {"lpr_pair-sum", "lpr_shortest-route"} <= {p["id"] for p in listed}
    url, code = base + "/problems/lpr_pair-sum", dict(language="Python", source="print(1)")
    with SessionLocal() as db:
        row = db.get(LabProblem, "lpr_pair-sum")
        answers = {t["stdin"]: t["expected"] for t in (*row.samples, *row.hidden)}
    runner.answer = lambda i: {"out": answers[i].rstrip() + "  \n\n"}  # Spaces at line ends do not matter.
    assert client.post(url + "/run", headers=priya, json=code).json()["verdict"] == "Accepted"
    done = client.post(url + "/submit", headers=priya, json=code).json()
    assert done["verdict"] == "Accepted" and done["passed"] == done["total"] == len(answers) and done["ms"] == 12
    cases = {"Wrong answer": dict(out="no"), "Runtime error": dict(code=1, err="Traceback"), "Time limit exceeded": dict(late=True, code=-9),
             "Memory limit exceeded": dict(code=137), "Output limit exceeded": dict(full=True, code=-25)}
    for verdict, result in cases.items():
        runner.answer = lambda i, r=result: r
        assert client.post(url + "/submit", headers=priya, json=code).json()["verdict"] == verdict
    runner.request = lambda *a, **k: dict(built=False, message="SyntaxError", runs=[])
    broken = client.post(url + "/submit", headers=priya, json=code).json()
    assert broken["verdict"] == "Compilation error" and "SyntaxError" in broken["results"][0]["error"]
    history = client.get(url + "/attempts", headers=priya).json()["attempts"]
    assert len(history) == 7 and history[0]["verdict"] == "Compilation error" and history[0]["source"] == "print(1)"
    mine = next(p for p in client.get(base + "/problems", headers=priya).json()["problems"] if p["id"] == "lpr_pair-sum")
    assert mine["solved"] and mine["attempts"] == 7


def test_trainer_problem_and_hidden_tests_stay_on_the_server(runner):
    with SessionLocal() as db:
        batch = db.get(Student, "std_priya_01").batch_id
    body = dict(batch=batch, title="Echo", difficulty="Easy", topics=["Strings"], languages=["Python"], status="draft",
                body=dict(description="Print the input"), samples=[dict(stdin="a", expected="a")], hidden=[dict(stdin=SECRET, expected=SECRET)])
    assert client.post(base + "/problems", headers=priya, json=body).status_code == 403
    assert client.post(base + "/problems", headers=teacher, json=dict(body, batch="nope")).status_code == 404
    assert client.post(base + "/problems", headers=teacher, json=dict(body, hidden=[])).status_code == 422
    key = client.post(base + "/problems", headers=teacher, json=body).json()["id"]
    url, code = base + "/problems/" + key, dict(language="Python", source="print(input())")
    assert client.get(url, headers=priya).status_code == 404 and client.get(url, headers=other_teacher).status_code == 404  # A draft.
    assert client.put(url, headers=other_teacher, json=body).status_code == 404
    assert client.post(url + "/try", headers=teacher, json=code).json()["verdict"] == "Accepted"
    assert client.put(url, headers=teacher, json=dict(body, status="published")).status_code == 200
    assert client.post(url + "/submit", headers=priya, json=dict(code, language="Java")).status_code == 422
    # The program prints its input, and still nothing of the hidden test comes back.
    seen = [client.get(base + "/problems", headers=priya), client.get(url, headers=priya), client.post(url + "/run", headers=priya, json=code),
            client.post(url + "/submit", headers=priya, json=code), client.get(url + "/attempts", headers=priya)]
    assert all(r.status_code == 200 and SECRET not in r.text for r in seen)
    assert runner.asked["inputs"] == ["a", SECRET] and "expected" not in json.dumps(runner.asked)
    assert client.get(url, headers=teacher).json()["hidden"][0]["stdin"] == SECRET
    assert client.get(url + "/results", headers=priya).status_code == 403
    results = client.get(url + "/results", headers=teacher).json()["students"]
    assert results[0]["best"]["verdict"] == "Accepted" and results[0]["name"]
    assert client.delete(url, headers=teacher).json() == {"status": "archived"}  # Submissions exist, so nothing is lost.
    assert client.get(url, headers=priya).status_code == 404
    assert len(client.get(url + "/attempts", headers=priya).json()["attempts"]) == 1
