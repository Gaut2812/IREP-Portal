"""Manage and view the syllabus through actual program and group membership."""
import datetime
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from core.config import settings
from core.database import get_db
from core.security import require_role
from core.tenant import get_student_for_user, get_trainer_for_user
from models.schema import Batch, LiveMeeting, ProgramBatch, SessionItem, Student, SyllabusModule, SyllabusTopic, TrainingProgram
from services.audit import record_audit
from services.cohort_naming import group_label
from services.notifications import notify_users
from services.syllabus import academic_recordings, program_topics, syllabus, topic_for_batch, trainer_recording
from services.training_scope import active_batch_trainers, assigned_batches, batch_students

router = APIRouter(tags=["Program syllabus"])
TRAINER = require_role(["trainer"])
STUDENT = require_role(["student"])


class ScopeIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    shared_program_id: str | None = None
    group_count: int | None = None


class MoveIn(ScopeIn):
    neighbor_id: str = Field(min_length=1, max_length=64)
    position: int = Field(strict=True, ge=1, le=9999)


class EntryIn(ScopeIn):
    title: str = Field(min_length=1, max_length=160)
    position: int = Field(strict=True, ge=1, le=9999)


class RecordingIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=255)
    description: str = Field(default="", max_length=3000)
    publish: bool | None = None
    batch_id: str | None = None


class ClassTopicIn(BaseModel):
    topic_id: str = Field(min_length=1, max_length=64)


def assigned_group(db, user, batch_id):
    trainer = get_trainer_for_user(user, db)
    batch = db.scalar(assigned_batches(trainer).where(Batch.id == batch_id))
    if not batch:
        raise HTTPException(404, "Learning group not found in your assignments")
    return batch


def trainer_program(db, user, batch_id):
    batch = assigned_group(db, user, batch_id)
    allocation = db.get(ProgramBatch, batch.id)
    if not allocation:
        raise HTTPException(404, "This learning group does not have a training program")
    return batch, allocation


def syllabus_out(db, batch, allocation, student_id=None):
    program = db.get(TrainingProgram, allocation.program_id)
    return {"group": group_label(batch), "program": program.name, "modules": syllabus(db, allocation, student_id=student_id)}


@router.get("/trainer/learning-groups/{batch_id}/syllabus")
def trainer_syllabus(batch_id: str, user=Depends(TRAINER), db: Session = Depends(get_db)):
    from services.syllabus import group_recordings

    batch = assigned_group(db, user, batch_id)
    allocation = db.get(ProgramBatch, batch.id)
    result = syllabus_out(db, batch, allocation) if allocation else {
        "group": group_label(batch), "program": None, "modules": []}
    topics = [t for m in result["modules"] for t in m["topics"]]
    completed = sum(t["status"] == "Completed" for t in topics)
    recordings = group_recordings(db, batch, allocation, result["modules"])
    return {**result, "trainers": [u.name for _, u in db.execute(active_batch_trainers(batch))],
            "program_id": allocation.program_id if allocation else None,
            "group_count": group_count(db, allocation.program_id) if allocation else 0,
            "recordings": recordings, "provider": settings.LIVE_CLASS_ADAPTER,
            "automatic_recording": bool(allocation and settings.LIVE_CLASS_ADAPTER == "openvidu"
                                        and settings.OPENVIDU_CLASS_RECORDING),
            "summary": {"modules": len(result["modules"]), "topics": len(topics), "completed": completed,
                        "published": sum(r["published"] for r in recordings),
                        "percent": round(100 * completed / len(topics)) if topics else 0}}


@router.get("/student/syllabus")
def student_syllabus(user=Depends(STUDENT), db: Session = Depends(get_db)):
    student = get_student_for_user(user, db)
    batch = db.get(Batch, student.batch_id) if student.batch_id else None
    allocation = db.get(ProgramBatch, batch.id) if batch and batch.is_active else None
    admitted = batch and db.scalar(batch_students().where(Student.id == student.id))
    return {
        "syllabus": syllabus_out(db, batch, allocation, student.id) if admitted and allocation else None,
        "recordings": academic_recordings(db, student) if admitted and not allocation else [],
    }


def group_count(db, pid):
    return db.scalar(select(func.count()).select_from(ProgramBatch).filter_by(program_id=pid))


def edit_program(db, user, batch_id, req):
    _, allocation = trainer_program(db, user, batch_id)
    pid = allocation.program_id
    # Serialize order checks and swaps, including on SQLite.
    db.execute(update(TrainingProgram).where(TrainingProgram.id == pid).values(id=TrainingProgram.id))
    count = group_count(db, pid)
    if req.shared_program_id and req.shared_program_id != pid:
        raise HTTPException(409, "The group assignment changed. Refresh the syllabus.")
    if count > 1 and (req.shared_program_id != pid or req.group_count != count):
        raise HTTPException(409, "This program is shared. Review the affected groups and confirm the change.")
    return pid


def entry(db, query, row_id):
    model = query.column_descriptions[0]["entity"]
    row = db.scalar(query.where(model.id == row_id).execution_options(populate_existing=True))
    if not row:
        raise HTTPException(404, "Syllabus entry not found in this program")
    return row


def siblings(row):
    if isinstance(row, SyllabusModule):
        return select(SyllabusModule).where(SyllabusModule.program_id == row.program_id)
    return select(SyllabusTopic).where(SyllabusTopic.module_id == row.module_id)


def write_entry(db, user, pid, row, req):
    model = type(row)
    if db.scalar(siblings(row).where(model.position == req.position, model.id != row.id)):
        raise HTTPException(409, "That order is in use. Choose a free number or use the move buttons.")
    row.title, row.position = req.title, req.position
    db.add(row)
    record_audit(db, user, "syllabus.saved", model.__tablename__, row.id, {"program_id": pid, "position": req.position})
    db.commit()
    return {"id": row.id}


def modules(pid):
    return select(SyllabusModule).where(SyllabusModule.program_id == pid)


@router.post("/trainer/learning-groups/{batch_id}/syllabus/modules", status_code=201)
def add_module(batch_id: str, req: EntryIn, user=Depends(TRAINER), db: Session = Depends(get_db)):
    pid = edit_program(db, user, batch_id, req)
    row = SyllabusModule(id=f"sm_{uuid.uuid4().hex}", program_id=pid)
    return write_entry(db, user, pid, row, req)


@router.patch("/trainer/learning-groups/{batch_id}/syllabus/modules/{module_id}")
def edit_module(batch_id: str, module_id: str, req: EntryIn, user=Depends(TRAINER), db: Session = Depends(get_db)):
    pid = edit_program(db, user, batch_id, req)
    return write_entry(db, user, pid, entry(db, modules(pid), module_id), req)


@router.post("/trainer/learning-groups/{batch_id}/syllabus/modules/{module_id}/topics", status_code=201)
def add_topic(batch_id: str, module_id: str, req: EntryIn, user=Depends(TRAINER), db: Session = Depends(get_db)):
    pid = edit_program(db, user, batch_id, req)
    entry(db, modules(pid), module_id)
    row = SyllabusTopic(id=f"st_{uuid.uuid4().hex}", module_id=module_id)
    return write_entry(db, user, pid, row, req)


@router.patch("/trainer/learning-groups/{batch_id}/syllabus/topics/{topic_id}")
def edit_topic(batch_id: str, topic_id: str, req: EntryIn, user=Depends(TRAINER), db: Session = Depends(get_db)):
    pid = edit_program(db, user, batch_id, req)
    return write_entry(db, user, pid, entry(db, program_topics(pid), topic_id), req)


@router.post("/trainer/learning-groups/{batch_id}/syllabus/{kind}/{entry_id}/move")
def move_entry(batch_id: str, kind: str, entry_id: str, req: MoveIn, user=Depends(TRAINER), db: Session = Depends(get_db)):
    pid = edit_program(db, user, batch_id, req)
    if kind not in ("modules", "topics"):
        raise HTTPException(404, "Unknown syllabus entry")
    row = entry(db, modules(pid) if kind == "modules" else program_topics(pid), entry_id)
    neighbor = entry(db, siblings(row), req.neighbor_id)
    model = type(row)
    low, high = sorted((row.position, neighbor.position))
    if row.position != req.position or low == high or db.scalar(siblings(row).where(model.position > low, model.position < high)):
        raise HTTPException(409, "The order changed. Refresh and try again.")
    # Zero is reserved for this uncommitted swap so the unique index stays valid.
    target = neighbor.position
    row.position = 0
    db.flush()
    neighbor.position = req.position
    db.flush()
    row.position = target
    record_audit(db, user, "syllabus.moved", model.__tablename__, row.id, {"program_id": pid, "neighbor_id": neighbor.id})
    db.commit()
    return {"id": row.id}


@router.get("/trainer/class-recordings/{recording_id}/preview")
def preview_recording(recording_id: str, user=Depends(TRAINER), db: Session = Depends(get_db)):
    from services.live_sessions import sign_url
    trainer = get_trainer_for_user(user, db)
    recording = trainer_recording(db, trainer, recording_id)
    if not recording or recording.status not in ("ready", "unpublished"):
        raise HTTPException(404, "Recording unavailable")
    expires = datetime.datetime.now() + datetime.timedelta(minutes=15)
    key = f"trainer-replay/{recording.id}/{trainer.id}"
    return {"url": sign_url(key, expires).removeprefix("/media")}


@router.patch("/trainer/class-recordings/{recording_id}")
def manage_recording(recording_id: str, req: RecordingIn, user=Depends(TRAINER), db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(user, db)
    recording = trainer_recording(db, trainer, recording_id, write=True)
    if not recording or (req.batch_id and recording.batch_id != req.batch_id):
        raise HTTPException(404, "Class recording not found")
    provider = bool(recording.provider_recording_id)
    published = recording.status == "ready" and (not provider or recording.published_at is not None)
    recording.title, recording.description = req.title, req.description or None
    if req.publish is not None and req.publish != published:
        if recording.status not in ("ready", "unpublished"):
            raise HTTPException(409, "Only a ready recording can be published")
        recording.published_at = datetime.datetime.utcnow() if req.publish else None
        if not provider:
            recording.status = "ready" if req.publish else "unpublished"
        if req.publish:
            recipients = db.scalars(batch_students().with_only_columns(Student.user_id)
                                     .where(Student.batch_id == recording.batch_id))
            notify_users(db, recipients, "Class recording available", recording.title, link="/student/courses")
        published = req.publish
        record_audit(db, user, "recording.published" if published else "recording.unpublished",
                     "recording", recording.id, college_id=recording.college_id)
    db.commit()
    return {"published": published}


@router.patch("/trainer/sessions/{session_id}/syllabus-topic")
def link_class_topic(session_id: str, req: ClassTopicIn, user=Depends(TRAINER), db: Session = Depends(get_db)):
    trainer = get_trainer_for_user(user, db)
    assigned = assigned_batches(trainer).with_only_columns(Batch.id, Batch.college_id).subquery()
    match = (SessionItem.id == session_id, SessionItem.interview_id.is_(None),
             select(assigned.c.id).where(assigned.c.id == SessionItem.batch_id,
                                         assigned.c.college_id == SessionItem.college_id).exists())
    if db.execute(update(SessionItem).where(*match).values(id=SessionItem.id)).rowcount != 1:
        raise HTTPException(404, "Class not found")
    session = db.get(SessionItem, session_id)
    if session.status == "Cancelled" or not topic_for_batch(db, session.batch_id, req.topic_id):
        raise HTTPException(422, "Choose a topic from this class's training program")
    session.syllabus_topic_id = req.topic_id
    meeting = db.scalar(select(LiveMeeting).where(LiveMeeting.session_id == session_id))
    if not meeting and session.scheduled_start > datetime.datetime.now():
        session.record_class = settings.LIVE_CLASS_ADAPTER == "openvidu" and settings.OPENVIDU_CLASS_RECORDING
    record_audit(db, user, "syllabus.class_linked", "session", session.id, {"topic_id": req.topic_id})
    db.commit()
    return {"session_id": session.id}
