"""Coding lab: projects kept on the server, coding problems, runs and submissions."""
import datetime
import hashlib
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import require_role
from core.tenant import get_student_for_user, get_trainer_for_user
from models.schema import Batch, LabCodeProject, LabProblem, LabProblemAttempt, Student, User
from routers.dev_workspaces import Entry, authenticated, identity
from services import lab_coding
from services.audit import record_audit
from services.training_scope import assigned_batches, batch_students
from services.workspace_provider import provider

router = APIRouter(dependencies=[Depends(authenticated)])
student = require_role(["student"])
trainer = require_role(["trainer"])
MAX_BYTES, MAX_PROJECTS = 5 * 1024 * 1024, 200


# --- Projects ---------------------------------------------------------------------------------------------------------
class CodeMeta(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str = Field(default="", max_length=4000)
    lab: str = Field(max_length=40)
    mode: Literal["Coding Workspace", "SQL Workspace"]
    tech: str = Field(max_length=40)
    category: str = Field(default="Practice", max_length=40)
    assignment: str | None = Field(default=None, max_length=100)
    status: str = Field(default="Draft", max_length=24)
    archived: bool = False


class CodeProject(BaseModel):
    base: int = Field(ge=0, description="The version this save started from. 0 creates the project.")
    meta: CodeMeta
    files: list[Entry] = Field(max_length=250)


def project_row(row: LabCodeProject):
    return dict(row.meta, id=row.project, version=row.version, bytes=row.size,
                updated=int(row.updated_at.replace(tzinfo=datetime.timezone.utc).timestamp() * 1000))


def mine(db: Session, user, project: str) -> LabCodeProject | None:
    st = get_student_for_user(user, db)
    return db.scalar(select(LabCodeProject).filter_by(student_id=st.id, college_id=st.college_id, project=project))


@router.get("/code")
def code_projects(user=Depends(student), db: Session = Depends(get_db)):
    st = get_student_for_user(user, db)
    columns = (LabCodeProject.project, LabCodeProject.meta, LabCodeProject.version, LabCodeProject.size, LabCodeProject.updated_at)
    rows = db.execute(select(*columns).filter_by(student_id=st.id, college_id=st.college_id).order_by(LabCodeProject.updated_at.desc()))
    return {"projects": [project_row(r) for r in rows]}


@router.get("/code/{project}")
def code_project(project: str, user=Depends(student), db: Session = Depends(get_db)):
    row = mine(db, user, project)
    if not row:
        raise HTTPException(404, "Project not found")
    return dict(project_row(row), files=row.files)


@router.put("/code/{project}")
def save_code_project(project: str, body: CodeProject, user=Depends(student), db: Session = Depends(get_db)):
    """Creates with base 0. Otherwise the save must start from the newest version, so that two tabs cannot undo each other."""
    if not project.replace("-", "").replace("_", "").isalnum() or len(project) > 100:
        raise HTTPException(422, "Invalid project id")
    files = [f.model_dump(exclude_none=True) for f in body.files]
    paths = [f["path"] for f in files]
    if len(set(paths)) != len(paths) or any(p.startswith("/") or "\\" in p or "\0" in p or set(p.split("/")) & {"", ".", ".."} for p in paths):
        raise HTTPException(422, "Invalid or repeated file name")
    size = len(json.dumps(files, ensure_ascii=False).encode())
    if size > MAX_BYTES:
        raise HTTPException(413, "The limit for a coding project is 5 MB. Remove large files.")
    st, now, meta = get_student_for_user(user, db), datetime.datetime.utcnow(), body.meta.model_dump()
    if body.base == 0:
        if db.scalar(select(func.count(LabCodeProject.id)).filter_by(student_id=st.id)) >= MAX_PROJECTS:
            raise HTTPException(409, f"The limit is {MAX_PROJECTS} coding projects. Delete one first.")
        db.add(LabCodeProject(id="lcp_" + uuid.uuid4().hex[:24], college_id=st.college_id, student_id=st.id, project=project, meta=meta,
                              files=files, size=size, version=1, created_at=now, updated_at=now))
        try:
            db.commit()
            return {"version": 1}
        except IntegrityError:  # It exists already, perhaps from another browser.
            db.rollback()
    else:
        done = db.execute(update(LabCodeProject).where(
            LabCodeProject.student_id == st.id, LabCodeProject.college_id == st.college_id, LabCodeProject.project == project,
            LabCodeProject.version == body.base).values(meta=meta, files=files, size=size, version=body.base + 1, updated_at=now))
        db.commit()
        if done.rowcount:
            return {"version": body.base + 1}
    row = mine(db, user, project)
    if not row:
        raise HTTPException(404, "This project was deleted in another window")
    if row.files == files and row.meta == meta:  # The same save arrived twice.
        return {"version": row.version}
    raise HTTPException(409, {"code": "changed", "message": "This project was changed in another window or browser", "version": row.version})


@router.delete("/code/{project}")
def delete_code_project(project: str, user=Depends(student), db: Session = Depends(get_db)):
    row = mine(db, user, project)
    if row:
        db.delete(row)
        db.commit()
    return {}


# --- Problems ---------------------------------------------------------------------------------------------------------
class Sample(BaseModel):
    stdin: str = Field(max_length=100000)
    expected: str = Field(max_length=100000)
    note: str = Field(default="", max_length=500)


class Body(BaseModel):
    description: str = Field(min_length=1, max_length=8000)
    input: str = Field(default="", max_length=2000)
    output: str = Field(default="", max_length=2000)
    constraints: str = Field(default="", max_length=2000)
    starters: dict[str, str] = Field(default_factory=dict)


class Problem(BaseModel):
    batch: str
    title: str = Field(min_length=1, max_length=128)
    difficulty: Literal["Easy", "Medium", "Hard"]
    topics: list[str] = Field(default_factory=list, max_length=8)
    body: Body
    samples: list[Sample] = Field(min_length=1, max_length=5)
    hidden: list[Sample] = Field(min_length=1, max_length=30)
    languages: list[Literal["Python", "Java", "C", "C++", "JavaScript"]] = Field(min_length=1)
    time_ms: int = Field(default=2000, ge=100, le=10000)
    memory_mb: int = Field(default=256, ge=32, le=1024)
    status: Literal["draft", "published"] = "draft"

    @model_validator(mode="after")
    def small(self):
        if sum(len(t.stdin) + len(t.expected) for t in (*self.samples, *self.hidden)) > 1_000_000:
            raise ValueError("The tests are larger than 1 MB")
        return self


class Attempt(BaseModel):
    language: Literal["Python", "Java", "C", "C++", "JavaScript"]
    source: str = Field(min_length=1, max_length=60000)
    stdin: str | None = Field(default=None, max_length=10000)


def teaching(user, db):
    return set(db.scalars(assigned_batches(get_trainer_for_user(user, db)).with_only_columns(Batch.id)))


def learning(user, db) -> Student:
    return get_student_for_user(user, db)


@router.get("/problems")
def problems(user=Depends(require_role(["student", "trainer"])), db: Session = Depends(get_db)):
    if user.role == "trainer":
        allowed = teaching(user, db)
        rows = db.scalars(select(LabProblem).where(lab_coding.visible(allowed), LabProblem.status != "archived").order_by(LabProblem.created_at)).all()
        counts = dict(db.execute(
            select(LabProblemAttempt.problem_id, func.count(func.distinct(LabProblemAttempt.student_id)))
            .join(Student, Student.id == LabProblemAttempt.student_id)
            .where(LabProblemAttempt.verdict == lab_coding.ACCEPTED, Student.batch_id.in_(allowed)).group_by(LabProblemAttempt.problem_id)).all())
        return {"problems": [lab_coding.card(r, mine=r.author_id == user.sub, solved=counts.get(r.id, 0), tests=len(r.samples) + len(r.hidden))
                             for r in rows if r.status == "published" or r.author_id == user.sub]}
    st = learning(user, db)
    rows = db.scalars(select(LabProblem).where(lab_coding.visible([st.batch_id]), LabProblem.status == "published").order_by(LabProblem.created_at)).all()
    done = lab_coding.progress(db, st)
    return {"problems": [lab_coding.card(r, attempts=done.get(r.id, (0, 0))[0], solved=done.get(r.id, (0, 0))[1] > 0) for r in rows]}


@router.get("/problems/{key}")
def problem(key: str, user=Depends(require_role(["student", "trainer"])), db: Session = Depends(get_db)):
    if user.role == "student":
        return lab_coding.page(lab_coding.find(db, key, [learning(user, db).batch_id]))
    row = lab_coding.find(db, key, teaching(user, db), user.sub)
    data = lab_coding.page(row)
    return dict(data, hidden=row.hidden, mine=True) if row.author_id == user.sub else dict(data, mine=False)


@router.post("/problems/{key}/run")
def run(key: str, body: Attempt, user=Depends(student), actor=Depends(identity), runtime=Depends(provider), db: Session = Depends(get_db)):
    row = lab_coding.find(db, key, [learning(user, db).batch_id])
    return lab_coding.try_out(runtime, actor, row, body.language, body.source, body.stdin)


@router.post("/problems/{key}/submit")
def submit(key: str, body: Attempt, user=Depends(student), actor=Depends(identity), runtime=Depends(provider), db: Session = Depends(get_db)):
    st = learning(user, db)
    row = lab_coding.submit(db, runtime, actor, st, lab_coding.find(db, key, [st.batch_id]), body.language, body.source)
    record_audit(db, user, "lab.problem_submitted", "lab_problem", key, {"verdict": row.verdict, "language": body.language})
    db.commit()
    return lab_coding.attempt(row, full=True)


@router.get("/problems/{key}/attempts")
def attempts(key: str, user=Depends(student), db: Session = Depends(get_db)):
    st = learning(user, db)
    rows = db.scalars(select(LabProblemAttempt).filter_by(problem_id=key, student_id=st.id, college_id=st.college_id)
                      .order_by(LabProblemAttempt.created_at.desc()).limit(50))
    return {"attempts": [lab_coding.attempt(r, full=True) for r in rows]}


def fill(row: LabProblem, body: Problem):
    if set(body.body.starters) - set(body.languages):
        raise HTTPException(422, "Starter code for a language that is not allowed")
    row.batch_id, row.title, row.difficulty, row.topics = body.batch, body.title.strip(), body.difficulty, [t.strip()[:40] for t in body.topics if t.strip()]
    row.body, row.samples, row.hidden = body.body.model_dump(), [t.model_dump() for t in body.samples], [t.model_dump() for t in body.hidden]
    row.languages, row.time_ms, row.memory_mb, row.status = body.languages, body.time_ms, body.memory_mb, body.status


@router.post("/problems")
def create_problem(body: Problem, user=Depends(trainer), db: Session = Depends(get_db)):
    if body.batch not in teaching(user, db):
        raise HTTPException(404, "Batch unavailable")
    row = LabProblem(id="lpr_" + uuid.uuid4().hex[:24], college_id=db.get(Batch, body.batch).college_id, author_id=user.sub, created_at=datetime.datetime.utcnow())
    fill(row, body)
    db.add(row)
    record_audit(db, user, "lab.problem_created", "lab_problem", row.id, {"title": row.title, "status": row.status})
    db.commit()
    return {"id": row.id}


def own(db, key, user) -> LabProblem:
    row = lab_coding.find(db, key, teaching(user, db), user.sub)
    if row.author_id != user.sub:
        raise HTTPException(404, "Problem not found")
    return row


@router.put("/problems/{key}")
def change_problem(key: str, body: Problem, user=Depends(trainer), db: Session = Depends(get_db)):
    row = own(db, key, user)
    if body.batch not in teaching(user, db):
        raise HTTPException(404, "Batch unavailable")
    fill(row, body)
    record_audit(db, user, "lab.problem_changed", "lab_problem", row.id, {"title": row.title, "status": row.status})
    db.commit()
    return {"id": row.id}


@router.delete("/problems/{key}")
def remove_problem(key: str, user=Depends(trainer), db: Session = Depends(get_db)):
    """Removed when nobody has submitted, otherwise archived, so that the students' history stays."""
    row = own(db, key, user)
    used = db.scalar(select(LabProblemAttempt.id).filter_by(problem_id=key).limit(1))
    record_audit(db, user, "lab.problem_archived" if used else "lab.problem_deleted", "lab_problem", row.id, {"title": row.title})
    if used:
        row.status = "archived"
    else:
        db.delete(row)
    db.commit()
    return {"status": "archived" if used else "deleted"}


@router.post("/problems/{key}/try")
def try_problem(key: str, body: Attempt, user=Depends(trainer), runtime=Depends(provider), db: Session = Depends(get_db)):
    """The trainer's reference solution against every test, hidden ones included. Nothing is stored."""
    row = own(db, key, user)
    actor = dict(owner=hashlib.sha256(f"{user.college_id}:{user.sub}".encode()).hexdigest(), student=user.sub, batch=row.batch_id, program="Trainer")
    tests = [*row.samples, *row.hidden]
    done = lab_coding.execute(runtime, actor, row, body.language, body.source, [t["stdin"] for t in tests])
    if not done["built"]:
        return dict(verdict="Compilation error", message=done["message"], results=[])
    results = [dict(lab_coding.shown(r, t, row.memory_mb, i + 1), hidden=i >= len(row.samples)) for i, (r, t) in enumerate(zip(done["runs"], tests))]
    return dict(verdict=next((r["verdict"] for r in results if r["verdict"] != lab_coding.ACCEPTED), lab_coding.ACCEPTED), message=done["message"], results=results)


@router.get("/problems/{key}/results")
def problem_results(key: str, user=Depends(trainer), db: Session = Depends(get_db)):
    """The best attempt of each student in the trainer's batches."""
    allowed = teaching(user, db)
    lab_coding.find(db, key, allowed, user.sub)
    rows = db.execute(
        select(LabProblemAttempt, User.name).join(Student, Student.id == LabProblemAttempt.student_id).join(User, User.id == Student.user_id)
        .where(LabProblemAttempt.problem_id == key, Student.batch_id.in_(allowed), Student.id.in_(batch_students().with_only_columns(Student.id)))
        .order_by(LabProblemAttempt.created_at)).all()
    best = {}
    for row, name in rows:
        entry = best.setdefault(row.student_id, dict(student=row.student_id, name=name, attempts=0, best=None))
        entry["attempts"] += 1
        if entry["best"] is None or row.passed > entry["best"]["passed"]:
            entry["best"] = lab_coding.attempt(row)
    return {"students": list(best.values())}
