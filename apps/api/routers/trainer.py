from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from typing import Optional, List
from sqlalchemy.orm import Session
from sqlalchemy import select
import datetime

from core.database import get_db
from core.security import get_current_user, require_role, TokenPayload
from models.schema import (
    TrainerDirectThread, DirectMessage, CodingProblem, CodingSubmission,
)

router = APIRouter(prefix="/trainer", tags=["Trainer Screens"])

# --- SCREEN 13: Trainer Dashboard (PDF 8) + Screen 14 flag actions ---
import uuid
from core.tenant import get_trainer_for_user, get_trainer_batch_ids, get_user_name
from models.schema import AtRiskFlag, FlagAction, Student as StudentModel, User as UserModel
from services.trainer_dashboard import build_trainer_dashboard
from services.training_scope import trainer_learners, lock_decision, trainer_flag_scope
from services.readiness import roster_metrics
from services.at_risk import delivered_parents
from services.at_risk import ACTION_LABEL, RENOTIFY_AFTER, reason_text, request_parent_call
from services.audit import record_audit
from services.notifications import notify_user


class FlagActionRequest(BaseModel):
    action_type: str          # parent_call (= notify parent) | phone_call | extra_saturday | note
    note: Optional[str] = None
    outcome: Optional[str] = None   # phone_call: reached | no_answer | call_back


class MentorRequest(BaseModel):
    user_id: Optional[str] = None   # a trainer of the college; None removes the mentor


PHONE_OUTCOMES = {"reached": "Reached", "no_answer": "No answer", "call_back": "Asked to call back"}


class FlagResolveRequest(BaseModel):
    note: str


@router.get("/dashboard")
def get_trainer_dashboard(
    lang: str = "en",
    current_user: TokenPayload = Depends(require_role(["trainer"])),
    db: Session = Depends(get_db),
):
    trainer = get_trainer_for_user(current_user, db)
    return build_trainer_dashboard(db, trainer, current_user, lang)


def _flag_for_trainer(flag_id: str, current_user: TokenPayload, db: Session) -> AtRiskFlag:
    trainer = get_trainer_for_user(current_user, db)
    flag = db.scalar(select(AtRiskFlag).where(AtRiskFlag.id == flag_id,
        trainer_flag_scope(trainer, include_mentor=True)))
    if flag is None:
        raise HTTPException(status_code=404, detail="Flag not found")
    return flag


@router.get("/at-risk")
def list_at_risk_flags(
    status: Optional[str] = "open",
    lang: str = "en",
    current_user: TokenPayload = Depends(require_role(["trainer"])),
    db: Session = Depends(get_db),
):
    trainer = get_trainer_for_user(current_user, db)
    q = select(AtRiskFlag).where(trainer_flag_scope(trainer))
    if status and status != "all":
        q = q.where(AtRiskFlag.status == status) if status != "open" else q.where(AtRiskFlag.status != "resolved")
    flags = db.execute(q.order_by(AtRiskFlag.flagged_on.desc())).scalars().all()
    students = {st.id: (st, nm) for st, nm in db.execute(
        select(StudentModel, UserModel.name).join(UserModel, UserModel.id == StudentModel.user_id)
        .where(StudentModel.id.in_([f.student_id for f in flags] or ["__none__"]))
    ).all()}
    lg = lang if lang in ("en", "ta") else "en"

    delivered = delivered_parents(db, flags)
    scores, attendance = roster_metrics(db, [st for st, _ in students.values()])

    def row(f):
        st = students.get(f.student_id, (None, "Student"))[0]
        return {
            "id": f.id, "student_id": f.student_id, "name": students.get(f.student_id, (None, "Student"))[1],
            "score": scores[st.id][0] if st else None, "band": scores[st.id][1] if st else None,
            "attendance_pct": attendance.get(f.student_id), "batch": st.batch_name if st else None,
            "reason_key": f.reason_key, "issue": reason_text(f.reason_key, f.reason_text, lg), "severity": f.severity, "status": f.status,
            "suggested_action": f.suggested_action, "action_label": ACTION_LABEL[f.suggested_action][lg],
            "parent_notified": f.id in delivered, "flagged_on": f.flagged_on.isoformat() if f.flagged_on else None,
            "parent_notified_at": f.parent_notified_at.isoformat() if f.id in delivered and f.parent_notified_at else None,
            "mentor": {"user_id": f.mentor_user_id, "name": mentor_names.get(f.mentor_user_id)} if f.mentor_user_id else None,
        }
    mentor_names = dict(db.execute(select(UserModel.id, UserModel.name).where(
        UserModel.id.in_([f.mentor_user_id for f in flags if f.mentor_user_id] or ["_"]))).all())
    rows = [row(f) for f in flags]
    from services.study_buddy import calls_by_student
    ai = calls_by_student(db, {f.student_id for f in flags}, days=7)          # L21
    for r in rows:
        r["ai_calls_7d"] = ai.get(r["student_id"], 0)
    summary = {"open": sum(1 for f in flags if f.status != "resolved"),
               "high": sum(1 for f in flags if f.status != "resolved" and f.severity == "high"),
               "parents_alerted": len(set().union(*delivered.values()))}
    return {"flags": rows, "total": len(flags), "summary": summary}


@router.get("/flags/{flag_id}")
def get_flag(
    flag_id: str,
    lang: str = "en",
    current_user: TokenPayload = Depends(require_role(["trainer"])),
    db: Session = Depends(get_db),
):
    """Screen 14: one flag with its history of actions (own batches only; else 404)."""
    flag = _flag_for_trainer(flag_id, current_user, db)
    lg = lang if lang in ("en", "ta") else "en"
    actions = db.execute(select(FlagAction).where(FlagAction.flag_id == flag.id).order_by(FlagAction.created_at)).scalars().all()
    student = db.execute(select(StudentModel).filter_by(id=flag.student_id)).scalar_one_or_none()
    delivered = flag.id in delivered_parents(db, [flag])
    return {"id": flag.id, "status": flag.status, "issue": reason_text(flag.reason_key, flag.reason_text, lg),
            "name": get_user_name(db, student.user_id, "Student") if student else None, "batch": student.batch_name if student else None,
            "renotify_after_days": RENOTIFY_AFTER.days,
            "suggested_action": flag.suggested_action, "action_label": ACTION_LABEL[flag.suggested_action][lg],
            "parent_notified": delivered, "resolution_note": flag.resolution_note,
            "parent_notified_at": flag.parent_notified_at.isoformat() if delivered and flag.parent_notified_at else None,
            "mentor": _mentor_out(db, flag),
            "actions": [{"type": a.action_type, "note": a.note, "by": a.actor_name,
                         "at": a.created_at.isoformat() if a.created_at else None} for a in actions]}


@router.post("/flags/{flag_id}/actions")
def add_flag_action(
    flag_id: str,
    req: FlagActionRequest,
    current_user: TokenPayload = Depends(require_role(["trainer"])),
    db: Session = Depends(get_db),
):
    if req.action_type not in ("parent_call", "phone_call", "extra_saturday", "note"):
        raise HTTPException(status_code=422, detail="Unknown action type (assign a mentor with POST /flags/{id}/mentor)")
    if req.action_type == "phone_call":
        if req.outcome not in PHONE_OUTCOMES:
            raise HTTPException(status_code=422, detail="Say how the call went: reached, no_answer or call_back")
        req.note = f"{PHONE_OUTCOMES[req.outcome]}" + (f": {req.note.strip()}" if req.note and req.note.strip() else "")
    flag = _flag_for_trainer(flag_id, current_user, db)
    if flag.status == "resolved":
        raise HTTPException(409, "This support case is already resolved.")
    if req.action_type == "parent_call" and flag.college_id != current_user.college_id:
        raise HTTPException(status_code=409, detail="Cross-college parent messaging is not yet supported. Record a private support note instead.")
    student = db.execute(select(StudentModel).filter_by(id=flag.student_id)).scalar_one()
    student_name = get_user_name(db, student.user_id, "Student")
    action = FlagAction(
        id=f"fa_{uuid.uuid4().hex[:18]}", college_id=flag.college_id, flag_id=flag.id,
        action_type=req.action_type, note=req.note, actor_user_id=current_user.sub, actor_name=current_user.name,
    )
    db.add(action)
    if flag.status == "open":
        flag.status = "in_progress"
    call = None
    if req.action_type == "parent_call":
        call = request_parent_call(db, flag, current_user.sub)      # L31: alert, thread message, overview
        record_audit(db, current_user, "at_risk.parent_call", "at_risk_flag", flag.id,
                     {"student_id": flag.student_id, "outcome": call})
    record_audit(db, current_user, "at_risk.action", "at_risk_flag", flag.id,
                 {"action_type": req.action_type, "student_id": flag.student_id, "parent_call": call}, college_id=flag.college_id)
    db.commit()
    return {"success": True, "flag_id": flag.id, "status": flag.status, "action_id": action.id,
            "parent_notified": flag.id in delivered_parents(db, [flag]), "notified_now": call == "sent",
            "parent_call": call, "student": student_name}


def _mentor_out(db: Session, flag: AtRiskFlag) -> Optional[dict]:
    if not flag.mentor_user_id:
        return None
    name = db.execute(select(UserModel.name).where(UserModel.id == flag.mentor_user_id)).scalar_one_or_none()
    return {"user_id": flag.mentor_user_id, "name": name, "since": flag.mentor_assigned_at.isoformat() if flag.mentor_assigned_at else None}


@router.get("/mentors")
def mentor_choices(current_user: TokenPayload = Depends(require_role(["trainer"])), db: Session = Depends(get_db)):
    """Trainers of my college who can mentor a student (me first)."""
    from models.schema import Trainer
    rows = db.execute(select(UserModel.id, UserModel.name).join(Trainer, Trainer.user_id == UserModel.id)
                      .where(Trainer.college_id == current_user.college_id, UserModel.is_active.is_(True)).order_by(UserModel.name)).all()
    return {"mentors": sorted([{"user_id": uid, "name": n, "is_me": uid == current_user.sub} for uid, n in rows], key=lambda m: not m["is_me"])}


@router.post("/flags/{flag_id}/mentor")
def assign_mentor(flag_id: str, req: MentorRequest, current_user: TokenPayload = Depends(require_role(["trainer"])), db: Session = Depends(get_db)):
    """Assign (or remove) the student's mentor: the mentor and the student are told; the mentor sees the student
    under My mentees. Recorded in the flag's history and the audit log."""
    from models.schema import Trainer
    flag = _flag_for_trainer(flag_id, current_user, db)
    student = db.execute(select(StudentModel).filter_by(id=flag.student_id)).scalar_one()
    student_name = get_user_name(db, student.user_id, "Student")
    mentor = None
    if req.user_id:
        if flag.college_id != current_user.college_id:
            raise HTTPException(status_code=409, detail="Cross-college mentor delegation is not yet supported")
        mentor = db.execute(select(UserModel).join(Trainer, Trainer.user_id == UserModel.id)
                            .where(UserModel.id == req.user_id, Trainer.college_id == current_user.college_id)).scalar_one_or_none()
        if mentor is None:
            raise HTTPException(status_code=404, detail="Pick a trainer of this college")
    flag.mentor_user_id = mentor.id if mentor else None
    flag.mentor_assigned_at = datetime.datetime.utcnow() if mentor else None
    if flag.status == "open":
        flag.status = "in_progress"
    db.add(FlagAction(id=f"fa_{uuid.uuid4().hex[:18]}", college_id=flag.college_id, flag_id=flag.id, action_type="mentor",
                      note=f"Mentor: {mentor.name}" if mentor else "Mentor removed", actor_user_id=current_user.sub, actor_name=current_user.name))
    if mentor:
        if mentor.id != current_user.sub:
            notify_user(db, mentor.id, f"You are mentoring {student_name}", f"Assigned by {current_user.name}: {reason_text(flag.reason_key, flag.reason_text, 'en')}",
                        title_ta=f"நீங்கள் {student_name}-க்கு வழிகாட்டி", body_ta=f"{current_user.name} நியமித்தார்: {reason_text(flag.reason_key, flag.reason_text, 'ta')}",
                        kind="info", link="/trainer/at-risk?tab=mentees", college_id=flag.college_id)
        if student.user_id:
            notify_user(db, student.user_id, f"{mentor.name} is your mentor", "They will check in with you about your progress.",
                        title_ta=f"{mentor.name} உங்கள் வழிகாட்டி", body_ta="உங்கள் முன்னேற்றம் பற்றி அவர் உங்களுடன் பேசுவார்.",
                        kind="info", link="/student", college_id=flag.college_id)
    record_audit(db, current_user, "at_risk.mentor", "at_risk_flag", flag.id, {"student_id": flag.student_id, "mentor": flag.mentor_user_id}, college_id=flag.college_id)
    db.commit()
    return {"success": True, "mentor": _mentor_out(db, flag), "status": flag.status}


@router.get("/mentees")
def my_mentees(lang: str = "en", current_user: TokenPayload = Depends(require_role(["trainer"])), db: Session = Depends(get_db)):
    """Students I mentor with a valid current membership."""
    trainer = get_trainer_for_user(current_user, db)
    lg = lang if lang in ("en", "ta") else "en"
    rows = db.execute(select(AtRiskFlag, StudentModel, UserModel.name).join(StudentModel, StudentModel.id == AtRiskFlag.student_id)
                      .join(UserModel, UserModel.id == StudentModel.user_id)
                      .where(trainer_flag_scope(trainer, include_mentor=True), AtRiskFlag.mentor_user_id == current_user.sub,
                             AtRiskFlag.status != "resolved").order_by(AtRiskFlag.mentor_assigned_at.desc())).all()
    scores, attendance = roster_metrics(db, [st for _, st, _ in rows])
    return {"mentees": [{"flag_id": f.id, "student_id": st.id, "name": name, "batch": st.batch_name, "issue": reason_text(f.reason_key, f.reason_text, lg),
                         "score": scores[st.id][0], "attendance_pct": attendance[st.id],
                         "since": f.mentor_assigned_at.isoformat() if f.mentor_assigned_at else None} for f, st, name in rows]}


@router.post("/flags/{flag_id}/resolve")
def resolve_flag(
    flag_id: str,
    req: FlagResolveRequest,
    current_user: TokenPayload = Depends(require_role(["trainer"])),
    db: Session = Depends(get_db),
):
    if not req.note or not req.note.strip():
        raise HTTPException(status_code=422, detail="A resolution note is required")
    flag = _flag_for_trainer(flag_id, current_user, db)
    flag.status = "resolved"
    flag.resolution_note = req.note.strip()
    flag.resolved_by = current_user.sub
    flag.resolved_at = datetime.datetime.utcnow()
    db.add(FlagAction(id=f"fa_{uuid.uuid4().hex[:18]}", college_id=flag.college_id, flag_id=flag.id,
                      action_type="resolve", note=req.note.strip(), actor_user_id=current_user.sub, actor_name=current_user.name))
    record_audit(db, current_user, "at_risk.resolve", "at_risk_flag", flag.id, {"student_id": flag.student_id}, college_id=flag.college_id)
    db.commit()
    return {"success": True, "flag_id": flag.id, "status": flag.status}


@router.get("/coding-problems")
def list_trainer_coding_problems(
    current_user: TokenPayload = Depends(require_role(["trainer", "college_admin"])),
    db: Session = Depends(get_db)
):
    problems = db.execute(
        select(CodingProblem).where(CodingProblem.college_id == current_user.college_id, CodingProblem.status != "deleted")
        .order_by(CodingProblem.created_at.asc())
    ).scalars().all()
    
    result = []
    for p in problems:
        total_subs = db.execute(
            select(CodingSubmission).filter_by(problem_id=p.id, college_id=current_user.college_id)
        ).scalars().all()
        accepted = len([s for s in total_subs if s.status == "Accepted"])
        result.append({
            "id": p.id,
            "title": p.title,
            "difficulty": p.difficulty,
            "topic": p.topic,
            "company_tags": p.company_tags,
            "week_info": p.week_info,
            "trainer_author": p.trainer_author or "Arun K.",
            "total_submissions": len(total_subs),
            "accepted_submissions": accepted,
            "solved_percentage": round((accepted / max(1, len(total_subs))) * 100) if total_subs else 0
        })
    return {"problems": result, "total": len(result)}

# Screen 35 Trainer Message Hub lives in routers/messages_hub.py

# --- Lab access approvals (Screen 29 / 43) ---
from models.schema import LabApproval, VirtualLabItem
from services.notifications import notify_user as _notify


class LabDecisionRequest(BaseModel):
    decision: str            # approve | deny
    reason: Optional[str] = None


@router.get("/approvals/labs")
def list_lab_approvals(
    status: Optional[str] = "pending",
    current_user: TokenPayload = Depends(require_role(["trainer"])),
    db: Session = Depends(get_db),
):
    trainer = get_trainer_for_user(current_user, db)
    ids = trainer_learners(trainer).with_only_columns(StudentModel.id)
    q = (select(LabApproval, StudentModel, UserModel.name, VirtualLabItem.name)
         .join(StudentModel, StudentModel.id == LabApproval.student_id)
         .join(UserModel, UserModel.id == StudentModel.user_id)
         .join(VirtualLabItem, VirtualLabItem.id == LabApproval.lab_id)
         .where(LabApproval.college_id == StudentModel.college_id, VirtualLabItem.college_id == StudentModel.college_id,
                StudentModel.id.in_(ids)))
    if status and status != "all":
        q = q.where(LabApproval.status == status)
    rows = db.execute(q.order_by(LabApproval.created_at.desc())).all()
    return {"approvals": [
        {"id": ap.id, "lab_id": ap.lab_id, "lab_name": lab_name, "student_id": st.id, "student_name": name,
         "batch": st.batch_name, "status": ap.status, "aup_accepted": ap.aup_accepted_at is not None,
         "requested_at": ap.created_at.isoformat() if ap.created_at else None, "reason": ap.reason}
        for ap, st, name, lab_name in rows
    ]}


@router.post("/approvals/labs/{approval_id}")
def decide_lab_approval(
    approval_id: str,
    req: LabDecisionRequest,
    current_user: TokenPayload = Depends(require_role(["trainer"])),
    db: Session = Depends(get_db),
):
    if req.decision not in ("approve", "deny"):
        raise HTTPException(status_code=422, detail="decision must be approve or deny")
    if req.decision == "deny" and not (req.reason or "").strip():
        raise HTTPException(status_code=422, detail="A reason is required to deny access")
    trainer = get_trainer_for_user(current_user, db)
    ap = db.get(LabApproval, approval_id)
    st = db.scalar(trainer_learners(trainer).where(StudentModel.id == ap.student_id,
                                                    StudentModel.college_id == ap.college_id)) if ap else None
    if not st:
        raise HTTPException(status_code=404, detail="Approval not found")
    lock_decision(db, ap)
    if ap.status != "pending":
        raise HTTPException(status_code=409, detail=f"Already {ap.status}")
    from services.lab_orchestrator import access_block
    from services.student_requests import resolved
    lab = db.get(VirtualLabItem, ap.lab_id)
    if not lab or lab.college_id != st.college_id:
        raise HTTPException(404, "Lab not found")
    if req.decision == "approve" and (block := access_block(db, st, lab)):
        raise HTTPException(409, block)
    resolved(db, ap.id)
    ap.student_reason = ap.student_reason or ap.reason
    ap.status = "approved" if req.decision == "approve" else "denied"
    ap.reason = (req.reason or "").strip() or None
    ap.decided_by = current_user.sub
    ap.decided_at = datetime.datetime.utcnow()
    if ap.status == "approved":
        _notify(db, st.user_id, f"Access approved: {lab.name}", "Access granted. Availability and quota are checked on launch.",
                title_ta=f"அனுமதி வழங்கப்பட்டது: {lab.name}", body_ta="இப்போது லேபைத் தொடங்கலாம்.", kind="approval", link="/student/labs")
    else:
        _notify(db, st.user_id, f"Access declined: {lab.name}", ap.reason,
                title_ta=f"அனுமதி மறுக்கப்பட்டது: {lab.name}", kind="approval", link="/student/labs")
    record_audit(db, current_user, f"lab.access_{ap.status}", "lab_approval", ap.id, {"lab_id": ap.lab_id, "student_id": st.id})
    db.commit()
    return {"success": True, "status": ap.status}
