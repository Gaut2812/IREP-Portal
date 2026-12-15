"""Authenticated platform staff and explicit, request-local college selection."""
from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import PLATFORM_TENANT, TokenPayload, is_staff, oauth2_scheme, require_role
from models.schema import College, User
from services.support_access import require_session


def staff_only(user: TokenPayload = Depends(require_role(["irep_admin"])),
               db: Session = Depends(get_db), token: str | None = Depends(oauth2_scheme)):
    actual = db.get(User, user.sub)
    if (not token or not actual or not actual.is_active or not is_staff(actual.role)
            or actual.college_id != PLATFORM_TENANT or user.college_id != PLATFORM_TENANT):
        raise HTTPException(403, "Authenticated IREP staff account required")
    return user


def college_staff(user: TokenPayload = Depends(staff_only), db: Session = Depends(get_db),
                  target: str | None = Header(None, alias="X-IREP-College", max_length=64)):
    """Bind only these operations to a real college. Preserve the staff actor for auditing."""
    if not target or target == PLATFORM_TENANT:
        raise HTTPException(403, "Select a college in IREP administration")
    if db.get(College, target) is None:
        raise HTTPException(404, "College not found")
    return user.model_copy(update={"college_id": target})


def student_records(request: Request, user: TokenPayload = Depends(college_staff),
                    db: Session = Depends(get_db)):
    """Student-level data requires a logged support session, including for super admins."""
    require_session(db, user, user.college_id, request.scope["route"].path)
    db.commit()  # persist the read audit even when the handler is read-only
    return user
