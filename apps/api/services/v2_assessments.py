"""V2 batch-scoped MCQ assessments with authoritative deadlines and scoring."""
from datetime import datetime, timezone, timedelta
from sqlalchemy import (Table, Column, String, Text, Integer, DateTime, JSON, ForeignKey,
                        CheckConstraint, UniqueConstraint, select, insert, update)
from services.v2_foundation import PolicyError

def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


class Assessments:
    def __init__(self, f):
        self.f = f
        md = f.aff.metadata
        self.test = Table("v2_assessments", md,
            Column("id", String(64), primary_key=True),
            Column("batch_id", String(64), ForeignKey("v2_batches.id"), nullable=False, index=True),
            Column("trainer_id", String(64), ForeignKey("users.id"), nullable=False),
            Column("title", String(160), nullable=False),
            Column("description", Text, nullable=False),
            Column("duration_minutes", Integer, nullable=False),
            Column("questions", JSON, nullable=False),
            Column("status", String(16), nullable=False),
            CheckConstraint("status IN ('draft','published')", name="ck_v2_assessment_status"),
            CheckConstraint("duration_minutes BETWEEN 1 AND 180", name="ck_v2_assessment_duration"))
        self.attempt = Table("v2_assessment_attempts", md,
            Column("id", String(64), primary_key=True),
            Column("test_id", String(64), ForeignKey("v2_assessments.id"), nullable=False, index=True),
            Column("student_id", String(64), ForeignKey("users.id"), nullable=False),
            Column("started_at", DateTime, nullable=False),
            Column("deadline", DateTime, nullable=False),
            Column("submitted_at", DateTime, nullable=True),
            Column("answers", JSON, nullable=False),
            Column("status", String(16), nullable=False),
            Column("score", Integer, nullable=True),
            Column("max_score", Integer, nullable=False),
            UniqueConstraint("test_id", "student_id", name="uq_v2_assessment_attempt"),
            CheckConstraint("status IN ('active','submitted','expired')", name="ck_v2_attempt_status"))

    @staticmethod
    def clean(s, limit):
        s = s.strip()
        if not s or len(s) > limit:
            raise PolicyError("Invalid text")
        return s

    def create(self, c, trainer, tid, bid, title, description, duration):
        self.f._lock(c, self.f.batch, self.f.batch.c.id, bid)
        if not self.f.trainer_access(c, trainer, bid):
            raise PolicyError("Batch not assigned")
        if type(duration) is not int or not 1 <= duration <= 180:
            raise PolicyError("Invalid duration")
        c.execute(insert(self.test).values(id=tid, batch_id=bid, trainer_id=trainer,
            title=self.clean(title,160), description=self.clean(description,2000),
            duration_minutes=duration, questions=[], status="draft"))

    def owned(self, c, trainer, tid, write=False):
        row = self.f._row(c, self.test, self.test.c.id == tid)
        if not row or row["trainer_id"] != trainer or not self.f.trainer_access(c, trainer, row["batch_id"]):
            raise PolicyError("Assessment not available")
        if write:
            self.f._lock(c, self.test, self.test.c.id, tid)
            row = self.f._row(c, self.test, self.test.c.id == tid)
            if row["status"] != "draft":
                raise PolicyError("Published assessments are immutable")
        return row

    def add_question(self, c, trainer, tid, prompt, options, correct, marks):
        row = self.owned(c, trainer, tid, True)
        qs = list(row["questions"])
        if len(qs) >= 50 or len(options) != 4 or type(correct) is not int or not 0 <= correct < 4 or type(marks) is not int or not 1 <= marks <= 10:
            raise PolicyError("Invalid question or question limit reached")
        options = [self.clean(o,500) for o in options]
        if len({o.casefold() for o in options}) != 4:
            raise PolicyError("Options must be distinct")
        qs.append({"id":str(len(qs)+1), "prompt":self.clean(prompt,2000),
                   "options":options,"correct":correct,"marks":marks})
        c.execute(update(self.test).where(self.test.c.id == tid).values(questions=qs))

    def publish(self, c, trainer, tid):
        row = self.owned(c, trainer, tid, True)
        if not row["questions"]:
            raise PolicyError("Add at least one question")
        c.execute(update(self.test).where(self.test.c.id == tid).values(status="published"))

    def available(self, c, student, tid):
        row = self.f._row(c, self.test, self.test.c.id == tid)
        if not row or row["status"] != "published" or not self.f.student_access(c, student, row["batch_id"]):
            raise PolicyError("Assessment not available")
        return row

    @staticmethod
    def summary(row):
        return {**{k:v for k,v in row.items() if k != "questions"},
                "question_count":len(row["questions"]), "max_score":sum(q["marks"] for q in row["questions"])}

    def listing(self, c, actor, trainer=False):
        self.f._role(c, actor, "trainer" if trainer else "student")
        if trainer:
            rows = c.execute(select(self.test).where(self.test.c.trainer_id == actor)).mappings().all()
            return [self.summary(r) for r in rows if self.f.trainer_access(c, actor, r["batch_id"])]
        bid = c.scalar(select(self.f.enrollment.c.batch_id).where(self.f.enrollment.c.student_id == actor))
        if not bid or not self.f.student_access(c, actor, bid):
            return []
        return [self.summary(r) for r in c.execute(select(self.test).where(
            self.test.c.batch_id == bid, self.test.c.status == "published")).mappings()]

    def trainer_detail(self, c, trainer, tid):
        row = self.owned(c, trainer, tid)
        return dict(row)

    def _attempt(self, c, student, tid):
        return self.f._row(c, self.attempt, (self.attempt.c.student_id == student) & (self.attempt.c.test_id == tid))

    def _finish(self, c, row, test, now, status):
        score = sum(q["marks"] for q in test["questions"] if row["answers"].get(q["id"]) == q["correct"])
        c.execute(update(self.attempt).where(self.attempt.c.id == row["id"]).values(
            status=status, score=score, submitted_at=min(now,row["deadline"])))
        return self._attempt(c,row["student_id"],row["test_id"])

    def _expire(self, c, row, test, now):
        if row["status"] == "active" and now >= row["deadline"]:
            return self._finish(c,row,test,now,"expired")
        return row

    def _response(self, row, test, now):
        # No answer key, even after completion; classmates may still be taking the test.
        return {"id":row["id"],"status":row["status"],"deadline":row["deadline"].isoformat()+"Z",
                "remaining_seconds":max(0,int((row["deadline"]-now).total_seconds())) if row["status"]=="active" else 0,
                "score":row["score"],"max_score":row["max_score"],"answers":row["answers"],
                "questions":[{k:v for k,v in q.items() if k!="correct"} for q in test["questions"]] if row["status"]=="active" else []}

    def start(self, c, student, tid, aid, now=None):
        self.available(c,student,tid)
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        test=self.available(c,student,tid)
        now=now or utcnow()
        row=self._attempt(c,student,tid)
        if row is None:
            c.execute(insert(self.attempt).values(id=aid,test_id=tid,student_id=student,
                started_at=now,deadline=now+timedelta(minutes=test["duration_minutes"]),
                answers={},status="active",max_score=sum(q["marks"] for q in test["questions"])))
            row=self._attempt(c,student,tid)
        return self._response(self._expire(c,row,test,now),test,now)

    def act(self, c, student, tid, action, qid=None, choice=None, now=None):
        self.available(c,student,tid)
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        test=self.available(c,student,tid)
        now=now or utcnow()
        row=self._attempt(c,student,tid)
        if row is None:
            raise PolicyError("Start assessment first")
        row=self._expire(c,row,test,now)
        if row["status"]=="active":
            if action=="answer":
                if not any(q["id"]==qid for q in test["questions"]) or type(choice) is not int or not 0<=choice<4:
                    raise PolicyError("Invalid answer")
                answers=dict(row["answers"]); answers[qid]=choice
                c.execute(update(self.attempt).where(self.attempt.c.id==row["id"]).values(answers=answers))
                row=self._attempt(c,student,tid)
            elif action=="submit":
                row=self._finish(c,row,test,now,"submitted")
            else:
                raise PolicyError("Invalid action")
        return self._response(row,test,now)

    def results(self, c, trainer, tid, now=None):
        test=self.owned(c,trainer,tid)
        now=now or utcnow()
        rows=c.execute(select(self.attempt).where(self.attempt.c.test_id==tid)).mappings().all()
        output=[]
        for row in rows:
            if not self.f.student_access(c,row["student_id"],test["batch_id"]):
                continue
            # Derive expired grade from saved answers for display without a GET write.
            status=row["status"]; score=row["score"]
            if status=="active" and now>=row["deadline"]:
                status="expired"
                score=sum(q["marks"] for q in test["questions"] if row["answers"].get(q["id"])==q["correct"])
            output.append({"student_id":row["student_id"],"status":status,"score":score,"max_score":row["max_score"]})
        return output
