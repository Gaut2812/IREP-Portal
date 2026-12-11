"""V2 classroom scheduling and manual attendance. Preview joins are not video presence."""
from datetime import datetime, timezone, timedelta
from sqlalchemy import (Table, Column, String, Text, DateTime, ForeignKey, CheckConstraint,
                        select, insert, update, or_)
from services.v2_foundation import PolicyError

def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)

class Classroom:
    def __init__(self,f):
        self.f=f
        md=f.aff.metadata
        self.session=Table("v2_live_sessions",md,
            Column("id",String(64),primary_key=True),
            Column("batch_id",String(64),ForeignKey("v2_batches.id"),nullable=False,index=True),
            Column("trainer_id",String(64),ForeignKey("users.id"),nullable=False),
            Column("title",String(160),nullable=False),
            Column("agenda",Text,nullable=False),
            Column("starts_at",DateTime,nullable=False),
            Column("ends_at",DateTime,nullable=False),
            Column("status",String(16),nullable=False),
            Column("started_at",DateTime,nullable=True),
            Column("ended_at",DateTime,nullable=True),
            CheckConstraint("status IN ('scheduled','live','ended','cancelled')",name="ck_v2_live_status"),
            CheckConstraint("ends_at > starts_at",name="ck_v2_live_window"))
        self.roster=Table("v2_live_roster",md,
            Column("session_id",String(64),ForeignKey("v2_live_sessions.id"),primary_key=True),
            Column("student_id",String(64),ForeignKey("users.id"),primary_key=True),
            Column("first_join_at",DateTime,nullable=True),
            Column("last_join_at",DateTime,nullable=True),
            Column("attendance",String(16),nullable=True),
            Column("reason",String(500),nullable=True),
            Column("marked_at",DateTime,nullable=True),
            CheckConstraint("attendance IN ('Present','Absent','Excused')",name="ck_v2_live_attendance"))

    def schedule(self,c,trainer,sid,bid,title,agenda,starts,minutes,now=None):
        now=now or utcnow()
        if starts.tzinfo is None or starts.utcoffset() is None:
            raise PolicyError("Start time requires timezone")
        starts=starts.astimezone(timezone.utc).replace(tzinfo=None)
        if starts < now or starts > now+timedelta(days=365) or type(minutes) is not int or not 5<=minutes<=180:
            raise PolicyError("Schedule a future session of 5 to 180 minutes")
        title,agenda=title.strip(),agenda.strip()
        if not title or len(title)>160 or not agenda or len(agenda)>3000:
            raise PolicyError("Invalid session details")
        # Serialize schedules for a trainer and a batch. Consistent lock order.
        self.f._lock(c,self.f.users,self.f.users.c.id,trainer)
        self.f._lock(c,self.f.batch,self.f.batch.c.id,bid)
        if not self.f.trainer_access(c,trainer,bid):
            raise PolicyError("Batch not assigned")
        ends=starts+timedelta(minutes=minutes)
        conflict=c.execute(select(self.session.c.id).where(
            self.session.c.status.in_(["scheduled","live"]),
            or_(self.session.c.trainer_id==trainer,self.session.c.batch_id==bid),
            self.session.c.starts_at<ends,self.session.c.ends_at>starts)).first()
        if conflict:
            raise PolicyError("Trainer or batch has an overlapping session")
        c.execute(insert(self.session).values(id=sid,batch_id=bid,trainer_id=trainer,
            title=title,agenda=agenda,starts_at=starts,ends_at=ends,status="scheduled"))

    def owned(self,c,trainer,sid,write=False):
        row=self.f._row(c,self.session,self.session.c.id==sid)
        if not row or row["trainer_id"]!=trainer or not self.f.trainer_access(c,trainer,row["batch_id"]):
            raise PolicyError("Session not available")
        if write:
            self.f._lock(c,self.session,self.session.c.id,sid)
            row=self.f._row(c,self.session,self.session.c.id==sid)
        return row

    def available(self,c,student,sid):
        row=self.f._row(c,self.session,self.session.c.id==sid)
        if not row or not self.f.student_access(c,student,row["batch_id"]):
            raise PolicyError("Session not available")
        return row

    @staticmethod
    def public(row,now):
        out=dict(row)
        if out["status"] in ("scheduled","live") and now>=out["ends_at"]:
            out["status"]="expired"
        for key in ("starts_at","ends_at","started_at","ended_at"):
            out[key]=out[key].isoformat()+"Z" if out[key] else None
        return out

    def listing(self,c,actor,trainer=False,now=None):
        now=now or utcnow()
        self.f._role(c,actor,"trainer" if trainer else "student")
        if trainer:
            rows=c.execute(select(self.session).where(self.session.c.trainer_id==actor)
                .order_by(self.session.c.starts_at.desc())).mappings().all()
            return [self.public(r,now) for r in rows if self.f.trainer_access(c,actor,r["batch_id"])]
        bid=c.scalar(select(self.f.enrollment.c.batch_id).where(self.f.enrollment.c.student_id==actor))
        if not bid or not self.f.student_access(c,actor,bid):
            return []
        out=[]
        for row in c.execute(select(self.session).where(self.session.c.batch_id==bid)
                              .order_by(self.session.c.starts_at.desc())).mappings().all():
            item=self.public(row,now)
            person=self.f._row(c,self.roster,(self.roster.c.session_id==row["id"]) &
                (self.roster.c.student_id==actor))
            item["attendance"]=person["attendance"] if person else None
            item["joined_preview"]=bool(person and person["first_join_at"])
            out.append(item)
        return out

    def start(self,c,trainer,sid,now=None):
        now=now or utcnow()
        row=self.owned(c,trainer,sid,True)
        if row["status"]=="live" and now<row["ends_at"]:
            return "unchanged"
        if row["status"]!="scheduled" or not row["starts_at"]-timedelta(minutes=10)<=now<row["ends_at"]:
            raise PolicyError("Session cannot be started outside its join window")
        # Snapshot the eligible roster at start. Late allocations do not alter this class.
        self.f._lock(c,self.f.batch,self.f.batch.c.id,row["batch_id"])
        students=c.scalars(select(self.f.enrollment.c.student_id).where(self.f.enrollment.c.batch_id==row["batch_id"])).all()
        for student in students:
            if self.f.student_access(c,student,row["batch_id"]):
                c.execute(insert(self.roster).values(session_id=sid,student_id=student))
        c.execute(update(self.session).where(self.session.c.id==sid).values(status="live",started_at=now))
        return "live"

    def join(self,c,student,sid,now=None):
        self.available(c,student,sid)
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        self.f._lock(c,self.session,self.session.c.id,sid)
        row=self.available(c,student,sid)
        now=now or utcnow()
        if row["status"]!="live" or now>=row["ends_at"]:
            raise PolicyError("Class is not live")
        cond=(self.roster.c.session_id==sid)&(self.roster.c.student_id==student)
        person=self.f._row(c,self.roster,cond)
        if not person:
            raise PolicyError("Not on the session roster")
        c.execute(update(self.roster).where(cond).values(first_join_at=person["first_join_at"] or now,last_join_at=now))
        return "preview_joined"

    def close(self,c,trainer,sid,cancel=False,now=None):
        now=now or utcnow()
        row=self.owned(c,trainer,sid,True)
        if cancel:
            if row["status"]!="scheduled":
                raise PolicyError("Only scheduled classes can be cancelled")
            status="cancelled"
        else:
            if row["status"]=="ended":
                return "unchanged"
            if row["status"]!="live":
                raise PolicyError("Only started classes can be ended")
            status="ended"
        c.execute(update(self.session).where(self.session.c.id==sid).values(status=status,ended_at=now))
        return status

    def attendance(self,c,trainer,sid,student,status,reason,now=None):
        row=self.owned(c,trainer,sid,True)
        now=now or utcnow()
        if row["status"]!="ended":
            raise PolicyError("End class before confirming attendance")
        reason=reason.strip()
        if status not in ("Present","Absent","Excused") or not reason or len(reason)>500:
            raise PolicyError("Attendance requires a status and reason")
        cond=(self.roster.c.session_id==sid)&(self.roster.c.student_id==student)
        if c.execute(update(self.roster).where(cond).values(attendance=status,reason=reason,marked_at=now)).rowcount!=1:
            raise PolicyError("Student not on session roster")

    def details(self,c,trainer,sid,now=None):
        row=self.owned(c,trainer,sid)
        out=self.public(row,now or utcnow())
        out["roster"]=[]
        for person in c.execute(select(self.roster).where(self.roster.c.session_id==sid)).mappings():
            p=dict(person)
            for key in ("first_join_at","last_join_at","marked_at"):
                p[key]=p[key].isoformat()+"Z" if p[key] else None
            out["roster"].append(p)
        return out
