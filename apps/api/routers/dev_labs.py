"""Development presets for the fake lab-agent (labs plan v1.6 §5.4).

Mounted by main.py only when ENVIRONMENT is in DEMO_AUTH_ENVIRONMENTS (development, local,
test), so it never exists in production or on the public demo server. A student sets their
own preset; staff and trainers may set one for a student of their college (Playwright uses this).
"""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from core.config import settings
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import TokenPayload, get_current_user
from core.tenant import get_student_for_user
from models.schema import Student
from routers import virtual_labs
from services.lab_agent import LabsUnavailable, get_lab_agent
from services.lab_agent_fake.presets import PRESETS

router = APIRouter(prefix="/dev/labs", tags=["Dev: labs"])


router.include_router(virtual_labs.router)  # The path from before /virtual-labs. Development tools use it.


class PresetIn(BaseModel):
    preset: str = Field(max_length=48)
    student_id: Optional[str] = Field(default=None, max_length=64)


def _fake():
    try:
        agent = get_lab_agent()
    except LabsUnavailable:
        agent = None
    if agent is None or getattr(agent, "name", "") != "fake":
        raise HTTPException(status_code=409, detail={"code": "conflict", "message": "Presets need LAB_ADAPTER=fake."})
    return agent


@router.get("/presets")
def list_presets(current_user: TokenPayload = Depends(get_current_user)):
    return {"presets": list(PRESETS)}


@router.post("/preset")
def set_preset(req: PresetIn, current_user: TokenPayload = Depends(get_current_user), db: Session = Depends(get_db)):
    if req.preset not in PRESETS:
        raise HTTPException(status_code=422, detail={"code": "conflict", "message": f"Unknown preset '{req.preset}'."})
    if current_user.role == "student":
        student = get_student_for_user(current_user, db)
        if req.student_id and req.student_id != student.id:
            raise HTTPException(status_code=404, detail="Student not found")
    else:
        if not req.student_id:
            raise HTTPException(status_code=422, detail={"code": "conflict", "message": "student_id is required."})
        student = db.execute(select(Student).where(Student.id == req.student_id,
                                                   Student.college_id == current_user.college_id)).scalar_one_or_none()
        if student is None:
            raise HTTPException(status_code=404, detail="Student not found")
    _fake().presets.set(current_user.college_id, student.id, req.preset)
    return {"student_id": student.id, "preset": req.preset}
