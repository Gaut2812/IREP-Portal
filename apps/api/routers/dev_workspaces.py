"""Strict bearer-only routes on the existing development lab router."""
import hashlib
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select

from core.database import get_db
from core.security import oauth2_scheme, require_role
from core.tenant import get_student_for_user
from models.schema import LabPractical, Student, User
from services import lab_cloud, lab_environments
from services.audit import record_audit
from services.workspace_provider import provider


def authenticated(response: Response, token=Depends(oauth2_scheme)):
    response.headers["Cache-Control"] = "private, no-store"
    if not token:
        raise HTTPException(401, "Sign in to access workspaces")


router = APIRouter(prefix="/workspaces", dependencies=[Depends(authenticated)])
admin = require_role(["irep_admin"])


def identity(user=Depends(require_role(["student"])), db=Depends(get_db)):
    student = get_student_for_user(user, db)
    owner = hashlib.sha256(f"{user.college_id}:{user.sub}".encode()).hexdigest()
    return dict(owner=owner, student=student.id, batch=student.batch_id, program=student.track)


class Entry(BaseModel):
    path: str = Field(min_length=1, max_length=240)
    text: str = ""
    binary: str | None = None
    folder: bool = False


class Meta(BaseModel):
    """What the project list shows. Kept next to the volume so a project is not tied to one browser."""
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=4000)
    lab: str = Field(max_length=40)
    mode: str = Field(max_length=40)
    tech: str = Field(max_length=40)
    runtime: str = Field(max_length=32)
    category: str = Field(default="Practice", max_length=40)
    assignment: str | None = Field(default=None, max_length=100)


class Workspace(BaseModel):
    project: str = Field(pattern=r"^[A-Za-z0-9_-]{1,100}$")
    profile: Literal["python", "notebook", "web", "java", "cpp", "torch", "tensorflow", "database",
                     "linux", "network", "devops", "cloud"] = "python"
    resume: bool = False
    tool: Literal["code", "lab", "ui"] = "code"
    document: str = Field(default="", max_length=240, pattern=r"^$|^[^/\\\x00-\x1f][^\\\x00-\x1f]*\.ipynb$")
    machine: str = Field(default="CPU Standard", max_length=32)
    files: list[Entry] = Field(default_factory=list, max_length=250)
    session: str = Field(default="", max_length=32)
    language: Literal["Python", "Java", "C", "C++", "JavaScript", "SQL"] = "Python"
    source: str = Field(default="", max_length=60000)
    stdin: str = Field(default="", max_length=10000)
    port: int = Field(default=3000, ge=1, le=65535)
    wait: bool = Field(default=False, description="Take a place in the queue when there is no room")
    meta: Meta | None = None

    @field_validator("port")
    @classmethod
    def public_port(cls, value):
        """The editor, the bridge and the remote access of a workspace are not previews. The workspace refuses them too."""
        if value in (22, 2222, 3128, 8888, 8890, 8891, 8892):
            raise ValueError("This port belongs to the workspace itself.")
        return value


class Rename(BaseModel):
    project: str = Field(pattern=r"^[A-Za-z0-9_-]{1,100}$")
    name: str = Field(min_length=1, max_length=100)

    @field_validator("name")
    @classmethod
    def readable(cls, value):
        value = " ".join(value.split())
        if not value or not value.isprintable():
            raise ValueError("Enter a project name without special control characters")
        return value


@router.get("")
def overview(actor=Depends(identity), runtime=Depends(provider)):
    return runtime.request("overview", **actor)


def permitted(db, user, body):
    """Start-up rules that live in the database: the program's environments, approved cloud hosts, and the size and time
    that a trainer gave an assignment."""
    student = get_student_for_user(user, db)
    lab_environments.require(db, student, body.meta and body.meta.lab, body.profile, body.meta and body.meta.assignment)
    practical = db.get(LabPractical, body.meta.assignment) if body.meta and body.meta.assignment else None
    limits = (practical.limits or {}) if practical and practical.batch_id == student.batch_id else None
    return dict(hosts=lab_cloud.hosts(db, student.id) if body.profile == "cloud" else [], limits=limits)


def named(db, result):
    """Names and register numbers for the staff page, in one query."""
    ids = {row["student"] for key in ("sessions", "history", "queue") for row in result.get(key) or []}
    rows = db.execute(select(Student.id, User.name, Student.register_no).join(User, User.id == Student.user_id).where(Student.id.in_(ids)))
    return dict(result, people={i: dict(name=name, register=register) for i, name, register in rows})


@router.get("/admin")
def report(user=Depends(admin), runtime=Depends(provider), db=Depends(get_db)):
    return named(db, runtime.request("admin"))


@router.post("/admin/{session}/stop")
def terminate(session: str, user=Depends(admin), runtime=Depends(provider), db=Depends(get_db)):
    result = named(db, runtime.request("admin-stop", session=session))
    record_audit(db, user, "lab.session_stopped", "lab_session", session)
    db.commit()
    return result


class Limits(BaseModel):
    """Lab-wide limits. The manager checks the allowed range of each value."""
    seats: int | None = None
    quota: int | None = None
    gpu_quota: int | None = None
    idle: int | None = None
    lifetime: int | None = None
    disk: int | None = None


@router.put("/admin/limits")
def set_limits(body: Limits, user=Depends(admin), runtime=Depends(provider), db=Depends(get_db)):
    changes = body.model_dump(exclude_none=True)
    result = named(db, runtime.request("admin-limits", **changes))
    record_audit(db, user, "lab.limits_changed", "lab_workspaces", "limits", changes)
    db.commit()
    return result


@router.get("/projects")
def projects(actor=Depends(identity), runtime=Depends(provider)):
    return runtime.request("projects", **actor)


@router.post("/rename")
def rename(body: Rename, actor=Depends(identity), runtime=Depends(provider)):
    """The manager looks the project up among the caller's own, so another student's project cannot be renamed."""
    try:
        return runtime.request("rename", **actor, project=body.project, name=body.name)
    except HTTPException as exc:  # The only conflict here: no such project of this student.
        raise HTTPException(404, exc.detail) if exc.status_code == 409 else exc


@router.post("/export")
def export(body: Workspace, actor=Depends(identity), runtime=Depends(provider)):
    """The complete project as a ZIP, streamed so that large datasets and models do not fill API memory."""
    return StreamingResponse(runtime.stream("export", **actor, project=body.project), media_type="application/zip",
                             headers={"Content-Disposition": 'attachment; filename="project.zip"',
                                      "Cache-Control": "private, no-store"})


@router.post("/{action}")
def operation(action: Literal["start", "restart", "stop", "preview", "bridge", "heartbeat", "status", "snapshot",
                              "delete", "practice"], body: Workspace,
              actor=Depends(identity), runtime=Depends(provider), user=Depends(require_role(["student"])), db=Depends(get_db)):
    extra = permitted(db, user, body) if action in ("start", "restart") else {}
    db.commit()  # A machine takes seconds to start. The database connection is not kept for that long.
    return runtime.request(action, **actor, **body.model_dump(), **extra)
