"""Review lifecycle, scope, immutable revisions and one-way repository events."""
import json
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.database import engine, get_db
from core.security import create_access_token
from main import app
from models.schema import AuditLog, Notification, PullRequest, SprintTask, Student, StudentProject
from services.sprint_board import github_signature

client = TestClient(app)
queue = "/api/v1/trainer/reviews"
submit = "/api/v1/student/tasks/task_04/code"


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


def test_irep_code_revision(database):
    db = database
    initial = db.get(Student, "std_priya_01").readiness_score
    project = db.get(StudentProject, "proj_clinic_02")
    original = (project.trainer_verified, project.score_percent, project.review_log)
    peer = auth(db.get(Student, db.get(PullRequest, "pr_41").author_id).user_id)
    sources = {"files": [{"filename": "prices.py", "code": "def price():\n    return 4"}]}
    assert client.post(submit, headers=peer, json=sources).status_code == 404
    result = client.post(submit, headers=student, json=sources)
    assert result.status_code == 201, result.text
    rid = result.json()["id"]
    path = queue + "/" + rid
    view = "/api/v1/student/reviews/" + rid
    assert client.post(submit, headers=student, json=sources).status_code == 409
    assert client.get(view, headers=peer).status_code == 404
    assert client.get(path, headers=outsider).status_code == 404
    assert client.get(path, headers=student).status_code == 403
    assert db.scalar(select(Notification.id).filter_by(user_id="usr_arun_01", link="/trainer/reviews/" + rid))
    data = client.get(path, headers=trainer).json()
    assert data["automated_checks"] == {} and data["pr"]["automated_checks_passed"] is None
    assert data["pr"]["code_quality_score"] is None
    draft = {"revision": 1, "review_feedback": "Private note", "ratings": {"quality": 2}}
    assert client.put(path + "/draft", headers=trainer, json=draft).is_success
    assert "Private note" not in client.get(view, headers=student).text
    assert client.get(path, headers=trainer).json()["draft"]["ratings"]["quality"] == 2
    note = {"revision": 1, "file_id": "prf_39_01", "line_number": 2, "comment_text": "Check the price"}
    assert client.post(path + "/comments", headers=trainer, json=note).status_code == 422
    note["file_id"] = data["files"][0]["id"]
    assert client.post(path + "/comments", headers=trainer, json={**note, "line_number": 3}).status_code == 422
    assert client.post(path + "/comments", headers=trainer, json=note).is_success
    action = path + "/action"
    assert client.post(action, headers=trainer, json={"action": "comment", "review_feedback": "See line 2"}).json()["status"] == "pending"
    changes = {"revision": 1, "action": "request_changes", "review_feedback": "fix"}
    assert client.post(action, headers=trainer, json=changes).status_code == 422
    changes["review_feedback"] = "Use the configured price"
    assert client.post(action, headers=trainer, json=changes).is_success
    assert db.get(SprintTask, "task_04").column_name == "in_progress"
    assert db.scalar(select(Notification.id).filter_by(user_id="usr_priya_01",
                     link="/student/projects/reviews/" + rid, title_en="Changes requested on PR " + data["pr"]["pr_number"]))
    assert client.patch("/api/v1/tasks/task_04/move", headers=student, json={"column": "code_review"}).status_code == 409
    sources["revision"] = 1
    assert client.post(submit, headers=student, json=sources).status_code == 422
    sources["files"][0]["code"] = "def price():\n    return config.price"
    response = client.post(submit, headers=student, json=sources)
    assert response.status_code == 201 and response.json() == {"id": rid, "revision": 2}
    current = client.get(view, headers=student).json()
    assert current["comments"][0]["revision"] == 1 and current["comments"][0]["file_id"] != current["files"][0]["id"]
    assert "-    return 4" in current["files"][0]["diff_content"]
    assert "config.price" not in client.get(view + "?revision=1", headers=student).json()["files"][0]["source_text"]
    assert client.post(path + "/comments", headers=trainer, json=note).status_code == 409
    approve = {"action": "approve", "review_feedback": "Correctly configured", "revision": 1,
               "ratings": {"correctness": 5, "testing": 4}, "score_percent": 85}
    assert client.post(action, headers=trainer, json=approve).status_code == 409
    approve["revision"] = 2
    assert client.post(action, headers=trainer, json=approve).is_success
    assert client.post(action, headers=trainer, json=approve).status_code == 409
    db.expire_all()
    assert db.get(SprintTask, "task_04").column_name == "done"
    assert db.get(Student, "std_priya_01").readiness_score == initial
    assert (project.trainer_verified, project.score_percent, project.review_log) == original
    history = client.get(view, headers=student).json()["history"]
    assert [item["action"] for item in history] == ["submitted", "inline", "comment", "request_changes", "submitted", "approve"]
    assert history[-1]["ratings"] == approve["ratings"]
    assert len(list(db.scalars(select(AuditLog).filter_by(entity_id=rid, action="code_review.approve")))) == 1


def test_filters_and_pagination(database):
    data = client.get(queue + "?page_size=1", headers=trainer).json()
    assert data["counts"]["total"] == data["matched"] >= 4
    row, = data["prs"]
    assert row["status"] == "pending"
    assert client.get(queue + "?page_size=1&page=2", headers=trainer).json()["prs"][0]["id"] != row["id"]
    filters = dict(student=row["author_name"], title=row["title"], project=row["project_name"], team=row["team_name"],
                   status="pending", batch_id=row["batch_id"], submitted=row["submitted_at"][:10])
    filtered = client.get(queue, headers=trainer, params=filters).json()
    assert filtered["counts"] == data["counts"] and filtered["matched"] == 1
    assert client.get(queue, headers=trainer, params={"student": "unknown"}).json()["matched"] == 0
    assert client.get(queue, headers=outsider, params={"search": "#39"}).json()["matched"] == 0


def test_signed_github_head_and_checks():
    # The webhook manages its own session, so use a private transaction for each call.
    from routers import projects
    from unittest.mock import patch
    with engine.connect() as conn:
        tx = conn.begin()
        if conn.dialect.name == "sqlite":
            conn.exec_driver_sql("BEGIN")
        session = lambda: Session(conn, join_transaction_mode="create_savepoint")
        with patch.object(projects, "SessionLocal", session):
            def send(event, **payload):
                body = json.dumps({"repository": {"full_name": "irep-demo/clinic-appointment-system"}, **payload}).encode()
                return client.post("/api/v1/webhooks/github", content=body, headers={
                    "X-GitHub-Event": event, "X-Hub-Signature-256": github_signature(body)}).json()
            try:
                with session() as db:
                    pr = db.get(PullRequest, "pr_39")
                    pr.status, pr.head_sha = "approved", "a"*40
                    db.get(SprintTask, pr.task_id).column_name = "code_review"
                    db.commit()
                head = {"number": 39, "head": {"sha": "b"*40, "ref": "fix"}}
                for _ in range(2):
                    send("pull_request", action="synchronize", before="a"*40, pull_request=head)
                send("check_run", action="completed", check_run={"head_sha": "b"*40, "name": "unit suite",
                     "conclusion": "success", "pull_requests": [{"number": 39}]})
                stale = send("pull_request", action="closed", pull_request={"number": 39, "head": {"sha": "a"*40}, "merged": True})
                assert stale["ignored"] == "unreviewed head"
                with session() as db:
                    pr = db.get(PullRequest, "pr_39")
                    assert pr.status == "pending" and pr.revision == 2
                    assert pr.check_results["runs"]["unit suite"] == "success"
                    assert db.get(SprintTask, pr.task_id).column_name == "code_review"
            finally:
                tx.rollback()
