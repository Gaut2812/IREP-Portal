"""Synthetic recruitment preview. Explicit opt-in; no ranking or private contacts."""
from datetime import datetime, timezone
from uuid import uuid4
from sqlalchemy import (Table, Column, String, Text, DateTime, ForeignKey, UniqueConstraint,
                        CheckConstraint, select, insert, update)
from services.v2_foundation import PolicyError

def now_utc():
    return datetime.now(timezone.utc).replace(tzinfo=None)

class Recruitment:
    def __init__(self,f):
        self.f=f
        md=f.aff.metadata
        self.employer=Table("v2_employers",md,
            Column("user_id",String(64),ForeignKey("users.id"),primary_key=True),
            Column("company",String(160),nullable=False),
            Column("evidence_ref",String(160),nullable=False),
            Column("status",String(16),nullable=False),
            Column("review_reason",String(500),nullable=True),
            CheckConstraint("status IN ('pending','verified','rejected','suspended')",name="ck_v2_employer_status"))
        self.profile=Table("v2_recruitment_profiles",md,
            Column("student_id",String(64),ForeignKey("users.id"),primary_key=True),
            Column("candidate_id",String(64),unique=True,nullable=False),
            Column("college_id",String(64),ForeignKey("colleges.id"),nullable=False),
            Column("skills",Text,nullable=False),
            Column("shared_at",DateTime,nullable=True),
            Column("revoked_at",DateTime,nullable=True))
        self.request=Table("v2_recruitment_requests",md,
            Column("id",String(64),primary_key=True),
            Column("employer_id",String(64),ForeignKey("v2_employers.user_id"),nullable=False),
            Column("student_id",String(64),ForeignKey("users.id"),nullable=False),
            Column("college_id",String(64),ForeignKey("colleges.id"),nullable=False,index=True),
            Column("candidate_id",String(64),nullable=False),
            Column("job_title",String(160),nullable=False),
            Column("message",Text,nullable=False),
            Column("status",String(24),nullable=False),
            Column("created_at",DateTime,nullable=False),
            Column("forwarded_at",DateTime,nullable=True),
            Column("responded_at",DateTime,nullable=True),
            UniqueConstraint("employer_id","candidate_id",name="uq_v2_recruitment_request"),
            CheckConstraint("status IN ('requested','forwarded','accepted','declined','rejected','withdrawn')",name="ck_v2_recruitment_status"))

    @staticmethod
    def clean(s,n):
        s=s.strip()
        if not s or len(s)>n:
            raise PolicyError("Invalid text")
        return s

    def register(self,c,uid,company,evidence):
        self.f._role(c,uid,"v2_employer")
        c.execute(insert(self.employer).values(user_id=uid,company=self.clean(company,160),
            evidence_ref=self.clean(evidence,160),status="pending"))

    def employer_status(self,c,uid):
        self.f._role(c,uid,"v2_employer")
        row=self.f._row(c,self.employer,self.employer.c.user_id==uid)
        if not row:
            raise PolicyError("Employer unavailable")
        return dict(row)

    def review(self,c,admin,uid,status,reason):
        self.f._staff(c,admin)
        self.f._lock(c,self.employer,self.employer.c.user_id,uid)
        row=self.employer_status(c,uid)
        allowed={"pending":{"verified","rejected"},"verified":{"suspended"},"suspended":{"verified"}}
        if status not in allowed.get(row["status"],set()):
            raise PolicyError("Invalid review transition")
        c.execute(update(self.employer).where(self.employer.c.user_id==uid).values(status=status,
            review_reason=self.clean(reason,500)))
        if status=="suspended":
            c.execute(update(self.request).where(self.request.c.employer_id==uid,self.request.c.status.in_(["requested","forwarded","accepted"])).values(status="withdrawn"))

    def admin_list(self,c,admin):
        self.f._staff(c,admin)
        return [dict(r) for r in c.execute(select(self.employer).order_by(self.employer.c.user_id).limit(100)).mappings()]

    def profile_status(self,c,student):
        self.f._role(c,student,"student")
        row=self.f._row(c,self.profile,self.profile.c.student_id==student)
        if not row:
            return {"shared":False,"skills":""}
        try:
            aff=self.f._affiliation(c,student)
            shared=bool(row["shared_at"] and not row["revoked_at"] and row["college_id"]==aff["college_id"])
        except PolicyError:
            shared=False
        return {"shared":shared,"skills":row["skills"]}

    def share(self,c,student,skills,consent):
        self.f._role(c,student,"student")
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        aff=self.f._affiliation(c,student)
        if consent is not True:
            raise PolicyError("Explicit opt-in required")
        skills=self.clean(skills,1000)
        old=self.f._row(c,self.profile,self.profile.c.student_id==student)
        if old and old["shared_at"] and not old["revoked_at"] and old["college_id"]==aff["college_id"]:
            c.execute(update(self.profile).where(self.profile.c.student_id==student).values(skills=skills))
            return "shared"
        values=dict(candidate_id="v2cand_"+uuid4().hex,college_id=aff["college_id"],
            skills=skills,shared_at=now_utc(),revoked_at=None)
        if old:
            c.execute(update(self.profile).where(self.profile.c.student_id==student).values(**values))
        else:
            c.execute(insert(self.profile).values(student_id=student,**values))
        return "shared"

    def revoke(self,c,student):
        self.f._role(c,student,"student")
        self.f._lock(c,self.f.users,self.f.users.c.id,student)
        # Same affiliation lock as share and request; no profile also means no consent.
        if self.f._row(c,self.f.aff,self.f.aff.c.user_id==student):
            self.f._lock(c,self.f.aff,self.f.aff.c.user_id,student)
        c.execute(update(self.profile).where(self.profile.c.student_id==student,
            self.profile.c.revoked_at.is_(None)).values(revoked_at=now_utc()))
        c.execute(update(self.request).where(self.request.c.student_id==student,
            self.request.c.status.in_(["requested","forwarded","accepted"])).values(status="withdrawn"))
        return "revoked"

    def verified_employer(self,c,uid):
        row=self.employer_status(c,uid)
        if row["status"]!="verified":
            raise PolicyError("Verified employer required")
        return row

    def candidate(self,c,candidate_id):
        row=self.f._row(c,self.profile,self.profile.c.candidate_id==candidate_id)
        if not row or not row["shared_at"] or row["revoked_at"]:
            raise PolicyError("Candidate not available")
        self.f._role(c,row["student_id"],"student")
        aff=self.f._affiliation(c,row["student_id"])
        if aff["college_id"]!=row["college_id"]:
            raise PolicyError("Candidate not available")
        return row,aff

    def discover(self,c,uid,offset=0,limit=50):
        self.verified_employer(c,uid)
        f=self.f
        source=self.profile.join(f.aff,f.aff.c.user_id==self.profile.c.student_id).join(
            f.users,f.users.c.id==self.profile.c.student_id).join(f.colleges,f.colleges.c.id==self.profile.c.college_id)
        rows=c.execute(select(self.profile.c.candidate_id,self.profile.c.skills,f.aff.c.program,
            f.colleges.c.name.label("college_name")).select_from(source).where(
            self.profile.c.shared_at.is_not(None),self.profile.c.revoked_at.is_(None),
            f.aff.c.status=="verified",f.aff.c.college_id==self.profile.c.college_id,
            f.users.c.role=="student",f.users.c.is_active.is_(True),f.colleges.c.status=="active")
            .order_by(self.profile.c.candidate_id).offset(offset).limit(limit)).mappings().all()
        return [dict(r) for r in rows]

    def request_candidate(self,c,uid,rid,candidate_id,title,message):
        self.f._lock(c,self.employer,self.employer.c.user_id,uid)
        self.verified_employer(c,uid)
        row,aff=self.candidate(c,candidate_id)
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,row["student_id"])
        row,aff=self.candidate(c,candidate_id)
        c.execute(insert(self.request).values(id=rid,employer_id=uid,student_id=row["student_id"],
            college_id=aff["college_id"],candidate_id=candidate_id,job_title=self.clean(title,160),
            message=self.clean(message,1000),status="requested",created_at=now_utc()))
        return "requested"

    def employer_requests(self,c,uid):
        self.verified_employer(c,uid)
        return [dict(r) for r in c.execute(select(self.request.c.id,self.request.c.candidate_id,
            self.request.c.job_title,self.request.c.status,self.request.c.forwarded_at,self.request.c.responded_at).where(self.request.c.employer_id==uid)
            .order_by(self.request.c.created_at.desc()).limit(100)).mappings()]

    def college_requests(self,c,viewer):
        actor=self.f._role(c,viewer,"v2_college_viewer")
        college=self.f._row(c,self.f.colleges,self.f.colleges.c.id==actor["college_id"])
        if not college or college["status"]!="active":
            raise PolicyError("College unavailable")
        rows=c.execute(select(self.request,self.employer.c.company).join(self.employer,
            self.employer.c.user_id==self.request.c.employer_id).where(
            self.request.c.college_id==college["id"],self.request.c.status!="withdrawn",
            self.employer.c.status=="verified").order_by(self.request.c.created_at.desc()).limit(100)).mappings().all()
        items=[]
        for r in rows:
            try:
                self.verified_employer(c,r["employer_id"])
                profile,aff=self.candidate(c,r["candidate_id"])
            except PolicyError:
                continue
            if profile["student_id"]!=r["student_id"] or aff["college_id"]!=college["id"]:
                continue
            items.append({k:r[k] for k in ("id","student_id","company","job_title","message","status","forwarded_at","responded_at")})
        return items


    def _request_row(self,c,rid):
        row=self.f._row(c,self.request,self.request.c.id==rid)
        if not row:
            raise PolicyError("Request not available")
        return row

    def _lock_request(self,c,row):
        self.f._lock(c,self.employer,self.employer.c.user_id,row["employer_id"])
        self.f._lock(c,self.f.aff,self.f.aff.c.user_id,row["student_id"])
        self.f._lock(c,self.request,self.request.c.id,row["id"])
        return self._request_row(c,row["id"])

    def _valid_request(self,c,row):
        company=self.verified_employer(c,row["employer_id"])
        profile,aff=self.candidate(c,row["candidate_id"])
        if profile["student_id"]!=row["student_id"] or aff["college_id"]!=row["college_id"]:
            raise PolicyError("Request not available")
        return company

    def college_decision(self,c,viewer,rid,decision):
        actor=self.f._role(c,viewer,"v2_college_viewer")
        row=self._request_row(c,rid)
        if row["college_id"]!=actor["college_id"]:
            raise PolicyError("Request not available")
        row=self._lock_request(c,row)
        self._valid_request(c,row)
        if decision not in ("forwarded","rejected"):
            raise PolicyError("Invalid college decision")
        if row["status"]==decision:
            return decision
        if row["status"]!="requested":
            raise PolicyError("Request already processed")
        values={"status":decision}
        if decision=="forwarded":
            values["forwarded_at"]=now_utc()
        c.execute(update(self.request).where(self.request.c.id==rid).values(**values))
        return decision

    def student_requests(self,c,student):
        self.f._role(c,student,"student")
        rows=c.execute(select(self.request).where(self.request.c.student_id==student,
            self.request.c.forwarded_at.is_not(None))
            .order_by(self.request.c.created_at.desc()).limit(100)).mappings().all()
        items=[]
        for row in rows:
            if row["status"]=="withdrawn":
                items.append({"id":row["id"],"status":"withdrawn","job_title":"Withdrawn opportunity"})
                continue
            try:
                company=self._valid_request(c,row)
            except PolicyError:
                continue
            items.append({"id":row["id"],"company":company["company"],
                "job_title":row["job_title"],"message":row["message"],"status":row["status"],
                "forwarded_at":row["forwarded_at"],"responded_at":row["responded_at"]})
        return items

    def student_decision(self,c,student,rid,decision):
        self.f._role(c,student,"student")
        row=self._request_row(c,rid)
        if row["student_id"]!=student:
            raise PolicyError("Request not available")
        row=self._lock_request(c,row)
        self._valid_request(c,row)
        if decision not in ("accepted","declined"):
            raise PolicyError("Invalid student decision")
        if row["status"]==decision:
            return decision
        if row["status"]!="forwarded" or row["forwarded_at"] is None:
            raise PolicyError("Request not awaiting student response")
        c.execute(update(self.request).where(self.request.c.id==rid).values(
            status=decision,responded_at=now_utc()))
        return decision

    def employer_withdraw(self,c,uid,rid):
        self.verified_employer(c,uid)
        row=self._request_row(c,rid)
        if row["employer_id"]!=uid:
            raise PolicyError("Request not available")
        row=self._lock_request(c,row)
        self.verified_employer(c,uid)
        if row["status"]=="withdrawn":
            return "withdrawn"
        if row["status"] not in ("requested","forwarded","accepted"):
            raise PolicyError("Request already closed")
        c.execute(update(self.request).where(self.request.c.id==rid).values(status="withdrawn"))
        return "withdrawn"
