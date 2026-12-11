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
        f.aff.c.register_no, f.aff.c.program, f.aff.c.status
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
    aff = db.execute(select(f.aff.c.status, f.aff.c.program, f.aff.c.college_id).where(
        f.aff.c.user_id == user.sub)).mappings().one_or_none()
    bid = db.scalar(select(f.enrollment.c.batch_id).where(f.enrollment.c.student_id == user.sub))
    eligible = bool(bid and f.student_access(db.connection(), user.sub, bid))
    return {"affiliation": dict(aff) if aff else None, "batch_id": bid if eligible else None,
            "allocation_eligible": eligible, "learning_enabled": False}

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
