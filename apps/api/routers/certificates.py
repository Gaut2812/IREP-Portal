"""Screens 26 (student), 27 (parent), 28 (college) certificates and the 43 proof decision.
Links L10 (26 ↔ 43), L32 (26 → 27), L35 (→ 28 aggregates). Release rule 5.1.4: an external
certificate shows as verified only after the trainer approves the proof.
Spec: docs/screens/26-27-28-certificates.md"""
import datetime
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from core.staff_scope import college_staff, student_records
from core.database import get_db
from core.security import TokenPayload, require_role
from core.tenant import get_child_for_parent, get_student_for_user, get_trainer_for_user, get_user_name
from models.schema import AuditLog, Batch, Certificate, ParentStudent, Student
from services.antivirus import check_upload
from services.audit import record_audit
from services.consent import is_granted
from services import credentials, portfolio
from services.file_cleanup import delete_file_later
from services.student_requests import request_link, resolved
from services.training_scope import active_batch_trainers, trainer_learners, lock_decision
from services.notifications import notify_user
from services.storage import get_storage

router = APIRouter(tags=["Certificates"])
STUDENT, TRAINER, PARENT = require_role(["student"]), require_role(["trainer"]), require_role(["parent"])
MAX_BYTES = 5 * 1024 * 1024
SIGNATURES = {b"%PDF": ("application/pdf", "pdf"), b"\x89PNG": ("image/png", "png"), b"\xff\xd8\xff": ("image/jpeg", "jpg")}
STATUS_TA = {"earned": "சரிபார்க்கப்பட்டது", "scheduled": "திட்டமிடப்பட்டது", "pending_proof": "சரிபார்ப்பில்", "rejected": "நிராகரிக்கப்பட்டது"}


class DecisionIn(BaseModel):
    submission: Optional[str] = None
    decision: str
    note: Optional[str] = Field(default=None, max_length=500)


def _sniff(data: bytes) -> tuple:
    for sig, kind in SIGNATURES.items():
        if data.startswith(sig):
            return kind
    raise HTTPException(status_code=422, detail="Upload a PDF, PNG or JPEG file")


def _validate(data: bytes):
    mime, ext = _sniff(data)
    valid = {
        "pdf": data.startswith(b"%PDF-") and b"%%EOF" in data[-1024:] and b"startxref" in data,
        "png": data.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR") and b"IDAT" in data
               and data.endswith(b"IEND\xaeB\x60\x82"),
        "jpg": b"\xff\xda" in data and data.rstrip().endswith(b"\xff\xd9"),
    }
    if not valid[ext]:
        raise HTTPException(422, "Choose a complete PDF, PNG or JPEG file.")
    return mime, ext


def _out(c: Certificate, lang: str = "en", with_proof: bool = True) -> dict:
    return {"id": c.id, "title": c.title, "issuer": c.issuer, "type": c.cert_type, "status": c.status,
            "status_label": STATUS_TA.get(c.status, c.status) if lang == "ta" else c.status.replace("_", " ").capitalize(),
            "verification": credentials.verification(c), "expired": credentials.expired(c), "expires_on": c.expires_on,
            "verified": c.status == "earned" and not credentials.expired(c), "issued_on": c.issued_on.isoformat() if c.issued_on else None,
            "exam_date": c.exam_date.isoformat() if c.exam_date else None, "verify_code": c.verify_code,
            "credential_id": credentials.credential_id(c), "has_proof": bool(c.proof_key) if with_proof else None,
            "proof_submitted_at": c.proof_submitted_at.isoformat() if c.proof_submitted_at else None,
            "decision_note": c.decision_note if c.status == "rejected" else None, "voucher": bool(c.voucher_code),
            "can_delete": c.cert_type == "external" and c.status in ("pending_proof", "rejected")}


def _batch_trainer_users(db: Session, st: Student) -> set:
    batch = db.get(Batch, st.batch_id) if st.batch_id else None
    if not batch or not batch.is_active:
        return set()
    return {user.id for trainer, user in db.execute(active_batch_trainers(batch))
            if user.id != st.user_id and db.scalar(trainer_learners(trainer).with_only_columns(Student.id)
                                                   .where(Student.id == st.id))}


def _store_proof(db: Session, c: Certificate, st: Student, file: UploadFile, data: bytes, user: TokenPayload) -> None:
    mime, ext = _validate(data)
    recipients = _batch_trainer_users(db, st)
    if not recipients:
        raise HTTPException(409, "No active trainer is assigned. Contact your training coordinator.")
    key = f"certificates/{st.college_id}/{st.id}/{c.id}-{uuid.uuid4().hex[:8]}.{ext}"
    get_storage().put(key, data, mime)
    delete_file_later(db, c.proof_key, college_id=c.college_id, entity_type="certificate", entity_id=c.id)
    events = credentials.history(c)
    c.decided_at = c.decided_by = None
    c.proof_key, c.proof_filename = key, (file.filename or f"proof.{ext}")[:255]
    c.proof_submitted_at, c.status, c.decision_note = datetime.datetime.utcnow(), "pending_proof", None
    c.review_log = [*events, {"status": "submitted", "at": c.proof_submitted_at.isoformat()}]
    record_audit(db, user, "certificate_proof.submitted", "certificate", c.id, {"title": c.title, "bytes": len(data), "type": mime, "filename": c.proof_filename, "submission": c.proof_submitted_at.isoformat()})
    name = get_user_name(db, st.user_id, "A student")
    for uid in recipients:
        notify_user(db, uid, f"Certificate proof to check: {name}", c.title, title_ta=f"சரிபார்க்க வேண்டிய சான்றிதழ்: {name}",
                    kind="approval", link=request_link(c.id))


# ------------------------------------------------------------------ Screen 26 (student)

@router.get("/student/certificates")
def my_certificates(lang: str = "en", current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    certs = db.execute(select(Certificate).where(Certificate.student_id == st.id, Certificate.college_id == st.college_id)
                       .order_by(Certificate.issued_on.desc().nullsfirst(), Certificate.created_at.desc())).scalars().all()
    today = datetime.date.today()
    rows = [{**_out(c, lang), "voucher_code": c.voucher_code,
             "image_proof": bool(c.proof_key and c.proof_key.endswith((".jpg", ".png"))),
             "past_exam": bool(c.exam_date and c.exam_date < today)} for c in certs]
    counts = {k: sum(c.status == k for c in certs) for k in ("earned", "scheduled", "pending_proof", "rejected")}
    counts["external"] = sum(c.cert_type == "external" for c in certs)
    counts["upcoming"] = sum(1 for c in certs if c.cert_type == "exam" and c.status == "scheduled"
                             and c.exam_date and c.exam_date >= today)
    sharing = portfolio.sharing(db, st)
    return {"certificates": rows, "counts": counts, "sharing": {"allowed": sharing["allowed"], "token": sharing["token"]}}


def _owned(db, st, cert_id):
    c = db.scalar(select(Certificate).filter_by(id=cert_id, student_id=st.id, college_id=st.college_id))
    if not c:
        raise HTTPException(404, "Certificate not found")
    return c


@router.get("/student/certificates/{cert_id}/verify")
def verify_certificate(cert_id: str, current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    c = _owned(db, st, cert_id)
    return {**_out(c), "history": [{k: v for k, v in e.items() if k != "trainer"} for e in credentials.history(c)]}


def _lock_student(db: Session, st: Student) -> None:
    # Serialize proof writes even on SQLite, where FOR UPDATE is ignored.
    db.execute(update(Student).where(Student.id == st.id).values(id=Student.id, updated_at=Student.updated_at))


def _check_credential(db: Session, st: Student, issuer: str, credential: Optional[str], exclude=None):
    if not credential:
        return
    existing = select(Certificate.id).where(
        Certificate.student_id == st.id, Certificate.college_id == st.college_id,
        func.lower(func.trim(Certificate.issuer)) == issuer.strip().lower(),
        Certificate.credential_id == credential, Certificate.id != exclude,
    )
    if db.scalar(existing):
        raise HTTPException(status_code=409, detail="This credential is already listed. Open the existing certificate.")


def _validate_dates(issued_on, expires_on):
    if expires_on and (not issued_on or expires_on < issued_on):
        raise HTTPException(422, "Provide an issue date on or before expiry.")
    if issued_on and issued_on > datetime.date.today():
        raise HTTPException(422, "The issue date cannot be in the future")


@router.post("/student/certificates", status_code=status.HTTP_201_CREATED)
async def add_external(title: str = Form(..., min_length=3, max_length=255), issuer: str = Form(..., min_length=2, max_length=128),
                       issued_on: datetime.date = Form(...), credential_id: Optional[str] = Form(None, max_length=128),
                       expires_on: Optional[datetime.date] = Form(None),
                       file: UploadFile = File(...), current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    """An external certificate with its proof; pending until the trainer approves it (L10)."""
    if len(title.strip()) < 3 or len(issuer.strip()) < 2:
        raise HTTPException(status_code=422, detail="Enter a title and issuer.")
    _validate_dates(issued_on, expires_on)
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="The file is larger than 5 MB")
    st = get_student_for_user(current_user, db)
    check_upload(current_user, data, file.filename, college_id=st.college_id, purpose="certificate_proof")
    _lock_student(db, st)
    _check_credential(db, st, issuer, (credential_id or "").strip())
    c = Certificate(id=f"cert_{uuid.uuid4().hex[:14]}", college_id=st.college_id, student_id=st.id, title=title.strip(),
                    issuer=issuer.strip(), cert_type="external", issued_on=issued_on, expires_on=expires_on, credential_id=(credential_id or "").strip() or None)
    db.add(c)
    _store_proof(db, c, st, file, data, current_user)
    db.commit()
    return _out(c)


@router.post("/student/certificates/{cert_id}/proof")
async def add_proof(cert_id: str, file: UploadFile = File(...), credential_id: Optional[str] = Form(None, max_length=128),
                    issued_on: Optional[datetime.date] = Form(None), expires_on: Optional[datetime.date] = Form(None),
                    current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    """Proof for a scheduled exam, or a new proof after a rejection."""
    st = get_student_for_user(current_user, db)
    _lock_student(db, st)
    c = _owned(db, st, cert_id)
    if c.cert_type not in ("exam", "external") or c.status not in ("scheduled", "rejected"):
        raise HTTPException(status_code=409, detail="This certificate does not need a proof now")
    data = await file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="The file is larger than 5 MB")
    check_upload(current_user, data, file.filename, college_id=st.college_id, purpose="certificate_proof")
    credential = (credential_id or "").strip() or c.credential_id
    _check_credential(db, st, c.issuer, credential, c.id)
    if c.cert_type == "exam" and (issued_on or expires_on):
        _validate_dates(issued_on or c.issued_on, expires_on or c.expires_on)
        c.issued_on, c.expires_on = issued_on or c.issued_on, expires_on or c.expires_on
    c.credential_id = credential
    _store_proof(db, c, st, file, data, current_user)
    db.commit()
    return _out(c)


def _certificate_pdf(db: Session, c: Certificate, st: Student) -> Response:
    """The earned certificate as a one-page PDF: whose it is, what, from whom, when, and the code that verifies it."""
    from models.schema import College
    name = get_user_name(db, st.user_id, "Student")
    college = db.get(College, c.college_id)
    pdf = credentials.certificate_pdf(c, name, st.register_no, college.name if college else "")
    filename = "".join(ch if ch.isascii() and ch.isalnum() else "-" for ch in c.title).strip("-")[:60] or "certificate"
    return Response(content=pdf, media_type="application/pdf",
                    headers={"Cache-Control": "private, no-store", "Content-Disposition": f'attachment; filename="{filename}.pdf"'})


@router.get("/student/certificates/{cert_id}/download")
def download_my_certificate(cert_id: str, current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    """Download an earned certificate as a PDF (pending, scheduled and rejected ones have nothing to download yet)."""
    st = get_student_for_user(current_user, db)
    c = _owned(db, st, cert_id)
    if c.status != "earned":
        raise HTTPException(status_code=409, detail="Only an earned certificate can be downloaded")
    return _certificate_pdf(db, c, st)


@router.get("/parent/certificates/{cert_id}/download")
def download_child_certificate(cert_id: str, child_id: Optional[str] = None, current_user: TokenPayload = Depends(PARENT),
                               db: Session = Depends(get_db)):
    child = get_child_for_parent(current_user, db, child_id)
    if not is_granted(db, child.id, "parent_data_processing"):
        raise HTTPException(status_code=403, detail="Your child's data-sharing consent is needed first")
    c = db.execute(select(Certificate).where(Certificate.id == cert_id, Certificate.student_id == child.id,
                                             Certificate.status == "earned")).scalar_one_or_none()
    if c is None:
        raise HTTPException(status_code=404, detail="Certificate not found")
    return _certificate_pdf(db, c, child)


@router.delete("/student/certificates/{cert_id}")
def delete_external(cert_id: str, current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    """A student removes an external certificate they added, while it waits for the trainer or after a rejection.
    Earned, scheduled and IREP-issued certificates stay (they are records, not the student's own upload)."""
    st = get_student_for_user(current_user, db)
    _lock_student(db, st)
    c = _owned(db, st, cert_id)
    lock_decision(db, c)
    if c.cert_type != "external" or c.status not in ("pending_proof", "rejected"):
        raise HTTPException(status_code=409, detail="Only an external certificate that is pending or rejected can be deleted")
    delete_file_later(db, c.proof_key, college_id=c.college_id, entity_type="certificate", entity_id=c.id)
    resolved(db, c.id)
    record_audit(db, current_user, "certificate.deleted", "certificate", c.id, {"title": c.title, "status": c.status})
    db.delete(c)
    db.commit()
    return {"success": True}


@router.get("/student/certificates/{cert_id}/proof")
def my_proof(cert_id: str, current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    c = _owned(db, st, cert_id)
    if not c.proof_key:
        raise HTTPException(status_code=404, detail="Proof not found")
    return _file(c)


def _file(c: Certificate) -> Response:
    if not get_storage().exists(c.proof_key):
        raise HTTPException(404, "Proof file unavailable")
    data = get_storage().get(c.proof_key)
    mime = _sniff(data)[0]
    return Response(content=data, media_type=mime, headers={"Content-Disposition": f'inline; filename="{c.id}.{_sniff(data)[1]}"',
                                                            "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"})


# ------------------------------------------------------------------ Screen 43 (trainer decides, L10)

def _trainer_cert(db: Session, cert_id: str, user: TokenPayload) -> tuple:
    trainer = get_trainer_for_user(user, db)
    c = db.get(Certificate, cert_id)
    st = db.scalar(trainer_learners(trainer).where(Student.id == c.student_id,
                                                  Student.college_id == c.college_id)) if c else None
    if not st or st.user_id == user.sub or c.cert_type not in ("exam", "external"):
        raise HTTPException(status_code=404, detail="Certificate not found in your batches")
    return c, st


@router.get("/trainer/certificates/{cert_id}/proof")
def trainer_proof(cert_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    c, st = _trainer_cert(db, cert_id, current_user)
    if not c.proof_key:
        raise HTTPException(status_code=404, detail="No proof uploaded")
    response = _file(c)
    record_audit(db, current_user, "certificate_proof.viewed", "certificate", c.id,
                 {"student_id": st.id, "submission": c.proof_submitted_at.isoformat() if c.proof_submitted_at else None})
    db.commit()
    return response


@router.post("/trainer/approvals/certificates/{cert_id}")
def decide(cert_id: str, req: DecisionIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    c, st = _trainer_cert(db, cert_id, current_user)
    lock_decision(db, c)
    if req.submission and req.submission != (c.proof_submitted_at or c.created_at).isoformat():
        raise HTTPException(409, "This proof has changed. Review the latest evidence.")
    if c.status != "pending_proof":
        raise HTTPException(status_code=409, detail=f"This certificate is {c.status}, not waiting for a decision")
    if not c.proof_key or not get_storage().exists(c.proof_key):
        raise HTTPException(409, "Evidence is unavailable. A proof file is required.")
    if req.decision not in ("approve", "deny"):
        raise HTTPException(status_code=422, detail="decision must be approve or deny")
    if req.decision == "approve":
        # A review of an earlier file must not authorize approval of its replacement.
        latest = db.scalar(select(AuditLog).filter_by(action="certificate_proof.viewed", actor_user_id=current_user.sub,
                                                       entity_type="certificate", entity_id=c.id)
                           .order_by(AuditLog.created_at.desc()).limit(1))
        submission = c.proof_submitted_at.isoformat() if c.proof_submitted_at else None
        if not latest or (latest.detail or {}).get("submission") != submission:
            raise HTTPException(409, "Open and review the current proof before approving.")
    note = (req.note or "").strip() or None
    if req.decision == "deny" and not note:
        raise HTTPException(status_code=422, detail="Tell the student what to fix when you reject a proof")
    trainer = get_trainer_for_user(current_user, db)
    events = credentials.history(c)
    resolved(db, c.id)
    c.status = "earned" if req.decision == "approve" else "rejected"
    c.decided_by, c.decided_at, c.decision_note = trainer.id, datetime.datetime.utcnow(), note
    c.review_log = [*events,
                    {"status": c.status, "at": c.decided_at.isoformat(), "trainer": trainer.id, "note": note}]
    if c.status == "earned" and not c.verify_code:
        c.verify_code = f"IREP-X-{c.id[-10:].upper()}"
    record_audit(db, current_user, "certificate_proof.decided", "certificate", c.id, {"student_id": st.id, "decision": c.status})
    if c.status == "earned":
        notify_user(db, st.user_id, f"Certificate approved: {c.title}", "Your trainer reviewed the evidence. Your certificate is in Portfolio.",
                    title_ta=f"சான்றிதழ் சரிபார்க்கப்பட்டது: {c.title}", kind="approval", link="/student/certificates", college_id=c.college_id)
        name = get_user_name(db, st.user_id, "your child")
        parents = db.scalars(select(ParentStudent.parent_user_id).where(
            ParentStudent.student_id == st.id, ParentStudent.college_id == st.college_id
        )) if is_granted(db, st.id, "parent_data_processing") else []
        for pid in set(parents):   # L32
            notify_user(db, pid, f"{name} earned a certificate: {c.title}", c.issuer, title_ta=f"{name} சான்றிதழ் பெற்றார்: {c.title}",
                        kind="info", link="/parent/certificates", college_id=c.college_id)
    else:
        notify_user(db, st.user_id, f"Proof not accepted: {c.title}", note, title_ta=f"ஆதாரம் ஏற்கப்படவில்லை: {c.title}",
                    kind="approval", link="/student/certificates", college_id=c.college_id)
    db.commit()
    return _out(c)


# ------------------------------------------------------------------ Screen 27 (parent, L32)

@router.get("/parent/certificates")
def child_certificates(child_id: Optional[str] = None, lang: str = "en", current_user: TokenPayload = Depends(PARENT), db: Session = Depends(get_db)):
    child = get_child_for_parent(current_user, db, child_id)
    name = get_user_name(db, child.user_id, "Student")
    if not is_granted(db, child.id, "parent_data_processing"):
        return {"consent_required": True, "ward": {"id": child.id, "name": name}, "earned": [], "upcoming": []}
    certs = db.execute(select(Certificate).where(Certificate.student_id == child.id, Certificate.college_id == child.college_id,
                                                 Certificate.status.in_(["earned", "scheduled"]))
                       .order_by(Certificate.issued_on.desc())).scalars().all()
    # read-only copy: no proof files, no rejected or pending items (verified only after approval)
    return {"consent_required": False, "ward": {"id": child.id, "name": name},
            "earned": [_out(c, lang, with_proof=False) for c in certs if c.status == "earned"],
            "upcoming": [_out(c, lang, with_proof=False) for c in certs if c.status == "scheduled"]}


# ------------------------------------------------------------------ Screen 28 (college, L35 aggregates)

@router.get("/college/certifications/holders")
def college_certificate_holders(search: Optional[str] = Query(None, max_length=64), batch: Optional[str] = Query(None, max_length=128),
                                issuer: Optional[str] = Query(None, max_length=128), page: int = Query(1, ge=1),
                                current_user: TokenPayload = Depends(student_records), db: Session = Depends(get_db)):
    """D1 (27 Nov 2026): who holds which earned certificate, for placement. Names, register numbers, title, issuer and
    date only: never proof files, decision notes or anything a trainer wrote (rule 8). Each read is audited."""
    from models.schema import User
    PAGE = 50
    cid = current_user.college_id
    q = (select(Certificate.id, Certificate.title, Certificate.issuer, Certificate.cert_type, Certificate.issued_on, Certificate.verify_code,
                Student.id, Student.register_no, User.name, Batch.name)
         .join(Student, Student.id == Certificate.student_id).join(User, User.id == Student.user_id)
         .outerjoin(Batch, Batch.id == Student.batch_id)
         .where(Certificate.college_id == cid, Student.college_id == cid, Certificate.status == "earned"))
    if search and search.strip():
        like = f"%{search.strip()}%"
        q = q.where((User.name.ilike(like)) | (Student.register_no.ilike(like)) | (Certificate.title.ilike(like)))
    if batch:
        q = q.where(Batch.name == batch)
    if issuer:
        q = q.where(Certificate.issuer == issuer)
    total = db.execute(select(func.count()).select_from(q.subquery())).scalar_one()
    rows = db.execute(q.order_by(Certificate.issued_on.desc(), User.name).offset((page - 1) * PAGE).limit(PAGE)).all()
    record_audit(db, current_user, "college.certificate_holders_read", "certificate", None,
                 {"search": bool(search), "batch": batch, "issuer": issuer, "page": page, "rows": len(rows)})
    db.commit()
    return {"total": total, "page": page, "page_size": PAGE,
            "holders": [{"certificate_id": c_id, "title": title, "issuer": iss, "type": ctype, "issued_on": on.isoformat() if on else None,
                         "verify_code": vc, "student_id": sid, "register_no": reg, "name": name, "batch": bname}
                        for c_id, title, iss, ctype, on, vc, sid, reg, name, bname in rows]}


@router.get("/college/certifications")
def college_certifications(months: int = Query(6, ge=1, le=24), current_user: TokenPayload = Depends(college_staff), db: Session = Depends(get_db)):
    """Aggregates (names are in /college/certifications/holders): no files or notes."""
    cid = current_user.college_id
    base = select(Certificate).where(Certificate.college_id == cid)
    by_status = dict(db.execute(select(Certificate.status, func.count(Certificate.id)).where(Certificate.college_id == cid)
                                .group_by(Certificate.status)).all())
    since = (datetime.date.today().replace(day=1) - datetime.timedelta(days=31 * (months - 1))).replace(day=1)
    monthly = {}
    for d in db.execute(select(Certificate.issued_on).where(Certificate.college_id == cid, Certificate.status == "earned",
                                                            Certificate.issued_on >= since)).scalars():
        monthly[d.strftime("%Y-%m")] = monthly.get(d.strftime("%Y-%m"), 0) + 1
    issuers = db.execute(select(Certificate.issuer, func.count(Certificate.id)).where(Certificate.college_id == cid, Certificate.status == "earned")
                         .group_by(Certificate.issuer).order_by(func.count(Certificate.id).desc()).limit(8)).all()
    batches = db.execute(select(Batch.name, func.count(Certificate.id), func.count(func.distinct(Certificate.student_id)))
                         .join(Student, Student.id == Certificate.student_id).join(Batch, Batch.id == Student.batch_id)
                         .where(Certificate.college_id == cid, Certificate.status == "earned").group_by(Batch.name).order_by(Batch.name)).all()
    vouchers = db.execute(select(Certificate.status, func.count(Certificate.id)).where(Certificate.college_id == cid,
                                                                                       Certificate.voucher_code.is_not(None))
                          .group_by(Certificate.status)).all()
    v = dict(vouchers)
    students = db.execute(select(func.count(Student.id)).where(Student.college_id == cid)).scalar_one()
    holders = db.execute(select(func.count(func.distinct(Certificate.student_id))).where(Certificate.college_id == cid,
                                                                                         Certificate.status == "earned")).scalar_one()
    return {
        "totals": {"earned": by_status.get("earned", 0), "scheduled_exams": by_status.get("scheduled", 0),
                   "proofs_pending": by_status.get("pending_proof", 0), "proofs_rejected": by_status.get("rejected", 0),
                   "students_with_certificate_pct": round(100 * holders / students) if students else 0},
        "monthly": [{"month": k, "earned": monthly[k]} for k in sorted(monthly)],
        "issuers": [{"issuer": i, "earned": n} for i, n in issuers],
        "batches": [{"batch": b, "earned": n, "students": s} for b, n, s in batches],
        "vouchers": {"issued": sum(v.values()), "used": v.get("earned", 0) + v.get("pending_proof", 0), "unused": v.get("scheduled", 0)},
    }
