"""IREP staff controls program and training assignments."""

import uuid

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import PLATFORM_TENANT
from models.schema import Batch, BatchTrainer, Branch, College, EmployerProfile, ProgramBatch, Student, StudentApplication, Trainer, TrainingProgram, User
from routers.student_onboarding import department
from core.staff_scope import staff_only
from services.audit import record_audit
from services.cohort_naming import AUTO_COHORT, cohort_name, cohort_number, cohort_reference, next_cohort_name, YEAR, DEMO_NAMES
from services.discussion_access import add_allocated_student
from services.notifications import notify_user
from services.training_scope import active_batch_trainers, reserve_program_seat

router = APIRouter(prefix="/admin/training", tags=["Training administration"], dependencies=[Depends(staff_only)])
PROGRAM_BRANCH = "branch_irep_training"


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ProgramIn(Input):
    name: str = Field(min_length=2, max_length=128)
    track: str = Field(min_length=2, max_length=64)


class BatchIn(Input):
    name: str = Field(min_length=2, max_length=128)
    short_name: str = Field(min_length=2, max_length=32)
    semester: int = Field(ge=2, le=7, strict=True)
    academic_year: str = Field(pattern=r"^\d{4}-\d{2}$")
    capacity: int = Field(ge=1, le=1000, strict=True)

    @field_validator("academic_year")
    @classmethod
    def consecutive_years(cls, value):
        if (int(value[:4]) + 1) % 100 != int(value[-2:]):
            raise ValueError("Enter consecutive academic years")
        return value


def uid(prefix):
    return f"{prefix}_{uuid.uuid4().hex}"


def commit(db):
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "A conflicting record already exists. Refresh and try again.") from exc


@router.get("/overview")
def overview(db: Session = Depends(get_db)):
    return {
        "colleges": db.scalar(select(func.count()).select_from(College).where(College.id != PLATFORM_TENANT)),
        "students": db.scalar(select(func.count()).select_from(Student)),
        "trainers": db.scalar(select(func.count()).select_from(Trainer)),
        "programs": db.scalar(select(func.count()).select_from(TrainingProgram)),
        "program_batches": db.scalar(select(func.count()).select_from(ProgramBatch)),
        "pending_applications": db.scalar(select(func.count()).select_from(StudentApplication).where(StudentApplication.status == "pending")),
        "pending_employers": db.scalar(select(func.count()).select_from(EmployerProfile).where(EmployerProfile.status == "pending")),
    }


@router.get("/programs")
def programs(db: Session = Depends(get_db)):
    return {"programs": [{"id": p.id, "name": p.name, "track": p.track}
                         for p in db.scalars(select(TrainingProgram).order_by(TrainingProgram.name))]}


@router.post("/programs", status_code=201)
def create_program(req: ProgramIn, user=Depends(staff_only), db: Session = Depends(get_db)):
    if db.scalar(select(TrainingProgram.id).where(func.lower(TrainingProgram.name) == req.name.lower())):
        raise HTTPException(409, "A program with that name already exists")
    program = TrainingProgram(id=uid("prg"), name=req.name, track=req.track)
    db.add(program)
    record_audit(db, user, "training.program_created", "training_program", program.id)
    commit(db)
    return {"id": program.id}


@router.get("/programs/{program_id}/batches")
def batches(program_id: str, db: Session = Depends(get_db)):
    if db.get(TrainingProgram, program_id) is None:
        raise HTTPException(404, "Program not found")
    counts = (select(Student.batch_id, func.count().label("enrolled"))
              .group_by(Student.batch_id).subquery())
    rows = db.execute(
        select(ProgramBatch, Batch, func.coalesce(counts.c.enrolled, 0))
        .join(Batch, Batch.id == ProgramBatch.batch_id)
        .outerjoin(counts, counts.c.batch_id == Batch.id)
        .where(ProgramBatch.program_id == program_id)
        .order_by(Batch.name, Batch.id)
    )
    return {"batches": [{
        "id": b.id, "name": b.name, "semester": b.semester, "academic_year": b.academic_year,
        "cohort_reference": cohort_reference(b.short_name, b.academic_year),
        "capacity": pb.capacity, "enrolled": enrolled, "active": b.is_active,
        "trainers": [{"id": trainer.id, "name": account.name} for trainer, account in db.execute(active_batch_trainers(b))],
    } for pb, b, enrolled in rows]}


@router.post("/programs/{program_id}/batches", status_code=201)
def create_batch(program_id: str, req: BatchIn, user=Depends(staff_only), db: Session = Depends(get_db)):
    db.execute(update(TrainingProgram).where(TrainingProgram.id == program_id).values(id=TrainingProgram.id))
    program = db.get(TrainingProgram, program_id)
    if program is None:
        raise HTTPException(404, "Program not found")
    branch = db.get(Branch, PROGRAM_BRANCH)
    if branch is None:
        # Different programs can be created concurrently. The reserved branch has a unique key.
        try:
            with db.begin_nested():
                branch = Branch(id=PROGRAM_BRANCH, name="IREP training", code="IREP", college_id=PLATFORM_TENANT)
                db.add(branch)
                db.flush()
        except IntegrityError:
            branch = db.get(Branch, PROGRAM_BRANCH)
    if branch is None or branch.college_id != PLATFORM_TENANT:
        raise HTTPException(409, "The reserved training branch identifier is already in use")
    # Serialize sequence allocation across programs on both database engines.
    db.execute(update(Branch).where(Branch.id == PROGRAM_BRANCH).values(id=Branch.id))
    name, short_name = req.name, req.short_name
    if name == AUTO_COHORT and short_name == AUTO_COHORT:
        name = short_name = next_cohort_name(db, req.academic_year)
    elif AUTO_COHORT in (name, short_name):
        raise HTTPException(422, "Use IREP Cohort in both fields for automatic naming, or enter both custom names")
    else:
        number = cohort_number(short_name)
        if number is not None:
            if req.academic_year == YEAR and number <= len(DEMO_NAMES):
                raise HTTPException(409, "This cohort number is reserved for an existing demo cohort")
            name = short_name = cohort_name(number)
    if db.scalar(select(Batch.id).join(ProgramBatch, ProgramBatch.batch_id == Batch.id).where(
        ProgramBatch.program_id == program_id, Batch.academic_year == req.academic_year,
        func.lower(Batch.short_name) == short_name.lower(),
    )):
        raise HTTPException(409, "A batch with that short name and academic year already exists")
    if cohort_number(short_name) is not None and db.scalar(select(Batch.id).where(
        Batch.academic_year == req.academic_year, func.lower(Batch.short_name) == short_name.lower(),
    )):
        raise HTTPException(409, "This IREP cohort reference already exists")
    batch = Batch(id=uid("batch"), college_id=PLATFORM_TENANT, branch_id=PROGRAM_BRANCH,
                  name=name, short_name=short_name, semester=req.semester,
                  academic_year=req.academic_year, track=program.track, is_active=True)
    db.add(batch)
    db.flush()
    db.add(ProgramBatch(batch_id=batch.id, program_id=program_id, capacity=req.capacity))
    record_audit(db, user, "training.batch_created", "batch", batch.id, {"program_id": program_id})
    commit(db)
    return {"id": batch.id}


@router.get("/trainers")
def trainers(db: Session = Depends(get_db)):
    rows = db.execute(select(Trainer, User.name).join(User, User.id == Trainer.user_id).where(
        User.role == "trainer", User.is_active.is_(True), User.college_id == Trainer.college_id
    ).order_by(User.name, Trainer.id))
    return {"trainers": [{"id": trainer.id, "name": name, "college_id": trainer.college_id} for trainer, name in rows]}


@router.put("/batches/{batch_id}/trainers/{trainer_id}")
def assign_trainer(batch_id: str, trainer_id: str, user=Depends(staff_only), db: Session = Depends(get_db)):
    if db.execute(update(Batch).where(Batch.id == batch_id).values(id=Batch.id)).rowcount != 1:
        raise HTTPException(404, "Program batch not found")
    batch = db.get(Batch, batch_id)
    if db.get(ProgramBatch, batch_id) is None or batch.college_id != PLATFORM_TENANT:
        raise HTTPException(404, "Program batch not found")
    trainer = db.get(Trainer, trainer_id)
    account = db.get(User, trainer.user_id) if trainer else None
    if not batch.is_active or not account or not account.is_active or account.role != "trainer" or account.college_id != trainer.college_id:
        raise HTTPException(409, "Choose an active batch and trainer")
    if db.scalar(select(BatchTrainer.id).where(BatchTrainer.batch_id == batch_id, BatchTrainer.trainer_id == trainer_id)):
        return {"assigned": True}
    db.add(BatchTrainer(id=uid("bt"), college_id=PLATFORM_TENANT, batch_id=batch_id, trainer_id=trainer_id))
    record_audit(db, user, "training.trainer_assigned", "batch", batch_id, {"trainer_id": trainer_id})
    notify_user(db, account.id, "Training batch assigned", batch.name, kind="training", link="/trainer/batches")
    commit(db)
    return {"assigned": True}


@router.get("/students")
def students(search: str = Query(min_length=2, max_length=100), db: Session = Depends(get_db)):
    term = search.strip().lower()
    if len(term) < 2:
        raise HTTPException(422, "Enter a name or register number")
    rows = db.execute(
        select(Student, User.name, College.name).join(User, User.id == Student.user_id)
        .join(College, College.id == Student.college_id)
        .where(User.role == "student", User.is_active.is_(True), User.college_id == Student.college_id,
               College.status != "suspended",
               func.lower(User.name).contains(term, autoescape=True) |
               func.lower(Student.register_no).contains(term, autoescape=True))
        .order_by(User.name, Student.id).limit(50)
    )
    return {"students": [{
        "id": student.id, "name": name, "college": college, "register_no": student.register_no,
        "semester": student.semester, "batch_id": student.batch_id, "batch": student.batch_name,
    } for student, name, college in rows]}


@router.put("/batches/{batch_id}/students/{student_id}")
def allocate_student(batch_id: str, student_id: str, user=Depends(staff_only), db: Session = Depends(get_db)):
    if db.execute(update(Student).where(Student.id == student_id).values(id=Student.id)).rowcount != 1:
        raise HTTPException(404, "Student not found")
    student = db.get(Student, student_id)
    college = db.get(College, student.college_id)
    if not college or college.status == "suspended" or college.id == PLATFORM_TENANT:
        raise HTTPException(409, "An eligible student affiliation is required")
    department(db, student.college_id, student.branch_id)
    account = db.get(User, student.user_id)
    if not account or not account.is_active or account.role != "student" or account.college_id != student.college_id:
        raise HTTPException(409, "An active student account is required")
    old = student.batch_id
    batch = reserve_program_seat(db, batch_id, old)
    if student.semester != batch.semester:
        raise HTTPException(409, "Student and batch semesters must match")
    if old == batch_id:
        return {"allocated": True}
    student.batch_id = batch.id
    student.batch_name = batch.name
    add_allocated_student(db, student)
    record_audit(db, user, "training.student_allocated", "student", student.id,
                 {"from_batch_id": old, "batch_id": batch_id}, college_id=student.college_id)
    notify_user(db, account.id, "Training batch assigned", batch.name, kind="training", link="/student")
    commit(db)
    return {"allocated": True}
