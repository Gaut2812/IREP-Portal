"""Who-can-message-whom policy (Screen 34/35, interconnect map §5.1).

Enforced at the API: a forbidden pair gets 403 whatever the UI shows.
"""
from typing import Optional, Tuple

from core.security import normalize_role

# (role a, role b) -> allowed one-to-one
ONE_TO_ONE = {
    frozenset(["trainer", "parent"]): True,
    frozenset(["student"]): False,                  # student <-> student
    frozenset(["trainer", "student"]): False,       # requires a current assignment, checked below
    frozenset(["parent", "college_admin"]): False,  # route through the trainer
    frozenset(["parent", "student"]): False,
    frozenset(["parent"]): False,
}

MATRIX = [
    {"key": "student_student", "label_en": "Student ⇄ Student 1-1", "label_ta": "மாணவர் ⇄ மாணவர் 1-1", "status_en": "Off", "status_ta": "இல்லை", "color": "red"},
    {"key": "student_groups", "label_en": "Student groups", "label_ta": "மாணவர் குழுக்கள்", "status_en": "Moderated", "status_ta": "கண்காணிக்கப்படுகிறது", "color": "green"},
    {"key": "trainer_parent", "label_en": "Trainer ⇄ Parent", "label_ta": "பயிற்சியாளர் ⇄ பெற்றோர்", "status_en": "1-1", "status_ta": "1-1", "color": "green"},
    {"key": "announcements", "label_en": "Announcements", "label_ta": "அறிவிப்புகள்", "status_en": "Broadcast", "status_ta": "ஒளிபரப்பு", "color": "blue"},
]


def can_message(role_a: str, role_b: str) -> Tuple[bool, Optional[str]]:
    a, b = normalize_role(role_a), normalize_role(role_b)
    allowed = ONE_TO_ONE.get(frozenset([a, b]), False)
    if allowed:
        return True, None
    if a == b == "student":
        return False, "One-to-one messaging between students is turned off. Use your moderated groups."
    if {a, b} == {"trainer", "student"}:
        return False, "Private messages require a current trainer assignment."
    if {a, b} == {"parent", "college_admin"}:
        return False, "Parents reach the college through their child's trainer."
    return False, "This conversation is not allowed by the college messaging policy."


def can_send_lab_notice(sender_role: str, recipient_role: str) -> Tuple[bool, Optional[str]]:
    """A one-way notice into a running lab (Lab board, screen 50: "Message", "Message all"). Not a chat: the student
    cannot reply, nothing is threaded, and it is shown only inside the lab. Only a trainer may send one, only to a
    student of their own batch (the caller checks the batch); every other pair is refused."""
    if normalize_role(sender_role) == "trainer" and normalize_role(recipient_role) == "student":
        return True, None
    return False, "Only a trainer can send a note into a student's lab."


def assigned_contacts(db, user, only=None):
    """Resolve both directions from the active roster, including platform programs."""
    from sqlalchemy import select
    from models.schema import Batch, Student, User
    from services.training_scope import active_batch_trainers, assigned_batches, batch_students
    from core.tenant import get_trainer_for_user
    from core.security import PLATFORM_TENANT

    if normalize_role(user.role) == "student":
        batch_id = db.scalar(batch_students().with_only_columns(Student.batch_id).where(
            Student.user_id == user.sub, Student.college_id == user.college_id))
        if not batch_id:
            return {}
        batch = db.get(Batch, batch_id)
        return {account.id: account for _, account in db.execute(active_batch_trainers(batch))
                if (not only or account.id == only)
                and (batch.college_id == PLATFORM_TENANT or account.college_id == batch.college_id)}
    if normalize_role(user.role) == "trainer":
        batches = assigned_batches(get_trainer_for_user(user, db)).with_only_columns(Batch.id)
        ids = batch_students().with_only_columns(Student.user_id).where(Student.batch_id.in_(batches))
        query = select(User).where(User.id.in_(ids)).order_by(User.name, User.id)
        if only:
            query = query.where(User.id == only)
        return {u.id: u for u in db.scalars(query)}
    return {}


def student_thread_id(trainer_uid, student_uid):
    import uuid
    return "th_" + uuid.uuid5(uuid.NAMESPACE_URL, f"student-chat:{trainer_uid}:{student_uid}").hex
