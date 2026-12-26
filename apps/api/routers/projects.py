"""Screen 30: Sprint Board (company simulation)."""
import datetime
import json
import uuid
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request, Header, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from core.database import get_db, SessionLocal
from core.security import require_role, TokenPayload, decode_access_token, websocket_user, normalize_role
from core.tenant import get_student_for_user
from models.schema import Team, TeamMember, Sprint, SprintTask, ChangeRequest, Standup, BuildRun, PullRequest, Student, User, StudentProject
from core.tenant import get_trainer_for_user
from models.schema import Batch, ProjectDraft
from services.training_scope import trainer_learners, assigned_batches, lock_decision
from services.project_workspace import (TaskIn, Priority, ProjectFields, SprintPlan, project_row as _project_row,
                                        student_entries, validate_plan)
from services.cohort_naming import group_names
from services.sprint_board import (team_for_user, active_sprint, build_board, move_task, verify_github, team_members, initials,
                                   can_delete_task, visible_sprint, require_active_task, task_permissions, has_verified_merge)
from services.realtime import hub, publish_sync
from services.audit import record_audit
from services.notifications import notify_user

router = APIRouter(tags=["Sprint Board"])
BOARD_ROLES = ["student", "trainer"]


class MoveRequest(BaseModel):
    column: str
    position: Optional[int] = None
    submission: Optional[str] = Field(default=None, min_length=3, max_length=8000)
    feedback: Optional[str] = Field(default=None, min_length=3, max_length=4000)


class StandupRequest(BaseModel):
    yesterday: str = Field(min_length=2, max_length=1000)
    today: str = Field(min_length=2, max_length=1000)
    blockers: Optional[str] = Field(default=None, max_length=1000)


class ChangeRequestCreate(BaseModel):
    title: str = Field(min_length=3, max_length=255)
    description: Optional[str] = None
    tag: str = "Feature"
    story_points: int = Field(default=3, ge=1, le=13)


def _publish(team_id: str, kind: str, **extra) -> None:
    publish_sync(f"board:{team_id}", {"type": kind, "team_id": team_id, **extra})


@router.get("/student/projects/my-team")
def my_team(current_user: TokenPayload = Depends(require_role(["student"])), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    tm = db.execute(select(TeamMember).filter_by(student_id=st.id)).scalars().first()
    if not tm:
        return {"team_id": None}
    try:
        team_for_user(db, tm.team_id, current_user)
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        return {"team_id": None}
    return {"team_id": tm.team_id}


@router.get("/teams/{team_id}/board")
def get_board(team_id: str, current_user: TokenPayload = Depends(require_role(BOARD_ROLES)), db: Session = Depends(get_db)):
    team = team_for_user(db, team_id, current_user)
    viewer, trainer = _viewer(db, current_user)
    return build_board(db, team, viewer_student_id=viewer, is_trainer=trainer)


def _viewer(db: Session, user: TokenPayload):
    """(students.id or None, is the caller a trainer)."""
    if normalize_role(user.role) == "student":
        return get_student_for_user(user, db).id, False
    return None, True


TAG_TYPES = {"feature": "Feature", "frontend": "Frontend", "backend": "Backend", "ai": "AI", "qa": "QA", "devops": "DevOps"}


class TaskEdit(BaseModel):
    priority: Priority | None = None
    title: Optional[str] = Field(default=None, min_length=3, max_length=255)
    tag_type: Optional[str] = Field(default=None, pattern="^(feature|frontend|backend|ai|qa|devops)$")
    story_points: Optional[int] = Field(default=None, ge=1, le=13)
    assignee_student_id: Optional[str] = None
    unassign: bool = False
    due_on: Optional[datetime.date] = None


def _assign(db: Session, team: Team, task: SprintTask, student_id: Optional[str]) -> None:
    if not student_id:
        task.assignee_student_id, task.assignee_initials, task.assignee_name = None, "—", "Unassigned"
        return
    member = next((m for m in team_members(db, team) if m["student_id"] == student_id), None)
    if member is None:
        raise HTTPException(status_code=422, detail="Assign the task to a member of this team")
    if team.project_type and task.assignee_student_id != student_id:
        # New work changes the evidence on which an individual decision was based.
        from services.portfolio import invalidate, lock_student
        lock_student(db, db.get(Student, student_id))
        entry = db.scalar(select(StudentProject).filter_by(source_team_id=team.id, student_id=student_id))
        if entry and (entry.trainer_verified or entry.review_state == "pending"):
            invalidate(entry)
    task.assignee_student_id, task.assignee_initials, task.assignee_name = student_id, member["initials"], member["name"][:64]


def _task_for_member(db: Session, task_id: str, user: TokenPayload):
    task = db.execute(select(SprintTask).filter_by(id=task_id)).scalar_one_or_none()
    if not task or not task.team_id:
        raise HTTPException(status_code=404, detail="Task not found")
    team = team_for_user(db, task.team_id, user)
    if task.college_id != team.college_id:
        raise HTTPException(404, "Task not found")
    return task, team


@router.post("/teams/{team_id}/tasks", status_code=201)
def add_task(team_id: str, req: TaskIn, current_user: TokenPayload = Depends(require_role(["trainer"])), db: Session = Depends(get_db)):
    """Only an authorized trainer creates tasks in the active sprint."""
    team = team_for_user(db, team_id, current_user)
    lock_decision(db, team)
    sprint = active_sprint(db, team)
    if sprint is None:
        raise HTTPException(status_code=409, detail="This project has no active sprint; ask your trainer to start one")
    if len(req.title.strip()) < 3:
        raise HTTPException(status_code=422, detail="Enter a task title")
    task = SprintTask(id=f"task_{uuid.uuid4().hex[:12]}", college_id=team.college_id, project_id=team.project_id or team.id,
                      title=req.title.strip(), tag=TAG_TYPES[req.tag_type], tag_type=req.tag_type, column_name="todo",
                      due_on=req.due_on, priority=req.priority,
                      story_points=req.story_points, team_id=team.id, sprint_id=sprint.id, position=999, created_by_student_id=None)
    _assign(db, team, task, req.assignee_student_id)
    db.add(task)
    db.flush()
    move_task(db, task, "todo", 0)
    record_audit(db, current_user, "board.task_added", "sprint_task", task.id, {"team_id": team.id})
    db.commit()
    _publish(team.id, "task", task_id=task.id)
    return {"success": True, "task_id": task.id}


@router.patch("/tasks/{task_id}")
def edit_task(task_id: str, req: TaskEdit, current_user: TokenPayload = Depends(require_role(["trainer"])), db: Session = Depends(get_db)):
    """Only an authorized trainer may edit an open task."""
    task, team = _task_for_member(db, task_id, current_user)
    require_active_task(db, team, task)
    viewer, trainer = _viewer(db, current_user)
    permissions = task_permissions(task, viewer, trainer, True, bool(task.pr_number))
    if not permissions["can_edit"]:
        raise HTTPException(status_code=403, detail="This task cannot be edited by you")
    if req.story_points is not None and req.story_points != task.story_points and not permissions["can_estimate"]:
        raise HTTPException(status_code=403, detail="Only the trainer can estimate To Do tasks")
    if (req.unassign or (req.assignee_student_id and req.assignee_student_id != task.assignee_student_id)) and not permissions["can_assign"]:
        raise HTTPException(status_code=403, detail="Only the trainer can reassign tasks")
    if req.title is not None:
        if len(req.title.strip()) < 3:
            raise HTTPException(status_code=422, detail="Enter a task title")
        task.title = req.title.strip()
    if req.tag_type is not None:
        task.tag_type, task.tag = req.tag_type, TAG_TYPES[req.tag_type]
    if req.story_points is not None:
        task.story_points = req.story_points
    if req.priority:
        task.priority = req.priority
    if "due_on" in req.model_fields_set:
        task.due_on = req.due_on
    if task.pr_number and (req.unassign or req.assignee_student_id and req.assignee_student_id != task.assignee_student_id):
        raise HTTPException(409, "Keep the original author for reviewed code")
    if req.unassign:
        _assign(db, team, task, None)
    elif req.assignee_student_id:
        _assign(db, team, task, req.assignee_student_id)
    record_audit(db, current_user, "board.task_edited", "sprint_task", task.id, {"team_id": team.id})
    db.commit()
    _publish(team.id, "task", task_id=task.id)
    return {"success": True}


@router.delete("/tasks/{task_id}")
def delete_task(task_id: str, current_user: TokenPayload = Depends(require_role(["trainer"])), db: Session = Depends(get_db)):
    """Only the trainer deletes open tasks; preserve review and change-request history."""
    task, team = _task_for_member(db, task_id, current_user)
    require_active_task(db, team, task)
    viewer, trainer = _viewer(db, current_user)
    has_pr = bool(task.pr_number) or db.execute(select(PullRequest.id).where(PullRequest.task_id == task.id)).first() is not None
    if not can_delete_task(task, has_pr, viewer, trainer):
        raise HTTPException(status_code=403 if not has_pr else 409,
                            detail="This card has a pull request, so it stays" if has_pr else "Only open tasks can be deleted")
    if db.execute(select(ChangeRequest.id).where(ChangeRequest.task_id == task.id)).first():
        raise HTTPException(status_code=409, detail="This card came from a change request; close the request instead")
    record_audit(db, current_user, "board.task_deleted", "sprint_task", task.id, {"team_id": team.id, "title": task.title})
    db.delete(task)
    db.commit()
    _publish(team.id, "task", task_id=task_id)
    return {"success": True}


# ------------------------------------------------------------------ trainer: projects (teams) for my batches

class ProjectIn(ProjectFields):
    draft_id: str | None = None
    batch_id: str | None = None
    project_type: Literal["team", "individual"] | None = None
    sprints: list[SprintPlan] = Field(default_factory=list, max_length=8)
    name: str = Field(min_length=2, max_length=128)
    project_title: str = Field(min_length=3, max_length=255)
    client_name: str = Field(default="Trainer", min_length=2, max_length=128)
    description: Optional[str] = Field(default=None, max_length=4000)
    goals: Optional[str] = Field(default=None, max_length=4000)
    repo_full_name: Optional[str] = Field(default=None, max_length=255, pattern=r"^[\w.-]+/[\w.-]+$")
    total_sprints: int = Field(default=3, ge=1, le=8)
    sprint_goal: Optional[str] = Field(default=None, max_length=1000)
    member_ids: list[str] = Field(default_factory=list)
    lead_id: Optional[str] = None


class ProjectEdit(ProjectFields):
    name: Optional[str] = Field(default=None, min_length=2, max_length=128)
    project_title: Optional[str] = Field(default=None, min_length=3, max_length=255)
    client_name: Optional[str] = Field(default=None, min_length=2, max_length=128)
    description: Optional[str] = Field(default=None, max_length=4000)
    goals: Optional[str] = Field(default=None, max_length=4000)
    repo_full_name: Optional[str] = Field(default=None, max_length=255)
    sprint_goal: Optional[str] = Field(default=None, max_length=1000)
    member_ids: Optional[list[str]] = None
    lead_id: Optional[str] = None


class MembersIn(BaseModel):
    member_ids: list[str] = Field(default_factory=list)
    lead_id: Optional[str] = None


class NextSprintIn(BaseModel):
    goal: Optional[str] = Field(default=None, max_length=1000)


TRAINER = require_role(["trainer"])


def _my_students(db: Session, user: TokenPayload) -> dict:
    trainer = get_trainer_for_user(user, db)
    rows = db.execute(trainer_learners(trainer).add_columns(User.name)
                      .order_by(Student.batch_name, User.name)).all()
    return {st.id: (st, name) for st, name in rows}


def _set_members(db: Session, team: Team, user: TokenPayload, member_ids: list, lead_id: Optional[str], roles=None) -> None:
    if team.project_type == "individual" and len(member_ids) != 1:
        raise HTTPException(422, "An individual project requires one student")
    mine = _my_students(db, user)
    wanted = list(dict.fromkeys(str(i) for i in member_ids))
    if lead_id and lead_id not in wanted:
        raise HTTPException(status_code=422, detail="The team lead must be a team member")
    unknown = [i for i in wanted if i not in mine or (team.batch_id and mine[i][0].batch_id != team.batch_id)]
    if unknown:
        raise HTTPException(status_code=422, detail="Pick students from your own batches")
    # Serialize competing allocations before checking the existing one-team rule.
    db.execute(update(Student).where(Student.id.in_(wanted)).values(id=Student.id, updated_at=Student.updated_at))
    busy = db.execute(select(TeamMember.student_id, Team.name).join(Team, Team.id == TeamMember.team_id)
                      .where(TeamMember.student_id.in_(wanted or ["_"]), TeamMember.team_id != team.id)).all()
    if busy:
        names = ", ".join(f"{mine[sid][1]} ({tname})" for sid, tname in busy[:5])
        raise HTTPException(status_code=409, detail=f"Already in another project team: {names}")
    current = {m.student_id: m for m in db.execute(select(TeamMember).filter_by(team_id=team.id)).scalars()}
    for sid, m in current.items():
        if sid not in wanted:
            if db.scalar(select(StudentProject.id).filter_by(source_team_id=team.id, student_id=sid)):
                raise HTTPException(409, "Cannot remove a member with portfolio evidence")
            for task in db.execute(select(SprintTask).where(SprintTask.team_id == team.id,
                    SprintTask.assignee_student_id == sid)).scalars():
                if task.work_submissions or task.pr_number or task.column_name in ("done", "code_review"):
                    raise HTTPException(409, "Cannot remove a member with submitted work")
                _assign(db, team, task, None)
            db.delete(m)
    for sid in wanted:
        role = (roles or {}).get(sid, "developer").strip()
        if not role or len(role) > 32 or role.lower() == "lead":
            raise HTTPException(422, "Enter a role up to 32 characters and choose the lead separately")
        if sid == lead_id:
            role = "lead"
        if sid in current:
            current[sid].role = role
        else:
            db.add(TeamMember(id=f"tm_{uuid.uuid4().hex[:12]}", college_id=team.college_id, team_id=team.id, student_id=sid, role=role))


def _my_team(db: Session, team_id: str, user: TokenPayload) -> Team:
    team = team_for_user(db, team_id, user)        # 404 unless a member is in one of my batches (or I made it)
    return team


def _groups(db, trainer):
    return group_names(db, Batch.id.in_(assigned_batches(trainer).with_only_columns(Batch.id)))


def _draft(db, trainer, key):
    draft = db.scalar(select(ProjectDraft).filter_by(id=key, trainer_id=trainer.id, college_id=trainer.college_id))
    if not draft:
        raise HTTPException(404, "Draft not found")
    lock_decision(db, draft)
    return draft


@router.post("/trainer/projects/drafts")
def save_draft(req: ProjectIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(current_user, db)
    validate_plan(req, _my_students(db, current_user), _groups(db, trainer))
    draft = _draft(db, trainer, req.draft_id) if req.draft_id else ProjectDraft(
        id=f"draft_{uuid.uuid4().hex}", trainer_id=trainer.id, college_id=trainer.college_id)
    draft.plan = req.model_dump(mode="json", exclude={"draft_id"})
    db.add(draft)
    db.commit()
    return {"id": draft.id}


@router.delete("/trainer/projects/drafts/{key}")
def discard_draft(key: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    db.delete(_draft(db, get_trainer_for_user(current_user, db), key))
    db.commit()
    return {"success": True}


@router.get("/trainer/projects/{team_id}")
def details(team_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    team = _my_team(db, team_id, current_user)
    return _project_row(db, team)


@router.get("/trainer/projects/{team_id}/submissions")
def submissions(team_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    from services import portfolio
    team = _my_team(db, team_id, current_user)
    entries = student_entries(db, team, team_members(db, team))
    images = portfolio.images_for(db, [p.id for p in entries.values()])
    return {sid: portfolio.project_data(db, db.get(Student, sid), p, team, images.get(p.id, []))
            for sid, p in entries.items() if any(h["action"] in ("submitted", "approved") for h in portfolio.history(p))
            and (p.trainer_verified or p.review_state in ("pending", "changes"))}


@router.post("/trainer/projects/{team_id}/approve")
def approve_project(team_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    team = _my_team(db, team_id, current_user)
    lock_decision(db, team)
    if not _project_row(db, team)["can_approve"]:
        raise HTTPException(409, "Finish the final sprint tasks and approve every individual submission first")
    sprint = active_sprint(db, team)
    if sprint:
        sprint.status = "closed"
        sprint.velocity = sum(t.story_points for t in db.scalars(select(SprintTask).filter_by(sprint_id=sprint.id)))
    team.approved_at = datetime.datetime.utcnow()
    record_audit(db, current_user, "project.approved", "team", team.id)
    db.commit()
    _publish(team.id, "project")
    return _project_row(db, team)


@router.get("/trainer/projects")
def trainer_projects(current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    """Project teams that include a student from my batches, and the students I can put in a team."""
    trainer = get_trainer_for_user(current_user, db)
    mine = _my_students(db, current_user)
    team_ids = set(db.execute(select(TeamMember.team_id).where(TeamMember.student_id.in_(list(mine) or ["_"]))).scalars())
    team_ids |= set(db.execute(select(Team.id).where(Team.trainer_id == trainer.id)).scalars())
    teams = db.execute(select(Team).where(Team.id.in_(list(team_ids) or ["_"]), Team.college_id == current_user.college_id)
                       .order_by(Team.name)).scalars().all()
    taken = dict(db.execute(select(TeamMember.student_id, TeamMember.team_id).where(TeamMember.student_id.in_(list(mine) or ["_"]))).all())
    names = _groups(db, trainer)
    drafts = db.scalars(select(ProjectDraft).filter_by(trainer_id=trainer.id, college_id=trainer.college_id)
                        .order_by(ProjectDraft.updated_at.desc()))
    visible = []
    for team in teams:
        try:
            team_for_user(db, team.id, current_user)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
        else:
            visible.append(_project_row(db, team, names))
    return {"projects": visible, "groups": names,
            "drafts": [{"id": d.id, "plan": d.plan} for d in drafts
                       if not d.plan.get("batch_id") or d.plan["batch_id"] in names],
            "students": [{"student_id": sid, "name": name, "batch_id": st.batch_id, "batch": names.get(st.batch_id, st.batch_name), "team_id": taken.get(sid)} for sid, (st, name) in mine.items()]}


@router.post("/trainer/projects", status_code=201)
def create_project(req: ProjectIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(current_user, db)
    draft = _draft(db, trainer, req.draft_id) if req.draft_id else None
    validate_plan(req, _my_students(db, current_user), _groups(db, trainer))
    team = Team(id=f"team_{uuid.uuid4().hex[:12]}", college_id=trainer.college_id, name=req.name,
                project_title=req.project_title, client_name=req.client_name, trainer_id=trainer.id,
                description=req.description, goals=req.goals, repo_full_name=req.repo_full_name,
                domain=req.domain, project_type=req.project_type or ("team" if req.batch_id else None),
                batch_id=req.batch_id, starts_on=req.starts_on, deadline=req.deadline, tech_stack=req.tech_stack)
    db.add(team)
    db.flush()
    _set_members(db, team, current_user, req.member_ids, req.lead_id, req.roles)
    db.flush()
    for number, plan in enumerate(req.sprints or [None], 1):
        sprint = Sprint(id=f"sprint_{uuid.uuid4().hex[:12]}", college_id=team.college_id, team_id=team.id,
                        number=number, total_sprints=len(req.sprints) or req.total_sprints, ends_week=6 + number * 2,
                        status="active" if number == 1 else "planned",
                        **(plan.model_dump(exclude={"tasks"}) if plan else {"goal": req.sprint_goal}))
        db.add(sprint)
        for position, item in enumerate(plan.tasks if plan else []):
            task = SprintTask(id=f"task_{uuid.uuid4().hex[:12]}", college_id=team.college_id, project_id=team.id,
                              team_id=team.id, sprint_id=sprint.id, position=position, tag=TAG_TYPES[item.tag_type],
                              **item.model_dump())
            _assign(db, team, task, item.assignee_student_id)
            db.add(task)
    if draft:
        db.delete(draft)
    db.flush()
    for uid in db.execute(select(Student.user_id).where(Student.id.in_(req.member_ids))).scalars():
        if uid:
            notify_user(db, uid, f"New project: {team.project_title}", f"You are in team {team.name}. Open the Sprint Board.",
                        title_ta=f"புதிய புராஜெக்ட்: {team.project_title}", body_ta=f"நீங்கள் {team.name} அணியில் உள்ளீர்கள். ஸ்பிரிண்ட் போர்டைத் திறக்கவும்.",
                        kind="info", link="/student/projects/board")
    record_audit(db, current_user, "project.created", "team", team.id, {"members": len(req.member_ids)})
    db.commit()
    return _project_row(db, team)


@router.put("/trainer/projects/{team_id}")
def edit_project(team_id: str, req: ProjectEdit, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    team = _my_team(db, team_id, current_user)
    lock_decision(db, team)
    if not active_sprint(db, team):
        raise HTTPException(status_code=409, detail="This project is closed")
    if req.member_ids is not None:
        if not req.member_ids:
            raise HTTPException(status_code=422, detail="A team needs at least one student")
        _set_members(db, team, current_user, req.member_ids, req.lead_id, req.roles)
    for field in ("domain", "tech_stack", "starts_on", "deadline"):
        if field in req.model_fields_set:
            setattr(team, field, getattr(req, field))
    if team.starts_on and team.deadline and team.starts_on > team.deadline:
        raise HTTPException(422, "Check the project dates")
    for sprint in db.scalars(select(Sprint).filter_by(team_id=team.id)):
        if ((sprint.starts_on and team.starts_on and sprint.starts_on < team.starts_on)
                or (sprint.ends_on and team.deadline and sprint.ends_on > team.deadline)):
            raise HTTPException(422, "Keep the scheduled sprints within the project dates")
    for k in ("name", "project_title", "client_name"):
        v = getattr(req, k)
        if v is not None:
            setattr(team, k, v.strip())
    for k, col in (("description", "description"), ("goals", "goals"), ("repo_full_name", "repo_full_name")):
        v = getattr(req, k)
        if v is not None:
            setattr(team, col, v.strip() or None)
    if req.sprint_goal is not None:
        sprint = active_sprint(db, team)
        if sprint:
            sprint.goal = req.sprint_goal.strip() or None
    record_audit(db, current_user, "project.edited", "team", team.id, {"members": len(req.member_ids) if req.member_ids is not None else None})
    db.commit()
    _publish(team.id, "project")
    return _project_row(db, team)


@router.put("/trainer/projects/{team_id}/members")
def set_project_members(team_id: str, req: MembersIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    team = _my_team(db, team_id, current_user)
    lock_decision(db, team)
    if not active_sprint(db, team):
        raise HTTPException(status_code=409, detail="This project is closed")
    if not req.member_ids:
        raise HTTPException(status_code=422, detail="A team needs at least one student")
    _set_members(db, team, current_user, req.member_ids, req.lead_id)
    record_audit(db, current_user, "project.members", "team", team.id, {"members": len(req.member_ids)})
    db.commit()
    _publish(team.id, "project")
    return _project_row(db, team)


@router.post("/trainer/projects/{team_id}/next-sprint")
def next_sprint(team_id: str, req: NextSprintIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    """Close the active sprint (its velocity = points done) and start the next; unfinished cards move along."""
    team = _my_team(db, team_id, current_user)
    lock_decision(db, team)
    cur = active_sprint(db, team)
    if cur is None:
        raise HTTPException(status_code=409, detail="This project has no active sprint")
    tasks = db.execute(select(SprintTask).where(SprintTask.sprint_id == cur.id)).scalars().all()
    if cur.number >= cur.total_sprints:
        if team.project_type:
            raise HTTPException(409, "Use final approval after reviewing individual submissions")
        if not tasks or any(t.column_name != "done" for t in tasks):
            raise HTTPException(status_code=409, detail="Complete every task before closing the final sprint")
        team.project_type = "team"
        cur.status, cur.velocity = "closed", sum(t.story_points for t in tasks)
        record_audit(db, current_user, "sprint.closed", "team", team.id, {"sprint": cur.number})
        db.commit()
        _publish(team.id, "project")
        return _project_row(db, team)
    cur.status, cur.velocity = "closed", sum(t.story_points for t in tasks if t.column_name == "done")
    nxt = db.scalar(select(Sprint).filter_by(team_id=team.id, number=cur.number + 1, status="planned"))
    if not nxt:
        nxt = Sprint(id=f"sprint_{uuid.uuid4().hex[:12]}", college_id=team.college_id, team_id=team.id,
                     number=cur.number + 1, total_sprints=cur.total_sprints, ends_week=cur.ends_week + 2)
        db.add(nxt)
    nxt.status = "active"
    if req.goal and req.goal.strip():
        nxt.goal = req.goal.strip()
    db.flush()
    for t in tasks:
        if t.column_name != "done":
            t.sprint_id = nxt.id
            for cr in db.execute(select(ChangeRequest).filter_by(task_id=t.id)).scalars():
                cr.sprint_id = nxt.id
    record_audit(db, current_user, "project.next_sprint", "team", team.id, {"closed": cur.number, "velocity": cur.velocity})
    db.commit()
    _publish(team.id, "project")
    return _project_row(db, team)


@router.delete("/trainer/projects/{team_id}")
def delete_project(team_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    """Delete a project with no work on record yet (no pull requests, no stand-ups). Otherwise it is kept."""
    team = _my_team(db, team_id, current_user)
    lock_decision(db, team)
    if _project_row(db, team)["has_history"]:
        raise HTTPException(status_code=409, detail="This project has completed tasks, pull requests or stand-ups on record, so it is kept")
    for model, col in ((ChangeRequest, ChangeRequest.team_id), (SprintTask, SprintTask.team_id), (BuildRun, BuildRun.team_id)):
        for row in db.execute(select(model).where(col == team.id)).scalars():
            db.delete(row)
    db.flush()
    for row in db.execute(select(Sprint).where(Sprint.team_id == team.id)).scalars():
        db.delete(row)
    for row in db.execute(select(TeamMember).where(TeamMember.team_id == team.id)).scalars():
        db.delete(row)
    db.flush()
    record_audit(db, current_user, "project.deleted", "team", team.id, {"title": team.project_title})
    db.delete(team)
    db.commit()
    return {"success": True}


@router.patch("/tasks/{task_id}/move")
def move(task_id: str, req: MoveRequest, current_user: TokenPayload = Depends(require_role(BOARD_ROLES)), db: Session = Depends(get_db)):
    task, team = _task_for_member(db, task_id, current_user)
    db.execute(update(Sprint).where(Sprint.id == task.sprint_id).values(id=Sprint.id))
    db.refresh(task)
    require_active_task(db, team, task)
    if req.column not in ("todo", "in_progress", "code_review", "done"):
        raise HTTPException(status_code=422, detail="Unknown column")
    viewer, trainer = _viewer(db, current_user)
    if not trainer and task.assignee_student_id != viewer:
        raise HTTPException(status_code=403, detail="You can update only tasks assigned to you")
    has_pr = bool(task.pr_number) or db.execute(select(PullRequest.id).filter_by(task_id=task.id)).first() is not None
    allowed = task_permissions(task, viewer, trainer, True, has_pr,
                               requires_evidence=bool(team.project_type))["allowed_columns"]
    if has_pr and req.column != task.column_name and "code_review" in (req.column, task.column_name):
        raise HTTPException(409, "Use the linked code review for this transition")
    if req.column not in allowed:
        raise HTTPException(status_code=409, detail="Invalid transition; submit work for trainer review before completion")
    if req.column == task.column_name:
        if task.column_name in ("done", "code_review") or len(allowed) <= 1:
            raise HTTPException(status_code=409, detail="This task is locked")
    before = task.column_name
    history = list(task.work_submissions or ())
    now = datetime.datetime.now(datetime.timezone.utc).isoformat()
    if not trainer and req.column == "code_review":
        note = (req.submission or "").strip()
        if (task.due_on or team.project_type or history) and len(note) < 3 and not has_pr:
            raise HTTPException(422, "Enter a submission note or link before requesting review")
        if len(note) >= 3:
            task.work_submissions = [*history, {"student_id": viewer, "submitted_at": now, "note": note}]
    elif trainer and before == "code_review" and req.column in ("in_progress", "done") and history:
        if history[-1].get("reviewed_at"):
            raise HTTPException(409, "Wait for a new submission before reviewing again")
        feedback = (req.feedback or "").strip()
        if len(feedback) < 3:
            raise HTTPException(422, "Add feedback before recording a review decision")
        latest = {**history[-1], "feedback": feedback, "reviewed_at": now, "decision": req.column}
        task.work_submissions = [*history[:-1], latest]
        student = db.get(Student, latest["student_id"])
        if student:
            notify_user(db, student.user_id, "Project task reviewed", kind="learning",
                        link=f"/student/projects/{team.id}/board")
    move_task(db, task, req.column, req.position)
    record_audit(db, current_user, "board.move", "sprint_task", task.id, {"from": before, "to": req.column})
    db.commit()
    _publish(task.team_id, "move", task_id=task.id, column=req.column)
    return {"success": True, "task_id": task.id, "column": task.column_name, "position": task.position}


@router.post("/sprints/{sprint_id}/standups")
def submit_standup(sprint_id: str, req: StandupRequest, current_user: TokenPayload = Depends(require_role(["student"])), db: Session = Depends(get_db)):
    sprint = db.execute(select(Sprint).filter_by(id=sprint_id)).scalar_one_or_none()
    if not sprint:
        raise HTTPException(status_code=404, detail="Sprint not found")
    team = team_for_user(db, sprint.team_id, current_user)
    if sprint.status != "active":
        raise HTTPException(status_code=409, detail="This sprint is closed")
    st = get_student_for_user(current_user, db)
    today = datetime.date.today()
    row = db.execute(select(Standup).filter_by(sprint_id=sprint.id, student_id=st.id, standup_date=today)).scalar_one_or_none()
    if row:
        row.yesterday, row.today, row.blockers = req.yesterday.strip(), req.today.strip(), (req.blockers or "").strip() or None
    else:
        row = Standup(id=f"su_{uuid.uuid4().hex[:16]}", college_id=team.college_id, sprint_id=sprint.id, student_id=st.id,
                      standup_date=today, yesterday=req.yesterday.strip(), today=req.today.strip(), blockers=(req.blockers or "").strip() or None)
        db.add(row)
    db.commit()
    _publish(team.id, "standup")
    return {"success": True, "standup_id": row.id, "date": today.isoformat()}


@router.get("/sprints/{sprint_id}/standups")
def list_standups(sprint_id: str, current_user: TokenPayload = Depends(require_role(BOARD_ROLES)), db: Session = Depends(get_db)):
    sprint = db.execute(select(Sprint).filter_by(id=sprint_id)).scalar_one_or_none()
    if not sprint:
        raise HTTPException(status_code=404, detail="Sprint not found")
    team_for_user(db, sprint.team_id, current_user)
    from models.schema import Student, User
    rows = db.execute(
        select(Standup, User.name).join(Student, Student.id == Standup.student_id).join(User, User.id == Student.user_id)
        .where(Standup.sprint_id == sprint.id).order_by(Standup.standup_date.desc(), User.name)
    ).all()
    return {"standups": [{"id": s.id, "name": n, "date": s.standup_date.isoformat(), "yesterday": s.yesterday, "today": s.today, "blockers": s.blockers} for s, n in rows[:30]]}


@router.post("/teams/{team_id}/change-requests")
def raise_change_request(team_id: str, req: ChangeRequestCreate, current_user: TokenPayload = Depends(require_role(["trainer"])), db: Session = Depends(get_db)):
    """The trainer plays the client: a change request adds a card to To Do."""
    team = team_for_user(db, team_id, current_user)
    lock_decision(db, team)
    sprint = active_sprint(db, team)
    if not sprint:
        raise HTTPException(status_code=409, detail="This project has no active sprint")
    n = len(db.execute(select(ChangeRequest.id).filter_by(team_id=team.id)).scalars().all()) + 1
    code = f"CR-{n:02d}"
    task = SprintTask(id=f"task_{uuid.uuid4().hex[:10]}", college_id=team.college_id, project_id=team.project_id or team.id,
                      title=f"{req.title} ({code})", tag=req.tag, tag_type="feature", column_name="todo", assignee_initials="—",
                      assignee_name="Unassigned", story_points=req.story_points, team_id=team.id, sprint_id=sprint.id if sprint else None, position=999)
    db.add(task)
    db.flush()
    move_task(db, task, "todo", 0)
    cr = ChangeRequest(id=f"cr_{uuid.uuid4().hex[:12]}", college_id=team.college_id, team_id=team.id, sprint_id=sprint.id if sprint else None,
                       code=code, title=req.title, description=req.description, status="open", task_id=task.id, raised_by=current_user.sub)
    db.add(cr)
    record_audit(db, current_user, "board.change_request", "change_request", cr.id, {"team_id": team.id})
    member_users = db.execute(
        select(TeamMember.student_id).filter_by(team_id=team.id)
    ).scalars().all()
    from models.schema import Student
    for uid in db.execute(select(Student.user_id).where(Student.id.in_(member_users or ["_"]))).scalars().all():
        notify_user(db, uid, f"Change request {code}: {req.title}", req.description, kind="info", link="/student/projects/board")
    db.commit()
    _publish(team.id, "change_request")
    return {"success": True, "code": code, "task_id": task.id}


@router.post("/webhooks/github")
async def github_webhook(request: Request,
                         x_hub_signature_256: Optional[str] = Header(default=None, alias="X-Hub-Signature-256"),
                         x_github_event: Optional[str] = Header(default=None, alias="X-GitHub-Event")):
    """GitHub App webhook: pull_request opened -> Code Review; merged -> Done;
    workflow_run completed -> build status."""
    body = await request.body()
    if not verify_github(body, x_hub_signature_256):
        raise HTTPException(status_code=401, detail="Invalid signature")
    payload = json.loads(body or b"{}")
    repo = (payload.get("repository") or {}).get("full_name")
    db = SessionLocal()
    changed_team = None
    result = {"success": True, "event": x_github_event}
    try:
        if not repo or not isinstance(repo, str):
            return {"success": True, "ignored": "missing repository"}
        teams = db.execute(select(Team).filter_by(repo_full_name=repo)).scalars().all()
        if len(teams) != 1:
            return {"success": True, "ignored": "unknown or ambiguous repository"}
        team = teams[0]
        changed_team = team.id
        if x_github_event == "pull_request":
            pr = payload.get("pull_request") or {}
            number = f"#{pr.get('number')}"
            task = db.execute(select(SprintTask).filter_by(team_id=team.id, pr_number=number)).scalar_one_or_none()
            if not task:
                return {"success": True, "ignored": "no task for this pull request"}
            sprint = active_sprint(db, team)
            if not sprint or task.sprint_id != sprint.id:
                return {"success": True, "ignored": "closed sprint task"}
            from services import code_reviews as reviews
            row = db.scalar(select(PullRequest).filter_by(task_id=task.id, pr_number=number, college_id=team.college_id))
            if not row or reviews.origin(row) == "irep":
                return {"success": True, "ignored": "no linked review"}
            lock_decision(db, row)
            action = payload.get("action")
            sha = (pr.get("head") or {}).get("sha")
            if action in ("opened", "reopened", "ready_for_review", "synchronize") and task.column_name != "done":
                if sha and sha != row.head_sha:
                    before = payload.get("before")
                    if row.head_sha and (action != "synchronize" or before != row.head_sha):
                        return {"success": True, "ignored": "stale update"}
                    if action == "synchronize" or row.head_sha or row.status != "pending":
                        reviews.start_revision(row, sha=sha)
                        reviews.notify_trainers(db, row)
                    else:
                        row.head_sha = sha
                    if reviews.origin(row) != "demo":
                        row.origin = "github"
                    row.source_branch = ((pr.get("head") or {}).get("ref") or row.source_branch)[:64]
                    row.target_branch = ((pr.get("base") or {}).get("ref") or row.target_branch)[:64]
                    record_audit(db, None, "github.pr_updated", "pull_request", row.id,
                                 {"repo": repo, "head": sha, "revision": row.revision}, college_id=team.college_id)
                if row.status == "pending":
                    move_task(db, task, "code_review", None)
            elif action == "closed" and pr.get("merged") is True:
                if row.head_sha != sha and (row.head_sha or reviews.origin(row) != "demo"):
                    return {"success": True, "ignored": "unreviewed head"}
                if not has_verified_merge(db, team, row):
                    record_audit(db, None, "github.pr_merged", "pull_request", row.id,
                                 {"repo": repo, "number": number, "revision": row.revision, "head": row.head_sha},
                                 college_id=team.college_id)
                    reviews.log(row, "merged", "GitHub", head_sha=sha)
                if row.status == "approved" and task.column_name != "done":
                    move_task(db, task, "done", None)
            result.update({"task_id": task.id, "column": task.column_name})
        elif x_github_event == "check_run" and payload.get("action") == "completed":
            check = payload.get("check_run") or {}
            sha = check.get("head_sha")
            numbers = [f"#{p.get('number')}" for p in check.get("pull_requests") or []]
            if not sha or not numbers or not check.get("name") or not check.get("conclusion"):
                return {"success": True, "ignored": "missing check identity"}
            for row in db.scalars(select(PullRequest).join(SprintTask, SprintTask.id == PullRequest.task_id).where(
                    SprintTask.team_id == team.id, PullRequest.college_id == team.college_id,
                    PullRequest.pr_number.in_(numbers), PullRequest.head_sha == sha)):
                lock_decision(db, row)
                if row.head_sha != sha:
                    continue
                results = dict(row.check_results or {})
                runs = {**results.get("runs", {}), check["name"]: check["conclusion"]}
                results["runs"] = runs
                results["all_passed"] = (False if any(v in ("failure", "timed_out", "action_required")
                                                      for v in runs.values()) else
                                         True if all(v == "success" for v in runs.values()) else None)
                row.check_results = results
        elif x_github_event == "workflow_run" and (payload.get("action") == "completed"):
            run = payload.get("workflow_run") or {}
            status = "passing" if run.get("conclusion") == "success" else "failing"
            db.add(BuildRun(id=f"br_{uuid.uuid4().hex[:14]}", college_id=team.college_id, team_id=team.id,
                            run_number=int(run.get("run_number") or 0), workflow=run.get("name") or "CI", status=status,
                            environment="staging" if status == "passing" else None, url=run.get("html_url"),
                            finished_at=datetime.datetime.now()))
            result.update({"build": status})
        else:
            return {"success": True, "ignored": x_github_event}
        db.commit()
    finally:
        db.close()
    if changed_team:
        await hub.publish(f"board:{changed_team}", {"type": "github", "team_id": changed_team})
    return result


@router.websocket("/ws/board/{team_id}")
async def board_socket(websocket: WebSocket, team_id: str, token: Optional[str] = None):
    payload = websocket_user(token)          # local or Keycloak token, and still active
    if not payload:
        await websocket.close(code=4401)
        return
    db = SessionLocal()
    try:
        team_for_user(db, team_id, payload)
    except HTTPException:
        await websocket.close(code=4404)
        return
    finally:
        db.close()
    channel = f"board:{team_id}"
    await hub.subscribe(channel, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        await hub.unsubscribe(channel, websocket)
