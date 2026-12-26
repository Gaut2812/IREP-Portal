"""Portfolio editing, evidence review and consent-bound sharing."""
import json
import secrets
import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from pydantic import BaseModel, ConfigDict, Field, HttpUrl, TypeAdapter, field_validator
from sqlalchemy import inspect, select
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import TokenPayload, require_role
from core.tenant import get_student_for_user, get_trainer_for_user
from models.schema import Batch, PortfolioImage, PortfolioProfile, Student, StudentProject, User
from routers.profile import _sniff_image
from services import portfolio as service
from services.antivirus import check_upload
from services.audit import record_audit
from services.notifications import notify_user
from services.sprint_board import team_for_user
from services.training_scope import active_batch_trainers, trainer_learners

router = APIRouter(tags=["Portfolio"])
DB = Annotated[Session, Depends(get_db)]
Learner = Annotated[TokenPayload, Depends(require_role(["student"]))]
Reviewer = Annotated[TokenPayload, Depends(require_role(["trainer"]))]
Names = list[Annotated[str, Field(min_length=1, max_length=80)]]
HEADERS = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
DETAILS = {"problem", "solution", "architecture", "documentation_url", "members"}


class Fields(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    @field_validator("github", "linkedin", "github_url", "live_demo_url", "documentation_url", check_fields=False)
    @classmethod
    def link(cls, value, info):
        if not value:
            return value
        url = TypeAdapter(HttpUrl).validate_python(value)
        if len(value) > 255 or url.username or url.password or "\\" in value or not value.lower().startswith(("http://", "https://")):
            raise ValueError("Enter a valid web link up to 255 characters")
        domain = {"github": "github.com", "github_url": "github.com", "linkedin": "linkedin.com"}.get(info.field_name)
        if domain and url.host not in (domain, "www." + domain):
            raise ValueError(f"Use a {domain} link")
        return value


class Profile(Fields):
    bio: str | None = Field(None, max_length=800)
    github: str | None = None
    linkedin: str | None = None
    skills: Names = Field(default_factory=list, max_length=50)


class ProjectUpdateRequest(Fields):
    title: str | None = Field(None, min_length=1, max_length=128)
    description: str | None = Field(None, min_length=1, max_length=10000)
    tagline: str | None = Field(None, max_length=255)
    category: str | None = Field(None, min_length=1, max_length=64)
    parent_summary: str | None = Field(None, max_length=2000)
    role_description: str | None = Field(None, max_length=4000)
    team_size: int | None = Field(None, ge=1, le=100)
    team_name: str | None = Field(None, max_length=64)
    tech_stack: Names | None = Field(None, max_length=50)
    github_url: str | None = None
    live_demo_url: str | None = None
    status: Literal["planned", "in_progress", "review", "completed", "deployed"] | None = None
    is_featured: bool | None = None
    problem: str | None = Field(None, max_length=4000)
    solution: str | None = Field(None, max_length=4000)
    architecture: str | None = Field(None, max_length=4000)
    documentation_url: str | None = None
    members: Names | None = Field(None, max_length=100)


class ProjectCreateRequest(ProjectUpdateRequest):
    title: str = Field(min_length=1, max_length=128)
    description: str = Field(min_length=1, max_length=10000)


def edit_profile(db, st):
    service.lock_student(db, st)
    profile = service.profile_for(db, st)
    if not profile:
        profile = PortfolioProfile(student_id=st.id, college_id=st.college_id)
        db.add(profile)
    return profile


@router.get("/student/portfolio")
def get_student_portfolio(user: Learner, db: DB, response: Response):
    response.headers.update(HEADERS)
    return service.portfolio(db, get_student_for_user(user, db))


@router.put("/student/portfolio/profile")
def save_profile(req: Profile, user: Learner, db: DB):
    profile = edit_profile(db, get_student_for_user(user, db))
    for key, value in req.model_dump(exclude_unset=True).items():
        setattr(profile, key, list(dict.fromkeys(value)) if key == "skills" else value)
    db.commit()
    return {"success": True}


def apply_fields(p, req, assigned=False):
    values = req.model_dump(exclude_unset=True)
    if assigned and values.keys() & {"title", "team_size", "team_name", "members", "status"}:
        raise HTTPException(403, "Manage assignments on the Sprint Board")
    details = dict(p.portfolio_details or {})
    for key, value in values.items():
        if key in DETAILS:
            if value:
                details[key] = value
            else:
                details.pop(key, None)
        elif key == "tech_stack" and value is not None:
            if service.technology_stack(p) != value:
                p.tech_stack = json.dumps(value)
        elif key == "github_url":
            p.github_url = value or ""
        elif value is not None or key in {"tagline", "parent_summary", "role_description", "live_demo_url"}:
            setattr(p, key, value)
    if not assigned and len(details.get("members") or []) > (p.team_size or 1):
        raise HTTPException(422, "Team size must include everyone listed")
    if details != (p.portfolio_details or {}):
        p.portfolio_details = details
    if any(attr.key != "is_featured" and attr.history.has_changes() for attr in inspect(p).attrs):
        service.invalidate(p)


@router.post("/student/portfolio/projects")
def add_portfolio_project(req: ProjectCreateRequest, user: Learner, db: DB):
    st = get_student_for_user(user, db)
    service.lock_student(db, st)
    for team in service.assignments(db, st):
        if team.project_title.casefold() == req.title.casefold() or (
                team.repo_full_name and (req.github_url or "").rstrip("/").casefold() ==
                f"https://github.com/{team.repo_full_name}".casefold()):
            raise HTTPException(409, "This project is already on your Sprint Board")
    p = StudentProject(id=f"proj_{uuid.uuid4().hex}", college_id=st.college_id, student_id=st.id,
                       category="other", status="in_progress", github_url="", parent_summary=req.description[:120])
    apply_fields(p, req)
    db.add(p)
    db.flush()
    result = service.project_data(db, st, p, None, [])
    db.commit()
    return {"success": True, "message": "Project added to portfolio successfully", "project": result}


@router.put("/student/portfolio/projects/{project_id}")
def update_portfolio_project(project_id: str, req: ProjectUpdateRequest, user: Learner, db: DB):
    p, team = service.project_for(db, get_student_for_user(user, db), project_id, write=True)
    apply_fields(p, req, bool(team))
    db.commit()
    return {"success": True, "message": "Project updated successfully", "project_id": project_id}


@router.delete("/student/portfolio/projects/{project_id}")
def delete_portfolio_project(project_id: str, user: Learner, db: DB):
    st = get_student_for_user(user, db)
    p, team = service.project_for(db, st, project_id, write=True)
    if team:
        raise HTTPException(403, "Assigned projects belong to the Sprint Board")
    profile = service.profile_for(db, st)
    if profile and p.id in (profile.shared_projects or []):
        profile.shared_projects = [key for key in profile.shared_projects if key != p.id]
    db.delete(p)
    db.commit()
    return {"success": True, "message": "Project deleted from portfolio", "project_id": project_id}


@router.post("/student/portfolio/projects/{project_id}/images")
def upload_image(project_id: str, kind: Literal["thumbnail", "screenshot"], user: Learner, db: DB,
                 file: UploadFile = File(...)):
    st = get_student_for_user(user, db)
    service.project_for(db, st, project_id)
    data = file.file.read(2 * 1024 * 1024 + 1)
    if len(data) > 2 * 1024 * 1024:
        raise HTTPException(413, "Use an image up to 2 MB")
    mime, _ = _sniff_image(data)
    check_upload(user, data, file.filename, college_id=st.college_id, purpose="portfolio")
    p, _ = service.project_for(db, st, project_id, write=True)
    images = list(db.scalars(select(PortfolioImage).filter_by(project_id=p.id, kind=kind)))
    if kind == "thumbnail":
        for old in images:
            db.delete(old)
    elif len(images) >= 6:
        raise HTTPException(409, "A project can have up to six screenshots")
    service.invalidate(p)
    key = uuid.uuid4().hex
    db.add(PortfolioImage(id=key, project_id=p.id, college_id=st.college_id, kind=kind, mime=mime, content=data))
    db.commit()
    return {"id": key}


def find_image(db, image_id):
    image = db.get(PortfolioImage, image_id)
    if not image:
        raise HTTPException(404, "Image unavailable")
    return image


def render(image):
    return Response(image.content, media_type=image.mime, headers=HEADERS)


@router.get("/student/portfolio/images/{image_id}")
def student_image(image_id: str, user: Learner, db: DB):
    image = find_image(db, image_id)
    service.project_for(db, get_student_for_user(user, db), image.project_id)
    return render(image)


@router.delete("/student/portfolio/images/{image_id}")
def remove_image(image_id: str, user: Learner, db: DB):
    image = find_image(db, image_id)
    p, _ = service.project_for(db, get_student_for_user(user, db), image.project_id, write=True)
    service.invalidate(p)
    db.delete(image)
    db.commit()
    return {"success": True}


class Submission(Fields):
    evidence: str = Field(min_length=3, max_length=4000)


def check_tasks(db, st, team):
    if team:
        tasks = service.task_evidence(db, team, st)
        if not tasks or not all(t["done"] for t in tasks):
            raise HTTPException(409, "Complete your assigned Sprint Board tasks first")


@router.post("/student/portfolio/projects/{project_id}/submit")
def submit_project(project_id: str, req: Submission, user: Learner, db: DB):
    st = get_student_for_user(user, db)
    p, team = service.project_for(db, st, project_id, write=True)
    if p.trainer_verified or p.review_state == "pending":
        raise HTTPException(409, "This version is already submitted")
    check_tasks(db, st, team)
    batch = db.get(Batch, st.batch_id) if st.batch_id else None
    reviewers = []
    for tr, account in db.execute(active_batch_trainers(batch)) if batch else []:
        if team and team.trainer_id and team.trainer_id != tr.id:
            continue
        if db.scalar(trainer_learners(tr).with_only_columns(Student.id).where(Student.id == st.id)):
            reviewers.append(account.id)
    if not reviewers:
        raise HTTPException(409, "No active trainer is assigned to review this project")
    service.log_entry(p, "submitted", db.get(User, st.user_id).name, evidence=req.evidence)
    p.review_state = "pending"
    for reviewer in reviewers:
        notify_user(db, reviewer, "Project ready for review", p.title, link="/trainer/projects")
    record_audit(db, user, "portfolio.submitted", "student_project", p.id)
    db.commit()
    return {"success": True}


def scoped_students(user, db):
    return trainer_learners(get_trainer_for_user(user, db)).with_only_columns(Student.id)


def pending(db, user, project_id, write=False):
    st = db.scalar(select(Student).join(StudentProject, StudentProject.student_id == Student.id).where(
        StudentProject.id == project_id, Student.id.in_(scoped_students(user, db))))
    if st:
        p, team = service.project_for(db, st, project_id, write=write)
        if team:
            team_for_user(db, team.id, user)
        if p.review_state == "pending" and not p.trainer_verified and p.review_log:
            return st, p, team
    raise HTTPException(404, "Submission unavailable")


@router.get("/trainer/portfolio/reviews")
def review_queue(user: Reviewer, db: DB):
    ids = list(db.scalars(select(StudentProject.id).where(
        StudentProject.student_id.in_(scoped_students(user, db)), StudentProject.review_state == "pending")))
    images = service.images_for(db, ids)
    reviews = []
    for key in ids:
        try:
            st, p, team = pending(db, user, key)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            continue
        reviews.append({"student": db.get(User, st.user_id).name,
                        "project": service.project_data(db, st, p, team, images.get(key, [])),
                        "submission_id": p.review_log[-1]["id"], "evidence": p.review_log[-1]["evidence"]})
    return {"reviews": reviews}


@router.get("/trainer/portfolio/images/{image_id}")
def trainer_image(image_id: str, user: Reviewer, db: DB):
    image = find_image(db, image_id)
    p = db.get(StudentProject, image.project_id)
    if p and p.source_team_id and (p.trainer_verified or p.review_state == "changes"):
        team = team_for_user(db, p.source_team_id, user)
        if p.student_id not in [m["student_id"] for m in service.team_members(db, team)]:
            raise HTTPException(404, "Image unavailable")
    else:
        pending(db, user, image.project_id)
    return render(image)


class Review(Fields):
    submission_id: str
    decision: Literal["approved", "changes"]
    feedback: str = Field(min_length=3, max_length=4000)
    score: int | None = Field(None, ge=0, le=100, strict=True)


@router.post("/trainer/portfolio/reviews/{project_id}")
def review_project(project_id: str, req: Review, user: Reviewer, db: DB):
    st, p, team = pending(db, user, project_id, write=True)
    if req.submission_id != p.review_log[-1]["id"]:
        raise HTTPException(409, "Evidence has changed. Refresh the submission.")
    approved = req.decision == "approved"
    if approved:
        check_tasks(db, st, team)
        if req.score is None:
            raise HTTPException(422, "Enter a project score")
    p.portfolio_details = {k: v for k, v in (p.portfolio_details or {}).items() if k != "_merge"}
    p.trainer_verified = approved
    p.review_state = req.decision
    p.trainer_name = db.get(User, user.sub).name
    p.trainer_feedback = req.feedback
    p.score_percent = req.score if approved else 0
    service.log_entry(p, req.decision, p.trainer_name, feedback=req.feedback, score=req.score if approved else None)
    if approved and team:
        from services.readiness import refresh_readiness
        refresh_readiness(db, st)
    notify_user(db, st.user_id, "Project verified" if approved else "Project changes requested",
                p.title, link="/student/portfolio")
    record_audit(db, user, "portfolio." + req.decision, "student_project", p.id, {"submission": req.submission_id})
    db.commit()
    return {"success": True}


class Selection(Fields):
    projects: list[str]


def checked(data, req):
    selected = list(dict.fromkeys(req.projects))
    if set(selected) - {p["id"] for p in data["projects"]}:
        raise HTTPException(404, "Project unavailable")
    return selected


@router.post("/student/portfolio/preview")
def preview(req: Selection, user: Learner, db: DB):
    data = service.portfolio(db, get_student_for_user(user, db))
    return service.public_view(data, checked(data, req))


@router.post("/student/portfolio/share")
def share(req: Selection, user: Learner, db: DB, response: Response):
    st = get_student_for_user(user, db)
    profile = edit_profile(db, st)
    grant = service.current_grant(db, st)
    if not grant:
        raise HTTPException(403, "Grant public portfolio consent in Settings first")
    profile.shared_projects = checked(service.portfolio(db, st), req)
    token = secrets.token_urlsafe(32)
    profile.share_token, profile.share_consent_id = token, grant
    record_audit(db, user, "portfolio.shared", "student", st.id)
    db.commit()
    response.headers.update(HEADERS)
    return {"token": token}


@router.delete("/student/portfolio/share")
def revoke(user: Learner, db: DB):
    st = get_student_for_user(user, db)
    profile = edit_profile(db, st)
    profile.share_token = profile.share_consent_id = None
    profile.shared_projects = []
    record_audit(db, user, "portfolio.revoked", "student", st.id)
    db.commit()
    return {"success": True}


@router.get("/public/portfolios/{token}")
def public_portfolio(token: str, db: DB, response: Response):
    st, selected = service.public_owner(db, token)
    response.headers.update(HEADERS)
    return service.public_view(service.portfolio(db, st), selected)


@router.get("/public/portfolios/{token}/images/{image_id}")
def public_image(token: str, image_id: str, db: DB):
    st, selected = service.public_owner(db, token)
    image = find_image(db, image_id)
    if image.kind != "thumbnail" or image.project_id not in selected:
        raise HTTPException(404, "Image unavailable")
    service.project_for(db, st, image.project_id)
    return render(image)
