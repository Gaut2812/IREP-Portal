"""Membership and notification recipients for native batch discussions."""

import uuid

from sqlalchemy import and_, or_, select
from sqlalchemy.orm import Session

from core.security import PLATFORM_TENANT
from core.tenant import get_trainer_for_user
from models.schema import Batch, DiscussionGroup, GroupMember, Student, User
from services.training_scope import assigned_batches, batch_students


def group_memberships(db: Session, user):
    if user.role == "student":
        ids = batch_students().with_only_columns(Student.batch_id).where(
            Student.user_id == user.sub, Student.college_id == user.college_id
        )
    else:
        trainer = get_trainer_for_user(user, db)
        ids = assigned_batches(trainer).with_only_columns(Batch.id)
    return (
        select(DiscussionGroup, GroupMember)
        .join(GroupMember, GroupMember.group_id == DiscussionGroup.id)
        .where(
            GroupMember.user_id == user.sub,
            GroupMember.college_id == DiscussionGroup.college_id,
            or_(
                and_(DiscussionGroup.college_id == user.college_id, DiscussionGroup.batch_id.is_(None)),
                and_(DiscussionGroup.college_id.in_([user.college_id, PLATFORM_TENANT]),
                     DiscussionGroup.batch_id.in_(ids)),
            ),
        )
    )


def add_allocated_student(db: Session, student: Student):
    """Grant batch discussion membership in the allocation transaction."""
    batch = db.get(Batch, student.batch_id)
    existing = select(GroupMember.group_id).where(GroupMember.user_id == student.user_id)
    groups = db.scalars(select(DiscussionGroup).where(
        DiscussionGroup.batch_id == batch.id, DiscussionGroup.college_id == batch.college_id,
        DiscussionGroup.kind == "batch", DiscussionGroup.id.not_in(existing),
    ))
    for group in groups:
        db.add(GroupMember(id=f"gm_{uuid.uuid4().hex}", college_id=batch.college_id, group_id=group.id,
                           user_id=student.user_id, role="member"))


def eligible_recipients(db: Session, group: DiscussionGroup):
    candidates = (
        select(User.id, User.role)
        .join(GroupMember, GroupMember.user_id == User.id)
        .where(GroupMember.group_id == group.id, User.is_active.is_(True), User.role.in_(["student", "trainer"]))
    )
    if not group.batch_id:
        return db.execute(candidates.where(User.college_id == group.college_id)).all()
    students = db.scalars(batch_students().with_only_columns(Student.user_id).where(Student.batch_id == group.batch_id))
    from services.training_scope import active_batch_trainers
    batch = db.get(Batch, group.batch_id)
    if not batch or not batch.is_active:
        return []
    users = set(students) | {account.id for _, account in db.execute(active_batch_trainers(batch))}
    return db.execute(candidates.where(User.id.in_(users))).all()
