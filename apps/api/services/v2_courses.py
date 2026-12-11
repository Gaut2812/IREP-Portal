"""Batch-scoped text courses. Published revisions are immutable in this preview."""
from datetime import datetime, timezone
from sqlalchemy import (Table, Column, String, Text, Integer, DateTime, ForeignKey,
                        CheckConstraint, UniqueConstraint, select, insert, update, func)
from services.v2_foundation import PolicyError


class Courses:
    def __init__(self, f):
        self.f = f
        md = f.aff.metadata
        self.course = Table("v2_courses", md,
            Column("id", String(64), primary_key=True),
            Column("batch_id", String(64), ForeignKey("v2_batches.id"), nullable=False, index=True),
            Column("trainer_id", String(64), ForeignKey("users.id"), nullable=False),
            Column("title", String(160), nullable=False),
            Column("description", Text, nullable=False),
            Column("status", String(16), nullable=False),
            CheckConstraint("status IN ('draft','published')", name="ck_v2_course_status"))
        self.module = Table("v2_course_modules", md,
            Column("id", String(64), primary_key=True),
            Column("course_id", String(64), ForeignKey("v2_courses.id"), nullable=False),
            Column("title", String(160), nullable=False),
            Column("position", Integer, nullable=False),
            UniqueConstraint("course_id", "position", name="uq_v2_module_position"))
        self.lesson = Table("v2_course_lessons", md,
            Column("id", String(64), primary_key=True),
            Column("module_id", String(64), ForeignKey("v2_course_modules.id"), nullable=False),
            Column("title", String(160), nullable=False),
            Column("content", Text, nullable=False),
            Column("position", Integer, nullable=False),
            UniqueConstraint("module_id", "position", name="uq_v2_lesson_position"))
        self.progress = Table("v2_lesson_progress", md,
            Column("student_id", String(64), ForeignKey("users.id"), primary_key=True),
            Column("lesson_id", String(64), ForeignKey("v2_course_lessons.id"), primary_key=True),
            Column("completed_at", DateTime, nullable=False))

    @staticmethod
    def text(value, limit):
        value = value.strip()
        if not value or len(value) > limit:
            raise PolicyError("Invalid text")
        return value

    def create(self, c, trainer, cid, batch, title, description):
        self.f._lock(c, self.f.batch, self.f.batch.c.id, batch)
        if not self.f.trainer_access(c, trainer, batch):
            raise PolicyError("Batch not assigned")
        c.execute(insert(self.course).values(id=cid, batch_id=batch, trainer_id=trainer,
            title=self.text(title, 160), description=self.text(description, 2000), status="draft"))

    def _owned(self, c, trainer, cid, write=False):
        row = self.f._row(c, self.course, self.course.c.id == cid)
        if not row or row["trainer_id"] != trainer or not self.f.trainer_access(c, trainer, row["batch_id"]):
            raise PolicyError("Course not found")
        if write:
            self.f._lock(c, self.course, self.course.c.id, cid)
            row = self.f._row(c, self.course, self.course.c.id == cid)
            if row["status"] != "draft":
                raise PolicyError("Published courses are immutable")
        return row

    def _position(self, c, table, parent, parent_id):
        return (c.scalar(select(func.max(table.c.position)).where(parent == parent_id)) or 0) + 1

    def add_module(self, c, trainer, cid, mid, title):
        self._owned(c, trainer, cid, True)
        c.execute(insert(self.module).values(id=mid, course_id=cid,
            title=self.text(title, 160), position=self._position(c, self.module, self.module.c.course_id, cid)))

    def add_lesson(self, c, trainer, cid, mid, lid, title, content):
        self._owned(c, trainer, cid, True)
        if not self.f._row(c, self.module, (self.module.c.id == mid) & (self.module.c.course_id == cid)):
            raise PolicyError("Module not found")
        c.execute(insert(self.lesson).values(id=lid, module_id=mid, title=self.text(title, 160),
            content=self.text(content, 20000), position=self._position(c, self.lesson, self.lesson.c.module_id, mid)))

    def publish(self, c, trainer, cid):
        self._owned(c, trainer, cid, True)
        modules = list(c.scalars(select(self.module.c.id).where(self.module.c.course_id == cid)))
        if not modules or any(not c.scalar(select(func.count()).select_from(self.lesson)
                .where(self.lesson.c.module_id == mid)) for mid in modules):
            raise PolicyError("Add at least one lesson to every module before publishing")
        c.execute(update(self.course).where(self.course.c.id == cid).values(status="published"))

    def trainer_list(self, c, trainer):
        self.f._role(c, trainer, "trainer")
        rows = c.execute(select(self.course).where(self.course.c.trainer_id == trainer)).mappings()
        return [dict(r) for r in rows if self.f.trainer_access(c, trainer, r["batch_id"])]

    def _student_course(self, c, student, cid):
        row = self.f._row(c, self.course, self.course.c.id == cid)
        if not row or row["status"] != "published" or not self.f.student_access(c, student, row["batch_id"]):
            raise PolicyError("Course not available")
        return row

    def student_list(self, c, student):
        self.f._role(c, student, "student")
        bid = c.scalar(select(self.f.enrollment.c.batch_id).where(self.f.enrollment.c.student_id == student))
        if not bid or not self.f.student_access(c, student, bid):
            return []
        return [dict(r) for r in c.execute(select(self.course).where(
            self.course.c.batch_id == bid, self.course.c.status == "published")).mappings()]

    def detail(self, c, actor, cid, student=False):
        row = self._student_course(c, actor, cid) if student else self._owned(c, actor, cid)
        out = dict(row)
        out["modules"] = []
        for m in c.execute(select(self.module).where(self.module.c.course_id == cid)
                           .order_by(self.module.c.position)).mappings().all():
            item = dict(m)
            item["lessons"] = []
            for l in c.execute(select(self.lesson).where(self.lesson.c.module_id == m["id"])
                               .order_by(self.lesson.c.position)).mappings().all():
                lesson = dict(l)
                if student:
                    lesson["completed"] = bool(self.f._row(c, self.progress,
                        (self.progress.c.student_id == actor) & (self.progress.c.lesson_id == l["id"])))
                item["lessons"].append(lesson)
            out["modules"].append(item)
        return out

    def complete(self, c, student, cid, lid):
        self._student_course(c, student, cid)
        # Same affiliation lock as allocation: recheck after lock to prevent stale transfers.
        self.f._lock(c, self.f.aff, self.f.aff.c.user_id, student)
        self._student_course(c, student, cid)
        valid = c.execute(select(self.lesson.c.id).join(self.module,
            self.module.c.id == self.lesson.c.module_id).where(
            self.lesson.c.id == lid, self.module.c.course_id == cid)).first()
        if not valid:
            raise PolicyError("Lesson not found")
        if self.f._row(c, self.progress, (self.progress.c.student_id == student) & (self.progress.c.lesson_id == lid)):
            return "unchanged"
        c.execute(insert(self.progress).values(student_id=student, lesson_id=lid,
            completed_at=datetime.now(timezone.utc).replace(tzinfo=None)))
        return "completed"
