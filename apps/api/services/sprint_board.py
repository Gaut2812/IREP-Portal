"""Screen 30 sprint board: membership, ordered columns, metrics, GitHub events."""
import datetime
import hashlib
import hmac
from typing import List, Optional

from fastapi import HTTPException
from sqlalchemy import select, func
from sqlalchemy.orm import Session

from core.config import settings
from core.security import TokenPayload, normalize_role
from core.tenant import get_student_for_user, get_trainer_for_user
from models.schema import (
    Team, TeamMember, Sprint, SprintTask, ChangeRequest, Standup, BuildRun, PullRequest, Student, User, AuditLog, Trainer,
)

COLUMNS = ["todo", "in_progress", "code_review", "done"]
COLUMN_LABEL = {"todo": "To Do", "in_progress": "In Progress", "code_review": "Code Review", "done": "Done"}


def team_for_user(db: Session, team_id: str, user: TokenPayload) -> Team:
    """Team membership plus current trainer assignment controls program projects."""
    from services.training_scope import trainer_learners

    team = db.get(Team, team_id)
    if not team:
        raise HTTPException(404, "Team not found")
    role = normalize_role(user.role)
    members = set(db.scalars(select(TeamMember.student_id).filter_by(team_id=team.id, college_id=team.college_id)))
    if role == "student":
        st = get_student_for_user(user, db)
        if st.id not in members or (team.batch_id and team.batch_id != st.batch_id):
            raise HTTPException(404, "Team not found")
        if team.trainer_id:
            owner = db.get(Trainer, team.trainer_id)
            if not owner or owner.college_id != team.college_id or not db.scalar(
                    trainer_learners(owner).with_only_columns(Student.id).where(Student.id == st.id)):
                raise HTTPException(404, "Team not found")
        elif team.college_id != st.college_id:
            raise HTTPException(404, "Team not found")
    elif role == "trainer":
        tr = get_trainer_for_user(user, db)
        if team.college_id != tr.college_id or team.trainer_id and team.trainer_id != tr.id:
            raise HTTPException(404, "Team not found")
        allowed = set(db.scalars(trainer_learners(tr).with_only_columns(Student.id).where(Student.id.in_(members))))
        if team.batch_id and db.scalar(select(Student.id).where(Student.id.in_(members), Student.batch_id != team.batch_id)):
            raise HTTPException(404, "Team not found")
        if (not members and not team.trainer_id) or members != allowed:
            raise HTTPException(404, "Team not found")
    else:
        raise HTTPException(403, "Not allowed")
    return team


def active_sprint(db: Session, team: Team) -> Optional[Sprint]:
    return db.execute(select(Sprint).filter_by(team_id=team.id, status="active").order_by(Sprint.number.desc())).scalars().first()


def visible_sprint(db: Session, team: Team) -> Optional[Sprint]:
    return active_sprint(db, team) or db.execute(
        select(Sprint).where(Sprint.team_id == team.id).order_by(Sprint.number.desc())
    ).scalars().first()


def has_verified_merge(db: Session, team: Team, pr: PullRequest) -> bool:
    """A signed GitHub merge event is recorded in the existing audit trail."""
    if not team.repo_full_name:
        return False
    events = db.execute(select(AuditLog).filter_by(
        college_id=team.college_id, action="github.pr_merged",
        entity_type="pull_request", entity_id=pr.id)).scalars()
    return any((event.detail or {}).get("repo") == team.repo_full_name
               and (event.detail or {}).get("number") == pr.pr_number
               and (event.detail or {}).get("revision", 1) == pr.revision
               and (event.detail or {}).get("head") == pr.head_sha for event in events)


def require_active_task(db: Session, team: Team, task: SprintTask) -> None:
    sprint = active_sprint(db, team)
    if not sprint or task.sprint_id != sprint.id:
        raise HTTPException(status_code=409, detail="Only active sprint tasks can be changed")


def is_team_lead(db: Session, team: Team, student_id: Optional[str]) -> bool:
    return bool(student_id and db.execute(select(TeamMember.id).filter_by(
        team_id=team.id, student_id=student_id, role="lead")).first())


def task_permissions(task: SprintTask, student_id: Optional[str], trainer: bool, active: bool, has_pr: bool,
                     requires_evidence: bool = False):
    # Team lead is a team designation, not a grant of trainer privileges.
    owner = bool(student_id and student_id == task.assignee_student_id)
    manage = trainer
    editable = active and task.column_name in ("todo", "in_progress") and trainer
    # A submitted task is locked until the trainer requests changes or approves it.
    allowed = [task.column_name]
    if active:
        if task.column_name == "todo" and (manage or owner):
            allowed.append("in_progress")
        elif task.column_name == "in_progress" and (manage or owner):
            if trainer:
                allowed.append("todo")
            if not has_pr and (not trainer or not (requires_evidence or task.work_submissions)):
                allowed.append("code_review")
        elif task.column_name == "code_review" and trainer and not has_pr:
            allowed.extend(["in_progress", "done"])
    return {"can_edit": bool(editable), "can_assign": bool(editable and manage and not has_pr),
            "can_estimate": bool(editable and manage and task.column_name == "todo"),
            "allowed_columns": allowed}


def team_members(db: Session, team: Team) -> list:
    """Members with names and initials, leads first (the board's assignee list)."""
    rows = db.execute(select(TeamMember, Student, User.name).join(Student, Student.id == TeamMember.student_id)
                      .join(User, User.id == Student.user_id).where(TeamMember.team_id == team.id)).all()
    out = [{"student_id": st.id, "name": name, "initials": initials(name), "role": tm.role, "batch": st.batch_name, "batch_id": st.batch_id}
           for tm, st, name in rows]
    return sorted(out, key=lambda m: (m["role"] != "lead", m["name"]))


def initials(name: str) -> str:
    parts = [p for p in (name or "").replace(".", " ").split() if p]
    return ("".join(p[0] for p in parts[:2]) or "?").upper()


def can_delete_task(task: SprintTask, has_pr: bool, viewer_student_id: Optional[str], is_trainer: bool) -> bool:
    """Only trainers may delete open tasks without review history."""
    return bool(is_trainer and not has_pr and not task.work_submissions and task.column_name in ("todo", "in_progress"))


def build_board(db: Session, team: Team, now: Optional[datetime.datetime] = None,
                viewer_student_id: Optional[str] = None, is_trainer: bool = False) -> dict:
    now = now or datetime.datetime.now()
    sprint = visible_sprint(db, team)
    active = bool(sprint and sprint.status == "active")
    tasks = db.execute(
        select(SprintTask).where(SprintTask.team_id == team.id, SprintTask.sprint_id == (sprint.id if sprint else None))
        .order_by(SprintTask.position, SprintTask.id)
    ).scalars().all()
    prs = {p.task_id: p for p in db.execute(select(PullRequest).where(PullRequest.task_id.in_([t.id for t in tasks] or ["_"]))).scalars().all()}
    change_tasks = set(db.execute(select(ChangeRequest.task_id).filter_by(team_id=team.id)).scalars())
    columns = {c: [] for c in COLUMNS}
    for t in tasks:
        pr = prs.get(t.id)
        permissions = task_permissions(t, viewer_student_id, is_trainer, active, bool(pr or t.pr_number),
                                       requires_evidence=bool(team.project_type))
        columns[t.column_name if t.column_name in columns else "todo"].append({
            "id": t.id, "title": t.title, "priority": t.priority, "tag": t.tag, "tag_type": t.tag_type,
            "assignee_initials": t.assignee_initials, "assignee_name": t.assignee_name, "story_points": t.story_points,
            "pr_number": t.pr_number, "pr_status": pr.status if pr else None, "pr_id": pr.id if pr and (is_trainer or viewer_student_id == pr.author_id) else None,
            "pr_revision": pr.revision if pr else None, "position": t.position,
            "assignee_student_id": t.assignee_student_id, "created_by_student_id": t.created_by_student_id,
            "due_on": t.due_on.isoformat() if t.due_on else None,
            "work_submissions": [entry for entry in (t.work_submissions or ())
                                 if is_trainer or entry["student_id"] == viewer_student_id],
            "can_delete": bool(active and t.id not in change_tasks and can_delete_task(t, bool(pr or t.pr_number), viewer_student_id, is_trainer)),
            **permissions,
        })
    total = sum(t.story_points for t in tasks)
    done = sum(t.story_points for t in tasks if t.column_name == "done")
    previous = db.execute(select(Sprint).where(Sprint.team_id == team.id, Sprint.status == "closed").order_by(Sprint.number.desc())).scalars().first()
    cr = db.execute(select(ChangeRequest).where(ChangeRequest.team_id == team.id, ChangeRequest.status != "done").order_by(ChangeRequest.created_at.desc())).scalars().first()
    build = db.execute(select(BuildRun).filter_by(team_id=team.id).order_by(BuildRun.finished_at.desc())).scalars().first()
    standups_today = db.execute(select(func.count(Standup.id)).where(Standup.sprint_id == (sprint.id if sprint else "_"), Standup.standup_date == now.date())).scalar_one()
    member_count = db.execute(select(func.count(TeamMember.id)).filter_by(team_id=team.id)).scalar_one()

    def ago(when: Optional[datetime.datetime]) -> Optional[str]:
        if not when:
            return None
        mins = int((now - when).total_seconds() // 60)
        if mins < 60:
            return f"{max(1, mins)} min ago"
        hrs = mins // 60
        return f"{hrs} hr{'s' if hrs != 1 else ''} ago" if hrs < 48 else f"{hrs // 24} days ago"

    return {
        "team": {"id": team.id, "name": team.name, "project_title": team.project_title, "client": team.client_name, "repo": team.repo_full_name,
                 "members": member_count, "requires_evidence": bool(team.project_type), "description": team.description,
                 "goals": [g.strip(" -•\t") for g in (team.goals or "").splitlines() if g.strip(" -•\t")]},
        "member_list": team_members(db, team),
        "can_manage": is_trainer,
        "can_plan": is_trainer,
        "viewer_student_id": viewer_student_id,
        "standup_submitted": bool(viewer_student_id and active and db.execute(select(Standup.id).filter_by(sprint_id=sprint.id, student_id=viewer_student_id, standup_date=now.date())).first()),
        "sprint": {"id": sprint.id, "name": sprint.name, "ends_on": sprint.ends_on, "number": sprint.number, "total": sprint.total_sprints, "ends_week": sprint.ends_week, "goal": sprint.goal, "status": sprint.status} if sprint else None,
        "change_request": {"id": cr.id, "code": cr.code, "title": cr.title, "description": cr.description, "status": cr.status, "task_id": cr.task_id} if cr else None,
        "columns": [{"key": c, "label": COLUMN_LABEL[c], "tasks": columns[c]} for c in COLUMNS],
        "metrics": {
            "progress_pct": int(round(100 * done / total)) if total else 0,
            "points_done": done, "points_total": total,
            "velocity_last": previous.velocity if previous else None,
            "tasks_done": len(columns["done"]), "tasks_total": len(tasks),
        },
        "build": {"status": build.status, "run_number": build.run_number, "workflow": build.workflow, "environment": build.environment,
                  "url": build.url, "finished_ago": ago(build.finished_at)} if build else None,
        "standups_today": standups_today,
    }


def move_task(db: Session, task: SprintTask, column: str, position: Optional[int]) -> None:
    """Move a card and renumber both affected columns so positions stay dense."""
    if column not in COLUMNS:
        raise HTTPException(status_code=422, detail="Unknown column")
    if column == "done" and task.pr_number:
        pr = db.execute(select(PullRequest).filter_by(task_id=task.id)).scalar_one_or_none()
        if pr and pr.status != "approved":
            raise HTTPException(status_code=409, detail="This card moves to Done when its pull request is approved and merged")
    old_col = task.column_name
    siblings = db.execute(
        select(SprintTask).where(SprintTask.team_id == task.team_id, SprintTask.sprint_id == task.sprint_id,
                                 SprintTask.column_name == column, SprintTask.id != task.id).order_by(SprintTask.position, SprintTask.id)
    ).scalars().all()
    pos = len(siblings) if position is None else max(0, min(position, len(siblings)))
    siblings.insert(pos, task)
    task.column_name = column
    for cr in db.execute(select(ChangeRequest).filter_by(task_id=task.id)).scalars():
        cr.status = "done" if column == "done" else "accepted" if column != "todo" else "open"
    for i, t in enumerate(siblings):
        t.position = i
    if old_col != column:
        rest = db.execute(
            select(SprintTask).where(SprintTask.team_id == task.team_id, SprintTask.sprint_id == task.sprint_id,
                                     SprintTask.column_name == old_col, SprintTask.id != task.id).order_by(SprintTask.position, SprintTask.id)
        ).scalars().all()
        for i, t in enumerate(rest):
            t.position = i


def github_signature(body: bytes) -> str:
    return "sha256=" + hmac.new(settings.GITHUB_WEBHOOK_SECRET.encode(), body, hashlib.sha256).hexdigest()


def verify_github(body: bytes, header: Optional[str]) -> bool:
    return bool(header) and hmac.compare_digest(github_signature(body), header)
