"""My courses (screen 11) and its effect on the dashboard skill bars (link L33)."""
from typing import List

from sqlalchemy import func, select, and_, or_
import uuid
from sqlalchemy.orm import Session

from core.security import PLATFORM_TENANT
from models.schema import Course, Lesson, LessonProgress, ProgramBatch, SkillScore, Student, Batch


def course_visibility(student):
    """Keep existing library content, plus published courses assigned to the native active batch."""
    # Legacy academic groups are assigned library material by semester and track.
    # Program groups have their own explicit course assignments.
    academic = select(Batch.id).outerjoin(ProgramBatch, ProgramBatch.batch_id == Batch.id).where(
        Batch.id == student.batch_id, Batch.is_active.is_(True), Batch.college_id == student.college_id,
        ProgramBatch.batch_id.is_(None),
    ).correlate_except(Batch, ProgramBatch).exists()
    library = and_(academic, Course.college_id == PLATFORM_TENANT, Course.batch_id.is_(None),
                   Course.author_trainer_id.is_(None), Course.semester == student.semester,
                   or_(Course.track == student.track, Course.track == "All"))
    assigned = and_(
        Course.batch_id == student.batch_id, Course.author_trainer_id.is_not(None),
        select(Batch.id).outerjoin(ProgramBatch, ProgramBatch.batch_id == Batch.id).where(
            Batch.id == Course.batch_id, Batch.college_id == Course.college_id, Batch.is_active.is_(True),
            or_(and_(Batch.college_id == student.college_id, Batch.college_id != PLATFORM_TENANT),
                and_(Batch.college_id == PLATFORM_TENANT, ProgramBatch.batch_id.is_not(None))),
        ).correlate_except(Batch, ProgramBatch).exists(),
    )
    return and_(or_(library, assigned), Course.status == "published")


def visible_courses(db: Session, student: Student) -> List[Course]:
    return db.scalars(select(Course).where(course_visibility(student)).order_by(Course.title_en)).all()


def skill_progress(db: Session, student: Student, skill_key: str) -> int:
    """Completion % over the student's visible published courses that feed this skill."""
    course_ids = [c.id for c in visible_courses(db, student) if c.skill_key == skill_key]
    if not course_ids:
        return 0
    total = db.execute(select(func.count(Lesson.id)).where(Lesson.course_id.in_(course_ids))).scalar_one()
    done = db.execute(select(func.count(LessonProgress.id)).join(Lesson, Lesson.id == LessonProgress.lesson_id)
                      .where(LessonProgress.student_id == student.id, Lesson.course_id.in_(course_ids))).scalar_one()
    return round(100 * done / total) if total else 0


def feed_skill_bar(db: Session, student: Student, skill_key: str) -> int:
    """L33: the skill bar never drops below course completion for that skill."""
    pct = skill_progress(db, student, skill_key)
    row = db.execute(select(SkillScore).where(SkillScore.student_id == student.id, SkillScore.skill_key == skill_key)).scalar_one_or_none()
    if row is None:
        from services.readiness import SKILL_LABELS
        labels=SKILL_LABELS.get(skill_key)
        if not labels:
            return pct
        row=SkillScore(id="skill_"+uuid.uuid4().hex,college_id=student.college_id,student_id=student.id,
            skill_key=skill_key,label_en=labels["en"],label_ta=labels["ta"],color=labels["color"],
            percentage=pct,sort_order=list(SKILL_LABELS).index(skill_key))
        db.add(row)
    elif pct>row.percentage:
        row.percentage=pct
    return row.percentage
