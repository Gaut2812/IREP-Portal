"""Native recruitment: real user IDs, existing college affiliation and voluntary adult consent."""
import datetime
import re
import uuid
from fastapi import HTTPException
from sqlalchemy import select, update, delete, func, case, and_
from sqlalchemy.orm import Session
from models.schema import College, User, Student, EmployerProfile, RecruitmentProfile, RecruitmentRequest, RecruitmentShortlist
from core.security import TokenPayload, PLATFORM_TENANT
from services.audit import record_audit
from services.notifications import notify_user, notify_users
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

def program_name(batch_id):
    from models.schema import TrainingProgram, ProgramBatch
    return (select(TrainingProgram.name).join(ProgramBatch)
            .where(ProgramBatch.batch_id == batch_id).scalar_subquery())


def student_summary(db, st):
    """Private student view. Never include this object in employer responses."""
    from models.schema import Batch, Certificate, Interview, StudentProject, TestAttempt
    from services.cohort_naming import group_label
    from services.dashboard_details import solved_count

    batch = db.get(Batch, st.batch_id) if st.batch_id else None
    snapshot = readiness.latest_snapshot(db, st)
    accuracy = db.scalar(select(func.avg(TestAttempt.accuracy_pct)).filter_by(
        student_id=st.id, status="submitted"))
    interview = db.scalar(select(Interview.overall_score).filter_by(
        student_id=st.id, status="submitted").order_by(Interview.submitted_at.desc()).limit(1))
    return {
        "name": db.get(User, st.user_id).name,
        "college": active_college(db, st.college_id).name,
        "program": db.scalar(select(program_name(st.batch_id))) if batch else None,
        "batch": group_label(batch) if batch else None,
        "readiness": snapshot.score if snapshot else None,
        "solved": solved_count(db, st),
        "test_accuracy": round(accuracy, 2) if accuracy is not None else None,
        "interview_score": interview,
        "projects": list(db.scalars(select(StudentProject.title).filter_by(
            student_id=st.id, college_id=st.college_id, trainer_verified=True).order_by(StudentProject.title))),
        "certificates": list(db.scalars(select(Certificate.title).filter_by(
            student_id=st.id, college_id=st.college_id, status="earned").order_by(Certificate.title))),
    }


def profile_out(db,e,p,st):
    c=active_college(db,st.college_id)
    saved=bool(db.scalar(select(RecruitmentShortlist.id).where(RecruitmentShortlist.employer_id==e.id,RecruitmentShortlist.candidate_id==p.candidate_id)))
    score=None
    # Never expose default scores or incomplete evidence. Share only the original recorded snapshot.
    if p.share_readiness:
        snap=readiness.latest_snapshot(db,st)
        config=readiness.get_config(db,st.college_id)
        if snap and snap.config_version == config.version and readiness.has_complete_inputs(db, st, config):
            score={"score":snap.score,"recorded_on":snap.snapshot_date.isoformat()}
    existing=db.scalar(select(RecruitmentRequest.id).where(
        RecruitmentRequest.employer_id==e.id,RecruitmentRequest.candidate_id==p.candidate_id))
    from services import credentials
    shared = {}
    if p.share_certificates and not p.revoked_at:
        shared["certificates"] = [credentials.summary(cert) for cert in credentials.earned(db, st)]
    return {**shared,"candidate_id":p.candidate_id,"college":c.name,"program":db.scalar(select(program_name(st.batch_id))) or st.track,"skills":p.skills,
            "readiness":score,"saved":saved,"request_id":existing}

def share(db,actor,skills,share_readiness,share_certificates=False):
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
    p.share_certificates=share_certificates
    p.skills=skills;p.share_readiness=share_readiness;p.shared_at=now()
    record_audit(db,actor,"recruitment.consent_granted","student",st.id,{"notice":"recruitment-v1","readiness":share_readiness,"certificates":share_certificates})
    db.commit()

def revoke(db,actor):
    st=student_identity(db,actor);lock(db,Student,st.id);st=student_identity(db,actor)
    p=current_profile(db,st)
    if p and not p.revoked_at:
        p.revoked_at=now()
        employer_ids=db.scalars(select(RecruitmentRequest.employer_id).where(
            RecruitmentRequest.student_id==st.id,RecruitmentRequest.status.in_(OPEN)).distinct()).all()
        for eid in employer_ids:
            notify_employer(db,db.get(EmployerProfile,eid),"Recruitment request no longer available","A candidate withdrew recruitment sharing. Check Request tracking.")
        if employer_ids:
            notify_college(db,st.college_id,"Recruitment sharing withdrawn","A student withdrew recruitment sharing; related open requests are closed.")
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

def notify_employer(db, employer, title, body, link="/employer/requests"):
    """In-app only; no candidate name, contact details or private data in notifications."""
    user=db.get(User,employer.user_id) if employer and employer.user_id else None
    if user and user.is_active and user.role=="employer" and user.college_id==PLATFORM_TENANT:
        notify_user(db,user.id,title,body,kind="recruitment",link=link)

def notify_college(db,college_id,title,body):
    recipients=db.scalars(select(User.id).where(User.college_id==college_id,
        User.role=="college_admin",User.is_active.is_(True))).all()
    notify_users(db,recipients,title,body,kind="recruitment",link="/college/recruitment")

def notify_student(db,student_id,title,body):
    student=db.get(Student,student_id)
    user=db.get(User,student.user_id) if student else None
    if user and user.is_active and user.role=="student" and user.college_id==student.college_id:
        notify_user(db,user.id,title,body,kind="recruitment",link="/student/recruitment")

def create_request(db,actor,cid,title,message):
    e,p,st=lock_candidate(db,actor,cid)
    if db.scalar(select(RecruitmentRequest.id).where(RecruitmentRequest.employer_id==e.id,RecruitmentRequest.candidate_id==cid)):
        fail("A request already exists for this candidate")
    r=RecruitmentRequest(id=uid("rq_"),college_id=st.college_id,employer_id=e.id,student_id=st.id,
        candidate_id=cid,job_title=clean(title,160),message=clean(message,1000),status="requested")
    db.add(r);db.flush()
    record_audit(db,actor,"recruitment.requested","recruitment_request",r.id,{},college_id=st.college_id)
    notify_employer(db,e,"Recruitment request submitted","Your request is awaiting college review.")
    notify_college(db,st.college_id,"New recruitment request","A verified employer has submitted an opportunity for review.")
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
    r=lock_request(db,r);employer=valid_request(db,r)
    if r.status==decision:return
    if r.status!=old:fail("Request is not awaiting this decision")
    r.status=decision
    if decision=="forwarded":r.forwarded_at=now()
    if role=="student":r.responded_at=now()
    record_audit(db,actor,"recruitment."+decision,"recruitment_request",r.id,{},college_id=r.college_id)
    updates={
        "forwarded":("College forwarded your request","Your request is awaiting a student response."),
        "rejected":("College rejected your request","Review the outcome in Request tracking."),
        "accepted":("Student expressed interest","The student is interested in your opportunity. This is not a hiring decision."),
        "declined":("Student declined your request","Review the outcome in Request tracking."),
    }
    notify_employer(db,employer,*updates[decision])
    if decision=="forwarded":
        notify_student(db,r.student_id,"New recruitment opportunity","Your college forwarded an opportunity. Review it in Recruitment profile.")
    elif role=="student":
        notify_college(db,r.college_id,"Student responded to recruitment request","A student has responded. Review Recruitment requests for the latest status.")
    db.commit()

def withdraw(db,actor,rid):
    e=verified_employer(db,actor);r=request_row(db,rid)
    if r.employer_id!=e.id:fail("Request unavailable",404)
    r=lock_request(db,r);verified_employer(db,actor)
    if r.status=="withdrawn":return
    if r.status not in OPEN:fail("Request is already closed")
    r.status="withdrawn"
    record_audit(db,actor,"recruitment.withdrawn","recruitment_request",r.id,{},college_id=r.college_id)
    notify_employer(db,e,"Recruitment request withdrawn","You withdrew a recruitment request.")
    notify_college(db,r.college_id,"Recruitment request withdrawn","An employer withdrew a recruitment request.")
    if r.forwarded_at:
        notify_student(db,r.student_id,"Recruitment opportunity withdrawn","An opportunity previously forwarded to you has been withdrawn.")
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
