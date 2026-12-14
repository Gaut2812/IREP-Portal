"""Native recruitment: real user IDs, existing college affiliation and voluntary adult consent."""
import datetime
import re
import uuid
from fastapi import HTTPException
from sqlalchemy import select, update, delete, func, case, and_
from sqlalchemy.orm import Session
from models.schema import College, User, Student, EmployerProfile, RecruitmentProfile, RecruitmentRequest, RecruitmentShortlist, SessionAttendance
from core.security import TokenPayload, PLATFORM_TENANT
from services.audit import record_audit
from services import readiness, consent

OPEN=("requested","forwarded","accepted")
def now():return datetime.datetime.utcnow()
def uid(p):return p+uuid.uuid4().hex
def fail(message="Record not available",status=409):raise HTTPException(status,message)
def clean(s,n):
    s=s.strip()
    if not s or len(s)>n:fail("Invalid text",422)
    return s

def lock(db,model,id):
    # Write lock with unchanged key; works with both SQLite and PostgreSQL.
    if db.execute(update(model).where(model.id==id).values(id=model.id)).rowcount!=1:fail()
    db.expire_all()

def active_college(db,cid):
    c=db.get(College,cid)
    if not c or c.status!="active" or cid==PLATFORM_TENANT:fail()
    return c

def student_identity(db,actor):
    user=db.get(User,actor.sub)
    st=db.scalars(select(Student).where(Student.user_id==actor.sub,Student.college_id==actor.college_id)).all()
    if not user or not user.is_active or user.role!="student" or user.college_id!=actor.college_id or len(st)!=1:fail("Student account unavailable",403)
    active_college(db,st[0].college_id)
    return st[0]

def college_identity(db,actor):
    u=db.get(User,actor.sub)
    if not u or not u.is_active or u.role!="college_admin" or u.college_id!=actor.college_id:fail("College account unavailable",403)
    return active_college(db,u.college_id)

def verified_employer(db,actor):
    u=db.get(User,actor.sub)
    e=db.scalar(select(EmployerProfile).where(EmployerProfile.user_id==actor.sub))
    if not u or not u.is_active or u.role!="employer" or u.college_id!=PLATFORM_TENANT or actor.college_id!=PLATFORM_TENANT or not e or e.status!="verified":
        fail("Verified employer required",403)
    return e

def eligible_candidates():
    """Single source of truth for discovery, shortlist and dashboard counts."""
    today=datetime.date.today()
    try:
        cutoff=today.replace(year=today.year-18)
    except ValueError:
        cutoff=today.replace(year=today.year-18,day=28)
    return select(RecruitmentProfile.candidate_id).join(
        Student,Student.id==RecruitmentProfile.student_id).join(
        User,User.id==Student.user_id).join(College,College.id==Student.college_id).where(
        RecruitmentProfile.revoked_at.is_(None),RecruitmentProfile.college_id==Student.college_id,
        User.is_active.is_(True),User.role=="student",User.college_id==Student.college_id,
        College.status=="active",College.id!=PLATFORM_TENANT,Student.date_of_birth<=cutoff)

def employer_request_query(employer_id):
    eligible=eligible_candidates().add_columns(Student.id.label("student_id"),
        Student.college_id.label("college_id")).subquery()
    status=case((eligible.c.candidate_id.is_(None),"withdrawn"),else_=RecruitmentRequest.status)
    return select(RecruitmentRequest,status.label("effective_status")).outerjoin(eligible,and_(
        eligible.c.candidate_id==RecruitmentRequest.candidate_id,
        eligible.c.student_id==RecruitmentRequest.student_id,
        eligible.c.college_id==RecruitmentRequest.college_id)).where(
        RecruitmentRequest.employer_id==employer_id)

def employer_summary(db,actor):
    e=verified_employer(db,actor)
    eligible=eligible_candidates().subquery()
    available=db.scalar(select(func.count()).select_from(eligible))
    saved=db.scalar(select(func.count()).select_from(RecruitmentShortlist).join(
        eligible,eligible.c.candidate_id==RecruitmentShortlist.candidate_id).where(
        RecruitmentShortlist.employer_id==e.id))
    q=employer_request_query(e.id).subquery()
    counts=dict(db.execute(select(q.c.effective_status,func.count()).group_by(q.c.effective_status)).all())
    return {"available_candidates":available,"shortlisted":saved,
        "total_requests":sum(counts.values()),"awaiting_college":counts.get("requested",0),
        "awaiting_student":counts.get("forwarded",0),"interested":counts.get("accepted",0)}

def employer_request_page(db,actor,offset=0,status=None,limit=25):
    e=verified_employer(db,actor)
    q=employer_request_query(e.id)
    if status:
        q=q.where(q.selected_columns.effective_status==status)
    rows=db.execute(q.order_by(RecruitmentRequest.created_at.desc(),RecruitmentRequest.id).offset(offset).limit(limit+1)).all()
    items=[]
    for row,state in rows[:limit]:
        unavailable=state=="withdrawn"
        items.append({"id":row.id,"status":state,"job_title":"Withdrawn or unavailable opportunity" if unavailable else row.job_title,
            "candidate_id":row.candidate_id,"message":None if unavailable else row.message,
            "created_at":row.created_at.isoformat(),"forwarded_at":row.forwarded_at.isoformat() if row.forwarded_at else None,
            "responded_at":row.responded_at.isoformat() if row.responded_at else None})
    return {"items":items,"has_more":len(rows)>limit}

def current_profile(db,student):
    return db.scalar(select(RecruitmentProfile).where(RecruitmentProfile.student_id==student.id))

def candidate(db,cid):
    p=db.scalar(select(RecruitmentProfile).where(RecruitmentProfile.candidate_id==cid))
    if not p or p.revoked_at:fail("Candidate no longer available",404)
    st=db.get(Student,p.student_id)
    u=db.get(User,st.user_id) if st else None
    if not st or not u or not u.is_active or u.role!="student" or u.college_id!=st.college_id or st.college_id!=p.college_id or consent.is_minor(st):fail("Candidate no longer available",404)
    active_college(db,st.college_id)
    return p,st

def profile_out(db,e,p,st):
    c=active_college(db,st.college_id)
    saved=bool(db.scalar(select(RecruitmentShortlist.id).where(RecruitmentShortlist.employer_id==e.id,RecruitmentShortlist.candidate_id==p.candidate_id)))
    score=None
    # Never expose default scores or incomplete evidence. Share only the original recorded snapshot.
    if p.share_readiness:
        snap=readiness.latest_snapshot(db,st)
        config=readiness.get_config(db,st.college_id)
        weights=config.weights or readiness.DEFAULT_WEIGHTS
        skills=readiness.student_skills(db,st)
        has_attendance=db.scalar(select(func.count()).select_from(SessionAttendance).where(
            SessionAttendance.student_id==st.id,SessionAttendance.college_id==st.college_id,
            SessionAttendance.status.in_(["Present","Absent","Partial"])))
        if snap and snap.config_version==config.version and all(k in skills for k in weights if k!="attendance") and ("attendance" not in weights or has_attendance):
            score={"score":snap.score,"recorded_on":snap.snapshot_date.isoformat()}
    existing=db.scalar(select(RecruitmentRequest.id).where(
        RecruitmentRequest.employer_id==e.id,RecruitmentRequest.candidate_id==p.candidate_id))
    return {"candidate_id":p.candidate_id,"college":c.name,"program":st.track,"skills":p.skills,
            "readiness":score,"saved":saved,"request_id":existing}

def share(db,actor,skills,share_readiness):
    st=student_identity(db,actor)
    lock(db,Student,st.id);st=student_identity(db,actor)
    if consent.is_minor(st):fail("Recruitment sharing requires a verified adult student",403)
    skills=clean(skills,1000)
    if "@" in skills or re.search(r"\d{7,}",re.sub(r"[- ()+]","",skills)):
        fail("Do not include email addresses or phone numbers in skills",422)
    p=current_profile(db,st)
    if p and (p.revoked_at or p.college_id!=st.college_id):
        old=p.candidate_id
        db.execute(update(RecruitmentRequest).where(RecruitmentRequest.candidate_id==old,
            RecruitmentRequest.status.in_(OPEN)).values(status="withdrawn"))
        db.execute(delete(RecruitmentShortlist).where(RecruitmentShortlist.candidate_id==old))
        p.candidate_id=uid("cand_");p.revoked_at=None;p.college_id=st.college_id
    if not p:
        p=RecruitmentProfile(id=uid("rp_"),college_id=st.college_id,student_id=st.id,candidate_id=uid("cand_"),shared_at=now(),skills=skills)
        db.add(p)
    p.skills=skills;p.share_readiness=share_readiness;p.shared_at=now()
    record_audit(db,actor,"recruitment.consent_granted","student",st.id,{"notice":"recruitment-v1","readiness":share_readiness})
    db.commit()

def revoke(db,actor):
    st=student_identity(db,actor);lock(db,Student,st.id);st=student_identity(db,actor)
    p=current_profile(db,st)
    if p and not p.revoked_at:
        p.revoked_at=now()
        db.execute(update(RecruitmentRequest).where(RecruitmentRequest.student_id==st.id,
            RecruitmentRequest.status.in_(OPEN)).values(status="withdrawn"))
        db.execute(delete(RecruitmentShortlist).where(RecruitmentShortlist.candidate_id==p.candidate_id))
        record_audit(db,actor,"recruitment.consent_withdrawn","student",st.id,{"notice":"recruitment-v1"})
        db.commit()

def lock_candidate(db,actor,cid):
    e=verified_employer(db,actor);lock(db,EmployerProfile,e.id);e=verified_employer(db,actor)
    p,st=candidate(db,cid);lock(db,Student,st.id)
    p,st=candidate(db,cid)
    return e,p,st

def create_request(db,actor,cid,title,message):
    e,p,st=lock_candidate(db,actor,cid)
    if db.scalar(select(RecruitmentRequest.id).where(RecruitmentRequest.employer_id==e.id,RecruitmentRequest.candidate_id==cid)):
        fail("A request already exists for this candidate")
    r=RecruitmentRequest(id=uid("rq_"),college_id=st.college_id,employer_id=e.id,student_id=st.id,
        candidate_id=cid,job_title=clean(title,160),message=clean(message,1000),status="requested")
    db.add(r);db.flush()
    record_audit(db,actor,"recruitment.requested","recruitment_request",r.id,{},college_id=st.college_id)
    db.commit();return r.id

def request_row(db,rid):
    r=db.get(RecruitmentRequest,rid)
    if not r:fail("Request unavailable",404)
    return r

def valid_request(db,r):
    e=db.get(EmployerProfile,r.employer_id)
    u=db.get(User,e.user_id) if e and e.user_id else None
    if not e or e.status!="verified" or not u or not u.is_active or u.role!="employer":fail("Request unavailable",404)
    p,st=candidate(db,r.candidate_id)
    if st.id!=r.student_id or st.college_id!=r.college_id:fail("Request unavailable",404)
    return e

def lock_request(db,r):
    rid=r.id;lock(db,EmployerProfile,r.employer_id);lock(db,Student,r.student_id);lock(db,RecruitmentRequest,rid)
    return request_row(db,rid)

def decide(db,actor,rid,decision,role):
    r=request_row(db,rid)
    if role=="college":
        if college_identity(db,actor).id!=r.college_id:fail("Request unavailable",404)
        allowed=("forwarded","rejected");old="requested"
    else:
        if student_identity(db,actor).id!=r.student_id:fail("Request unavailable",404)
        allowed=("accepted","declined");old="forwarded"
    if decision not in allowed:fail("Invalid decision",422)
    r=lock_request(db,r);valid_request(db,r)
    if r.status==decision:return
    if r.status!=old:fail("Request is not awaiting this decision")
    r.status=decision
    if decision=="forwarded":r.forwarded_at=now()
    if role=="student":r.responded_at=now()
    record_audit(db,actor,"recruitment."+decision,"recruitment_request",r.id,{},college_id=r.college_id)
    db.commit()

def withdraw(db,actor,rid):
    e=verified_employer(db,actor);r=request_row(db,rid)
    if r.employer_id!=e.id:fail("Request unavailable",404)
    r=lock_request(db,r);verified_employer(db,actor)
    if r.status=="withdrawn":return
    if r.status not in OPEN:fail("Request is already closed")
    r.status="withdrawn"
    record_audit(db,actor,"recruitment.withdrawn","recruitment_request",r.id,{},college_id=r.college_id)
    db.commit()

def rows_for(db,actor,role):
    q=select(RecruitmentRequest)
    if role=="employer":q=q.where(RecruitmentRequest.employer_id==verified_employer(db,actor).id)
    elif role=="college":q=q.where(RecruitmentRequest.college_id==college_identity(db,actor).id)
    else:q=q.where(RecruitmentRequest.student_id==student_identity(db,actor).id,RecruitmentRequest.forwarded_at.is_not(None))
    items=[]
    for r in db.scalars(q.order_by(RecruitmentRequest.created_at.desc(),RecruitmentRequest.id).limit(100)):
        item={"id":r.id,"status":r.status,"job_title":r.job_title,"candidate_id":r.candidate_id}
        try:e=valid_request(db,r)
        except HTTPException:
            if role!="college":items.append({"id":r.id,"status":"withdrawn","job_title":"Unavailable opportunity","candidate_id":r.candidate_id})
            continue
        if r.status=="withdrawn":
            if role!="college":items.append({"id":r.id,"status":"withdrawn","job_title":"Withdrawn opportunity","candidate_id":r.candidate_id})
            continue
        if role=="college":
            st=db.get(Student,r.student_id);u=db.get(User,st.user_id)
            item["student_name"]=u.name
        if role!="employer":item.update(company=e.company,message=r.message)
        items.append(item)
    return items
