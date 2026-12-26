"""Private video rooms for a booked interview's two participants."""
import datetime
import uuid

from fastapi import HTTPException
from sqlalchemy import select, update

from core.config import settings
from core.security import PLATFORM_TENANT
from core.tenant import get_student_for_user, get_trainer_for_user
from models.schema import Interview, InterviewBooking, InterviewSlot, JoinEvent, LiveMeeting, SessionItem, Student, Trainer
from services.audit import record_audit
from services.notifications import notify_user
from services.outbox import emit, handler

JOIN_LEAD = datetime.timedelta(minutes=10)
GRACE = datetime.timedelta(minutes=10)


def interview_end(interview):
    return interview.scheduled_at + datetime.timedelta(minutes=interview.duration_min) + GRACE


def join_window(interview, now):
    return interview.scheduled_at - JOIN_LEAD <= now < interview_end(interview)


def meeting_for(db, interview):
    return db.scalar(select(LiveMeeting).join(SessionItem, SessionItem.id == LiveMeeting.session_id)
                     .where(SessionItem.interview_id == interview.id))


def lifecycle(interview, meeting, now):
    if interview.submitted_at:
        return "Evaluated"
    if interview.status == "cancelled":
        return "Cancelled"
    if interview.status == "no_show":
        return "No-show"
    if interview.status == "completed" or (meeting and meeting.ended_at):
        return "Evaluation Pending"
    if meeting is None and interview.slot_id and now >= interview_end(interview):
        return "No-show"
    if meeting and meeting.started_at:
        return "In Progress"
    return "Booked" if interview.slot_id else "Scheduled"


def participant(db, interview_id, user):
    profile = get_trainer_for_user(user, db) if user.role == "trainer" else get_student_for_user(user, db)
    key = Interview.trainer_id if user.role == "trainer" else Interview.student_id
    interview = db.scalar(select(Interview).where(Interview.id == interview_id, key == profile.id))
    if not interview or interview.status == "cancelled":
        raise HTTPException(404, "Interview room not found")
    return interview


def enter(db, interview, user):
    from services.live_class import ensure_meeting, get_live_adapter

    now = datetime.datetime.now()
    # Only a confirmed booking grants a room. Serialize two start attempts.
    db.execute(update(Interview).where(Interview.id == interview.id).values(id=Interview.id))
    db.refresh(interview)
    booked = db.scalar(select(InterviewBooking.id).where(
        InterviewBooking.interview_id == interview.id, InterviewBooking.slot_id == interview.slot_id,
        InterviewBooking.student_id == interview.student_id))
    if not booked or not join_window(interview, now) or interview.status in {"cancelled", "completed", "submitted", "no_show"}:
        raise HTTPException(409, "This interview is outside its joining window")
    session = db.scalar(select(SessionItem).where(SessionItem.interview_id == interview.id))
    if session is None:
        if user.role != "trainer":
            raise HTTPException(409, "The trainer has not started the interview")
        provider = get_live_adapter().name
        if provider not in {"openvidu", "livekit"}:
            raise HTTPException(503, "Private interview video requires OpenVidu Meet or LiveKit")
        slot = db.get(InterviewSlot, interview.slot_id)
        session = SessionItem(id=f"ivs_{uuid.uuid4().hex}", college_id=PLATFORM_TENANT,
                              interview_id=interview.id, title="Mock Interview", track="Mock Interview",
                              trainer_name=user.name or "Trainer", scheduled_start=interview.scheduled_at,
                              scheduled_end=interview_end(interview), duration_min=interview.duration_min,
                              session_type="Interview", status="Scheduled",
                              record_class=bool(provider == "openvidu" and settings.OPENVIDU_INTERVIEW_RECORDING
                                                and slot.allow_recording))
        db.add(session)
        db.flush()
        ensure_meeting(db, session)
        record_audit(db, user, "interview.room_opened", "interview", interview.id)
    meeting = meeting_for(db, interview)
    if meeting.ended_at:
        raise HTTPException(409, "This interview has ended")
    if user.role != "trainer" and not meeting.started_at:
        raise HTTPException(409, "The trainer has not started the interview")
    return session


def finish(db, session, meeting, now):
    interview = db.get(Interview, session.interview_id)
    if interview is None or meeting is None:
        return {"present": 0, "absent": 0, "excused": 0}
    student = db.get(Student, interview.student_id)
    present = bool(student and db.scalar(select(JoinEvent.id).where(
        JoinEvent.session_id == session.id, JoinEvent.user_id == student.user_id,
        JoinEvent.event == "joined", JoinEvent.source == meeting.provider).limit(1)))
    if interview.status not in {"submitted", "cancelled"}:
        interview.status = "completed" if present else "no_show"
    meeting.finalized = True
    return {"present": int(present), "absent": int(not present), "excused": 0}


def queue_booking_events(db, interview_id, student, starts_at, duration_min):
    now = datetime.datetime.now()
    for event, due in (
        ("interview.remind", starts_at - datetime.timedelta(minutes=30)),
        ("interview.expire", starts_at + datetime.timedelta(minutes=duration_min) + GRACE),
    ):
        emit(db, event, {"scheduled_at": starts_at.isoformat()}, college_id=student.college_id,
             entity_type="interview", entity_id=interview_id, delay_seconds=max(0, (due - now).total_seconds()))


def _due_interview(db, event):
    db.execute(update(Interview).where(Interview.id == event.entity_id).values(id=Interview.id))
    interview = db.get(Interview, event.entity_id)
    if (interview and interview.status in ("scheduled", "in_progress")
            and interview.scheduled_at.isoformat() == event.payload["scheduled_at"]):
        return interview
    return None


@handler("interview.remind")
def _remind(db, event):
    interview = _due_interview(db, event)
    if not interview or interview.reminder_sent_at or datetime.datetime.now() >= interview_end(interview):
        return
    student = db.get(Student, interview.student_id)
    trainer = db.get(Trainer, interview.trainer_id)
    body = interview.scheduled_at.strftime("%a %d %b, %I:%M %p")
    notify_user(db, student.user_id, "Mock interview reminder", body, link="/student/interviews", kind="reminder")
    if trainer:
        notify_user(db, trainer.user_id, "Mock interview reminder", body, link="/trainer/interviews", kind="reminder")
    interview.reminder_sent_at = datetime.datetime.utcnow()


@handler("interview.expire")
def _expire(db, event):
    from services import livekit, openvidu

    interview = _due_interview(db, event)
    if not interview:
        return
    meeting = meeting_for(db, interview)
    if not meeting:
        interview.status = "no_show"
        return
    session = db.get(SessionItem, meeting.session_id)
    if not meeting.ended_at:
        meeting.ended_at = interview_end(interview)
        if meeting.provider == "openvidu":
            openvidu.queue_end_meeting(db, session, meeting)
        else:
            livekit.queue_end_room(db, session, meeting)
    if not meeting.finalized:
        finish(db, session, meeting, meeting.ended_at)
