"""Labs v1.5 contract for the Linux Sandbox and Docker & Kubernetes labs: apps/web/contracts/labs.openapi.yaml,
mounted at /api/v1/labs (three v1.5 paths clash with existing /api/v1 routes; the contract explains).

This slice serves what the Virtual Labs page (S1) and the assessment intro (S5) read. Starting, running and
stopping labs (M2-M4), self-checks and submit (M6) and the trainer's Lab board (M7-M9) come next; until then
the web app runs those on its mocks. Lab text is English only; errors have the contract's shape
({"error": {"code", "message"}}), with no Tamil variant (CLAUDE.md rule 9 exception).
"""
import datetime

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.config import settings
from core.database import get_db
from core.security import TokenPayload, require_role
from core.tenant import get_student_for_user
from models.schema import LabApproval, LabAssessment, User, VirtualLabItem
from services import labs_portal as lp
from services.labs_portal import LabsError

router = APIRouter(prefix="/labs", tags=["Labs v1.5"])
student_only = require_role(["student"])


async def labs_error_handler(_request, exc: LabsError) -> JSONResponse:
    return JSONResponse(status_code=exc.status, content=exc.body())


# ------------------------------------------------------------------ student: Virtual Labs (S1)

@router.get("/me/practice-envs")
def list_practice_envs(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    return lp.practice_envs(db, get_student_for_user(current_user, db))


@router.get("/me/lab-usage")
def get_lab_usage(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    return lp.lab_usage(db, get_student_for_user(current_user, db))


@router.get("/status")
def get_labs_status(_user: TokenPayload = Depends(require_role(["student", "trainer"]))):
    return lp.labs_status()


@router.get("/me/lab-requests")
def list_my_lab_requests(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    """The student's own requests. Today that is Cyber Range access (the L08 queue); extra lab time and
    multi-node requests join it with the Requests tab (plan M9)."""
    student = get_student_for_user(current_user, db)
    name = db.execute(select(User.name).where(User.id == student.user_id)).scalar() or ""
    rows = db.execute(select(LabApproval, VirtualLabItem.name).join(VirtualLabItem, VirtualLabItem.id == LabApproval.lab_id)
                      .where(LabApproval.college_id == student.college_id, LabApproval.student_id == student.id)
                      .order_by(LabApproval.created_at.desc())).all()
    out = []
    for ap, lab_name in rows:
        r = {"requestId": ap.id, "studentId": student.id, "name": name, "type": "cyber_range", "detail": lab_name,
             "status": ap.status, "createdAt": lp.iso(ap.created_at)}
        if ap.decided_at:
            r["decidedAt"] = lp.iso(ap.decided_at)
            if ap.status != "pending" and ap.reason:
                r["note"] = ap.reason
        if ap.status == "approved" and ap.decided_at:
            r["expiresAt"] = lp.iso(ap.decided_at + datetime.timedelta(days=settings.LAB_APPROVAL_DAYS))
        out.append(r)
    return out


@router.get("/lab-sessions/active")
def list_active_sessions(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    return lp.active_sessions(db, get_student_for_user(current_user, db))


# ------------------------------------------------------------------ student: assessments (S1 cards, S5 intro)

@router.get("/me/assessments")
def list_my_assessments(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student = get_student_for_user(current_user, db)
    return [lp.assessment_for_student(db, a, student) for a in lp.assessments_for(db, student)]


@router.get("/assessments/{assessment_id}")
def get_assessment(assessment_id: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    """404 NOT_FOUND for another college's assessment, a draft, or one not set for the student's batch."""
    student = get_student_for_user(current_user, db)
    a = next((x for x in lp.assessments_for(db, student) if x.id == assessment_id), None)
    if a is None or db.get(LabAssessment, assessment_id) is None:
        raise LabsError(404, "NOT_FOUND", "This assessment was not found.")
    return lp.assessment_for_student(db, a, student)
