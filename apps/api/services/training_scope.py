"""Batch membership is independent of academic affiliation for platform programs."""

from fastapi import HTTPException
from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import Session

from core.security import PLATFORM_TENANT, TokenPayload
from models.schema import Batch, BatchTrainer, ProgramBatch, SessionItem, Student, Trainer, User, PullRequest, SprintTask


def assigned_batches(trainer: Trainer):
    """Select active batches with an explicit trainer assignment under the batch's owner."""
    return (
        select(Batch)
        .join(BatchTrainer, BatchTrainer.batch_id == Batch.id)
        .outerjoin(ProgramBatch, ProgramBatch.batch_id == Batch.id)
        .where(
            Batch.is_active.is_(True),
            BatchTrainer.trainer_id == trainer.id,
            BatchTrainer.college_id == Batch.college_id,
            or_(
                and_(Batch.college_id == trainer.college_id, Batch.college_id != PLATFORM_TENANT),
                and_(Batch.college_id == PLATFORM_TENANT, ProgramBatch.batch_id.is_not(None)),
            ),
        )
    )


def batch_students():
    """Select people with a current batch pointer and a matching active student account."""
    return (
        select(Student)
        .join(User, User.id == Student.user_id)
        .join(Batch, Batch.id == Student.batch_id)
        .outerjoin(ProgramBatch, ProgramBatch.batch_id == Batch.id)
        .where(
            User.role == "student",
            User.is_active.is_(True),
            User.college_id == Student.college_id,
            Batch.is_active.is_(True),
            or_(
                and_(Batch.college_id == Student.college_id, Batch.college_id != PLATFORM_TENANT),
                and_(Batch.college_id == PLATFORM_TENANT, ProgramBatch.batch_id.is_not(None)),
            ),
        )
    )


def active_batch_trainers(batch: Batch):
    return (
        select(Trainer, User)
        .join(BatchTrainer, BatchTrainer.trainer_id == Trainer.id)
        .join(User, User.id == Trainer.user_id)
        .where(
            BatchTrainer.batch_id == batch.id,
            BatchTrainer.college_id == batch.college_id,
            User.role == "trainer",
            User.is_active.is_(True),
            User.college_id == Trainer.college_id,
        )
        .order_by(BatchTrainer.role, User.name, Trainer.id)
    )


def student_batch_content(model, student: Student, *, allow_unassigned: bool = False):
    """Restrict sessions and recordings to the student's current training batch."""
    batch = select(ProgramBatch.batch_id).join(Batch, Batch.id == ProgramBatch.batch_id).where(
        ProgramBatch.batch_id == student.batch_id, Batch.college_id == PLATFORM_TENANT, Batch.is_active.is_(True),
    )
    access = and_(model.batch_id == student.batch_id,
                  or_(model.college_id == student.college_id,
                      and_(model.college_id == PLATFORM_TENANT, model.batch_id.in_(batch))))
    if allow_unassigned:
        access = or_(access, and_(model.batch_id.is_(None), model.college_id == student.college_id))
    return and_(access, SessionItem.interview_id.is_(None)) if model is SessionItem else access


def trainer_session_scope(trainer: Trainer):
    batches = assigned_batches(trainer).with_only_columns(Batch.id, Batch.college_id).subquery()
    return or_(
        select(batches.c.id).where(batches.c.id == SessionItem.batch_id,
                                  batches.c.college_id == SessionItem.college_id).exists(),
        and_(SessionItem.college_id == trainer.college_id, SessionItem.substitute_trainer_id == trainer.id),
    )


def reserve_program_seat(db: Session, batch_id: str, current_batch_id: str | None = None) -> Batch:
    """Serialize assignment and capacity edits on SQLite and PostgreSQL."""
    if db.execute(update(Batch).where(Batch.id == batch_id).values(id=Batch.id)).rowcount != 1:
        raise HTTPException(404, "Program batch not found")
    db.expire_all()
    batch = db.get(Batch, batch_id)
    program_batch = db.get(ProgramBatch, batch_id)
    if not batch.is_active or batch.college_id != PLATFORM_TENANT or program_batch is None:
        raise HTTPException(409, "Choose an active program batch")
    if not db.execute(active_batch_trainers(batch).limit(1)).first():
        raise HTTPException(409, "Assign an active trainer first")
    if current_batch_id != batch_id:
        enrolled = db.scalar(select(func.count()).select_from(Student).where(Student.batch_id == batch_id))
        if enrolled >= program_batch.capacity:
            raise HTTPException(409, "Program batch is full")
    return batch


def trainer_flag_scope(trainer: Trainer, *, include_mentor: bool = False):
    """Match an at-risk record to the learner's current, active training membership.

    Flag ownership follows the student's academic affiliation, not the trainer's
    home college. Historical flags from a previous batch are not actionable by
    that batch's trainer. Preserve explicitly assigned same-college mentors.
    """
    from models.schema import AtRiskFlag

    roster = batch_students().with_only_columns(Student.id, Student.college_id, Student.batch_id).subquery()
    current = select(roster.c.id).where(
        roster.c.id == AtRiskFlag.student_id,
        roster.c.college_id == AtRiskFlag.college_id,
        roster.c.batch_id == AtRiskFlag.batch_id,
    ).exists()
    assigned = AtRiskFlag.batch_id.in_(assigned_batches(trainer).with_only_columns(Batch.id))
    if include_mentor:
        assigned = or_(assigned, and_(AtRiskFlag.college_id == trainer.college_id,
                                      AtRiskFlag.mentor_user_id == trainer.user_id))
    return and_(current, assigned)


def review_scope(db: Session, user: TokenPayload, pr: PullRequest) -> bool:
    from services.sprint_board import team_for_user
    from core.tenant import get_trainer_for_user
    from models.schema import TeamMember
    if pr.college_id != user.college_id:
        return False
    if pr.task_id:
        task = db.execute(select(SprintTask).filter_by(id=pr.task_id, college_id=user.college_id)).scalar_one_or_none()
        if not task:
            return False
        if task.team_id:
            try:
                team_for_user(db, task.team_id, user)
                return bool(db.scalar(select(TeamMember.id).filter_by(
                    team_id=task.team_id, college_id=pr.college_id, student_id=pr.author_id)))
            except HTTPException as exc:
                if exc.status_code in (403, 404):
                    return False
                raise
    trainer = get_trainer_for_user(user, db)
    batches = assigned_batches(trainer).with_only_columns(Batch.id)
    return db.execute(batch_students().with_only_columns(Student.id).where(
        Student.id == pr.author_id, Student.college_id == user.college_id,
        Student.batch_id.in_(batches))).first() is not None


def trainer_learners(trainer: Trainer):
    """Only active learners whose current assignment belongs to this trainer."""
    return batch_students().where(Student.batch_id.in_(assigned_batches(trainer).with_only_columns(Batch.id)))


def lock_decision(db, row):
    """Serialize competing state transitions and re-read status before side effects."""
    model = type(row)
    db.execute(update(model).where(model.id == row.id).values(id=model.id, updated_at=model.updated_at))
    db.refresh(row)
