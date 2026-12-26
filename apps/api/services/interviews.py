"""Screen 36/37 mock interviews.

Booking: one booking per slot, enforced by a UNIQUE constraint on
interview_bookings.slot_id, so two students racing for the same slot can
never both win. Scores: rubric rows exist only once the trainer submits;
the student sees nothing about a round until `submitted_at` is set.
"""
import datetime
import uuid
from typing import List, Optional

from fastapi import HTTPException
from sqlalchemy import and_, or_, select, func, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from models.schema import (
    Interview, InterviewSlot, InterviewBooking, InterviewRubricScore, InterviewComment, RubricConfig,
    Student, Trainer, User, Batch, Recording, SessionItem, LiveMeeting,
)
from services.live_sessions import sign_url
from services.training_scope import active_batch_trainers, batch_students
from services.interview_rooms import JOIN_LEAD, interview_end, join_window, lifecycle, meeting_for, queue_booking_events
from core.security import PLATFORM_TENANT

DEFAULT_CRITERIA = [
    {"key": "problem_solving", "label_en": "Problem solving", "label_ta": "சிக்கல் தீர்த்தல்"},
    {"key": "coding", "label_en": "Coding & correctness", "label_ta": "கோடிங் & துல்லியம்"},
    {"key": "thinking_aloud", "label_en": "Thinking aloud", "label_ta": "உரக்கச் சிந்தித்தல்"},
    {"key": "core_cs", "label_en": "Core CS knowledge", "label_ta": "அடிப்படை CS அறிவு"},
    {"key": "project", "label_en": "Project explanation", "label_ta": "புராஜெக்ட் விளக்கம்"},
    {"key": "communication", "label_en": "Communication & confidence", "label_ta": "தொடர்பு & தன்னம்பிக்கை"},
]
# What each rubric line looks for (a college's own criteria may carry help_en / help_ta instead)
CRITERION_HELP = {
    "problem_solving": {"en": "Breaks the problem down, asks clarifying questions, picks a sensible approach.",
                        "ta": "சிக்கலைப் பிரிக்கிறார், தெளிவுபடுத்தும் கேள்விகள் கேட்கிறார், பொருத்தமான அணுகுமுறையைத் தேர்கிறார்."},
    "coding": {"en": "Working code, edge cases handled, tested on an example.",
               "ta": "இயங்கும் கோடு, விளிம்பு நிலைகள் கையாளப்பட்டன, ஒரு உதாரணத்தில் சோதிக்கப்பட்டது."},
    "thinking_aloud": {"en": "Explains each step and the trade-offs while working.",
                       "ta": "வேலை செய்யும்போது ஒவ்வொரு படியையும் சமரசங்களையும் விளக்குகிறார்."},
    "core_cs": {"en": "Data structures, complexity, DBMS, OS and networking basics.",
                "ta": "தரவுக் கட்டமைப்புகள், சிக்கல்நிலை, DBMS, OS, நெட்வொர்க்கிங் அடிப்படைகள்."},
    "project": {"en": "Explains their project: their part, design choices, what they would improve.",
                "ta": "தன் புராஜெக்டை விளக்குகிறார்: தன் பங்கு, வடிவமைப்புத் தேர்வுகள், என்ன மேம்படுத்துவார்."},
    "communication": {"en": "Clear, confident, listens, and handles a hint well.",
                      "ta": "தெளிவு, தன்னம்பிக்கை, கவனித்துக் கேட்கிறார், குறிப்பை நன்கு கையாள்கிறார்."},
}
SCALE_HELP = {"en": "1 not yet · 2 basic · 3 meets the bar · 4 strong · 5 exceptional",
              "ta": "1 இன்னும் இல்லை · 2 அடிப்படை · 3 தரத்தை எட்டுகிறது · 4 வலுவானது · 5 விதிவிலக்கானது"}


def criterion_help(c: dict, lang: str) -> str:
    lg = "ta" if lang == "ta" else "en"
    return c.get(f"help_{lg}") or CRITERION_HELP.get(c["key"], {}).get(lg, "")


ROUND_LABEL = {
    "technical": {"en": "Technical", "ta": "தொழில்நுட்பம்"},
    "hr": {"en": "HR round", "ta": "HR சுற்று"},
    "ai_coding": {"en": "AI-allowed coding", "ta": "AI அனுமதி கோடிங்"},
}
CANCEL_CUTOFF_HOURS = 2


def rubric_config(db: Session, college_id: str) -> RubricConfig:
    cfg = db.execute(select(RubricConfig).filter_by(college_id=college_id, round_type="technical")).scalars().first()
    if not cfg:
        cfg = RubricConfig(id=f"rub_{college_id}", college_id=college_id, round_type="technical", criteria=DEFAULT_CRITERIA)
        db.add(cfg)
        db.flush()
    return cfg


def verdict_chips(overall: float, cfg: RubricConfig, lang: str) -> List[dict]:
    chips = []
    if overall >= cfg.service_ready_min:
        chips.append({"label": "சேவை நிறுவனப் பணிக்குத் தயார்" if lang == "ta" else "Hire-ready for service roles", "type": "green"})
    else:
        chips.append({"label": "சேவை நிறுவனங்களுக்கு மேம்படுத்தவும்" if lang == "ta" else "Improve for service roles", "type": "amber"})
    if overall >= cfg.product_ready_min:
        chips.append({"label": "தயாரிப்பு நிறுவனப் பணிக்குத் தயார்" if lang == "ta" else "Hire-ready for product roles", "type": "green"})
    else:
        chips.append({"label": "தயாரிப்பு நிறுவனங்களுக்கு மேம்படுத்தவும்" if lang == "ta" else "Improve for product roles", "type": "amber"})
    return chips


def _slot_label(when: datetime.datetime) -> dict:
    return {"date": when.strftime("%a, %b %d").replace(" 0", " "), "time": when.strftime("%I:%M %p").lstrip("0")}


def student_trainer_ids(db: Session, student: Student) -> List[str]:
    batch = db.get(Batch, student.batch_id) if student.batch_id else None
    if not batch or not db.scalar(batch_students().with_only_columns(Student.id).where(Student.id == student.id)):
        return []
    return list(db.scalars(active_batch_trainers(batch).with_only_columns(Trainer.id)))


def eligible_slots(db, student):
    return select(InterviewSlot).where(
        InterviewSlot.trainer_id.in_(student_trainer_ids(db, student)),
        or_(and_(InterviewSlot.batch_id.is_(None), InterviewSlot.college_id == student.college_id),
            and_(InterviewSlot.batch_id == student.batch_id,
                 InterviewSlot.college_id.in_([student.college_id, PLATFORM_TENANT]))),
        or_(InterviewSlot.eligible_student_id.is_(None), InterviewSlot.eligible_student_id == student.id),
    )


def interview_recording(db, interview, *, ready_only=True):
    recordings = select(Recording).join(SessionItem, SessionItem.id == Recording.session_id).where(
        SessionItem.interview_id == interview.id, Recording.provider_recording_id.is_not(None))
    if ready_only:
        recordings = recordings.where(Recording.status == "ready")
    return db.scalar(recordings.order_by(Recording.created_at.desc()).limit(1))


def booking_summary(db, interview, now):
    meeting = meeting_for(db, interview)
    state = lifecycle(interview, meeting, now)
    return {"interview_id": interview.id, "status": state,
            "can_join": state == "In Progress" and join_window(interview, now)}


def next_interview(db, student, now):
    interview = db.scalar(select(Interview).join(InterviewBooking, InterviewBooking.interview_id == Interview.id).where(
        Interview.student_id == student.id, Interview.status.in_(["scheduled", "in_progress"]),
        Interview.scheduled_at > now - datetime.timedelta(hours=3)).order_by(Interview.scheduled_at).limit(1))
    if not interview or interview_end(interview) <= now:
        return None
    return {**booking_summary(db, interview, now), "starts_at": interview.scheduled_at.isoformat(),
            "type": ROUND_LABEL[interview.round_type]["en"]}


def evaluation(db, latest, interviewer, cfg, lang="en"):
    """Serialize a submitted evaluation, leaving unscored criteria out of the report."""
    if not latest.submitted_at:
        raise HTTPException(404, "Evaluation not found")
    scores = {s.criterion_key: s.score for s in db.execute(select(InterviewRubricScore).filter_by(interview_id=latest.id)).scalars().all()}
    comments = db.execute(select(InterviewComment).filter_by(interview_id=latest.id).order_by(InterviewComment.at_seconds)).scalars().all()
    rl = ROUND_LABEL.get(latest.round_type, ROUND_LABEL["technical"])[lang if lang in ("en", "ta") else "en"]
    return {
        "id": latest.id, "round_number": latest.round_number, "round_type": latest.round_type,
        "title": f"Mock Interview #{latest.round_number} – {rl}" if lang != "ta" else f"மாதிரி நேர்காணல் #{latest.round_number} – {rl}",
        "starts_at": latest.scheduled_at.isoformat(), "type_label": rl,
        "date": latest.scheduled_at.strftime("%b %d").replace(" 0", " "), "duration_min": latest.duration_min,
        "interviewer": interviewer,
        "overall": latest.overall_score, "max": cfg.max_score, "chips": verdict_chips(latest.overall_score, cfg, lang) if latest.overall_score is not None else [],
        "rubric": [{"key": c["key"], "label": c["label_ta"] if lang == "ta" else c["label_en"], "score": scores[c["key"]], "max": cfg.max_score} for c in cfg.criteria if c["key"] in scores],
        "feedback": (latest.feedback_ta if lang == "ta" and latest.feedback_ta else latest.feedback_en),
        "has_recording": bool((latest.recording_key and not meeting_for(db, latest))
                              or (latest.recording_consent_at and interview_recording(db, latest))),
        "comments": [{"id": c.id, "at_seconds": c.at_seconds, "label": f"{c.at_seconds // 60}:{c.at_seconds % 60:02d}", "text": c.text, "author": c.author_name} for c in comments],
    }


def overlaps(start, duration, other_start, other_duration):
    # The video join/exit grace period is not part of the scheduled appointment.
    return (start < other_start + datetime.timedelta(minutes=other_duration)
            and other_start < start + datetime.timedelta(minutes=duration))


def check_schedule(db, trainer_id, start, minutes, *, student_id=None, exclude_slot=None, publishing=False):
    """Call while holding the trainer and, when applicable, student locks."""
    if publishing:
        offered = db.scalars(select(InterviewSlot).where(
            InterviewSlot.trainer_id == trainer_id, InterviewSlot.status == "open",
            InterviewSlot.starts_at < start + datetime.timedelta(minutes=minutes),
            InterviewSlot.starts_at >= start - datetime.timedelta(days=1)))
        if any(s.id != exclude_slot and overlaps(start, minutes, s.starts_at, s.duration_min) for s in offered):
            raise HTTPException(409, "You already have an interview slot at this time")
    participants = Interview.trainer_id == trainer_id
    if student_id:
        participants = or_(participants, Interview.student_id == student_id)
    scheduled = db.scalars(select(Interview).where(
        participants, Interview.status.in_(("scheduled", "in_progress")), Interview.submitted_at.is_(None),
        Interview.scheduled_at >= start - datetime.timedelta(days=1),
        Interview.scheduled_at < start + datetime.timedelta(minutes=minutes)))
    for other in scheduled:
        if exclude_slot and other.slot_id == exclude_slot:
            continue
        if overlaps(start, minutes, other.scheduled_at, other.duration_min):
            raise HTTPException(409, "This time overlaps another interview")


def build_student_interviews(db: Session, student: Student, lang: str = "en", now: Optional[datetime.datetime] = None) -> dict:
    now = now or datetime.datetime.now()
    lg = lang if lang in ("en", "ta") else "en"
    cfg = rubric_config(db, student.college_id)
    rows = db.execute(select(Interview, InterviewBooking, LiveMeeting)
        .outerjoin(InterviewBooking, and_(InterviewBooking.interview_id == Interview.id,
            InterviewBooking.student_id == Interview.student_id, InterviewBooking.slot_id == Interview.slot_id))
        .outerjoin(SessionItem, SessionItem.interview_id == Interview.id)
        .outerjoin(LiveMeeting, LiveMeeting.session_id == SessionItem.id)
        .where(Interview.student_id == student.id, Interview.college_id == student.college_id)
        .order_by(Interview.scheduled_at.desc(), Interview.id.desc())).all()
    slots = db.scalars(eligible_slots(db, student).where(
        InterviewSlot.status == "open", InterviewSlot.starts_at > now,
        InterviewSlot.starts_at <= now + datetime.timedelta(days=SLOT_WINDOW_DAYS)
    ).order_by(InterviewSlot.starts_at, InterviewSlot.id)).all()
    trainer_ids = {i.trainer_id for i, _, _ in rows} | {slot.trainer_id for slot in slots}
    names = dict(db.execute(select(Trainer.id, User.name).join(User, User.id == Trainer.user_id)
                            .where(Trainer.id.in_(trainer_ids))).all())
    submitted = sorted((i for i, _, _ in rows if i.submitted_at and i.overall_score is not None),
                       key=lambda i: (i.submitted_at, i.scheduled_at, i.id))
    latest = submitted[-1] if submitted else None
    upcoming, history = [], []
    for interview, booking, meeting in rows:
        state = lifecycle(interview, meeting, now)
        label = ROUND_LABEL.get(interview.round_type, ROUND_LABEL["technical"])[lg]
        item = {
            "id": interview.id, "interview_id": interview.id, "slot_id": interview.slot_id,
            "title": f"Mock Interview #{interview.round_number}", "round_type": interview.round_type,
            "type_label": label, "trainer": names.get(interview.trainer_id, "Not assigned"),
            "starts_at": interview.scheduled_at.isoformat(), **_slot_label(interview.scheduled_at),
            "duration_min": interview.duration_min, "status": state,
            "overall": interview.overall_score if interview.submitted_at else None,
            "has_report": bool(interview.submitted_at),
        }
        if state in ("Scheduled", "Booked", "In Progress") and interview_end(interview) > now:
            upcoming.append({**item, "id": booking.id if booking else interview.id,
                "can_join": bool(booking and state == "In Progress" and join_window(interview, now)),
                "can_cancel": bool(booking and not meeting and interview.scheduled_at - now >
                                   datetime.timedelta(hours=CANCEL_CUTOFF_HOURS)),
                "join_opens_at": (interview.scheduled_at - JOIN_LEAD).isoformat(),
                "join_closes_at": interview_end(interview).isoformat(),
                "confirmed": bool(booking),
            })
        else:
            history.append(item)
    upcoming.reverse()
    held = {row["round_type"] for row in upcoming}
    conflicts = db.execute(select(Interview.student_id, Interview.trainer_id, Interview.scheduled_at, Interview.duration_min)
        .where(or_(Interview.student_id == student.id, Interview.trainer_id.in_(trainer_ids)),
               Interview.status.in_(("scheduled", "in_progress")), Interview.submitted_at.is_(None),
               Interview.scheduled_at > now - datetime.timedelta(days=1),
               Interview.scheduled_at <= now + datetime.timedelta(days=SLOT_WINDOW_DAYS + 1))).all()

    def blocked(s):
        if s.round_type in held:
            label = ROUND_LABEL.get(s.round_type, ROUND_LABEL["technical"])[lg]
            return f"நீங்கள் ஏற்கனவே ஒரு {label} சுற்றைப் பதிவு செய்துள்ளீர்கள்" if lg == "ta" else f"You already have an upcoming {label} booking"
        if any((sid == student.id or tid == s.trainer_id) and overlaps(s.starts_at, s.duration_min, start, minutes)
               for sid, tid, start, minutes in conflicts):
            return "This time overlaps another interview"
        return None

    return {
        "latest_interview": evaluation(db, latest, names.get(latest.trainer_id, "Trainer"), cfg, lg) if latest else None,
        "trend": [{"round": i.round_number, "label": f"#{i.round_number} · {i.overall_score:.1f}",
                   "score": i.overall_score, "starts_at": i.scheduled_at.isoformat()} for i in submitted],
        "target": cfg.product_ready_min, "max_score": cfg.max_score,
        "summary": {
            "completed": sum(row["status"] in ("Evaluated", "Evaluation Pending") for row in history),
            "upcoming": len(upcoming), "latest": latest.overall_score if latest else None,
            "improvement": round(latest.overall_score - submitted[-2].overall_score, 1) if len(submitted) >= 2 else None,
        },
        "history": history, "my_bookings": upcoming,
        "available_slots": [
            {"id": s.id, **_slot_label(s.starts_at), "starts_at": s.starts_at.isoformat(), "round_type": s.round_type,
             "type_label": ROUND_LABEL.get(s.round_type, ROUND_LABEL["technical"])[lg],
             "trainer": names.get(s.trainer_id, "Trainer"), "duration_min": s.duration_min,
             "invited": s.eligible_student_id == student.id, "blocked_reason": blocked(s)}
            for s in slots
        ],
        "window_days": SLOT_WINDOW_DAYS, "cancel_cutoff_hours": CANCEL_CUTOFF_HOURS,
    }


SLOT_WINDOW_DAYS = 35


def book_slot(db: Session, student: Student, slot_id: str, now: Optional[datetime.datetime] = None) -> InterviewBooking:
    now = now or datetime.datetime.now()
    trainer_id = db.scalar(eligible_slots(db, student).with_only_columns(InterviewSlot.trainer_id)
                           .where(InterviewSlot.id == slot_id))
    if not trainer_id:
        raise HTTPException(404, "Slot not found")
    db.execute(update(Trainer).where(Trainer.id == trainer_id).values(id=Trainer.id))
    db.execute(update(Student).where(Student.id == student.id).values(id=Student.id))
    db.refresh(student)
    db.execute(update(InterviewSlot).where(InterviewSlot.id == slot_id).values(id=InterviewSlot.id))
    slot = db.scalar(eligible_slots(db, student).where(InterviewSlot.id == slot_id))
    if not slot:
        raise HTTPException(status_code=404, detail="Slot not found")
    if slot.starts_at <= now or slot.status != "open":
        raise HTTPException(status_code=409, detail="This slot is no longer available")
    appointments = db.scalars(select(Interview).where(
        Interview.student_id == student.id, Interview.round_type == slot.round_type,
        Interview.submitted_at.is_(None), Interview.status.in_(("scheduled", "in_progress")),
        Interview.scheduled_at > now - datetime.timedelta(days=1)))
    if any(interview_end(iv) > now for iv in appointments):
        raise HTTPException(409, "You already have an upcoming round of this type")
    check_schedule(db, trainer_id, slot.starts_at, slot.duration_min, student_id=student.id)
    rounds = db.execute(select(func.count(Interview.id)).where(Interview.student_id == student.id, Interview.status != "cancelled")).scalar_one()
    interview = Interview(id=f"iv_{uuid.uuid4().hex[:14]}", college_id=student.college_id, student_id=student.id, trainer_id=slot.trainer_id,
                          slot_id=slot.id, round_number=rounds + 1, round_type=slot.round_type, scheduled_at=slot.starts_at,
                          duration_min=slot.duration_min, status="scheduled")
    booking = InterviewBooking(id=f"bk_{uuid.uuid4().hex[:14]}", college_id=student.college_id, slot_id=slot.id,
                               student_id=student.id, interview_id=interview.id)
    try:
        db.add(booking)
        db.flush()   # the UNIQUE(slot_id) constraint decides races
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Someone has just booked this slot")
    db.add(interview)
    slot.status = "booked"
    queue_booking_events(db, interview.id, student, slot.starts_at, slot.duration_min)
    return booking


def cancel_booking(db: Session, student: Student, booking_id: str, now: Optional[datetime.datetime] = None) -> None:
    now = now or datetime.datetime.now()
    slot_id = db.scalar(select(InterviewBooking.slot_id).filter_by(id=booking_id, student_id=student.id))
    if not slot_id:
        raise HTTPException(404, "Booking not found")
    db.execute(update(InterviewSlot).where(InterviewSlot.id == slot_id).values(id=InterviewSlot.id))
    b = db.execute(select(InterviewBooking).filter_by(id=booking_id, student_id=student.id)).scalar_one_or_none()
    if not b:
        raise HTTPException(status_code=404, detail="Booking not found")
    slot = db.execute(select(InterviewSlot).filter_by(id=b.slot_id)).scalar_one()
    if slot.starts_at - now <= datetime.timedelta(hours=CANCEL_CUTOFF_HOURS):
        raise HTTPException(status_code=409, detail=f"Bookings can be cancelled up to {CANCEL_CUTOFF_HOURS} hours before the start")
    if b.interview_id:
        iv = db.execute(select(Interview).filter_by(id=b.interview_id)).scalar_one_or_none()
        if iv:
            if iv.submitted_at or iv.status != "scheduled" or meeting_for(db, iv):
                raise HTTPException(409, "This interview can no longer be cancelled")
            iv.status = "cancelled"
    slot.status = "open"
    db.delete(b)


def recording_url(interview: Interview, minutes: int = 15) -> str:
    return sign_url(interview.recording_key, datetime.datetime.now() + datetime.timedelta(minutes=minutes))
