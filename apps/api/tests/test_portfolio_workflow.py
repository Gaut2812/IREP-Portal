"""End-to-end API checks against seeded accounts, rolled back even after a failed assertion."""
import base64

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from core.database import engine, get_db
from core.security import create_access_token
from main import app

client = TestClient(app)
base = "/api/v1/student/portfolio"
reviews = "/api/v1/trainer/portfolio/reviews"
png = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def auth(subject, role):
    return {"Authorization": "Bearer " + create_access_token(data={
        "sub": subject, "role": role, "college_id": "col_demo_001"})}


student = auth("usr_priya_01", "student")
trainer = auth("usr_arun_01", "trainer")
unassigned = auth("usr_meena_01", "trainer")


@pytest.fixture()
def project():
    with engine.connect() as connection:
        outer = connection.begin()
        if connection.dialect.name == "sqlite":
            connection.exec_driver_sql("BEGIN")

        def session():
            with Session(connection, autoflush=False, join_transaction_mode="create_savepoint") as db:
                yield db

        app.dependency_overrides[get_db] = session
        try:
            result = client.post(base + "/projects", headers=student, json={
                "title": "API test", "description": "Details", "architecture": "Private documentation",
                "github_url": "https://github.com/example/portfolio", "live_demo_url": "https://example.org"})
            assert result.status_code == 200, result.text
            yield result.json()["project"]["id"]
        finally:
            app.dependency_overrides.pop(get_db)
            outer.rollback()


def test_only_current_trainer_can_score_current_submission(project):
    url = base + "/projects/" + project
    review = reviews + "/" + project

    def submit():
        assert client.post(url + "/submit", headers=student, json={"evidence": "Evidence here"}).status_code == 200
        queue = client.get(reviews, headers=trainer).json()["reviews"]
        return next(row["submission_id"] for row in queue if row["project"]["id"] == project)

    for field, value in [("trainer_verified", True), ("score_percent", 100), ("review_state", "approved"),
                         ("source_team_id", "team_phoenix"), ("documentation_url", "javascript:alert(1)")]:
        assert client.put(url, headers=student, json={field: value}).status_code == 422
    decision = {"submission_id": submit(), "decision": "approved", "score": 0, "feedback": "Revisit the solution"}
    assert client.post(review, headers=student, json=decision).status_code == 403
    assert client.post(review, headers=unassigned, json=decision).status_code == 404
    assert client.post(review, headers=trainer, json={**decision, "score": 101}).status_code == 422
    assert client.post(review, headers=trainer, json={**decision, "decision": "changes"}).status_code == 200
    assert client.put(url, headers=student, json={"solution": "New approach"}).status_code == 200
    latest = submit()
    assert client.post(review, headers=trainer, json=decision).status_code == 409
    assert client.post(review, headers=trainer, json={**decision, "submission_id": latest}).status_code == 200
    data = client.get(base, headers=student).json()
    scores = [p["score_percent"] for p in data["projects"] if p["score_percent"] is not None]
    assert 0 in scores and data["stats"]["avg_project_score"] == round(sum(scores) / len(scores), 1)
    assert client.put(url, headers=student, json={"description": "Material change"}).status_code == 200
    row = next(p for p in client.get(base, headers=student).json()["projects"] if p["id"] == project)
    assert not row["trainer_verified"] and row["score_percent"] is None
    assert [h["action"] for h in row["history"]] == ["submitted", "changes", "revised", "submitted", "approved", "revised"]


def test_public_selection_images_and_consent_lifecycle(project):
    def consent(status):
        response = client.post("/api/v1/consent", headers=student, json={"purpose": "public_portfolio", "status": status})
        assert response.status_code == 201, response.text

    def upload(kind):
        result = client.post(base + "/projects/" + project + "/images?kind=" + kind, headers=student,
                             files={"file": ("test.png", png, "image/png")})
        assert result.status_code == 200, result.text
        return result.json()["id"]

    consent("withdrawn")
    selection = {"projects": [project]}
    assert client.post(base + "/share", headers=student, json=selection).status_code == 403
    thumbnail, screenshot = upload("thumbnail"), upload("screenshot")
    assert client.get(base + "/images/" + thumbnail, headers=student).content == png
    assert client.get("/api/v1/trainer/portfolio/images/" + thumbnail, headers=trainer).status_code == 404
    preview = client.post(base + "/preview", headers=student, json=selection).json()
    consent("granted")
    assert client.post(base + "/share", headers=student, json={"projects": ["foreign"]}).status_code == 404
    token = client.post(base + "/share", headers=student, json=selection).json()["token"]
    public = "/api/v1/public/portfolios/" + token
    response = client.get(public)
    assert response.json() == preview and "no-store" in response.headers["Cache-Control"]
    assert len(preview["projects"]) == 1 and "roll_no" not in preview["student"]
    assert not {"score_percent", "history", "screenshots", "members", "architecture", "id"} & preview["projects"][0].keys()
    assert client.get(public + "/images/" + thumbnail).content == png
    assert client.get(public + "/images/" + screenshot).status_code == 404
    consent("withdrawn")
    assert client.get(public).status_code == client.get(public + "/images/" + thumbnail).status_code == 404
    consent("granted")
    assert client.get(public).status_code == 404
    new_token = client.post(base + "/share", headers=student, json=selection).json()["token"]
    assert new_token != token
    assert client.delete(base + "/share", headers=student).status_code == 200
    assert client.get("/api/v1/public/portfolios/" + new_token).status_code == 404


def test_edits_cancel_waiting_merge_and_unscored_reviews_remain_unscored():
    from types import SimpleNamespace
    from models.schema import StudentProject
    from services.portfolio import code_review, history, invalidate

    pr = SimpleNamespace(id="review", reviewed_by="Trainer", review_feedback="Reviewed")
    project = StudentProject(trainer_verified=False)
    code_review(project, pr, score=85, waiting=True)
    assert not project.trainer_verified
    invalidate(project)
    code_review(project, pr, merged=True)
    assert not project.trainer_verified
    code_review(project, pr)
    assert project.trainer_verified and history(project)[-1]["score"] is None
