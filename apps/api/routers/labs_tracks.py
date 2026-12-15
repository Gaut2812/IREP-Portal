"""Project tracks under the labs contract (/api/v1/labs/tracks...): docs/labs/REAL_WORLD_LABS_SPEC.md v1.6, F4.

Students only in phase P0: catalogue, track page, enrol. Another college's track is 404. English only (D8).
"""
from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import TokenPayload, require_role
from core.tenant import get_student_for_user
from services import lab_tracks as lt

router = APIRouter(prefix="/labs", tags=["Labs tracks"])
student_only = require_role(["student"])


@router.get("/tracks")
def list_tracks(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    return lt.catalogue(db, get_student_for_user(current_user, db))


@router.get("/tracks/{slug}")
def get_track(slug: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    return lt.track_detail(db, get_student_for_user(current_user, db), slug)


@router.post("/tracks/{slug}/enrol", status_code=201)
def enrol_in_track(slug: str, response: Response, current_user: TokenPayload = Depends(student_only),
                   db: Session = Depends(get_db)):
    body, created = lt.enrol(db, get_student_for_user(current_user, db), slug)
    if not created:
        response.status_code = 200
    return body
