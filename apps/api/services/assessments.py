"""Screen 22 (Assessments): what students may see on 23 and 24 (link L13), and the
IREP bank in the platform tenant that trainers import from (link L37)."""
import datetime
from typing import Optional, Union

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.security import PLATFORM_TENANT, TokenPayload, normalize_role
from models.schema import AuditLog, Batch, CodingProblem, PracticeTest, ProgramBatch, Student

Item = Union[CodingProblem, PracticeTest]


def availability(item: Item) -> str:
    if item.status != "published":
        return item.status
    now = datetime.datetime.now()
    if item.starts_at and item.starts_at > now:
        return "scheduled"
    if item.due_at and item.due_at <= now:
        return "completed"
    return "active"


def visible_to(item: Item, student: Optional[Student]) -> bool:
    """Published, and either for every batch or for the student's batch."""
    if availability(item) not in ("active", "completed"):
        return False
    return item.batch_ids is None or (student is not None and student.batch_id in item.batch_ids)


def caller_student(db: Session, user: TokenPayload) -> Optional[Student]:
    if normalize_role(user.role) != "student":
        return None
    return db.execute(select(Student).where(Student.user_id == user.sub, Student.college_id == user.college_id)).scalar_one_or_none()


def _in_program(db: Session, student: Student) -> bool:
    return bool(db.scalar(select(ProgramBatch.batch_id).join(Batch, Batch.id == ProgramBatch.batch_id).where(
        Batch.id == student.batch_id, Batch.college_id == PLATFORM_TENANT, Batch.is_active.is_(True),
    )))


def _assigned_to(item: Item, student: Student, in_program: bool) -> bool:
    if item.college_id == student.college_id:
        return visible_to(item, student)
    return in_program and availability(item) in ("active", "completed") and student.batch_id in (item.batch_ids or ())


def _active_group(db, student):
    from services.training_scope import batch_students
    return db.scalar(batch_students().with_only_columns(Student.id).where(Student.id == student.id)) is not None


def student_items(db: Session, model, student: Optional[Student]):
    if student is None or (model is PracticeTest and not _active_group(db, student)):
        return []
    program = _in_program(db, student)
    query = select(model).where(model.status == "published").order_by(model.title, model.id)
    if not program:
        query = query.where(model.college_id == student.college_id)
    return [item for item in db.scalars(query) if _assigned_to(item, student, program)]


def trainer_items(model, user: TokenPayload):
    other_author = select(AuditLog.id).where(
        AuditLog.college_id == user.college_id, AuditLog.entity_id == model.id,
        AuditLog.action.in_(["assessment.created", "assessment.imported"]), AuditLog.actor_user_id != user.sub,
    ).exists()
    query = select(model).where(model.college_id == user.college_id, model.status != "deleted", ~other_author)
    if user.college_id == PLATFORM_TENANT:
        # Master content belongs to staff, including when the trainer works for IREP.
        query = query.where(select(AuditLog.id).where(
            AuditLog.entity_id == model.id, AuditLog.actor_user_id == user.sub,
            AuditLog.action.in_(["assessment.created", "assessment.imported"]),
        ).exists())
    return query


def get_for_caller(db: Session, model, item_id: str, user: TokenPayload) -> Item:
    """Tenant-scoped lookup. Students also need the item published to their batch;
    trainers and college staff preview drafts of their own college. Else 404."""
    item = db.get(model, item_id)
    if item is not None and item.status != "deleted":
        if normalize_role(user.role) == "student":
            student = caller_student(db, user)
            if (student and (model is not PracticeTest or _active_group(db, student))
                    and _assigned_to(item, student, _in_program(db, student))):
                return item
        elif normalize_role(user.role) == "trainer":
            if db.scalar(trainer_items(model, user).with_only_columns(model.id).where(model.id == item_id)):
                return item
        elif item.college_id == user.college_id:
            return item
    raise HTTPException(status_code=404, detail="Not found")
