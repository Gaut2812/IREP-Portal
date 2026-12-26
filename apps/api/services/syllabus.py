"""Program syllabus and the current learning group's scheduled classes."""
import datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from models.schema import Batch, LiveMeeting, ProgramBatch, Recording, RecordingView, SessionItem, SyllabusModule, SyllabusTopic


def program_topics(program_id: str):
    return select(SyllabusTopic).join(SyllabusModule).where(SyllabusModule.program_id == program_id)


def topic_for_batch(db: Session, batch_id: str, topic_id: str):
    allocation = db.get(ProgramBatch, batch_id)
    if allocation:
        return db.scalar(program_topics(allocation.program_id).where(SyllabusTopic.id == topic_id))
    return None


def recording_details(recording: Recording, *, student: bool) -> dict:
    public = recording.status == "ready" and recording.published_at is not None
    return {
        "id": recording.id if public or not student else None,
        "title": recording.title,
        "description": recording.description if public or not student else None,
        "duration_seconds": recording.duration_seconds if recording.duration_seconds is not None else recording.duration_min * 60 or None,
        "status": "unpublished" if student and recording.status == "ready" and not public else recording.status,
        "published": public,
        "published_at": recording.published_at.isoformat() + "Z" if public else None,
    }


def program_outline(db: Session, program_id: str):
    module_rows = db.scalars(select(SyllabusModule).where(SyllabusModule.program_id == program_id)
                            .order_by(SyllabusModule.position, SyllabusModule.id))
    modules = {row.id: {"id": row.id, "title": row.title, "position": row.position, "topics": []} for row in module_rows}
    topic_rows = db.scalars(program_topics(program_id).order_by(SyllabusTopic.position, SyllabusTopic.id))
    topics = {}
    for row in topic_rows:
        topics[row.id] = {"id": row.id, "title": row.title, "position": row.position, "status": "Pending", "sessions": []}
        modules[row.module_id]["topics"].append(topics[row.id])
    return list(modules.values())


def syllabus(db: Session, allocation: ProgramBatch, *, student_id: str | None = None) -> list[dict]:
    modules = program_outline(db, allocation.program_id)
    topics = {topic["id"]: topic for module in modules for topic in module["topics"]}

    owner = db.get(Batch, allocation.batch_id).college_id
    sessions = db.execute(
        select(SessionItem, LiveMeeting.ended_at).outerjoin(LiveMeeting, LiveMeeting.session_id == SessionItem.id)
        .where(SessionItem.batch_id == allocation.batch_id, SessionItem.college_id == owner, SessionItem.syllabus_topic_id.in_(topics),
               SessionItem.status != "Cancelled", SessionItem.interview_id.is_(None))
        .order_by(SessionItem.scheduled_start)
    ).all()
    recordings = db.scalars(select(Recording).where(
        Recording.batch_id == allocation.batch_id, Recording.college_id == owner,
        Recording.session_id.in_([row.id for row, _ in sessions]), Recording.egress_id.is_not(None))
        .order_by(Recording.created_at, Recording.id))
    by_session = {}
    for recording in recordings:
        if student_id is not None and (recording.status != "ready" or not recording.published_at):
            continue
        by_session.setdefault(recording.session_id, []).append(recording_details(recording, student=student_id is not None))
    if student_id is not None:
        viewed = {row.recording_id: row for row in db.scalars(select(RecordingView).where(
            RecordingView.student_id == student_id,
            RecordingView.recording_id.in_([rec["id"] for rs in by_session.values() for rec in rs if rec["id"]]),
        ))}
        for recordings_for_session in by_session.values():
            for recording in recordings_for_session:
                progress = viewed.get(recording["id"])
                recording["viewed"] = progress is not None
                recording["completed"] = progress.completed if progress else False
                recording["position_seconds"] = progress.watched_seconds if progress else 0

    now = datetime.datetime.now()
    for session, ended_at in sessions:
        topic = topics[session.syllabus_topic_id]
        completed = ended_at is not None or session.status == "Attended"
        if completed:
            topic["status"] = "Completed"
        elif topic["status"] == "Pending" and session.scheduled_end > now:
            topic["status"] = "Upcoming"
        topic["sessions"].append({
            "id": session.id, "title": session.title, "trainer": session.trainer_name,
            "starts_at": session.scheduled_start.isoformat(),
            "status": "Completed" if completed else "Upcoming" if session.scheduled_end > now else "Ended",
            "recordings": by_session.get(session.id, []),
        })
    return modules


def academic_recordings(db, student):
    """Legacy class replays are released on the publish webhook, without a program syllabus."""
    rows = db.execute(select(Recording, RecordingView, SessionItem).outerjoin(
        RecordingView, (RecordingView.recording_id == Recording.id) & (RecordingView.student_id == student.id)
    ).outerjoin(SessionItem, SessionItem.id == Recording.session_id).where(
        Recording.batch_id == student.batch_id, Recording.college_id == student.college_id,
        Recording.egress_id.is_(None), Recording.status == "ready",
        (Recording.session_id.is_(None) | (
            (SessionItem.batch_id == student.batch_id) & (SessionItem.college_id == student.college_id)
            & SessionItem.interview_id.is_(None) & (SessionItem.status != "Cancelled")
        )),
    ).order_by(Recording.recorded_on.desc(), Recording.id))
    return [{
        "id": rec.id, "title": rec.title, "description": rec.description, "status": rec.status, "published": True,
        "duration_seconds": rec.duration_seconds or rec.duration_min * 60,
        "published_at": rec.published_at.isoformat() + "Z" if rec.published_at else None,
        "recorded_on": rec.recorded_on.isoformat() if rec.recorded_on else None,
        "trainer": session.trainer_name if session else None, "completed": bool(view and view.completed),
        "position_seconds": view.watched_seconds if view else 0,
    } for rec, view, session in rows]


def group_recordings(db, batch, allocation, modules):
    if allocation:
        return [{**rec, "module": module["title"], "topic": topic["title"], "session_date": session["starts_at"]}
                for module in modules for topic in module["topics"] for session in topic["sessions"]
                for rec in session["recordings"]]

    # Older academic replays were released as soon as they became ready.
    rows = db.execute(select(Recording, SessionItem).outerjoin(SessionItem, Recording.session_id == SessionItem.id)
                      .where(Recording.batch_id == batch.id, Recording.college_id == batch.college_id,
                             Recording.egress_id.is_(None),
                             (Recording.session_id.is_(None) | (
                                 (SessionItem.batch_id == batch.id) & (SessionItem.college_id == batch.college_id)
                                 & SessionItem.interview_id.is_(None) & (SessionItem.status != "Cancelled"))))
                      .order_by(Recording.recorded_on.desc(), Recording.id))
    return [{**recording_details(rec, student=False), "module": None, "topic": None,
             "session_date": session.scheduled_start if session else rec.recorded_on,
             "duration_seconds": rec.duration_seconds or rec.duration_min * 60,
             "published": rec.status == "ready", "status": "ready" if rec.status == "unpublished" else rec.status}
            for rec, session in rows]


def trainer_recording(db, trainer, recording_id, *, write=False):
    from services.training_scope import assigned_batches
    from sqlalchemy import update

    if write:
        allowed = assigned_batches(trainer).with_only_columns(Batch.id)
        db.execute(update(Recording).where(Recording.id == recording_id, Recording.batch_id.in_(allowed))
                   .values(id=Recording.id).execution_options(synchronize_session=False))
    rec = db.get(Recording, recording_id, populate_existing=True)
    if not rec or not db.scalar(assigned_batches(trainer).where(Batch.id == rec.batch_id,
                                                                Batch.college_id == rec.college_id)):
        return None
    session = db.get(SessionItem, rec.session_id) if rec.session_id else None
    if rec.session_id and (not session or session.interview_id or session.status == "Cancelled"
                           or session.batch_id != rec.batch_id or session.college_id != rec.college_id):
        return None
    if rec.egress_id:                       # a LiveKit class recording: linked to a syllabus topic
        return rec if session and session.syllabus_topic_id and topic_for_batch(
            db, rec.batch_id, session.syllabus_topic_id) else None
    return rec if not db.get(ProgramBatch, rec.batch_id) else None
