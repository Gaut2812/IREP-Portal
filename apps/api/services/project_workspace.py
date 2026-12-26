"""Planning validation and trainer views over the shared sprint and portfolio records."""
import datetime
from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import or_, select

from models.schema import Batch, PullRequest, Sprint, SprintTask, Standup, Student, StudentProject
from services.cohort_naming import group_names
from services.sprint_board import team_members

Priority = Literal["low", "medium", "high", "urgent"]


class TaskIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    title: str = Field(min_length=3, max_length=255)
    tag_type: str = Field(default="feature", pattern="^(feature|frontend|backend|ai|qa|devops)$")
    story_points: int = Field(default=3, ge=1, le=13)
    assignee_student_id: str | None = None
    due_on: datetime.date | None = None
    priority: Priority = "medium"


class SprintPlan(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=128)
    goal: str | None = Field(None, max_length=1000)
    milestones: str | None = Field(None, max_length=2000)
    starts_on: datetime.date
    ends_on: datetime.date
    tasks: list[TaskIn] = Field(default_factory=list)


class ProjectFields(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    domain: str | None = Field(None, max_length=100)
    tech_stack: str | None = Field(None, max_length=500)
    starts_on: datetime.date | None = None
    deadline: datetime.date | None = None
    roles: dict[str, str] = Field(default_factory=dict)


def validate_plan(req, mine, groups):
    if not req.member_ids or len(set(req.member_ids)) != len(req.member_ids):
        raise HTTPException(422, "Select at least one student and remove duplicate assignments")
    if req.project_type == "individual" and len(req.member_ids) != 1:
        raise HTTPException(422, "Choose one student for an individual project")
    if req.lead_id and req.lead_id not in req.member_ids:
        raise HTTPException(422, "The team lead must be a team member")
    if req.batch_id and req.batch_id not in groups:
        raise HTTPException(422, "Select an assigned learning group")
    if any(s not in mine or req.batch_id and mine[s][0].batch_id != req.batch_id for s in req.member_ids):
        raise HTTPException(422, "Choose students in the selected learning group")
    if req.starts_on and req.deadline and req.starts_on > req.deadline:
        raise HTTPException(422, "The deadline precedes the start date")
    if req.sprints and not (req.batch_id and req.starts_on and req.deadline and req.domain):
        raise HTTPException(422, "Select a learning group, domain and project dates")
    previous = req.starts_on
    for plan in req.sprints:
        if not previous <= plan.starts_on <= plan.ends_on <= req.deadline:
            raise HTTPException(422, "Schedule sprints in order within the project dates")
        previous = plan.ends_on
        for task in plan.tasks:
            if task.assignee_student_id and task.assignee_student_id not in req.member_ids:
                raise HTTPException(422, "Assign initial tasks to team members")
            if task.due_on and not plan.starts_on <= task.due_on <= plan.ends_on:
                raise HTTPException(422, "Initial task deadlines must fall within their sprint")


def percent(done, total):
    return round(100 * done / total) if total else 0


def student_entries(db, team, members):
    """Resolve the same legacy and per-member keys used by portfolio.project_pairs."""
    rows = db.scalars(select(StudentProject).join(Student, Student.id == StudentProject.student_id).where(
        StudentProject.student_id.in_([m["student_id"] for m in members]),
        StudentProject.college_id == Student.college_id,
        or_(StudentProject.source_team_id == team.id, StudentProject.id == team.project_id)))
    entries = {}
    for row in rows:
        if row.id == team.project_id or row.student_id not in entries:
            entries[row.student_id] = row
    return entries


def project_row(db, team, groups=None):
    members = team_members(db, team)
    group_ids = sorted({m["batch_id"] for m in members if m["batch_id"]})
    if groups is None:
        groups = group_names(db, Batch.id.in_(group_ids))
    tasks = list(db.scalars(select(SprintTask).filter_by(team_id=team.id, college_id=team.college_id)))
    sprints = list(db.scalars(select(Sprint).filter_by(team_id=team.id).order_by(Sprint.number)))
    schedule = []
    for sprint in sprints:
        cards = [t for t in tasks if t.sprint_id == sprint.id]
        points = sum(t.story_points for t in cards)
        done = sum(t.story_points for t in cards if t.column_name == "done")
        schedule.append(dict(id=sprint.id, number=sprint.number, total=sprint.total_sprints, name=sprint.name,
                             status=sprint.status, goal=sprint.goal, milestones=sprint.milestones,
                             starts_on=sprint.starts_on, ends_on=sprint.ends_on, progress=percent(done, points),
                             tasks=len(cards), completed=sum(t.column_name == "done" for t in cards)))
    current = next((s for s in reversed(schedule) if s["status"] == "active"), schedule[-1] if schedule else None)
    entries = student_entries(db, team, members)
    today = datetime.date.today()
    for member in members:
        sid = member["student_id"]
        work = [t for t in tasks if t.assignee_student_id == sid]
        done = sum(t.column_name == "done" for t in work)
        entry = entries.get(sid)
        verified = entry and entry.trainer_verified
        member.update(assigned=len(work), completed=done, pending=len(work)-done, progress=percent(done, len(work)),
                      reviews=sum(t.column_name == "code_review" for t in work),
                      overdue=sum(1 for t in work if t.due_on and t.due_on < today and t.column_name != "done"),
                      evaluation="approved" if verified else (entry.review_state if entry else None),
                      score=entry.score_percent if verified else None, feedback=entry.trainer_feedback if entry else None)
    completed = sum(t.column_name == "done" for t in tasks)
    reviews = sum(m["evaluation"] == "pending" for m in members)
    closed = bool(current and current["status"] == "closed")
    ready = bool(members and tasks and completed == len(tasks) and current and current["number"] == current["total"]
                 and all(m["evaluation"] == "approved" and m["assigned"] for m in members))
    # Legacy closed boards were already reported as completed.
    approved = bool(team.approved_at or (closed and not team.project_type))
    status = "completed" if approved else "review" if reviews or closed or ready else "active"
    return dict(id=team.id, name=team.name, project_title=team.project_title, client=team.client_name,
                description=team.description, goals=team.goals, repo=team.repo_full_name, domain=team.domain,
                starts_on=team.starts_on, deadline=team.deadline, tech_stack=team.tech_stack,
                project_type=team.project_type, batch_ids=group_ids, groups=[groups.get(i, i) for i in group_ids],
                members=members, sprint=current, sprints=schedule, status=status, pending_reviews=reviews,
                task_reviews=sum(t.column_name == "code_review" for t in tasks), can_approve=ready and not approved,
                progress_pct=current["progress"] if current else 0, project_progress=percent(completed, len(tasks)),
                tasks=current["tasks"] if current else 0, total_tasks=len(tasks), completed=completed,
                has_history=bool(entries or completed or any(t.work_submissions for t in tasks)
                                 or db.scalar(select(PullRequest.id).where(PullRequest.task_id.in_([t.id for t in tasks])))
                                 or db.scalar(select(Standup.id).join(Sprint, Sprint.id == Standup.sprint_id)
                                              .where(Sprint.team_id == team.id))))
