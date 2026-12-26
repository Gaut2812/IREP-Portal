"""Membership and notification recipients for native batch discussions."""

import uuid

from sqlalchemy import and_, or_, select, update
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
        DiscussionGroup.kind.in_(("batch", "announcements")), DiscussionGroup.id.not_in(existing),
    ))
    for group in groups:
        db.add(GroupMember(id=f"gm_{uuid.uuid4().hex}", college_id=batch.college_id, group_id=group.id,
                           user_id=student.user_id, role="member"))


def eligible_recipients(db: Session, group: DiscussionGroup):
    candidates = (
        select(User.id, User.role)
        .join(GroupMember, GroupMember.user_id == User.id)
        .where(GroupMember.group_id == group.id, GroupMember.college_id == group.college_id,
               User.is_active.is_(True), User.role.in_(["student", "trainer"]))
    )
    if not group.batch_id:
        return db.execute(candidates.where(User.college_id == group.college_id)).all()
    students = db.scalars(batch_students().with_only_columns(Student.user_id).where(Student.batch_id == group.batch_id))
    from services.training_scope import active_batch_trainers
    batch = db.get(Batch, group.batch_id)
    if not batch or not batch.is_active or batch.college_id != group.college_id:
        return []
    users = set(students) | {account.id for _, account in db.execute(active_batch_trainers(batch))
                             if batch.college_id == PLATFORM_TENANT or account.college_id == batch.college_id}
    return db.execute(candidates.where(User.id.in_(users))).all()


def eligible_moderators(db: Session, group: DiscussionGroup):
    # Old memberships are retained for history but cannot receive new report details.
    trainers = [uid for uid, role in eligible_recipients(db, group) if role == "trainer"]
    return db.scalars(select(GroupMember.user_id).where(
        GroupMember.group_id == group.id, GroupMember.role == "moderator",
        GroupMember.user_id.in_(trainers)))


def sync_discussion_groups(db: Session, user):
    """Fill gaps after a roster change. Invite-only teams and topic groups stay explicit."""
    student = user.role == "student"
    if student:
        batches = batch_students().with_only_columns(Student.batch_id).where(
            Student.user_id == user.sub, Student.college_id == user.college_id)
    else:
        batches = assigned_batches(get_trainer_for_user(user, db)).with_only_columns(Batch.id)
    existing = select(GroupMember.group_id).where(GroupMember.user_id == user.sub)
    missing = select(DiscussionGroup).join(Batch, Batch.id == DiscussionGroup.batch_id).where(
        DiscussionGroup.batch_id.in_(batches), DiscussionGroup.college_id == Batch.college_id,
        DiscussionGroup.kind.in_(("batch", "announcements")), DiscussionGroup.id.not_in(existing))
    if not db.scalar(missing.limit(1)):
        return
    db.execute(update(User).where(User.id == user.sub).values(id=User.id))
    for group in db.scalars(missing):
        db.add(GroupMember(id=f"gm_{uuid.uuid4().hex}", college_id=group.college_id, group_id=group.id,
                           user_id=user.sub, role="member" if student else "moderator"))
    db.commit()
