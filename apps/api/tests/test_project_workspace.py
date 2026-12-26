"""Trainer project workflow on seeded learners with independent, rolled-back decisions."""
import datetime

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.database import engine, get_db
from core.security import create_access_token
from main import app
from models.schema import Student, TeamMember
from services.readiness import compute_snapshot, has_complete_inputs, latest_snapshot

client = TestClient(app)
projects = "/api/v1/trainer/projects"
portfolio = "/api/v1/student/portfolio"
reviews = "/api/v1/trainer/portfolio/reviews"


def auth(uid, role="student"):
    return {"Authorization": "Bearer " + create_access_token(
        {"sub": uid, "role": role, "college_id": "col_demo_001"})}


trainer = auth("usr_arun_01", "trainer")
other = auth("usr_meena_01", "trainer")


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


def test_project_assignment_and_independent_reviews(database):
    db = database
    learners = [s for s in db.scalars(select(Student).where(
        Student.batch_id == "bat_aids_s5_aids", Student.id.not_in(select(TeamMember.student_id))).limit(10))
                if has_complete_inputs(db, s)][:2]
    a, b = learners
    body = dict(project_title="Booking workflow", name="Campus", domain="Education", tech_stack="Python, React",
                starts_on="2026-12-01", deadline="2026-12-30", project_type="team", batch_id=a.batch_id,
                lead_id=a.id, roles={b.id: "analyst"}, member_ids=[a.id, b.id], sprints=[
                    dict(name="Prototype", starts_on="2026-12-01", ends_on="2026-12-12",
                         tasks=[dict(title="Plan service", priority="high", assignee_student_id=a.id)]),
                    dict(name="Delivery", starts_on="2026-12-13", ends_on="2026-12-30",
                         tasks=[dict(title="Check results", assignee_student_id=b.id)])])
    for changes in (dict(project_type="individual"), dict(batch_id="batch_fictional_foundations"),
                    dict(deadline="2026-12-20"), dict(lead_id="outsider")):
        assert client.post(projects, headers=trainer, json={**body, **changes}).status_code == 422
    draft = client.post(projects + "/drafts", headers=trainer, json=body)
    assert draft.status_code == 200, draft.text
    key = draft.json()["id"]
    assert not client.get("/api/v1/student/projects/my-team", headers=auth(a.user_id)).json()["team_id"]
    assert client.delete(projects + "/drafts/" + key, headers=other).status_code == 404
    result = client.post(projects, headers=trainer, json={**body, "draft_id": key})
    assert result.status_code == 201, result.text
    row = result.json()
    assert [m["role"] for m in row["members"]] == ["lead", "analyst"]
    assert row["tasks"] == 1 and row["total_tasks"] == 2
    assert not any(d["id"] == key for d in client.get(projects, headers=trainer).json()["drafts"])
    path = projects + "/" + row["id"]
    board = "/api/v1/teams/" + row["id"] + "/board"
    assert client.get(board, headers=auth("usr_priya_01")).status_code == 404
    assert client.get(path, headers=other).status_code == 404
    assert client.post(path + "/approve", headers=trainer).status_code == 409
    for i, st in enumerate(learners):
        user = auth(st.user_id)
        task = client.get(board, headers=user).json()["columns"][0]["tasks"][0]
        assert task["assignee_student_id"] == st.id
        assert task["priority"] == ("high" if not i else "medium")
        move = "/api/v1/tasks/" + task["id"] + "/move"
        assert client.patch(move, headers=user, json={"column": "done"}).status_code == 409
        assert client.patch(move, headers=user, json={"column": "in_progress"}).status_code == 200
        assert client.patch(move, headers=user, json={"column": "code_review"}).status_code == 422
        assert client.patch(move, headers=trainer, json={"column": "code_review"}).status_code == 409
        assert client.patch(move, headers=user, json={"column": "code_review", "submission": "Report"}).is_success
        assert client.delete(path, headers=trainer).status_code == 409
        assert client.patch(move, headers=trainer, json={"column": "done", "feedback": "Good work"}).is_success
        if not i:
            progress = client.get(path, headers=trainer).json()
            assert progress["progress_pct"] == 100 and progress["project_progress"] == 50
            nxt = client.post(path + "/next-sprint", headers=trainer, json={}).json()
            assert nxt["sprint"]["name"] == "Delivery" and len(nxt["sprints"]) == 2

    for st, score in zip(learners, (92, 76)):
        user = auth(st.user_id)
        entries = [p for p in client.get(portfolio, headers=user).json()["projects"] if p["team_id"] == row["id"]]
        assert len(entries) == 1
        pid = entries[0]["id"]
        submit = portfolio + "/projects/" + pid + "/submit"
        for decision in ("changes", "approved"):
            assert client.post(submit, headers=user, json={"evidence": "Evidence " + decision}).is_success
            queue = client.get(reviews, headers=trainer).json()["reviews"]
            item = next(p for p in queue if p["project"]["id"] == pid)
            data = {"submission_id": item["submission_id"], "decision": decision,
                    "feedback": "Assessment " + decision, "score": score if decision == "approved" else None}
            assert client.post(reviews + "/" + pid, headers=other, json=data).status_code == 404
            assert client.post(reviews + "/" + pid, headers=trainer, json=data).is_success
            assert not client.post(reviews + "/" + pid, headers=trainer, json=data).is_success
        snapshot = latest_snapshot(db, st)
        assert snapshot.snapshot_date == datetime.date.today()
        assert snapshot.score == compute_snapshot(db, st, persist=False).score
        evidence = client.get(path + "/submissions", headers=trainer).json()[st.id]
        assert [h["action"] for h in evidence["history"]] == ["submitted", "changes", "submitted", "approved"]
        assert evidence["score_percent"] == score
    assert client.get(path, headers=trainer).json()["status"] == "review"
    final = client.post(path + "/approve", headers=trainer)
    assert final.json()["status"] == "completed"
    assert [m["score"] for m in final.json()["members"]] == [92, 76]
    assert client.post(path + "/approve", headers=trainer).status_code == 409
    assert client.get(board, headers=trainer).json()["sprint"]["status"] == "closed"
