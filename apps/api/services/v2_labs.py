"""Local-only virtual lab entitlement and metering. No compute is provisioned."""
from datetime import datetime, timezone, timedelta
from math import ceil
from sqlalchemy import (Table, Column, String, Text, Integer, DateTime, ForeignKey,
                        CheckConstraint, select, insert, update)
from services.v2_foundation import PolicyError

LIMITS = {"cpu": 120*60, "gpu": 120*60}  # Preview policy, per student per UTC calendar month.
def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)

def month_window(now):
    start=now.replace(day=1,hour=0,minute=0,second=0,microsecond=0)
    end=(start+timedelta(days=32)).replace(day=1)
    return start,end

class Labs:
    def __init__(self,f):
        self.f=f
        md=f.aff.metadata
        self.lab=Table("v2_virtual_labs",md,
            Column("id",String(64),primary_key=True),
            Column("batch_id",String(64),ForeignKey("v2_batches.id"),nullable=False,index=True),
            Column("trainer_id",String(64),ForeignKey("users.id"),nullable=False),
            Column("title",String(160),nullable=False),
            Column("instructions",Text,nullable=False),
            Column("kind",String(8),nullable=False),
            Column("session_minutes",Integer,nullable=False),
            Column("status",String(16),nullable=False),
            CheckConstraint("kind IN ('cpu','gpu')",name="ck_v2_lab_kind"),
            CheckConstraint("session_minutes BETWEEN 5 AND 120",name="ck_v2_lab_duration"),
            CheckConstraint("status IN ('draft','published')",name="ck_v2_lab_status"))
        self.session=Table("v2_lab_sessions",md,
            Column("id",String(64),primary_key=True),
            Column("lab_id",String(64),ForeignKey("v2_virtual_labs.id"),nullable=False,index=True),
            Column("student_id",String(64),ForeignKey("users.id"),nullable=False,index=True),
            Column("started_at",DateTime,nullable=False),
            Column("expires_at",DateTime,nullable=False),
            Column("stopped_at",DateTime,nullable=True),
            CheckConstraint("expires_at > started_at",name="ck_v2_lab_window"))

    def create(self,c,trainer,lid,bid,title,instructions,kind,minutes):
        self.f._lock(c,self.f.batch,self.f.batch.c.id,bid)
        if not self.f.trainer_access(c,trainer,bid):
            raise PolicyError("Batch not assigned")
        title,instructions=title.strip(),instructions.strip()
        if kind not in LIMITS or type(minutes) is not int or not 5<=minutes<=120:
            raise PolicyError("Invalid lab profile or duration")
        if not title or len(title)>160 or not instructions or len(instructions)>10000:
            raise PolicyError("Invalid lab instructions")
        c.execute(insert(self.lab).values(id=lid,batch_id=bid,trainer_id=trainer,title=title,
            instructions=instructions,kind=kind,session_minutes=minutes,status="draft"))

    def owned(self,c,trainer,lid):
        row=self.f._row(c,self.lab,self.lab.c.id==lid)
        if not row or row["trainer_id"]!=trainer or not self.f.trainer_access(c,trainer,row["batch_id"]):
            raise PolicyError("Lab not available")
        return row

    def publish(self,c,trainer,lid):
        self.owned(c,trainer,lid)
        self.f._lock(c,self.lab,self.lab.c.id,lid)
        self.owned(c,trainer,lid)
        c.execute(update(self.lab).where(self.lab.c.id==lid).values(status="published"))

    def available(self,c,student,lid):
        row=self.f._row(c,self.lab,self.lab.c.id==lid)
        if not row or row["status"]!="published" or not self.f.student_access(c,student,row["batch_id"]):
            raise PolicyError("Lab not available")
        return row

    def listing(self,c,actor,trainer=False):
        self.f._role(c,actor,"trainer" if trainer else "student")
        if trainer:
            rows=c.execute(select(self.lab).where(self.lab.c.trainer_id==actor)).mappings().all()
            return [dict(r) for r in rows if self.f.trainer_access(c,actor,r["batch_id"])]
        bid=c.scalar(select(self.f.enrollment.c.batch_id).where(self.f.enrollment.c.student_id==actor))
        if not bid or not self.f.student_access(c,actor,bid):
            return []
        return [dict(r) for r in c.execute(select(self.lab).where(
            self.lab.c.batch_id==bid,self.lab.c.status=="published")).mappings()]

    def rows(self,c,student):
        return c.execute(select(self.session,self.lab.c.kind,self.lab.c.title,self.lab.c.batch_id)
            .join(self.lab,self.lab.c.id==self.session.c.lab_id)
            .where(self.session.c.student_id==student)
            .order_by(self.session.c.started_at.desc())).mappings().all()

    def used(self,rows,kind,now):
        start,end=month_window(now)
        seconds=0
        for r in rows:
            if r["kind"]!=kind:
                continue
            a=max(start,r["started_at"])
            b=min(now,end,r["expires_at"],r["stopped_at"] or r["expires_at"])
            seconds+=max(0,ceil((b-a).total_seconds()))
        return seconds

    @staticmethod
    def public(r,now):
        active=r["stopped_at"] is None and now<r["expires_at"]
        end=min(now,r["expires_at"],r["stopped_at"] or r["expires_at"])
        return {"id":r["id"],"lab_id":r["lab_id"],"student_id":r["student_id"],
                "kind":r["kind"],"title":r["title"],
                "started_at":r["started_at"].isoformat()+"Z","expires_at":r["expires_at"].isoformat()+"Z",
                "status":"active" if active else ("stopped" if r["stopped_at"] else "expired"),
                "used_seconds":max(0,ceil((end-r["started_at"]).total_seconds())),
                "remaining_seconds":max(0,int((r["expires_at"]-now).total_seconds())) if active else 0,
                "mode":"preview"}

    def overview(self,c,student,now=None):
        self.f._role(c,student,"student")
        now=now or utcnow()
        rows=self.rows(c,student)
        return {"mode":"preview","quota":[{"kind":kind,"limit_seconds":limit,
            "used_seconds":self.used(rows,kind,now),
            "remaining_seconds":max(0,limit-self.used(rows,kind,now))} for kind,limit in LIMITS.items()],
            "resets_at":month_window(now)[1].isoformat()+"Z",
            "sessions":[self.public(r,now) for r in rows[:100]]}

    def launch(self,c,student,lid,sid,now=None):
        self.available(c,student,lid)
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        lab=self.available(c,student,lid)
        now=now or utcnow()
        rows=self.rows(c,student)
        for r in rows:
            if r["stopped_at"] is None and now<r["expires_at"]:
                if r["lab_id"]==lid:
                    return self.public(r,now)
                raise PolicyError("Stop your active lab before launching another")
        remaining=LIMITS[lab["kind"]]-self.used(rows,lab["kind"],now)
        if remaining<1:
            raise PolicyError("Monthly lab quota exhausted")
        expires=min(now+timedelta(seconds=min(remaining,lab["session_minutes"]*60)),month_window(now)[1])
        if expires<=now:
            raise PolicyError("Lab quota window ended")
        c.execute(insert(self.session).values(id=sid,lab_id=lid,student_id=student,
            started_at=now,expires_at=expires))
        return self.public(next(r for r in self.rows(c,student) if r["id"]==sid),now)

    def stop(self,c,student,sid,now=None):
        # Always let the owner release their preview slot, including after a batch transfer.
        self.f._role(c,student,"student")
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        now=now or utcnow()
        row=next((r for r in self.rows(c,student) if r["id"]==sid),None)
        if not row:
            raise PolicyError("Session not available")
        if row["stopped_at"] is None and now<row["expires_at"]:
            c.execute(update(self.session).where(self.session.c.id==sid).values(
                stopped_at=max(now,row["started_at"])))
            row=next(r for r in self.rows(c,student) if r["id"]==sid)
        return self.public(row,now)

    def trainer_usage(self,c,trainer,lid,now=None):
        lab=self.owned(c,trainer,lid)
        now=now or utcnow()
        rows=c.execute(select(self.session,self.lab.c.kind,self.lab.c.title,self.lab.c.batch_id)
            .join(self.lab,self.lab.c.id==self.session.c.lab_id)
            .where(self.session.c.lab_id==lid).order_by(self.session.c.started_at.desc())).mappings().all()
        return [self.public(r,now) for r in rows if self.f.student_access(c,r["student_id"],lab["batch_id"])][:100]
