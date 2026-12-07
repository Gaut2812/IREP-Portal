"""Sprint Board (screen 30), Phase 2: project details on the board, students add/edit/delete cards, trainers create
and run projects (teams) for their batches."""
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
from models.schema import Notification, PullRequest, Sprint, SprintTask, Team, TeamMember, Student

client = TestClient(app)


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


PRIYA, ARUN, RAMESH = _h("usr_priya_01", "student"), _h("usr_arun_01", "trainer"), _h("usr_ramesh_01", "parent")
TEAM = "team_phoenix"


@pytest.fixture
def cleanup_tasks():
    made = []
    yield made
    with SessionLocal() as db:
        db.execute(delete(SprintTask).where(SprintTask.id.in_(made or ["_"])))
        db.commit()


def test_board_shows_project_details_and_members():
    b = client.get(f"/api/v1/teams/{TEAM}/board", headers=PRIYA).json()
    assert b["team"]["description"] and len(b["team"]["goals"]) >= 3
    names = [m["name"] for m in b["member_list"]]
    assert "Priya R" in names and b["member_list"][0]["role"] == "lead"
    assert b["can_manage"] is False
    assert client.get(f"/api/v1/teams/{TEAM}/board", headers=ARUN).json()["can_manage"] is True


def test_trainer_creates_and_edits_card_student_cannot(cleanup_tasks):
    body = {"title": "Write booking API tests", "tag_type": "qa", "story_points": 2, "assignee_student_id": "std_priya_01"}
    assert client.post(f"/api/v1/teams/{TEAM}/tasks", headers=PRIYA, json=body).status_code == 403
    r = client.post(f"/api/v1/teams/{TEAM}/tasks", headers=ARUN, json=body)
    assert r.status_code == 201
    tid = r.json()["task_id"]
    cleanup_tasks.append(tid)
    assert client.patch(f"/api/v1/tasks/{tid}", headers=PRIYA, json={"story_points": 8}).status_code == 403
    assert client.delete(f"/api/v1/tasks/{tid}", headers=PRIYA).status_code == 403
    assert client.patch(f"/api/v1/tasks/{tid}", headers=ARUN, json={"story_points": 5}).status_code == 200
    assert client.patch(f"/api/v1/tasks/{tid}/move", headers=PRIYA, json={"column": "in_progress"}).status_code == 200
    assert client.patch(f"/api/v1/tasks/{tid}/move", headers=PRIYA, json={"column": "code_review"}).status_code == 200
    assert client.patch(f"/api/v1/tasks/{tid}/move", headers=PRIYA, json={"column": "done"}).status_code == 409
    assert client.patch(f"/api/v1/tasks/{tid}/move", headers=ARUN, json={"column": "done"}).status_code == 200


def test_card_rules():
    assert client.post(f"/api/v1/teams/{TEAM}/tasks", headers=ARUN,
                       json={"title": "Assign outside", "assignee_student_id": "std_cse_2_001_6c05"}).status_code == 422   # not a member
    assert client.post(f"/api/v1/teams/{TEAM}/tasks", headers=RAMESH, json={"title": "Parent card"}).status_code == 403
    assert client.post(f"/api/v1/teams/{TEAM}/tasks", headers=_h("usr_priya_01", "student", "col_other_999"), json={"title": "x y z"}).status_code == 403
    with SessionLocal() as db:
        cards = db.execute(select(SprintTask).where(SprintTask.team_id == TEAM)).scalars().all()
        reviewed = set(db.execute(select(PullRequest.task_id)).scalars())
        someone_elses = next(t for t in cards if t.assignee_student_id not in (None, "std_priya_01") and not t.pr_number
                             and t.id not in reviewed and t.column_name != "done")
        with_pr = next(t for t in cards if t.pr_number or t.id in reviewed)
    assert client.delete(f"/api/v1/tasks/{someone_elses.id}", headers=PRIYA).status_code == 403    # not hers
    assert client.delete(f"/api/v1/tasks/{with_pr.id}", headers=ARUN).status_code == 409           # review history points at it


def test_member_permissions(cleanup_tasks):
    with SessionLocal() as db:
        member = db.execute(select(TeamMember).filter_by(team_id=TEAM, role="developer")).scalars().first()
        student = db.get(Student, member.student_id)
        auth = _h(student.user_id, "student")
        sid = student.id
    assert client.post(f"/api/v1/teams/{TEAM}/tasks", headers=auth, json={"title": "Individual contribution"}).status_code == 403
    r = client.post(f"/api/v1/teams/{TEAM}/tasks", headers=ARUN, json={"title": "Assigned contribution", "assignee_student_id": sid})
    assert r.status_code == 201
    tid = r.json()["task_id"]
    cleanup_tasks.append(tid)
    assert client.patch(f"/api/v1/tasks/{tid}/move", headers=PRIYA, json={"column": "in_progress"}).status_code == 403
    assert client.patch(f"/api/v1/tasks/{tid}", headers=auth, json={"title": "Not allowed"}).status_code == 403
    assert client.patch(f"/api/v1/tasks/{tid}/move", headers=auth, json={"column": "in_progress"}).status_code == 200


def test_trainer_creates_runs_and_deletes_a_project():
    listing = client.get("/api/v1/trainer/projects", headers=ARUN).json()
    assert any(p["id"] == TEAM for p in listing["projects"])
    free = [s["student_id"] for s in listing["students"] if not s["team_id"]][:3]
    taken = next(s["student_id"] for s in listing["students"] if s["team_id"] == TEAM)
    body = {"name": f"Team {uuid.uuid4().hex[:4]}", "project_title": "Library seat booking", "description": "Book a reading-room seat.",
            "goals": "Book a seat\nSee free seats live", "total_sprints": 2, "sprint_goal": "Login and seat map",
            "member_ids": free, "lead_id": free[0]}
    assert client.post("/api/v1/trainer/projects", headers=ARUN, json={**body, "member_ids": [taken], "lead_id": taken}).status_code == 409   # already in a team
    assert client.post("/api/v1/trainer/projects", headers=ARUN, json={**body, "member_ids": ["std_not_mine"], "lead_id": "std_not_mine"}).status_code == 422
    invalid_lead = client.post("/api/v1/trainer/projects", headers=ARUN, json={**body, "lead_id": taken})
    assert invalid_lead.status_code == 422
    assert "team lead must be a team member" in invalid_lead.json()["detail"]
    assert client.post("/api/v1/trainer/projects", headers=PRIYA, json=body).status_code == 403
    made = client.post("/api/v1/trainer/projects", headers=ARUN, json=body)
    assert made.status_code == 201
    pid = made.json()["id"]
    try:
        assert made.json()["sprint"]["number"] == 1 and made.json()["members"][0]["role"] == "lead"
        task = client.post(f"/api/v1/teams/{pid}/tasks", headers=ARUN,
                           json={"title": "Seat map UI", "assignee_student_id": free[1]}).json()["task_id"]
        bad = client.put(f"/api/v1/trainer/projects/{pid}", headers=ARUN,
                         json={"name": "Should not save", "member_ids": ["not-a-member"]})
        assert bad.status_code == 422
        assert client.get(f"/api/v1/teams/{pid}/board", headers=ARUN).json()["team"]["name"] == body["name"]
        valid = client.put(f"/api/v1/trainer/projects/{pid}", headers=ARUN,
                           json={"description": "Updated members", "member_ids": [free[0]], "lead_id": free[0]})
        assert valid.status_code == 200
        with SessionLocal() as db:
            assert db.get(SprintTask, task).assignee_student_id is None
        nxt = client.post(f"/api/v1/trainer/projects/{pid}/next-sprint", headers=ARUN, json={"goal": "Live availability"}).json()
        assert nxt["sprint"]["number"] == 2
        with SessionLocal() as db:
            assert db.get(SprintTask, task).sprint_id == nxt["sprint"]["id"]                         # unfinished card moved along
        assert client.post(f"/api/v1/trainer/projects/{pid}/next-sprint", headers=ARUN, json={}).status_code == 409   # last sprint
        edited = client.put(f"/api/v1/trainer/projects/{pid}", headers=ARUN, json={"description": "Updated", "repo_full_name": "irep/library"}).json()
        assert edited["description"] == "Updated" and edited["repo"] == "irep/library"
        assert client.delete(f"/api/v1/trainer/projects/{pid}", headers=ARUN).status_code == 200
        with SessionLocal() as db:
            assert db.get(Team, pid) is None and not db.execute(select(TeamMember.id).where(TeamMember.team_id == pid)).first()
        assert client.delete(f"/api/v1/trainer/projects/{TEAM}", headers=ARUN).status_code == 409    # has PRs and stand-ups
    finally:
        with SessionLocal() as db:
            db.execute(delete(SprintTask).where(SprintTask.team_id == pid))
            db.execute(delete(Sprint).where(Sprint.team_id == pid))
            db.execute(delete(TeamMember).where(TeamMember.team_id == pid))
            db.execute(delete(Team).where(Team.id == pid))
            db.execute(delete(Notification).where(Notification.title_en == "New project: Library seat booking"))
            db.commit()


def test_final_sprint_closes_and_protects_completed_work():
    listing = client.get("/api/v1/trainer/projects", headers=ARUN).json()
    student = next(s["student_id"] for s in listing["students"] if not s["team_id"])
    made = client.post("/api/v1/trainer/projects", headers=ARUN, json={
        "name": "Completion test", "project_title": "Complete project", "total_sprints": 1,
        "member_ids": [student], "lead_id": student})
    assert made.status_code == 201
    pid = made.json()["id"]
    try:
        task = client.post(f"/api/v1/teams/{pid}/tasks", headers=ARUN,
                           json={"title": "Final task", "assignee_student_id": student}).json()["task_id"]
        assert client.post(f"/api/v1/trainer/projects/{pid}/next-sprint", headers=ARUN, json={}).status_code == 409
        for col in ("in_progress", "code_review", "done"):
            assert client.patch(f"/api/v1/tasks/{task}/move", headers=ARUN, json={"column": col}).status_code == 200
        closed = client.post(f"/api/v1/trainer/projects/{pid}/next-sprint", headers=ARUN, json={})
        assert closed.status_code == 200 and closed.json()["sprint"]["status"] == "closed"
        board = client.get(f"/api/v1/teams/{pid}/board", headers=ARUN).json()
        assert board["metrics"]["progress_pct"] == 100 and board["sprint"]["status"] == "closed"
        assert client.patch(f"/api/v1/tasks/{task}", headers=ARUN, json={"title": "Do not change"}).status_code == 409
        assert client.delete(f"/api/v1/trainer/projects/{pid}", headers=ARUN).status_code == 409
    finally:
        with SessionLocal() as db:
            db.execute(delete(SprintTask).where(SprintTask.team_id == pid))
            db.execute(delete(Sprint).where(Sprint.team_id == pid))
            db.execute(delete(TeamMember).where(TeamMember.team_id == pid))
            db.execute(delete(Team).where(Team.id == pid))
            db.execute(delete(Notification).where(Notification.title_en == "New project: Complete project"))
            db.commit()
