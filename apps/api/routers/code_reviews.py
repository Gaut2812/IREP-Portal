"""Trainer review queue and explicit Sprint Board code submissions."""
import datetime
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import TokenPayload, require_role
from core.tenant import get_student_for_user, get_user_name
from models.schema import PullRequest, PullRequestComment, SprintTask, Student
from services import code_reviews as service
from services.audit import record_audit
from services.notifications import notify_user
from services.realtime import publish_sync
from services.sprint_board import (team_for_user, require_active_task, move_task, has_verified_merge, initials)
from services.training_scope import review_scope, lock_decision

router = APIRouter(tags=["Code Reviews"])
DB = Annotated[Session, Depends(get_db)]
Reviewer = Annotated[TokenPayload, Depends(require_role(["trainer"]))]
Learner = Annotated[TokenPayload, Depends(require_role(["student"]))]
Criterion = Literal["correctness", "quality", "efficiency", "error_handling", "testing", "documentation", "modularity"]
Rating = Annotated[int, Field(ge=1, le=5, strict=True)]


class Feedback(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    revision: int | None = Field(None, ge=1)
    review_feedback: str = Field("", max_length=8000)
    suggestions: str = Field("", max_length=4000)
    ratings: dict[Criterion, Rating] = Field(default_factory=dict)
    score_percent: int | None = Field(None, ge=0, le=100, strict=True)


class ReviewActionRequest(Feedback):
    action: Literal["approve", "request_changes", "comment"]
    code_quality_score: Rating | None = None
    test_coverage_score: Rating | None = None
    modularity_score: Rating | None = None


class InlineCommentRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    revision: int | None = Field(None, ge=1)
    file_id: str
    line_number: int = Field(ge=1)
    side: Literal["old", "new"] = "new"
    comment_text: str = Field(min_length=1, max_length=4000)


def authorized(db, user, pr_id, *, write=False, revision=None):
    pr = db.get(PullRequest, pr_id)
    if not pr or not review_scope(db, user, pr):
        raise HTTPException(404, "Review unavailable")
    if write:
        lock_decision(db, pr)
        if (revision or 1) != pr.revision:
            raise HTTPException(409, "A newer revision is available. Reload before reviewing.")
    return pr


def notify_author(db, pr, title):
    student = db.get(Student, pr.author_id)
    notify_user(db, student.user_id, title, pr.title, kind="approval", college_id=student.college_id,
                link=f"/student/projects/reviews/{pr.id}")


def publish(task):
    if task and task.team_id:
        publish_sync(f"board:{task.team_id}", {"type": "review", "team_id": task.team_id, "task_id": task.id})


@router.get("/trainer/reviews")
def list_code_reviews(user: Reviewer, db: DB, status: str = "all", search: str = "", team: str = "",
                      student: str = "", title: str = "", project: str = "", batch_id: str = "",
                      submitted: datetime.date | None = None, page: int = Query(1, ge=1),
                      page_size: int = Query(10, ge=1, le=100)):
    query = select(PullRequest).filter_by(college_id=user.college_id)
    rows = [service.summary(db, p) for p in db.scalars(query) if review_scope(db, user, p)]
    counts = {key: sum(row["status"] == key for row in rows) for key in ("pending", "approved", "changes_requested")}
    groups = {r["batch_id"]: r["group"] for r in rows if r["batch_id"]}
    options = dict(groups=groups, projects=sorted({r["project_name"] for r in rows}),
                   teams=sorted({r["team_name"] for r in rows}))
    filtered = [r for r in rows if (status == "all" or status == r["status"])
                and (not team or team == r["team_name"]) and (not project or project == r["project_name"])
                and (not batch_id or batch_id == r["batch_id"])
                and (not submitted or r["submitted_at"][:10] == submitted.isoformat())
                and student.strip().casefold() in r["author_name"].casefold()
                and title.strip().casefold() in r["title"].casefold()
                and search.strip().casefold() in " ".join([r["author_name"], r["pr_number"], r["title"]]).casefold()]
    filtered.sort(key=lambda r: (r["status"] == "pending", r["submitted_at"], r["id"]), reverse=True)
    start = (page-1)*page_size
    return dict(prs=filtered[start:start+page_size], counts=dict(total=len(rows), **counts), options=options,
                matched=len(filtered), page=page, page_size=page_size)


@router.get("/trainer/reviews/{pr_id}")
def get_code_review_detail(pr_id: str, user: Reviewer, db: DB, revision: int | None = None):
    return service.detail(db, authorized(db, user, pr_id), revision, user.sub)


@router.put("/trainer/reviews/{pr_id}/draft")
def save_feedback(pr_id: str, req: Feedback, user: Reviewer, db: DB):
    pr = authorized(db, user, pr_id, write=True, revision=req.revision)
    if pr.status != "pending":
        raise HTTPException(409, "This revision is closed")
    pr.drafts = {**(pr.drafts or {}), user.sub: req.model_dump()}
    db.commit()
    return {"success": True}


@router.post("/trainer/reviews/{pr_id}/action")
def submit_review_action(pr_id: str, req: ReviewActionRequest, user: Reviewer, db: DB):
    pr = authorized(db, user, pr_id, write=True, revision=req.revision)
    if pr.status != "pending":
        raise HTTPException(409, "A decision has already been recorded for this revision")
    if not req.review_feedback or (req.action == "request_changes" and
            (len(req.review_feedback.split()) < 2 or sum(c.isalnum() for c in req.review_feedback) < 6)):
        raise HTTPException(422, "Describe what the student needs to change" if req.action == "request_changes"
                            else "Enter feedback before recording a decision.")
    task = db.get(SprintTask, pr.task_id) if pr.task_id else None
    team = team_for_user(db, task.team_id, user) if task and task.team_id else None
    if team:
        require_active_task(db, team, task)
        if task.assignee_student_id != pr.author_id or task.column_name != "code_review":
            raise HTTPException(409, "This task is no longer awaiting this student's review")
    ratings = {**{k: v for k, v in (("quality", req.code_quality_score), ("testing", req.test_coverage_score),
                                   ("modularity", req.modularity_score)) if v is not None}, **req.ratings}
    if req.action == "comment":
        ratings = {}
    name = get_user_name(db, user.sub, "Trainer")
    service.log(pr, req.action, name, feedback=req.review_feedback, suggestions=req.suggestions,
                ratings=ratings, score=req.score_percent if req.action == "approve" else None)
    pr.drafts = {k: v for k, v in (pr.drafts or {}).items() if k != user.sub}
    message, title = "Comment sent.", f"Feedback on PR {pr.pr_number}"
    if req.action != "comment":
        approved = req.action == "approve"
        if approved and pr.head_sha and not service.files_for(db, pr, pr.revision):
            raise HTTPException(409, "The updated GitHub diff is unavailable for this revision")
        pr.status = "approved" if approved else "changes_requested"
        pr.review_feedback = req.review_feedback
        pr.code_quality_score = ratings.get("quality")
        pr.test_coverage_score = ratings.get("testing")
        pr.modularity_score = ratings.get("modularity")
        pr.reviewed_by, pr.reviewed_at = name, datetime.datetime.utcnow()
        waiting = bool(approved and team and team.repo_full_name and service.origin(pr) != "irep"
                       and not has_verified_merge(db, team, pr))
        if task:
            target = "in_progress" if not approved else "code_review" if waiting else "done"
            if team:
                move_task(db, task, target, None)
            else:
                task.column_name = target
        if approved:
            title = f"PR {pr.pr_number} approved"
            message = "Review approved." + (" Awaiting a verified GitHub merge." if waiting else "")
        else:
            title, message = f"Changes requested on PR {pr.pr_number}", "Changes requested. Student notified."
    record_audit(db, user, f"code_review.{req.action}", "pull_request", pr.id,
                 {"pr_number": pr.pr_number, "revision": pr.revision, "head": pr.head_sha})
    notify_author(db, pr, title)
    db.commit()
    publish(task)
    return dict(success=True, message=message, status=pr.status, pr_id=pr.id)


@router.post("/trainer/reviews/{pr_id}/comments")
def add_inline_review_comment(pr_id: str, req: InlineCommentRequest, user: Reviewer, db: DB):
    pr = authorized(db, user, pr_id, write=True, revision=req.revision)
    file = next((f for f in service.files_for(db, pr, pr.revision) if f.id == req.file_id), None)
    if not file:
        raise HTTPException(422, "Choose a file from this revision")
    service.validate_line(file, req.line_number, req.side)
    name = get_user_name(db, user.sub, "Trainer")
    comment = PullRequestComment(id="prc_"+uuid.uuid4().hex, college_id=pr.college_id, pr_id=pr.id,
                                 author_name=name, author_role="Trainer", revision=pr.revision,
                                 **req.model_dump(exclude={"revision"}))
    db.add(comment)
    service.log(pr, "inline", name, filename=file.filename, line=req.line_number, side=req.side,
                feedback=req.comment_text)
    record_audit(db, user, "code_review.inline", "pull_request", pr.id,
                 {"comment": comment.id, "file": file.id, "revision": pr.revision})
    notify_author(db, pr, f"Line comment on PR {pr.pr_number}")
    db.commit()
    return {"success": True, "comment": service.comment_row(comment)}


@router.get("/student/reviews/{pr_id}")
def student_review(pr_id: str, user: Learner, db: DB, revision: int | None = None):
    student = get_student_for_user(user, db)
    pr = db.get(PullRequest, pr_id)
    if not pr or pr.author_id != student.id:
        raise HTTPException(404, "Review unavailable")
    task = db.get(SprintTask, pr.task_id) if pr.task_id else None
    if task and task.team_id:
        team = team_for_user(db, task.team_id, user)
        if task.college_id != team.college_id or team.college_id != pr.college_id:
            raise HTTPException(404, "Review unavailable")
    elif pr.college_id != student.college_id:
        raise HTTPException(404, "Review unavailable")
    return service.detail(db, pr, revision)


class Source(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    code: str = Field(min_length=1, max_length=50000)


class CodeSubmission(BaseModel):
    files: list[Source] = Field(min_length=1, max_length=10)
    revision: int = Field(default=0, ge=0)


@router.post("/student/tasks/{task_id}/code", status_code=201)
def submit_code(task_id: str, req: CodeSubmission, user: Learner, db: DB):
    student = get_student_for_user(user, db)
    task = db.get(SprintTask, task_id)
    if not task or not task.team_id or task.assignee_student_id != student.id:
        raise HTTPException(404, "Task unavailable")
    team = team_for_user(db, task.team_id, user)
    lock_decision(db, task)
    if task.assignee_student_id != student.id or task.college_id != team.college_id:
        raise HTTPException(404, "Task unavailable")
    require_active_task(db, team, task)
    if task.column_name != "in_progress":
        raise HTTPException(409, "Start the task before submitting code")
    sources = {}
    for item in req.files:
        path = item.filename.strip().replace("\\", "/")
        if (any(part in ("", ".", "..") for part in path.split("/")) or path in sources or ":" in path
                or any(ord(c) < 32 for c in path) or not item.code.strip() or "\x00" in item.code):
            raise HTTPException(422, "Provide unique relative filenames and non-empty source code")
        sources[path] = item.code
    pr = db.scalar(select(PullRequest).filter_by(task_id=task.id, college_id=team.college_id))
    previous = {}
    if pr:
        lock_decision(db, pr)
        if (pr.author_id != student.id or pr.status != "changes_requested" or req.revision != pr.revision
                or service.origin(pr) not in ("demo", "irep") or pr.head_sha):
            raise HTTPException(409, "Only a requested IREP revision can be resubmitted here")
        previous = {f.filename: f.source_text for f in service.files_for(db, pr, pr.revision)
                    if f.source_text is not None}
        service.start_revision(pr)
    else:
        if req.revision or task.pr_number:
            raise HTTPException(409, "Review the linked pull request in its repository")
        name = get_user_name(db, user.sub, "Student")
        pr = PullRequest(id="pr_"+uuid.uuid4().hex, college_id=team.college_id, task_id=task.id,
                         pr_number="CR-"+uuid.uuid4().hex[:8].upper(), title=task.title, origin="irep",
                         project_id=team.id, project_name=team.project_title[:128], team_name=team.name[:64],
                         author_id=student.id, author_name=name[:128], author_initials=initials(name),
                         story_points=task.story_points, source_branch="", target_branch="")
        db.add(pr)
        db.flush()
        pr.review_log = service.history(pr)
    service.save_files(db, pr, sources, previous)
    task.pr_number = pr.pr_number
    move_task(db, task, "code_review", None)
    if not service.notify_trainers(db, pr):
        raise HTTPException(409, "No assigned trainer is available for this review")
    record_audit(db, user, "code_review.submitted", "pull_request", pr.id, {"revision": pr.revision})
    db.commit()
    publish(task)
    return {"id": pr.id, "revision": pr.revision}
