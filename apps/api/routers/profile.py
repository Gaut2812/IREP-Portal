"""Student settings · My profile: the student's photo (changed directly) and change requests for email,
college name and department, which IREP staff reviews against college records.

Why requests, not edits: email is the sign-in identity (Keycloak in production), the college is the tenant
(rule 1; a student can never move themselves) and the department decides batches and class lists."""
import datetime
import re
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile, status
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import PLATFORM_TENANT, STAFF_ROLES, TokenPayload, keycloak_mode, require_role
from core.tenant import get_student_for_user
from models.schema import Branch, College, ProfileChangeRequest, Student, User
from routers.student_onboarding import staff_only
from services.antivirus import check_upload
from services.audit import record_audit
from services.file_cleanup import delete_file_later
from services.notifications import notify_user
from services.outbox import emit, handler as outbox_handler
from services.storage import get_storage

router = APIRouter(tags=["Student profile"])
STUDENT = require_role(["student"])

PHOTO_MAX_BYTES = 2 * 1024 * 1024
FIELDS = ("email", "college_name", "department")
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
FIELD_TA = {"email": "மின்னஞ்சல்", "college_name": "கல்லூரியின் பெயர்", "department": "துறை"}
FIELD_EN = {"email": "email", "college_name": "college name", "department": "department"}


class ChangeRequestIn(BaseModel):
    field: str = Field(..., pattern="^(email|college_name|department)$")
    value: str = Field(..., min_length=2, max_length=255)
    reason: Optional[str] = Field(default=None, max_length=500)


class DecisionIn(BaseModel):
    note: Optional[str] = Field(default=None, max_length=500)


def _sniff_image(data: bytes) -> tuple:
    if data.startswith(b"\x89PNG"):
        return "image/png", "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg", "jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp", "webp"
    raise HTTPException(status_code=422, detail="Upload a PNG, JPEG or WebP image")


def _branch_name(db: Session, college_id: str, branch_id: Optional[str]) -> Optional[str]:
    if not branch_id:
        return None
    b = db.execute(select(Branch).where(Branch.id == branch_id, Branch.college_id == college_id)).scalar_one_or_none()
    return b.name if b else None


def _request_out(db: Session, r: ProfileChangeRequest) -> dict:
    shown = _branch_name(db, r.college_id, r.requested_value) or r.requested_value if r.field == "department" else r.requested_value
    return {"id": r.id, "field": r.field, "current_value": r.current_value, "requested_value": shown, "reason": r.reason,
            "status": r.status, "decision_note": r.decision_note, "created_at": r.created_at.isoformat(),
            "decided_at": r.decided_at.isoformat() if r.decided_at else None}


def _current(db: Session, st: Student, user: User, field: str) -> Optional[str]:
    if field == "email":
        return user.email
    if field == "college_name":
        c = db.get(College, st.college_id)
        return c.name if c else None
    return _branch_name(db, st.college_id, st.branch_id) or st.branch


# ------------------------------------------------------------------ student

@router.get("/student/profile")
def my_profile(current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    user = db.execute(select(User).where(User.id == st.user_id, User.college_id == st.college_id)).scalar_one()
    branches = db.execute(select(Branch).where(Branch.college_id == st.college_id).order_by(Branch.name)).scalars().all()
    reqs = db.execute(select(ProfileChangeRequest).where(ProfileChangeRequest.student_id == st.id,
                                                         ProfileChangeRequest.college_id == st.college_id)
                      .order_by(ProfileChangeRequest.created_at.desc()).limit(20)).scalars().all()
    return {"name": user.name, "initials": user.avatar_initials, "email": user.email, "register_no": st.register_no,
            "college_name": _current(db, st, user, "college_name"), "department": _current(db, st, user, "department"),
            "department_id": st.branch_id, "has_photo": bool(user.avatar_key),
            "departments": [{"id": b.id, "name": b.name} for b in branches],
            "requests": [_request_out(db, r) for r in reqs]}


@router.get("/student/profile/photo")
def my_photo(current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db), optional: bool = False):
    st = get_student_for_user(current_user, db)
    user = db.execute(select(User).where(User.id == st.user_id, User.college_id == st.college_id)).scalar_one()
    storage = get_storage()
    if optional and not user.avatar_key:
        return Response(status_code=204, headers={"Cache-Control": "private, no-store"})
    if not user.avatar_key or not storage.exists(user.avatar_key):
        raise HTTPException(status_code=404, detail="No profile photo")
    return Response(content=storage.get(user.avatar_key), media_type=storage.content_type(user.avatar_key),
                    headers={"Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff"})


@router.put("/student/profile/photo")
async def set_photo(file: UploadFile = File(...), current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    """Upload or replace the profile photo (PNG, JPEG or WebP, up to 2 MB). The old file is removed after commit."""
    data = await file.read(PHOTO_MAX_BYTES + 1)
    if len(data) > PHOTO_MAX_BYTES:
        raise HTTPException(status_code=413, detail="The photo is larger than 2 MB")
    mime, ext = _sniff_image(data)
    st = get_student_for_user(current_user, db)
    check_upload(current_user, data, file.filename, college_id=st.college_id, purpose="profile_photo")
    user = db.execute(select(User).where(User.id == st.user_id, User.college_id == st.college_id)).scalar_one()
    key = f"avatars/{st.college_id}/{user.id}-{uuid.uuid4().hex[:10]}.{ext}"
    get_storage().put(key, data, mime)
    old = user.avatar_key
    user.avatar_key = key
    delete_file_later(db, old, college_id=st.college_id, entity_type="user", entity_id=user.id)
    record_audit(db, current_user, "profile.photo_updated", "user", user.id, {"bytes": len(data), "type": mime})
    db.commit()
    return {"has_photo": True}


@router.delete("/student/profile/photo")
def remove_photo(current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    user = db.execute(select(User).where(User.id == st.user_id, User.college_id == st.college_id)).scalar_one()
    if user.avatar_key:
        delete_file_later(db, user.avatar_key, college_id=st.college_id, entity_type="user", entity_id=user.id)
        user.avatar_key = None
        record_audit(db, current_user, "profile.photo_removed", "user", user.id, {})
        db.commit()
    return {"has_photo": False}


@router.post("/student/profile/change-requests", status_code=status.HTTP_201_CREATED)
def request_change(req: ChangeRequestIn, current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    user = db.execute(select(User).where(User.id == st.user_id, User.college_id == st.college_id)).scalar_one()
    value = req.value.strip()
    if req.field == "email":
        value = value.lower()
        if not EMAIL_RE.match(value):
            raise HTTPException(status_code=422, detail="Enter a valid email address")
    elif req.field == "department":
        if _branch_name(db, st.college_id, value) is None:
            raise HTTPException(status_code=422, detail="Pick a department of your college")
        if value == st.branch_id:
            raise HTTPException(status_code=422, detail="This is already your department")
    current = _current(db, st, user, req.field)
    if req.field != "department" and current and value.lower() == current.lower():
        raise HTTPException(status_code=422, detail="This is the same as the current value")
    pending = db.execute(select(ProfileChangeRequest.id).where(ProfileChangeRequest.student_id == st.id,
                                                               ProfileChangeRequest.field == req.field,
                                                               ProfileChangeRequest.status == "pending")).first()
    if pending:
        raise HTTPException(status_code=409, detail="You already have a pending request for this field")
    r = ProfileChangeRequest(id=f"pcr_{uuid.uuid4().hex[:16]}", college_id=st.college_id, student_id=st.id, field=req.field,
                             current_value=current, requested_value=value, reason=(req.reason or "").strip() or None, status="pending")
    db.add(r)
    db.flush()
    record_audit(db, current_user, "profile_change.requested", "profile_change_request", r.id, {"field": r.field, "student_id": st.id})
    admins = db.scalars(select(User.id).where(User.college_id == PLATFORM_TENANT,
                                              User.role.in_(STAFF_ROLES), User.is_active.is_(True)))
    for uid in admins:
        notify_user(db, uid, "Student profile change to review", kind="approval",
                    link=f"/admin/colleges/{st.college_id}#profile-requests")
    db.commit()
    return _request_out(db, r)


@router.post("/student/profile/change-requests/{request_id}/cancel")
def cancel_request(request_id: str, current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    r = db.execute(select(ProfileChangeRequest).where(ProfileChangeRequest.id == request_id, ProfileChangeRequest.student_id == st.id,
                                                      ProfileChangeRequest.college_id == st.college_id)).scalar_one_or_none()
    if r is None:
        raise HTTPException(status_code=404, detail="Request not found")
    if r.status != "pending":
        raise HTTPException(status_code=409, detail="Only a pending request can be cancelled")
    r.status, r.decided_at = "cancelled", datetime.datetime.utcnow()
    record_audit(db, current_user, "profile_change.cancelled", "profile_change_request", r.id, {"field": r.field})
    db.commit()
    return _request_out(db, r)


# ------------------------------------------------------------------ college admin

def _college_request(db: Session, college_id: str, request_id: str) -> ProfileChangeRequest:
    db.execute(update(ProfileChangeRequest).where(ProfileChangeRequest.id == request_id,
                                                  ProfileChangeRequest.college_id == college_id)
               .values(id=ProfileChangeRequest.id))
    r = db.execute(select(ProfileChangeRequest).where(ProfileChangeRequest.id == request_id,
                                                      ProfileChangeRequest.college_id == college_id)).scalar_one_or_none()
    if r is None:
        raise HTTPException(status_code=404, detail="Request not found")
    if r.status != "pending":
        raise HTTPException(status_code=409, detail="This request has already been decided")
    return r


@router.get("/admin/colleges/{college_id}/profile-requests")
def college_profile_requests(college_id: str, current_user: TokenPayload = Depends(staff_only), db: Session = Depends(get_db)):
    rows = db.execute(select(ProfileChangeRequest, Student.register_no, User.name)
                      .join(Student, Student.id == ProfileChangeRequest.student_id)
                      .join(User, User.id == Student.user_id)
                      .where(ProfileChangeRequest.college_id == college_id, Student.college_id == college_id)
                      .order_by((ProfileChangeRequest.status == "pending").desc(), ProfileChangeRequest.created_at.desc())
                      .limit(100)).all()
    return {"items": [{**_request_out(db, r), "student_name": name, "register_no": reg} for r, reg, name in rows]}


@router.post("/admin/colleges/{college_id}/profile-requests/{request_id}/approve")
def approve_profile_request(college_id: str, request_id: str, body: DecisionIn = DecisionIn(), current_user: TokenPayload = Depends(staff_only),
                            db: Session = Depends(get_db)):
    """Apply the change. Email: sign-in changes to the new address (Keycloak updated through the outbox).
    Department: the student's branch changes; moving them to a batch of that branch stays on screen 03.
    College name: a student cannot change tenant, so approving records the decision for IREP support."""
    r = _college_request(db, college_id, request_id)
    st = db.execute(select(Student).where(Student.id == r.student_id, Student.college_id == college_id)).scalar_one()
    user = db.execute(select(User).where(User.id == st.user_id, User.college_id == st.college_id)).scalar_one()
    applied = True
    if r.field == "email":
        taken = db.execute(select(User.id).where(User.email == r.requested_value, User.id != user.id)).first()
        if taken:
            raise HTTPException(status_code=409, detail="Another account already uses this email")
        old_email, user.email = user.email, r.requested_value
        if keycloak_mode():
            emit(db, "identity.change_email", {"user_id": user.id, "old_email": old_email}, college_id=st.college_id,
                 entity_type="user", entity_id=user.id)
    elif r.field == "department":
        name = _branch_name(db, st.college_id, r.requested_value)
        if name is None:
            raise HTTPException(status_code=409, detail="That department no longer exists")
        st.branch_id, st.branch = r.requested_value, name[:64]
    else:
        applied = False
    r.status, r.decided_by, r.decided_at = "approved", current_user.sub, datetime.datetime.utcnow()
    r.decision_note = (body.note or "").strip() or None
    record_audit(db, current_user, "profile_change.approved", "profile_change_request", r.id,
                 {"field": r.field, "student_id": st.id, "applied": applied}, college_id=college_id)
    notify_user(db, user.id, f"Your {FIELD_EN[r.field]} change was approved", r.decision_note,
                title_ta=f"உங்கள் {FIELD_TA[r.field]} மாற்றம் ஒப்புதல் பெற்றது", kind="info", link="/student/profile",
                channels=("in_app", "email"), college_id=st.college_id)
    db.commit()
    return {**_request_out(db, r), "applied": applied}


@router.post("/admin/colleges/{college_id}/profile-requests/{request_id}/reject")
def reject_profile_request(college_id: str, request_id: str, body: DecisionIn, current_user: TokenPayload = Depends(staff_only), db: Session = Depends(get_db)):
    r = _college_request(db, college_id, request_id)
    if not (body.note or "").strip():
        raise HTTPException(status_code=422, detail="Give the student a reason")
    st = db.execute(select(Student).where(Student.id == r.student_id, Student.college_id == college_id)).scalar_one()
    r.status, r.decided_by, r.decided_at, r.decision_note = "rejected", current_user.sub, datetime.datetime.utcnow(), body.note.strip()
    record_audit(db, current_user, "profile_change.rejected", "profile_change_request", r.id, {"field": r.field, "student_id": st.id}, college_id=college_id)
    notify_user(db, st.user_id, f"Your {FIELD_EN[r.field]} change was not approved", r.decision_note,
                title_ta=f"உங்கள் {FIELD_TA[r.field]} மாற்றம் ஏற்கப்படவில்லை", kind="info", link="/student/profile",
                college_id=st.college_id)
    db.commit()
    return _request_out(db, r)


@outbox_handler("identity.change_email")
def _change_email_in_keycloak(db: Session, event) -> None:
    """Keycloak mode: rename the account to the approved email and ask the student to verify it.
    Idempotent: if the old username is gone (already renamed), nothing happens. NEEDS REVIEW (auth)."""
    from services.keycloak_admin import admin_from_env

    u = db.get(User, event.payload["user_id"])
    if u is None:
        return
    kc = admin_from_env()
    existing = kc.find_user(event.payload["old_email"])
    if existing is None:
        return
    kc.http.put(f"/users/{existing['id']}", json={**existing, "username": u.email, "email": u.email, "emailVerified": False,
                                                   "requiredActions": sorted(set(existing.get("requiredActions") or []) | {"VERIFY_EMAIL"})}
                ).raise_for_status()
