"""Opt-in local V2 API. No public signup or legacy training access changes yet."""
from pathlib import Path
import os
from uuid import uuid4
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from typing import Literal
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.engine import make_url
from core.config import settings
from core.database import get_db, db_url
from core.security import oauth2_scheme, get_current_user, TokenPayload
from models.v2 import foundation as f
from services.v2_foundation import PolicyError
from services.audit import record_audit

router = APIRouter(prefix="/v2", tags=["V2 foundation preview"])

def preview_enabled():
    url = make_url(db_url)
    return (os.getenv("IREP_V2_PREVIEW") == "1"
            and settings.ENVIRONMENT.lower() == "development"
            and settings.AUTH_PROVIDER.lower() == "local"
            and url.get_backend_name() == "sqlite"
            and Path(url.database or "").name == "irep_v2_phase1.db")

async def actor(token: str | None = Depends(oauth2_scheme),
                user: TokenPayload = Depends(get_current_user),
                db: Session = Depends(get_db)):
    if not preview_enabled():
        raise HTTPException(404, "V2 preview disabled")
    if not token:
        raise HTTPException(401, "Bearer token required")
    # Read the current DB role and tenant rather than trusting stale JWT claims.
    row = db.execute(select(f.users.c.id, f.users.c.role, f.users.c.college_id,
                            f.users.c.is_active).where(f.users.c.id == user.sub)).mappings().one_or_none()
    if not row or not row["is_active"]:
        raise HTTPException(401, "Account unavailable")
    return TokenPayload(sub=row["id"], role=row["role"], college_id=row["college_id"])

def staff(user=Depends(actor)):
    if user.role not in ("irep_admin", "super_admin"):
        raise HTTPException(403, "IREP staff required")
    return user

def role(user, expected):
    if user.role != expected:
        raise HTTPException(403, "Access denied")

class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")

class Review(Input):
    decision: Literal["verified", "correction", "rejected"]
    reason: str = Field(min_length=3, max_length=500)

class BatchIn(Input):
    program: str = Field(min_length=1, max_length=64)
    capacity: int = Field(gt=0, le=10000, strict=True)

class Assign(Input):
    trainer_id: str = Field(min_length=1, max_length=64)

class Allocate(Input):
    student_id: str = Field(min_length=1, max_length=64)
    transfer: bool = False

def change(db, user, action, entity, target, detail, work):
    try:
        result = work(db.connection())
        record_audit(db, user, "v2." + action, entity, target, detail)
        db.commit()
        return {"status": result or "ok", "id": target}
    except PolicyError as exc:
        db.rollback()
        raise HTTPException(409, str(exc)) from exc
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Conflicting or invalid record") from exc

@router.get("/admin/affiliations")
def affiliations(user=Depends(staff), db: Session = Depends(get_db)):
    return {"items": [dict(r) for r in db.execute(select(
        f.aff.c.user_id, f.users.c.name, f.aff.c.college_id, f.aff.c.branch_id,
        f.aff.c.register_no, f.aff.c.program, f.aff.c.study_year, f.aff.c.status
    ).join(f.users, f.users.c.id == f.aff.c.user_id).order_by(f.aff.c.user_id).limit(200)).mappings()]}

@router.post("/admin/affiliations/{student_id}/review")
def review(student_id: str, req: Review, user=Depends(staff), db: Session = Depends(get_db)):
    return change(db, user, "affiliation.review", "v2_affiliation", student_id,
        req.model_dump(), lambda c: f.review(c, user.sub, student_id, req.decision))

@router.get("/admin/batches")
def batches(user=Depends(staff), db: Session = Depends(get_db)):
    return {"items": [dict(r) for r in db.execute(select(f.batch).order_by(f.batch.c.id).limit(200)).mappings()]}

@router.get("/admin/trainers")
def trainers(user=Depends(staff), db: Session = Depends(get_db)):
    return {"items": [dict(r) for r in db.execute(select(f.users.c.id, f.users.c.name).where(
        f.users.c.role == "trainer", f.users.c.is_active.is_(True)).order_by(f.users.c.id).limit(200)).mappings()]}

@router.post("/admin/batches", status_code=201)
def create_batch(req: BatchIn, user=Depends(staff), db: Session = Depends(get_db)):
    bid = "v2b_" + uuid4().hex
    return change(db, user, "batch.create", "v2_batch", bid, req.model_dump(),
        lambda c: f.create_batch(c, user.sub, bid, req.program, req.capacity))

@router.post("/admin/batches/{batch_id}/trainers")
def assign(batch_id: str, req: Assign, user=Depends(staff), db: Session = Depends(get_db)):
    return change(db, user, "trainer.assign", "v2_batch", batch_id, req.model_dump(),
        lambda c: f.assign_trainer(c, user.sub, batch_id, req.trainer_id))

@router.post("/admin/batches/{batch_id}/enrollments")
def allocate(batch_id: str, req: Allocate, user=Depends(staff), db: Session = Depends(get_db)):
    return change(db, user, "student.allocate", "v2_batch", batch_id, req.model_dump(),
        lambda c: f.allocate(c, user.sub, req.student_id, batch_id, transfer=req.transfer))

@router.get("/student/onboarding")
def onboarding(user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    aff = db.execute(select(f.aff.c.status, f.aff.c.program, f.aff.c.college_id, f.aff.c.branch_id, f.aff.c.register_no, f.aff.c.study_year).where(
        f.aff.c.user_id == user.sub)).mappings().one_or_none()
    bid = db.scalar(select(f.enrollment.c.batch_id).where(f.enrollment.c.student_id == user.sub))
    eligible = bool(bid and f.student_access(db.connection(), user.sub, bid))
    return {"affiliation": dict(aff) if aff else None, "batch_id": bid if eligible else None,
            "allocation_eligible": eligible, "learning_enabled": eligible}

@router.get("/trainer/batches")
def my_batches(user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    rows = db.execute(select(f.batch).join(f.assignment, f.batch.c.id == f.assignment.c.batch_id)
        .where(f.assignment.c.trainer_id == user.sub, f.batch.c.active.is_(True))).mappings()
    return {"items": [dict(r) for r in rows]}

@router.get("/trainer/batches/{batch_id}/roster")
def roster(batch_id: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    if not f.trainer_access(db.connection(), user.sub, batch_id):
        raise HTTPException(404, "Batch not found")
    rows = db.execute(select(f.users.c.id, f.users.c.name, f.aff.c.program)
        .join(f.enrollment, f.enrollment.c.student_id == f.users.c.id)
        .join(f.aff, f.aff.c.user_id == f.users.c.id)
        .where(f.enrollment.c.batch_id == batch_id)).mappings().all()
    return {"items": [dict(r) for r in rows if f.student_access(db.connection(), r["id"], batch_id)]}


@router.get("/admin/batches/{batch_id}")
def batch_detail(batch_id: str, user=Depends(staff), db: Session = Depends(get_db)):
    batch = db.execute(select(f.batch).where(f.batch.c.id == batch_id)).mappings().one_or_none()
    if batch is None:
        raise HTTPException(404, "Batch not found")
    trainers = db.execute(select(f.users.c.id, f.users.c.name, f.users.c.is_active)
        .join(f.assignment, f.assignment.c.trainer_id == f.users.c.id)
        .where(f.assignment.c.batch_id == batch_id)).mappings().all()
    students = db.execute(select(f.users.c.id, f.users.c.name, f.aff.c.college_id, f.aff.c.status)
        .join(f.enrollment, f.enrollment.c.student_id == f.users.c.id)
        .join(f.aff, f.aff.c.user_id == f.users.c.id)
        .where(f.enrollment.c.batch_id == batch_id)).mappings().all()
    return {"batch": dict(batch), "trainers": [dict(r) for r in trainers],
            "students": [dict(r) for r in students],
            "available_seats": max(0, batch["capacity"] - len(students))}


# Registration is deliberately synthetic-only until real mail and evidence storage exist.
import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from sqlalchemy import delete, func
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from models.v2 import registration_challenges as challenges
from models.schema import User
from core.security import get_password_hash
from pydantic import SecretStr, field_validator

def registration_guard():
    if not preview_enabled() or (settings.NOTIFY_ADAPTER or "").lower() != "fake":
        raise HTTPException(404, "Local registration preview disabled")

class AffiliationIn(Input):
    college_id: str = Field(min_length=1, max_length=64)
    branch_id: str = Field(min_length=1, max_length=64)
    register_no: str = Field(min_length=1, max_length=64)
    program: Literal["AI and Data Science"]
    study_year: int = Field(ge=1, le=4, strict=True)
    evidence_ref: str = Field(min_length=3, max_length=120)

    @field_validator("register_no", "evidence_ref")
    @classmethod
    def clean(cls, v):
        v = v.strip()
        if not v or len(v) < 3:
            raise ValueError("Enter a valid demo reference")
        return v

class RegisterIn(AffiliationIn):
    name: str = Field(min_length=2, max_length=100)
    email: str = Field(min_length=5, max_length=255)
    password: SecretStr

    @field_validator("email")
    @classmethod
    def demo_email(cls, v):
        v = v.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid", v):
            raise ValueError("Use a fictional @example.invalid email")
        return v

    @field_validator("password")
    @classmethod
    def password_length(cls, v):
        if not 12 <= len(v.get_secret_value().encode("utf-8")) <= 72:
            raise ValueError("Use 12 to 72 UTF-8 bytes")
        return v

class ConfirmIn(Input):
    email: str = Field(min_length=5, max_length=255)
    code: SecretStr

def now_utc():
    return datetime.now(timezone.utc).replace(tzinfo=None)

def check_directory(db, req):
    valid = db.execute(select(f.colleges.c.id).join(f.branches,
        f.branches.c.college_id == f.colleges.c.id).where(
        f.colleges.c.id == req.college_id, f.colleges.c.status == "active",
        f.branches.c.id == req.branch_id)).first()
    if not valid:
        raise HTTPException(422, "Select a valid college and department")

@router.get("/registration/directory", dependencies=[Depends(registration_guard)])
def registration_directory(db: Session = Depends(get_db)):
    rows = db.execute(select(f.colleges.c.id.label("college_id"),
        f.colleges.c.name.label("college_name"), f.branches.c.id.label("branch_id"),
        f.branches.c.name.label("branch_name")).join(f.branches,
        f.branches.c.college_id == f.colleges.c.id).where(f.colleges.c.status == "active")
        .order_by(f.colleges.c.name, f.branches.c.name)).mappings()
    return {"items": [dict(r) for r in rows], "programs": ["AI and Data Science"]}

@router.post("/registration/start", dependencies=[Depends(registration_guard)])
def start_registration(req: RegisterIn, db: Session = Depends(get_db)):
    check_directory(db, req)
    if len(req.name.strip()) < 2:
        raise HTTPException(422, "Enter a name")
    if db.scalar(select(f.users.c.id).where(func.lower(f.users.c.email) == req.email)):
        raise HTTPException(409, "Demo account already exists")
    now = now_utc()
    token = secrets.token_urlsafe(24)
    details = req.model_dump(exclude={"password", "email"})
    details["name"] = req.name.strip()
    details["evidence_ref"] = "demo:" + req.evidence_ref
    values = dict(email=req.email, token_hash=hashlib.sha256(token.encode()).hexdigest(),
        password_hash=get_password_hash(req.password.get_secret_value()), details=details,
        expires_at=now + timedelta(minutes=10))
    # At most one live challenge per email. Expired challenges can be replaced.
    stmt = sqlite_insert(challenges).values(**values).on_conflict_do_update(
        index_elements=[challenges.c.email],
        set_={k:v for k,v in values.items() if k != "email"},
        where=challenges.c.expires_at <= now)
    if db.execute(stmt).rowcount != 1:
        db.rollback()
        raise HTTPException(429, "A code is already active. Use it or retry after ten minutes.")
    db.commit()
    # Local fake delivery only; never enable this path in production.
    print("[V2 LOCAL DEMO] Verification code for " + req.email + ": " + token, flush=True)
    return {"status": "confirmation_required", "expires_in": 600}

@router.post("/registration/confirm", dependencies=[Depends(registration_guard)], status_code=201)
def confirm_registration(req: ConfirmIn, db: Session = Depends(get_db)):
    email = req.email.strip().lower()
    code = req.code.get_secret_value().strip()
    if len(code) != 32:
        raise HTTPException(400, "Invalid or expired demo code")
    digest = hashlib.sha256(code.encode()).hexdigest()
    row = db.execute(select(challenges).where(challenges.c.email == email,
        challenges.c.token_hash == digest, challenges.c.expires_at > now_utc())).mappings().one_or_none()
    if not row:
        raise HTTPException(400, "Invalid or expired demo code")
    details = dict(row["details"])
    uid = "v2s_" + uuid4().hex
    try:
        # Conditional delete is the single-use claim; account and affiliation commit together.
        if db.execute(delete(challenges).where(challenges.c.email == email,
            challenges.c.token_hash == digest, challenges.c.expires_at > now_utc())).rowcount != 1:
            raise HTTPException(400, "Invalid or expired demo code")
        db.add(User(id=uid, email=email, name=details.pop("name"), role="student",
            college_id="irep_platform", hashed_password=row["password_hash"], is_active=True))
        db.flush()
        f.submit_affiliation(db.connection(), uid, **details, email_verified=True)
        record_audit(db, TokenPayload(sub=uid, role="student", college_id="irep_platform"),
            "v2.registration.demo_confirmed", "v2_affiliation", uid,
            {"verification_mode": "local_fake"}, college_id=details["college_id"])
        db.commit()
    except (IntegrityError, PolicyError) as exc:
        db.rollback()
        raise HTTPException(409, "Account or affiliation conflicts with an existing record") from exc
    return {"status": "pending", "id": uid}

@router.post("/student/affiliation/correction", dependencies=[Depends(registration_guard)])
def correct_affiliation(req: AffiliationIn, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    check_directory(db, req)
    old = db.execute(select(f.aff.c.status).where(f.aff.c.user_id == user.sub)).scalar_one_or_none()
    if old not in ("correction", "rejected"):
        raise HTTPException(409, "No correction requested")
    details = req.model_dump()
    details["evidence_ref"] = "demo:" + req.evidence_ref
    return change(db, user, "affiliation.correct", "v2_affiliation", user.sub,
        {"college_id": req.college_id}, lambda c: f.submit_affiliation(c, user.sub,
            **details, email_verified=True))


# V2 course authoring and learning; all authorization is server-side.
from models.v2 import courses

class CourseIn(Input):
    batch_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(min_length=1, max_length=2000)

class ModuleIn(Input):
    title: str = Field(min_length=1, max_length=160)

class LessonIn(ModuleIn):
    content: str = Field(min_length=1, max_length=20000)

def course_read(work):
    try:
        return work()
    except PolicyError as exc:
        raise HTTPException(404, "Course not available") from exc

@router.get("/trainer/courses")
def trainer_courses(user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    return {"items": course_read(lambda: courses.trainer_list(db.connection(), user.sub))}

@router.post("/trainer/courses", status_code=201)
def create_course(req: CourseIn, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    cid = "v2c_" + uuid4().hex
    return change(db, user, "course.create", "v2_course", cid, {"batch_id": req.batch_id},
        lambda c: courses.create(c, user.sub, cid, req.batch_id, req.title, req.description))

@router.get("/trainer/courses/{course_id}")
def trainer_course(course_id: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    return course_read(lambda: courses.detail(db.connection(), user.sub, course_id))

@router.post("/trainer/courses/{course_id}/modules", status_code=201)
def add_module(course_id: str, req: ModuleIn, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    mid = "v2m_" + uuid4().hex
    return change(db, user, "course.module", "v2_module", mid, {"course_id": course_id},
        lambda c: courses.add_module(c, user.sub, course_id, mid, req.title))

@router.post("/trainer/courses/{course_id}/modules/{module_id}/lessons", status_code=201)
def add_lesson(course_id: str, module_id: str, req: LessonIn, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    lid = "v2l_" + uuid4().hex
    return change(db, user, "course.lesson", "v2_lesson", lid, {"course_id": course_id, "module_id": module_id},
        lambda c: courses.add_lesson(c, user.sub, course_id, module_id, lid, req.title, req.content))

@router.post("/trainer/courses/{course_id}/publish")
def publish_course(course_id: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    return change(db, user, "course.publish", "v2_course", course_id, {},
        lambda c: courses.publish(c, user.sub, course_id))

@router.get("/student/courses")
def student_courses(user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    def rows():
        c=db.connection()
        items=courses.student_list(c,user.sub)
        for item in items:
            detail=courses.detail(c,user.sub,item["id"],student=True)
            lessons=[l for m in detail["modules"] for l in m["lessons"]]
            item["lesson_count"]=len(lessons)
            item["completed_count"]=sum(bool(l.get("completed")) for l in lessons)
        return items
    return {"items":course_read(rows)}

@router.get("/student/courses/{course_id}")
def student_course(course_id: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    return course_read(lambda: courses.detail(db.connection(), user.sub, course_id, student=True))

@router.post("/student/courses/{course_id}/lessons/{lesson_id}/complete")
def complete_lesson(course_id: str, lesson_id: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    return change(db, user, "lesson.complete", "v2_lesson", lesson_id, {"course_id": course_id},
        lambda c: courses.complete(c, user.sub, course_id, lesson_id))


# V2 coding lab. Never send hidden test data or fake grades to a learner.
from models.v2 import coding
from services.judge0_service import get_execution_engine, RunnerBusy, UNAVAILABLE

class ProblemIn(Input):
    batch_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=160)
    description: str = Field(min_length=1, max_length=10000)
    difficulty: Literal["Easy","Medium","Hard"]

class CaseIn(Input):
    input_data: str = Field(max_length=4000)
    expected_output: str = Field(max_length=4000)
    hidden: bool

class CodeIn(Input):
    language: Literal["python","cpp","java","javascript"]
    source: str = Field(min_length=1, max_length=30000)

@router.get("/trainer/coding")
def trainer_problems(user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    return {"items": course_read(lambda: coding.listing(db.connection(), user.sub, True))}

@router.post("/trainer/coding", status_code=201)
def create_problem(req: ProblemIn, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    pid = "v2p_" + uuid4().hex
    return change(db, user, "coding.create", "v2_problem", pid, {"batch_id": req.batch_id},
        lambda c: coding.create(c, user.sub, pid, req.batch_id, req.title, req.description, req.difficulty))

@router.get("/trainer/coding/{pid}")
def trainer_problem(pid: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    return course_read(lambda: coding.detail(db.connection(), user.sub, pid, True))

@router.post("/trainer/coding/{pid}/cases", status_code=201)
def add_coding_case(pid: str, req: CaseIn, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    return change(db, user, "coding.case", "v2_problem", pid, {},
        lambda c: coding.add_case(c, user.sub, pid, req.input_data, req.expected_output, req.hidden))

@router.post("/trainer/coding/{pid}/publish")
def publish_problem(pid: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    return change(db, user, "coding.publish", "v2_problem", pid, {},
        lambda c: coding.publish(c, user.sub, pid))

@router.get("/trainer/coding/{pid}/submissions")
def trainer_coding_history(pid: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "trainer")
    return {"items": course_read(lambda: coding.history(db.connection(), user.sub, pid, True))}

@router.get("/student/coding")
def student_problems(user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    return {"items": course_read(lambda: coding.listing(db.connection(), user.sub)),
            "runner": "judge0" if get_execution_engine().runs_real_code else "ungraded"}

@router.get("/student/coding/{pid}")
def student_problem(pid: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    return course_read(lambda: coding.detail(db.connection(), user.sub, pid))

@router.get("/student/coding/{pid}/submissions")
def student_coding_history(pid: str, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    return {"items": course_read(lambda: coding.history(db.connection(), user.sub, pid))}

@router.post("/student/coding/{pid}/submit", status_code=201)
def submit_v2_code(pid: str, req: CodeIn, user=Depends(actor), db: Session = Depends(get_db)):
    role(user, "student")
    runner = get_execution_engine()
    sid = "v2sub_" + uuid4().hex
    try:
        tests = coding.submit(db.connection(), user.sub, pid, sid, req.language, req.source, runner.runs_real_code)
        record_audit(db, user, "v2.coding.submit", "v2_submission", sid, {"problem_id": pid})
        db.commit()
    except PolicyError as exc:
        db.rollback()
        raise HTTPException(409, str(exc)) from exc
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Conflicting submission") from exc
    if not runner.runs_real_code:
        return {"id": sid, "status": "Ungraded", "passed": None, "total": None}
    # Release all database locks before making a potentially slow sandbox request.
    # No host exec, no hidden-case outputs, and no simulated verdict.
    status, passed, total = "Unavailable", None, None
    try:
        result = runner.execute_suite(req.source, req.language, tests, time_limit_ms=2000, memory_limit_mb=256)
        if (result.status != UNAVAILABLE and result.tests_total == len(tests)
                and 0 <= result.tests_passed <= result.tests_total):
            status, passed, total = result.status, result.tests_passed, result.tests_total
    except RunnerBusy:
        status = "Unavailable"
    except Exception:
        # Provider errors are not a learner's wrong answer.
        status = "Unavailable"
    coding.finish(db.connection(), sid, status, passed, total)
    db.commit()
    # Recheck scope following execution; a transfer may have occurred.
    if not f.student_access(db.connection(), user.sub, db.scalar(select(coding.problem.c.batch_id).where(coding.problem.c.id == pid))):
        raise HTTPException(404, "Problem not available")
    return {"id": sid, "status": status, "passed": passed, "total": total}


# V2 timed practice assessments
from models.v2 import assessments as v2_assessments

class AssessmentIn(Input):
    batch_id: str = Field(min_length=1,max_length=64)
    title: str = Field(min_length=1,max_length=160)
    description: str = Field(min_length=1,max_length=2000)
    duration_minutes: int = Field(ge=1,le=180,strict=True)

class QuestionIn(Input):
    prompt: str = Field(min_length=1,max_length=2000)
    options: list[str] = Field(min_length=4,max_length=4)
    correct: int = Field(ge=0,le=3,strict=True)
    marks: int = Field(ge=1,le=10,strict=True)

class AnswerIn(Input):
    question_id: str = Field(min_length=1,max_length=64)
    choice: int = Field(ge=0,le=3,strict=True)

@router.get("/trainer/assessments")
def trainer_assessments_v2(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return {"items":course_read(lambda:v2_assessments.listing(db.connection(),user.sub,True))}

@router.post("/trainer/assessments",status_code=201)
def create_assessment_v2(req:AssessmentIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    tid="v2a_"+uuid4().hex
    return change(db,user,"assessment.create","v2_assessment",tid,{"batch_id":req.batch_id},
        lambda c:v2_assessments.create(c,user.sub,tid,req.batch_id,req.title,req.description,req.duration_minutes))

@router.get("/trainer/assessments/{tid}")
def trainer_assessment_v2(tid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return course_read(lambda:v2_assessments.trainer_detail(db.connection(),user.sub,tid))

@router.post("/trainer/assessments/{tid}/questions",status_code=201)
def add_question_v2(tid:str,req:QuestionIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return change(db,user,"assessment.question","v2_assessment",tid,{},
        lambda c:v2_assessments.add_question(c,user.sub,tid,req.prompt,req.options,req.correct,req.marks))

@router.post("/trainer/assessments/{tid}/publish")
def publish_assessment_v2(tid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return change(db,user,"assessment.publish","v2_assessment",tid,{},
        lambda c:v2_assessments.publish(c,user.sub,tid))

@router.get("/trainer/assessments/{tid}/results")
def results_assessment_v2(tid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return {"items":course_read(lambda:v2_assessments.results(db.connection(),user.sub,tid))}

@router.get("/student/assessments")
def student_assessments_v2(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return {"items":course_read(lambda:v2_assessments.listing(db.connection(),user.sub))}

def attempt_change(db,user,tid,action,work):
    try:
        result=work(db.connection())
        record_audit(db,user,"v2.assessment."+action,"v2_attempt",result["id"],{"test_id":tid,"status":result["status"]})
        db.commit()
        return result
    except (PolicyError,IntegrityError) as exc:
        db.rollback()
        raise HTTPException(409,"Assessment unavailable or invalid attempt") from exc

@router.post("/student/assessments/{tid}/start")
def start_assessment_v2(tid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return attempt_change(db,user,tid,"start",lambda c:v2_assessments.start(c,user.sub,tid,"v2at_"+uuid4().hex))

@router.post("/student/assessments/{tid}/answer")
def answer_assessment_v2(tid:str,req:AnswerIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return attempt_change(db,user,tid,"answer",lambda c:v2_assessments.act(c,user.sub,tid,"answer",req.question_id,req.choice))

@router.post("/student/assessments/{tid}/submit")
def submit_assessment_v2(tid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return attempt_change(db,user,tid,"submit",lambda c:v2_assessments.act(c,user.sub,tid,"submit"))


# V2 live classroom: local scheduling and manual attendance, not a video provider.
from datetime import datetime as V2DateTime
from models.v2 import classroom

class LiveScheduleIn(Input):
    batch_id: str = Field(min_length=1,max_length=64)
    title: str = Field(min_length=1,max_length=160)
    agenda: str = Field(min_length=1,max_length=3000)
    starts_at: V2DateTime
    duration_minutes: int = Field(ge=5,le=180,strict=True)

class AttendanceIn(Input):
    student_id: str = Field(min_length=1,max_length=64)
    status: Literal["Present","Absent","Excused"]
    reason: str = Field(min_length=1,max_length=500)

@router.get("/trainer/live")
def v2_trainer_sessions(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return {"items":course_read(lambda:classroom.listing(db.connection(),user.sub,True))}

@router.post("/trainer/live",status_code=201)
def v2_schedule(req:LiveScheduleIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    sid="v2live_"+uuid4().hex
    return change(db,user,"live.schedule","v2_session",sid,{"batch_id":req.batch_id},
        lambda c:classroom.schedule(c,user.sub,sid,req.batch_id,req.title,req.agenda,req.starts_at,req.duration_minutes))

@router.get("/trainer/live/{sid}")
def v2_live_detail(sid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return course_read(lambda:classroom.details(db.connection(),user.sub,sid))

@router.post("/trainer/live/{sid}/start")
def v2_live_start(sid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return change(db,user,"live.start","v2_session",sid,{},lambda c:classroom.start(c,user.sub,sid))

@router.post("/trainer/live/{sid}/end")
def v2_live_end(sid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return change(db,user,"live.end","v2_session",sid,{},lambda c:classroom.close(c,user.sub,sid))

@router.post("/trainer/live/{sid}/cancel")
def v2_live_cancel(sid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return change(db,user,"live.cancel","v2_session",sid,{},lambda c:classroom.close(c,user.sub,sid,cancel=True))

@router.post("/trainer/live/{sid}/attendance")
def v2_live_attendance(sid:str,req:AttendanceIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return change(db,user,"live.manual_attendance","v2_session",sid,req.model_dump(),
        lambda c:classroom.attendance(c,user.sub,sid,req.student_id,req.status,req.reason))

@router.get("/student/live")
def v2_student_sessions(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return {"items":course_read(lambda:classroom.listing(db.connection(),user.sub))}

@router.post("/student/live/{sid}/join")
def v2_live_join(sid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return change(db,user,"live.preview_join","v2_session",sid,{},lambda c:classroom.join(c,user.sub,sid))


# Local V2 lab entitlement preview. No adapter calls or resource provisioning.
from models.v2 import labs as v2_labs

class LabIn(Input):
    batch_id: str = Field(min_length=1,max_length=64)
    title: str = Field(min_length=1,max_length=160)
    instructions: str = Field(min_length=1,max_length=10000)
    kind: Literal["cpu","gpu"]
    session_minutes: int = Field(ge=5,le=120,strict=True)

@router.get("/trainer/labs")
def v2_trainer_labs(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return {"items":course_read(lambda:v2_labs.listing(db.connection(),user.sub,True))}

@router.post("/trainer/labs",status_code=201)
def v2_create_lab(req:LabIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    lid="v2lab_"+uuid4().hex
    return change(db,user,"lab.create","v2_lab",lid,{"batch_id":req.batch_id},
        lambda c:v2_labs.create(c,user.sub,lid,req.batch_id,req.title,req.instructions,req.kind,req.session_minutes))

@router.post("/trainer/labs/{lid}/publish")
def v2_publish_lab(lid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return change(db,user,"lab.publish","v2_lab",lid,{},lambda c:v2_labs.publish(c,user.sub,lid))

@router.get("/trainer/labs/{lid}/usage")
def v2_lab_usage(lid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return {"items":course_read(lambda:v2_labs.trainer_usage(db.connection(),user.sub,lid))}

@router.get("/student/labs")
def v2_student_labs(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return {"items":course_read(lambda:v2_labs.listing(db.connection(),user.sub)),
            **course_read(lambda:v2_labs.overview(db.connection(),user.sub))}

def v2_lab_session_change(db,user,action,work):
    try:
        result=work(db.connection())
        record_audit(db,user,"v2.lab."+action,"v2_lab_session",result["id"],{"mode":"preview"})
        db.commit()
        return result
    except PolicyError as exc:
        db.rollback()
        raise HTTPException(409,str(exc)) from exc
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409,"Conflicting lab session") from exc

@router.post("/student/labs/{lid}/launch")
def v2_launch_lab(lid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return v2_lab_session_change(db,user,"launch",lambda c:v2_labs.launch(c,user.sub,lid,"v2ls_"+uuid4().hex))

@router.post("/student/lab-sessions/{sid}/stop")
def v2_stop_lab(sid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return v2_lab_session_change(db,user,"stop",lambda c:v2_labs.stop(c,user.sub,sid))


# Read-only V2 evidence preview: no college-owned score configuration or hiring decisions.
from models.v2 import readiness as v2_readiness

@router.get("/student/readiness")
def v2_student_readiness(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return course_read(lambda:v2_readiness.report(db.connection(),user.sub))

@router.get("/trainer/batches/{batch_id}/readiness")
def v2_trainer_readiness(batch_id:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"trainer")
    return {"items":course_read(lambda:v2_readiness.batch_reports(db.connection(),user.sub,batch_id))}


from fastapi import Query

@router.get("/college/readiness")
def v2_college_readiness(offset:int=Query(0,ge=0),limit:int=Query(50,ge=1,le=100),
                         user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_college_viewer")
    return course_read(lambda:v2_readiness.college_reports(db.connection(),user.sub,offset,limit))

@router.get("/college/readiness/{student_id}")
def v2_college_student_readiness(student_id:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_college_viewer")
    return course_read(lambda:v2_readiness.college_detail(db.connection(),user.sub,student_id))


# Local employer sign-up and opt-in candidate discovery.
from models.v2 import recruitment

class EmployerIn(Input):
    name: str = Field(min_length=2,max_length=100)
    email: str = Field(min_length=5,max_length=255)
    password: SecretStr
    company: str = Field(min_length=2,max_length=160)
    evidence_ref: str = Field(min_length=3,max_length=160)

class EmployerReviewIn(Input):
    decision: Literal["verified","rejected","suspended"]
    reason: str = Field(min_length=3,max_length=500)

class ShareIn(Input):
    skills: str = Field(min_length=1,max_length=1000)
    consent: Literal[True]

class CandidateRequestIn(Input):
    candidate_id: str = Field(min_length=1,max_length=64)
    job_title: str = Field(min_length=1,max_length=160)
    message: str = Field(min_length=1,max_length=1000)

@router.post("/employer-registration",dependencies=[Depends(registration_guard)],status_code=201)
def v2_employer_registration(req:EmployerIn,db:Session=Depends(get_db)):
    email=req.email.strip().lower()
    password=req.password.get_secret_value()
    if not re.fullmatch(r"[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid",email) or not 12<=len(password.encode("utf-8"))<=72 or len(req.name.strip())<2:
        raise HTTPException(422,"Use fictional email, name and password (12–72 bytes)")
    if db.scalar(select(func.count()).select_from(recruitment.employer))>=30:
        raise HTTPException(429,"Local demo employer limit reached")
    uid="v2emp_"+uuid4().hex
    try:
        db.add(User(id=uid,email=email,name=req.name.strip(),role="v2_employer",
            college_id="irep_platform",hashed_password=get_password_hash(password),is_active=True))
        db.flush()
        recruitment.register(db.connection(),uid,req.company,"demo:"+req.evidence_ref)
        record_audit(db,TokenPayload(sub=uid,role="v2_employer",college_id="irep_platform"),
            "v2.employer.register","v2_employer",uid,{"mode":"synthetic"})
        db.commit()
    except (PolicyError,IntegrityError) as exc:
        db.rollback()
        raise HTTPException(409,"Invalid or conflicting demo registration") from exc
    return {"status":"pending"}

@router.get("/admin/employers")
def v2_employers(user=Depends(staff),db:Session=Depends(get_db)):
    return {"items":course_read(lambda:recruitment.admin_list(db.connection(),user.sub))}

@router.post("/admin/employers/{uid}/review")
def v2_employer_review(uid:str,req:EmployerReviewIn,user=Depends(staff),db:Session=Depends(get_db)):
    return change(db,user,"employer.review","v2_employer",uid,req.model_dump(),
        lambda c:recruitment.review(c,user.sub,uid,req.decision,req.reason))

@router.get("/employer/status")
def v2_employer_status(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_employer")
    return course_read(lambda:recruitment.employer_status(db.connection(),user.sub))

@router.get("/employer/candidates")
def v2_candidates(offset:int=Query(0,ge=0),limit:int=Query(50,ge=1,le=50),user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_employer")
    return {"items":course_read(lambda:recruitment.discover(db.connection(),user.sub,offset,limit))}

@router.get("/employer/requests")
def v2_employer_requests(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_employer")
    return {"items":course_read(lambda:recruitment.employer_requests(db.connection(),user.sub))}

@router.post("/employer/requests",status_code=201)
def v2_candidate_request(req:CandidateRequestIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_employer")
    rid="v2req_"+uuid4().hex
    return change(db,user,"recruitment.request","v2_request",rid,{},
        lambda c:recruitment.request_candidate(c,user.sub,rid,req.candidate_id,req.job_title,req.message))

@router.get("/student/recruitment-profile")
def v2_profile(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return course_read(lambda:recruitment.profile_status(db.connection(),user.sub))

@router.post("/student/recruitment-profile/share")
def v2_share(req:ShareIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return change(db,user,"recruitment.share","v2_profile",user.sub,{"consent_version":"demo-v1"},
        lambda c:recruitment.share(c,user.sub,req.skills,req.consent))

@router.post("/student/recruitment-profile/revoke")
def v2_revoke(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return change(db,user,"recruitment.revoke","v2_profile",user.sub,{},lambda c:recruitment.revoke(c,user.sub))

@router.get("/college/recruitment-requests")
def v2_college_requests(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_college_viewer")
    return {"items":course_read(lambda:recruitment.college_requests(db.connection(),user.sub))}


class CollegeRecruitmentDecision(Input):
    decision: Literal["forwarded","rejected"]

class StudentRecruitmentDecision(Input):
    decision: Literal["accepted","declined"]

@router.post("/college/recruitment-requests/{rid}/decision")
def v2_college_recruitment_decision(rid:str,req:CollegeRecruitmentDecision,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_college_viewer")
    return change(db,user,"recruitment.college_decision","v2_request",rid,req.model_dump(),
        lambda c:recruitment.college_decision(c,user.sub,rid,req.decision))

@router.get("/student/recruitment-requests")
def v2_student_recruitment_requests(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return {"items":course_read(lambda:recruitment.student_requests(db.connection(),user.sub))}

@router.post("/student/recruitment-requests/{rid}/decision")
def v2_student_recruitment_decision(rid:str,req:StudentRecruitmentDecision,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return change(db,user,"recruitment.student_decision","v2_request",rid,req.model_dump(),
        lambda c:recruitment.student_decision(c,user.sub,rid,req.decision))

@router.post("/employer/requests/{rid}/withdraw")
def v2_employer_withdraw(rid:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_employer")
    return change(db,user,"recruitment.employer_withdraw","v2_request",rid,{},
        lambda c:recruitment.employer_withdraw(c,user.sub,rid))


# Synthetic parent account linking. Never use this to establish real guardianship.
from models.v2 import parents as v2_parents

class ParentLinkIn(Input):
    code: SecretStr
    consent: Literal[True]

@router.post("/parent/link-code")
def v2_parent_link_code(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_parent_viewer")
    try:
        result=v2_parents.issue(db.connection(),user.sub)
        record_audit(db,user,"v2.parent.code_issued","v2_parent_link",user.sub,{})
        db.commit()
        return result
    except (PolicyError,IntegrityError) as exc:
        db.rollback()
        raise HTTPException(409,"Cannot issue linking code") from exc

@router.get("/student/parent-links")
def v2_student_parent_links(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return {"items":course_read(lambda:v2_parents.student_links(db.connection(),user.sub))}

@router.post("/student/parent-links/approve")
def v2_parent_approve(req:ParentLinkIn,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return change(db,user,"parent.approve","v2_parent_link",user.sub,{"consent_version":"demo-v1"},
        lambda c:v2_parents.approve(c,user.sub,req.code.get_secret_value().strip(),req.consent))

@router.post("/student/parent-links/{parent_id}/revoke")
def v2_parent_revoke(parent_id:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    return change(db,user,"parent.revoke","v2_parent_link",user.sub,{"parent_id":parent_id},
        lambda c:v2_parents.revoke(c,user.sub,parent_id))

@router.get("/parent/students")
def v2_parent_students(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_parent_viewer")
    return {"items":course_read(lambda:v2_parents.children(db.connection(),user.sub))}

@router.get("/parent/students/{student_id}")
def v2_parent_report(student_id:str,user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"v2_parent_viewer")
    return course_read(lambda:v2_parents.report(db.connection(),user.sub,student_id))


# V2 platform administration: synthetic local records only.
from models.schema import College, Branch
from models.v2 import parents as admin_parents
from services.v2_admin import overview as admin_overview, check_account_state, MANAGED_ROLES
from core.active_users import invalidate as invalidate_user_state

class AdminCollegeIn(Input):
    name: str = Field(min_length=2,max_length=160)
    code: str = Field(min_length=2,max_length=32)
    department: str = Field(min_length=2,max_length=128)
    department_code: str = Field(min_length=2,max_length=32)

class AdminDepartmentIn(Input):
    name: str = Field(min_length=2,max_length=128)
    code: str = Field(min_length=2,max_length=32)

class AdminAccountIn(Input):
    name: str = Field(min_length=2,max_length=100)
    email: str = Field(min_length=5,max_length=255)
    password: SecretStr
    account_role: Literal["trainer","v2_college_viewer","v2_parent_viewer"]
    college_id: str | None = Field(default=None,max_length=64)

class AdminStateIn(Input):
    active: bool = Field(strict=True)
    reason: str = Field(min_length=3,max_length=500)

def admin_text(value,min_len=2):
    value=value.strip()
    if len(value)<min_len:
        raise PolicyError("Invalid text")
    return value

def admin_code(value):
    value=value.strip().upper()
    if not re.fullmatch(r"[A-Z0-9_-]{2,32}",value):
        raise PolicyError("Use 2–32 letters, digits, underscores or hyphens for codes")
    return value

@router.get("/admin/overview")
def v2_admin_overview(user=Depends(staff),db:Session=Depends(get_db)):
    return admin_overview(db.connection(),f,user.sub,courses,coding,v2_assessments,classroom,v2_labs,recruitment,admin_parents)

@router.get("/admin/directory")
def v2_admin_directory(user=Depends(staff),db:Session=Depends(get_db)):
    colleges=[dict(r) for r in db.execute(select(f.colleges.c.id,f.colleges.c.name,
        f.colleges.c.code,f.colleges.c.status).order_by(f.colleges.c.name)).mappings()]
    departments=[dict(r) for r in db.execute(select(f.branches.c.id,f.branches.c.college_id,
        f.branches.c.name,f.branches.c.code).order_by(f.branches.c.name)).mappings()]
    return {"colleges":colleges,"departments":departments}

@router.post("/admin/directory/colleges",status_code=201)
def v2_admin_create_college(req:AdminCollegeIn,user=Depends(staff),db:Session=Depends(get_db)):
    cid="v2col_"+uuid4().hex
    def work(c):
        name=admin_text(req.name);code=admin_code(req.code)
        dept=admin_text(req.department);dept_code=admin_code(req.department_code)
        if c.scalar(select(f.colleges.c.id).where(func.lower(f.colleges.c.name)==name.lower())):
            raise PolicyError("College name already exists")
        db.add(College(id=cid,college_id=cid,name=name,code=code,status="active"))
        db.flush()
        db.add(Branch(id="v2dept_"+uuid4().hex,college_id=cid,name=dept,code=dept_code))
        db.flush()
        return "created"
    return change(db,user,"directory.college_create","v2_college",cid,{"mode":"synthetic"},work)

@router.post("/admin/directory/colleges/{cid}/departments",status_code=201)
def v2_admin_add_department(cid:str,req:AdminDepartmentIn,user=Depends(staff),db:Session=Depends(get_db)):
    did="v2dept_"+uuid4().hex
    def work(c):
        f._lock(c,f.colleges,f.colleges.c.id,cid)
        college=f._row(c,f.colleges,f.colleges.c.id==cid)
        if college["status"]!="active":
            raise PolicyError("Active college required")
        name=admin_text(req.name);code=admin_code(req.code)
        if c.scalar(select(f.branches.c.id).where(f.branches.c.college_id==cid,
                (func.lower(f.branches.c.name)==name.lower()) | (func.upper(f.branches.c.code)==code))):
            raise PolicyError("Department already exists")
        db.add(Branch(id=did,college_id=cid,name=name,code=code))
        db.flush()
        return "created"
    return change(db,user,"directory.department_create","v2_department",did,{"college_id":cid},work)

@router.get("/admin/accounts")
def v2_admin_accounts(offset:int=Query(0,ge=0),limit:int=Query(50,ge=1,le=100),
                      user=Depends(staff),db:Session=Depends(get_db)):
    cond=func.lower(f.users.c.email).like("%@example.invalid")
    total=db.scalar(select(func.count()).select_from(f.users).where(cond))
    rows=db.execute(select(f.users.c.id,f.users.c.name,f.users.c.email,f.users.c.role,
        f.users.c.college_id,f.users.c.is_active).where(cond).order_by(f.users.c.id)
        .offset(offset).limit(limit)).mappings()
    return {"items":[dict(r) for r in rows],"total":total}

@router.post("/admin/accounts",status_code=201)
def v2_admin_create_account(req:AdminAccountIn,user=Depends(staff),db:Session=Depends(get_db)):
    uid="v2user_"+uuid4().hex
    def work(c):
        email=req.email.strip().lower();password=req.password.get_secret_value()
        if not re.fullmatch(r"[a-z0-9][a-z0-9._+-]{0,100}@example[.]invalid",email):
            raise PolicyError("Use a fictional @example.invalid email")
        if not 12<=len(password.encode("utf-8"))<=72:
            raise PolicyError("Password must contain 12–72 UTF-8 bytes")
        cid="irep_platform"
        if req.account_role=="v2_college_viewer":
            college=f._row(c,f.colleges,f.colleges.c.id==req.college_id)
            if not college or college["status"]!="active":
                raise PolicyError("Select an active college")
            cid=college["id"]
        elif req.college_id:
            raise PolicyError("Trainer and parent accounts are platform accounts")
        db.add(User(id=uid,email=email,name=admin_text(req.name),role=req.account_role,
            college_id=cid,hashed_password=get_password_hash(password),is_active=True))
        db.flush()
        return "created"
    return change(db,user,"account.create","v2_user",uid,{"role":req.account_role},work)

@router.post("/admin/accounts/{uid}/state")
def v2_admin_account_state(uid:str,req:AdminStateIn,user=Depends(staff),db:Session=Depends(get_db)):
    def work(c):
        row=check_account_state(c,f,user.sub,uid,req.active)
        if not row["email"].lower().endswith("@example.invalid"):
            raise PolicyError("Only fictional accounts may be changed")
        admin_text(req.reason,3)
        target=db.get(User,uid)
        target.is_active=req.active
        db.flush()
        return "active" if req.active else "inactive"
    result=change(db,user,"account.state","v2_user",uid,req.model_dump(),work)
    invalidate_user_state([uid])
    return result


@router.get("/student/dashboard")
def v2_student_dashboard(user=Depends(actor),db:Session=Depends(get_db)):
    role(user,"student")
    c=db.connection()
    report=v2_readiness.report(c,user.sub)
    bid=report["batch_id"]
    solved=0
    sessions=[]
    if bid and f.student_access(c,user.sub,bid):
        solved=c.scalar(select(func.count(func.distinct(coding.sub.c.problem_id)))
            .select_from(coding.sub.join(coding.problem,coding.problem.c.id==coding.sub.c.problem_id))
            .where(coding.sub.c.student_id==user.sub,coding.sub.c.status=="Accepted",
                   coding.sub.c.total>0,coding.sub.c.passed==coding.sub.c.total,
                   coding.problem.c.batch_id==bid,coding.problem.c.status=="published")) or 0
        sessions=classroom.listing(c,user.sub)
    return {"readiness":report,"problems_solved":solved,
            "sessions":[s for s in sessions if s["status"] in ("scheduled","live")][:10],
            "courses":courses.student_list(c,user.sub),"assessments":v2_assessments.listing(c,user.sub)}
