"""Student-approved parent viewing for synthetic local preview only."""
from datetime import datetime,timezone,timedelta
import secrets
import hashlib
from sqlalchemy import Table,Column,String,DateTime,ForeignKey,select,insert,update,delete
from services.v2_foundation import PolicyError

def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)

def digest(code):
    return hashlib.sha256(code.encode()).hexdigest()

class Parents:
    def __init__(self,f,readiness):
        self.f=f
        self.readiness=readiness
        md=f.aff.metadata
        self.code=Table("v2_parent_link_codes",md,
            Column("parent_id",String(64),ForeignKey("users.id"),primary_key=True),
            Column("token_hash",String(64),nullable=False,unique=True),
            Column("expires_at",DateTime,nullable=False))
        self.link=Table("v2_parent_links",md,
            Column("parent_id",String(64),ForeignKey("users.id"),primary_key=True),
            Column("student_id",String(64),ForeignKey("users.id"),primary_key=True),
            Column("college_id",String(64),ForeignKey("colleges.id"),nullable=False),
            Column("granted_at",DateTime,nullable=False),
            Column("revoked_at",DateTime,nullable=True))

    def issue(self,c,parent,now=None):
        self.f._role(c,parent,"v2_parent_viewer")
        self.f._lock(c,self.f.users,self.f.users.c.id,parent)
        now=now or utcnow()
        token=secrets.token_urlsafe(24)
        c.execute(delete(self.code).where(self.code.c.parent_id==parent))
        c.execute(insert(self.code).values(parent_id=parent,token_hash=digest(token),expires_at=now+timedelta(minutes=10)))
        return {"code":token,"expires_in":600}

    def approve(self,c,student,code,consent,now=None):
        self.f._role(c,student,"student")
        if consent is not True or len(code)!=32:
            raise PolicyError("Explicit approval and valid linking code required")
        now=now or utcnow()
        row=self.f._row(c,self.code,(self.code.c.token_hash==digest(code))&(self.code.c.expires_at>now))
        if not row:
            raise PolicyError("Invalid or expired linking code")
        parent=row["parent_id"]
        self.f._lock(c,self.f.users,self.f.users.c.id,parent)
        self.f._role(c,parent,"v2_parent_viewer")
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        aff=self.f._affiliation(c,student)
        if c.execute(delete(self.code).where(self.code.c.parent_id==parent,
                self.code.c.token_hash==digest(code),self.code.c.expires_at>now)).rowcount!=1:
            raise PolicyError("Invalid or expired linking code")
        cond=(self.link.c.parent_id==parent)&(self.link.c.student_id==student)
        old=self.f._row(c,self.link,cond)
        values=dict(college_id=aff["college_id"],granted_at=now,revoked_at=None)
        if old:
            c.execute(update(self.link).where(cond).values(**values))
        else:
            c.execute(insert(self.link).values(parent_id=parent,student_id=student,**values))
        return "linked"

    def revoke(self,c,student,parent,now=None):
        self.f._role(c,student,"student")
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        cond=(self.link.c.parent_id==parent)&(self.link.c.student_id==student)
        if c.execute(update(self.link).where(cond,self.link.c.revoked_at.is_(None)).values(revoked_at=now or utcnow())).rowcount!=1:
            raise PolicyError("Active link not available")
        return "revoked"

    def valid(self,c,parent,student):
        self.f._role(c,parent,"v2_parent_viewer")
        self.f._role(c,student,"student")
        row=self.f._row(c,self.link,(self.link.c.parent_id==parent)&(self.link.c.student_id==student))
        aff=self.f._affiliation(c,student)
        if not row or row["revoked_at"] or row["college_id"]!=aff["college_id"]:
            raise PolicyError("Student not available")
        return aff

    def student_links(self,c,student):
        self.f._role(c,student,"student")
        return [dict(r) for r in c.execute(select(self.link.c.parent_id,self.f.users.c.name.label("parent_name"))
            .join(self.f.users,self.f.users.c.id==self.link.c.parent_id).where(
                self.link.c.student_id==student,self.link.c.revoked_at.is_(None))).mappings()]

    def children(self,c,parent):
        self.f._role(c,parent,"v2_parent_viewer")
        rows=c.execute(select(self.link.c.student_id,self.f.users.c.name).join(
            self.f.users,self.f.users.c.id==self.link.c.student_id).where(
                self.link.c.parent_id==parent,self.link.c.revoked_at.is_(None))).mappings().all()
        items=[]
        for r in rows:
            try:
                aff=self.valid(c,parent,r["student_id"])
            except PolicyError:
                continue
            items.append({"student_id":r["student_id"],"name":r["name"] or r["student_id"],"program":aff["program"]})
        return items

    def report(self,c,parent,student):
        aff=self.valid(c,parent,student)
        r=self.readiness.report(c,student)
        # Only summary evidence, not code, answers, contact details or recruitment.
        return {"student_id":student,"program":aff["program"],"allocated":r["batch_id"] is not None,
                "score":r["score"],"coverage_weight":r["coverage_weight"],
                "components":[{k:p[k] for k in ("key","score","weight","observed","assigned")} for p in r["components"]],
                "computed_at":r["computed_at"]}
