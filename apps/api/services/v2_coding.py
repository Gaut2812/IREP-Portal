"""V2 coding problems, private tests and submissions. Never execute code on the API host."""
from datetime import datetime, timezone, timedelta
from sqlalchemy import (Table, Column, String, Text, Integer, DateTime, JSON, ForeignKey,
                        CheckConstraint, select, insert, update, func)
from services.v2_foundation import PolicyError


class Coding:
    def __init__(self, f):
        self.f = f
        md = f.aff.metadata
        self.problem = Table("v2_coding_problems", md,
            Column("id", String(64), primary_key=True),
            Column("batch_id", String(64), ForeignKey("v2_batches.id"), nullable=False, index=True),
            Column("trainer_id", String(64), ForeignKey("users.id"), nullable=False),
            Column("title", String(160), nullable=False),
            Column("description", Text, nullable=False),
            Column("difficulty", String(16), nullable=False),
            Column("cases", JSON, nullable=False),
            Column("status", String(16), nullable=False),
            CheckConstraint("status IN ('draft','published')", name="ck_v2_problem_status"))
        self.sub = Table("v2_coding_submissions", md,
            Column("id", String(64), primary_key=True),
            Column("problem_id", String(64), ForeignKey("v2_coding_problems.id"), nullable=False, index=True),
            Column("student_id", String(64), ForeignKey("users.id"), nullable=False, index=True),
            Column("language", String(16), nullable=False),
            Column("source", Text, nullable=False),
            Column("status", String(32), nullable=False),
            Column("passed", Integer, nullable=True),
            Column("total", Integer, nullable=True),
            Column("created_at", DateTime, nullable=False))

    @staticmethod
    def clean(value, limit):
        value = value.strip()
        if not value or len(value) > limit:
            raise PolicyError("Invalid text")
        return value

    def create(self, c, trainer, pid, bid, title, description, difficulty):
        self.f._lock(c, self.f.batch, self.f.batch.c.id, bid)
        if not self.f.trainer_access(c, trainer, bid):
            raise PolicyError("Batch not assigned")
        if difficulty not in ("Easy", "Medium", "Hard"):
            raise PolicyError("Invalid difficulty")
        c.execute(insert(self.problem).values(id=pid, batch_id=bid, trainer_id=trainer,
            title=self.clean(title, 160), description=self.clean(description, 10000),
            difficulty=difficulty, cases=[], status="draft"))

    def owned(self, c, trainer, pid, write=False):
        row = self.f._row(c, self.problem, self.problem.c.id == pid)
        if not row or row["trainer_id"] != trainer or not self.f.trainer_access(c, trainer, row["batch_id"]):
            raise PolicyError("Problem not available")
        if write:
            self.f._lock(c, self.problem, self.problem.c.id, pid)
            row = self.f._row(c, self.problem, self.problem.c.id == pid)
            if row["status"] != "draft":
                raise PolicyError("Published problems are immutable")
        return row

    def add_case(self, c, trainer, pid, input_data, expected_output, hidden):
        row = self.owned(c, trainer, pid, True)
        cases = list(row["cases"])
        if len(cases) >= 20 or len(input_data) > 4000 or len(expected_output) > 4000 or type(hidden) is not bool:
            raise PolicyError("Invalid test case or case limit reached")
        if any(t["input_data"] == input_data for t in cases):
            raise PolicyError("Duplicate test input")
        cases.append({"id": str(len(cases)+1), "name": "Test "+str(len(cases)+1),
                      "input_data": input_data, "expected_output": expected_output, "is_hidden": hidden})
        c.execute(update(self.problem).where(self.problem.c.id == pid).values(cases=cases))

    def publish(self, c, trainer, pid):
        row = self.owned(c, trainer, pid, True)
        if not any(t["is_hidden"] for t in row["cases"]) or not any(not t["is_hidden"] for t in row["cases"]):
            raise PolicyError("Add at least one public and one hidden test")
        c.execute(update(self.problem).where(self.problem.c.id == pid).values(status="published"))

    def available(self, c, student, pid):
        row = self.f._row(c, self.problem, self.problem.c.id == pid)
        if not row or row["status"] != "published" or not self.f.student_access(c, student, row["batch_id"]):
            raise PolicyError("Problem not available")
        return row

    @staticmethod
    def public(row):
        return {k:v for k,v in row.items() if k != "cases"}

    def listing(self, c, actor, trainer=False):
        if trainer:
            self.f._role(c, actor, "trainer")
            rows = c.execute(select(self.problem).where(self.problem.c.trainer_id == actor)).mappings().all()
            return [self.public(r) for r in rows if self.f.trainer_access(c, actor, r["batch_id"])]
        self.f._role(c, actor, "student")
        bid = c.scalar(select(self.f.enrollment.c.batch_id).where(self.f.enrollment.c.student_id == actor))
        if not bid or not self.f.student_access(c, actor, bid):
            return []
        return [self.public(r) for r in c.execute(select(self.problem).where(
            self.problem.c.batch_id == bid, self.problem.c.status == "published")).mappings()]

    def detail(self, c, actor, pid, trainer=False):
        row = self.owned(c, actor, pid) if trainer else self.available(c, actor, pid)
        return {**self.public(row), "cases": [t for t in row["cases"] if trainer or not t["is_hidden"]]}

    def submit(self, c, student, pid, sid, language, source, real):
        self.available(c, student, pid)
        self.f._lock(c, self.f.aff, self.f.aff.c.user_id, student)
        row = self.available(c, student, pid)
        if language not in ("python","cpp","java","javascript") or not source.strip() or len(source) > 30000:
            raise PolicyError("Invalid source or language")
        now = datetime.now(timezone.utc).replace(tzinfo=None)
        latest = c.scalar(select(func.max(self.sub.c.created_at)).where(self.sub.c.student_id == student))
        if latest and latest > now - timedelta(seconds=5):
            raise PolicyError("Please wait five seconds before submitting again")
        c.execute(insert(self.sub).values(id=sid, problem_id=pid, student_id=student, language=language,
            source=source, status="Judging" if real else "Ungraded", created_at=now))
        return list(row["cases"])

    def finish(self, c, sid, status, passed=None, total=None):
        if c.execute(update(self.sub).where(self.sub.c.id == sid, self.sub.c.status == "Judging")
                .values(status=status, passed=passed, total=total)).rowcount != 1:
            raise PolicyError("Submission not awaiting a verdict")

    def history(self, c, actor, pid, trainer=False):
        row = self.owned(c, actor, pid) if trainer else self.available(c, actor, pid)
        q = select(self.sub.c.id, self.sub.c.student_id, self.sub.c.language, self.sub.c.status,
                   self.sub.c.passed, self.sub.c.total, self.sub.c.created_at).where(self.sub.c.problem_id == pid)
        if not trainer:
            q = q.where(self.sub.c.student_id == actor)
        rows = c.execute(q.order_by(self.sub.c.created_at.desc()).limit(100)).mappings().all()
        return [dict(r) for r in rows if not trainer or self.f.student_access(c, r["student_id"], row["batch_id"])]
