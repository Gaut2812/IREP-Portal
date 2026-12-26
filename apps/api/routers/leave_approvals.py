"""Screens 10 · Attendance (parent) and 43 · Approvals (trainer): links L07, L08, L09.
Spec: docs/screens/10-43-parent-attendance-and-approvals.md
"""
import calendar
import datetime
import uuid
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from core.database import get_db
from services.training_scope import trainer_learners, student_batch_content, lock_decision
from services.readiness import register_percentage
from core.security import TokenPayload, require_role
from core.tenant import get_child_for_parent, get_student_for_user, get_trainer_for_user, get_user_name
from models.schema import (Batch, ProgramBatch, TrainingProgram, ScheduleChange, Certificate, LabApproval, LeaveRequest, SessionAttendance, SessionItem, Student, Trainer, User, VirtualLabItem)
from services.audit import record_audit
from services.consent import current as consent_state
from services.leave import apply_approved_leave
from services import student_requests as changes
from services.credentials import history
from services.cohort_naming import group_label
from services.lab_orchestrator import access_block
from services.notifications import notify_user
from services.templates import render

router = APIRouter(tags=["Screens 10/43 · Parent attendance and approvals"])
PARENT = require_role(["parent"])
TRAINER = require_role(["trainer"])
STUDENT = require_role(["student"])
MAX_DAYS, PAST_DAYS, AHEAD_DAYS = 30, changes.PAST_DAYS, changes.AHEAD_DAYS


class LeaveIn(BaseModel):
    child_id: Optional[str] = None
    start_date: datetime.date
    end_date: datetime.date
    reason: str = Field(min_length=5, max_length=1000)


class DecisionIn(BaseModel):
    decision: str = Field(pattern="^(approve|deny)$")
    note: Optional[str] = Field(default=None, max_length=1000)


def _leave_out(r: LeaveRequest) -> dict:
    return {"id": r.id, "student_id": r.student_id, "start_date": r.start_date.isoformat(), "end_date": r.end_date.isoformat(),
            "reason": r.reason, "status": r.status, "decision_note": r.decision_note, "requested_at": r.created_at.isoformat()}


# ---------------------------------------------------------------------------
# 10 · parent
# ---------------------------------------------------------------------------

@router.get("/parent/attendance")
def parent_attendance(child_id: Optional[str] = None, month: Optional[str] = Query(None, pattern=r"^\d{4}-\d{2}$"), lang: str = "en",
                      current_user: TokenPayload = Depends(PARENT), db: Session = Depends(get_db)):
    child = get_child_for_parent(current_user, db, child_id)
    name = get_user_name(db, child.user_id, "Student")
    if consent_state(db, child.id, "parent_data_processing") != "granted":     # screen 48 gate, as on 15
        return {"consent_required": True, "ward": {"id": child.id, "name": name}}
    today = datetime.date.today()
    y, m = (int(month[:4]), int(month[5:])) if month else (today.year, today.month)
    if not (1 <= m <= 12 and 1 <= y < 9999):
        raise HTTPException(422, "Choose a valid month.")
    first = datetime.date(y, m, 1)
    last = datetime.date(y, m, calendar.monthrange(y, m)[1])
    sessions = db.execute(select(SessionItem).where(
        student_batch_content(SessionItem, child),
        SessionItem.scheduled_start >= datetime.datetime.combine(first, datetime.time.min),
        SessionItem.scheduled_start < datetime.datetime.combine(last + datetime.timedelta(days=1), datetime.time.min))
        .order_by(SessionItem.scheduled_start)).scalars().all()
    att = {a.session_id: a for a in db.execute(select(SessionAttendance).where(
        SessionAttendance.student_id == child.id, SessionAttendance.session_id.in_([s.id for s in sessions] or ["_"]))).scalars()}
    now = datetime.datetime.now()
    rows, counts = [], {"Present": 0, "Absent": 0, "Excused": 0}
    for s in sessions:
        if s.status == "Cancelled":
            st = "Cancelled"
        elif s.id in att:
            st = att[s.id].status if att[s.id].status in counts else "Absent"
        else:
            st = "Upcoming" if s.scheduled_end > now else "Not marked"
        if st in counts:
            counts[st] += 1
        rows.append({"session_id": s.id, "date": s.scheduled_start.date().isoformat(), "time": s.scheduled_start.strftime("%H:%M"),
                     "title": s.title, "status": st})
    marked = counts["Present"] + counts["Absent"]
    leaves = db.execute(select(LeaveRequest).where(LeaveRequest.student_id == child.id).order_by(LeaveRequest.created_at.desc()).limit(20)).scalars().all()
    return {"consent_required": False, "ward": {"id": child.id, "name": name, "batch": child.batch_name},
            "month": first.strftime("%Y-%m"), "sessions": rows,
            "summary": {**{k.lower(): v for k, v in counts.items()}, "pct": round(100 * counts["Present"] / marked, 2) if marked else None,
                        "overall_pct": register_percentage(db, child)},
            "leave_requests": [_leave_out(r) for r in leaves]}


@router.post("/parent/leave-requests", status_code=status.HTTP_201_CREATED)
def request_leave(req: LeaveIn, current_user: TokenPayload = Depends(PARENT), db: Session = Depends(get_db)):
    child = get_child_for_parent(current_user, db, req.child_id)
    return _create_leave(req, current_user, db, child)


def _create_leave(req, current_user, db, child, session_id=None):
    lock_decision(db, child)
    if session_id:
        changes.valid_session(db, child, session_id, req.start_date)
    if len(req.reason.strip()) < 5:
        raise HTTPException(422, "Enter at least five characters.")
    today = datetime.date.today()
    if req.end_date < req.start_date:
        raise HTTPException(status_code=422, detail="The leave must end on or after the day it starts")
    if (req.end_date - req.start_date).days + 1 > MAX_DAYS:
        raise HTTPException(status_code=422, detail=f"One request covers at most {MAX_DAYS} days")
    if req.start_date < today - datetime.timedelta(days=PAST_DAYS) or req.start_date > today + datetime.timedelta(days=AHEAD_DAYS):
        raise HTTPException(status_code=422, detail=f"Leave can start up to {PAST_DAYS} days ago and up to {AHEAD_DAYS} days ahead")
    overlap = db.execute(select(LeaveRequest.id).where(
        LeaveRequest.student_id == child.id, LeaveRequest.status.in_(("pending", "approved")),
        LeaveRequest.start_date <= req.end_date, LeaveRequest.end_date >= req.start_date)).first()
    if overlap:
        raise HTTPException(status_code=409, detail="These dates overlap another leave request")
    r = LeaveRequest(id=f"lv_{uuid.uuid4().hex[:16]}", college_id=child.college_id, student_id=child.id, requested_by=current_user.sub,
                     start_date=req.start_date, end_date=req.end_date, reason=req.reason.strip())
    r.session_id = session_id
    db.add(r)
    db.flush()
    record_audit(db, current_user, "leave.requested", "leave_request", r.id,
                 {"student_id": child.id, "start": r.start_date.isoformat(), "end": r.end_date.isoformat()})
    name = get_user_name(db, child.user_id, "A student")
    staff = changes.reviewers(db, child)
    if not staff:
        raise HTTPException(409, "No active trainer assigned.")
    for _, account in staff:
        uid = account.id
        notify_user(db, uid, f"Leave request: {name}", f"{r.start_date.isoformat()} to {r.end_date.isoformat()}",
                    title_ta=f"விடுப்புக் கோரிக்கை: {name}", kind="approval", link=changes.request_link(r.id))
    db.commit()
    return _leave_out(r)


# ---------------------------------------------------------------------------
# 43 · trainer approvals (one queue)
# ---------------------------------------------------------------------------

def _queries(learner_ids, trainer=None):
    for model in (LeaveRequest, LabApproval, Certificate, ScheduleChange):
        query = (select(model, Student, User, Batch, TrainingProgram.name)
                 .join(Student, Student.id == model.student_id)
                 .join(User, User.id == Student.user_id)
                 .outerjoin(Batch, Batch.id == Student.batch_id)
                 .outerjoin(ProgramBatch, ProgramBatch.batch_id == Batch.id)
                 .outerjoin(TrainingProgram, TrainingProgram.id == ProgramBatch.program_id)
                 .where(model.college_id == Student.college_id, Student.id.in_(learner_ids)))
        if model is Certificate:
            query = query.where(Certificate.cert_type.in_(("external", "exam")), Certificate.proof_key.is_not(None),
                                Certificate.status.in_(CERT_STATES))
        if model is ScheduleChange and trainer:
            query = query.where(ScheduleChange.trainer_id == trainer.id, ScheduleChange.batch_id == Student.batch_id)
        if model is LabApproval:
            query = query.join(VirtualLabItem, VirtualLabItem.id == LabApproval.lab_id).where(
                VirtualLabItem.college_id == Student.college_id)
        yield model, query


CERT_STATES = {"pending_proof": "pending", "earned": "approved", "rejected": "denied"}


@router.get("/trainer/approvals/count")
def pending_count(current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(current_user, db)
    learners = trainer_learners(trainer).with_only_columns(Student.id)
    total = sum(db.scalar(q.with_only_columns(func.count(model.id)).where(
        model.status == ("pending_proof" if model is Certificate else "pending"))) for model, q in _queries(learners, trainer))
    return {"pending": total}


def _queue(db, learner_ids, trainer=None, status="all"):
    items = []
    for model, q in _queries(learner_ids, trainer):
        if status != "all":
            states = ["approved", "denied"] if status == "decided" else [status]
            if model is Certificate:
                states = [k for k, v in CERT_STATES.items() if v in states]
            q = q.where(model.status.in_(states))
        for row, st, user, batch, program in db.execute(q):
            submitted = row.created_at
            note = getattr(row, "decision_note", None)
            if model is LeaveRequest:
                kind = "leave"
                session = db.get(SessionItem, row.session_id) if row.session_id else None
                detail = dict(start_date=row.start_date, end_date=row.end_date, reason=row.reason,
                              session=session.title if session and session.batch_id == st.batch_id else None,
                              requested_by=get_user_name(db, row.requested_by, "Parent"))
            elif model is LabApproval:
                kind = "lab_access"
                lab = db.get(VirtualLabItem, row.lab_id)
                note = row.reason if row.status != "pending" else None
                detail = dict(lab_name=lab.name, reason=row.student_reason, aup_accepted=bool(row.aup_accepted_at),
                              meter=lab.meter, profile=lab.profile, access_block=access_block(db, st, lab)
                              if row.status == "pending" else None)
            elif model is Certificate:
                kind = "certificate"
                submitted = row.proof_submitted_at or submitted
                detail = dict(title=row.title, issuer=row.issuer, issued_on=row.issued_on, exam_date=row.exam_date,
                              expires_on=row.expires_on, credential_id=row.credential_id, filename=row.proof_filename,
                              rejections=[e["note"] for e in history(row) if e["status"] == "rejected" and e.get("note")],
                              proof_url=f"/api/v1/{'trainer' if trainer else 'student'}/certificates/{row.id}/proof")
            else:
                kind = row.kind
                detail = dict(title=row.title, target_id=row.target_id, original_at=row.original_at,
                              requested_for=row.requested_for, reason=row.reason)
            actor = row.decided_by
            if actor and model is not LabApproval:
                reviewer = db.get(Trainer, actor)
                actor = reviewer.user_id if reviewer else None
            items.append(dict(type=kind, id=row.id, student_id=st.id, student_name=user.name, avatar=user.avatar_initials,
                              batch=group_label(batch) if batch else st.batch_name, batch_id=st.batch_id, program=program,
                              status=CERT_STATES.get(row.status, row.status), detail=detail, decision_note=note,
                              requested_at=submitted.isoformat() if submitted else None, decided_at=row.decided_at,
                              decided_by=get_user_name(db, actor, "Trainer") if actor else None))
    items.sort(key=lambda i: i["requested_at"] or "", reverse=True)
    items.sort(key=lambda i: i["status"] != "pending")
    counts = dict.fromkeys(("leave", "lab_access", "certificate"), 0)
    for item in items:
        counts[item["type"]] = counts.get(item["type"], 0) + 1
    return {"items": items, "counts": counts}


@router.get("/trainer/approvals")
def approvals_queue(status_filter: str = Query("pending", alias="status"), current_user: TokenPayload = Depends(TRAINER),
                    db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(current_user, db)
    return _queue(db, trainer_learners(trainer).with_only_columns(Student.id), trainer, status_filter)


@router.get("/student/requests")
def student_requests(current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    result = _queue(db, [st.id])
    pending = {(i["type"], i["detail"].get("target_id")) for i in result["items"] if i["status"] == "pending"}
    result["options"] = [o for o in changes.options(db, st, current_user)
                         if (o["kind"], o["target_id"]) not in pending]
    return result


class RequestIn(BaseModel):
    kind: str = Field(pattern="^(leave|assessment_extension|project_extension|interview_reschedule)$")
    target_id: str = Field(min_length=1, max_length=64)
    requested_for: Optional[datetime.datetime] = None
    reason: str = Field(min_length=5, max_length=1000)


@router.post("/student/requests", status_code=201)
def submit_request(req: RequestIn, current_user: TokenPayload = Depends(STUDENT), db: Session = Depends(get_db)):
    st = get_student_for_user(current_user, db)
    reason = req.reason.strip()
    if len(reason) < 5:
        raise HTTPException(422, "Enter a reason of at least five characters.")
    if req.kind == "leave":
        slot = db.scalar(changes.session_query(st).where(SessionItem.id == req.target_id))
        if not slot:
            raise HTTPException(404, "Session unavailable.")
        day = slot.scheduled_start.date()
        return _create_leave(LeaveIn(start_date=day, end_date=day, reason=reason), current_user, db, st, slot.id)
    choice, _ = changes.validate(db, st, current_user, req.kind, req.target_id, req.requested_for)
    row = ScheduleChange(id=f"sr_{uuid.uuid4().hex[:16]}", college_id=st.college_id, student_id=st.id,
                         batch_id=st.batch_id, trainer_id=choice["trainer_id"], kind=req.kind, target_id=req.target_id,
                         title=choice["title"], original_at=choice["original_at"], requested_for=req.requested_for,
                         reason=reason, status="pending")
    db.add(row)
    db.flush()
    notify_user(db, db.get(Trainer, row.trainer_id).user_id, changes.LABELS[row.kind],
                f"{get_user_name(db, st.user_id, 'Student')} · {row.title}", kind="approval", link=changes.request_link(row.id))
    record_audit(db, current_user, "schedule.requested", "schedule_change", row.id,
                 {"target": row.target_id, "kind": row.kind, "from": row.original_at.isoformat(),
                  "to": row.requested_for.isoformat(), "student_id": st.id})
    db.commit()
    return {"id": row.id, "status": row.status}


@router.post("/trainer/approvals/changes/{request_id}")
def decide_change(request_id: str, req: DecisionIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(current_user, db)
    row = db.scalar(select(ScheduleChange).filter_by(id=request_id, trainer_id=trainer.id))
    st = db.scalar(trainer_learners(trainer).where(Student.id == row.student_id, Student.college_id == row.college_id,
                                                  Student.batch_id == row.batch_id)) if row else None
    if not st:
        raise HTTPException(404, "Request not found.")
    lock_decision(db, row)
    if row.status != "pending":
        raise HTTPException(409, "Request already decided.")
    note = (req.note or "").strip() or None
    if req.decision == "deny" and not note:
        raise HTTPException(422, "Give a rejection reason.")
    board_update = None
    if req.decision == "approve":
        student_user = TokenPayload(sub=st.user_id, role="student", college_id=st.college_id)
        _, target = changes.validate(db, st, student_user, row.kind, row.target_id, row.requested_for, pending=row)
        if row.kind == "project_extension":
            target.due_on = row.requested_for.date()
            board_update = target.team_id, target.id
        elif row.kind == "interview_reschedule":
            from routers.interviews import apply_reschedule
            apply_reschedule(db, current_user, row.target_id, row.requested_for)
        # Approved assessment rows are read directly by the practice timing service.
    row.status = "approved" if req.decision == "approve" else "denied"
    row.decided_by, row.decision_note, row.decided_at = trainer.id, note, datetime.datetime.utcnow()
    changes.resolved(db, row.id)
    record_audit(db, current_user, f"schedule.{row.status}", "schedule_change", row.id,
                 {"target": row.target_id, "kind": row.kind, "student_id": st.id, "previous": "pending",
                  "from": row.original_at.isoformat(), "requested": row.requested_for.isoformat()})
    notify_user(db, st.user_id, f"{changes.LABELS[row.kind]} {row.status}", note or row.title,
                kind="approval", link="/student/requests")
    db.commit()
    if board_update:
        from routers.projects import _publish
        _publish(board_update[0], "task", task_id=board_update[1])
    return {"id": row.id, "status": row.status}


@router.post("/trainer/approvals/leave/{leave_id}")
def decide_leave(leave_id: str, req: DecisionIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(current_user, db)
    r = db.get(LeaveRequest, leave_id)
    st = db.scalar(trainer_learners(trainer).where(Student.id == r.student_id,
                                                  Student.college_id == r.college_id)) if r else None
    if st is None:
        raise HTTPException(status_code=404, detail="Leave request not found in your batches")
    lock_decision(db, r)
    if r.status != "pending":
        raise HTTPException(status_code=409, detail=f"This request is already {r.status}")
    note = (req.note or "").strip() or None
    if req.decision == "deny" and not note:
        raise HTTPException(status_code=422, detail="Give a reason when denying leave")
    if r.session_id and req.decision == "approve":
        changes.valid_session(db, st, r.session_id, r.start_date)
    changes.resolved(db, r.id)
    now = datetime.datetime.now()
    r.status = "approved" if req.decision == "approve" else "denied"
    r.decided_by, r.decision_note, r.decided_at = trainer.id, note, datetime.datetime.utcnow()
    effect = apply_approved_leave(db, r, now) if r.status == "approved" else {"excused": 0, "kept": 0}
    record_audit(db, current_user, f"leave.{r.status}", "leave_request", r.id, {"student_id": st.id, **effect})
    name = get_user_name(db, st.user_id, "your child")
    dates = f"{r.start_date.isoformat()} to {r.end_date.isoformat()}"
    if r.status == "approved":
        title, title_ta, body = f"Leave approved for {name}", f"{name} விடுப்பு அனுமதிக்கப்பட்டது", dates
    else:
        title, title_ta, body = f"Leave not approved for {name}", f"{name} விடுப்பு அனுமதிக்கப்படவில்லை", f"{dates}: {note}"
    text = render(db, f"leave.{r.status}", {"title_en": title, "title_ta": title_ta, "body_en": body, "body_ta": None},
                  student=name, dates=dates, note=note or "")              # screen 46 template when one exists (L37)
    notify_user(db, st.user_id, f"Leave {r.status}", f"{dates} {note or ''}".strip(),
                kind="approval", link="/student/requests")
    if r.requested_by != st.user_id:
        notify_user(db, r.requested_by, text["title_en"], text["body_en"], title_ta=text["title_ta"], body_ta=text["body_ta"],
                kind="approval", link="/parent/attendance", college_id=r.college_id)
    db.commit()
    return {"id": r.id, "status": r.status, **effect}
