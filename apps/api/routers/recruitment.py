"""Native recruitment routes. Existing master UI and identity system; no preview gate."""
import datetime
import re
from fastapi import APIRouter, Depends, HTTPException, Request, Query
from pydantic import BaseModel, Field, ConfigDict
from sqlalchemy import select, update, delete, func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from core.database import get_db
from core.security import require_role, oauth2_scheme, keycloak_mode, PLATFORM_TENANT
from models.schema import EmployerProfile, User, AuditLog, RecruitmentProfile, RecruitmentRequest, RecruitmentShortlist, Student, College
from routers.student_onboarding import staff_only
from services import recruitment as r
from services.audit import record_audit
from services.invitations import create_invitation

router=APIRouter(tags=["Recruitment"])
def strict_role(role):
    dep=require_role([role])
    def guard(user=Depends(dep),token=Depends(oauth2_scheme)):
        if not token:raise HTTPException(401,"Sign in required")
        return user
    return guard
EMPLOYER=strict_role("employer")
STUDENT=strict_role("student")
COLLEGE=strict_role("college_admin")
class Input(BaseModel):model_config=ConfigDict(extra="forbid")
class CompanyIn(Input):
    company:str=Field(min_length=2,max_length=160)
    representative:str=Field(min_length=2,max_length=160)
    email:str=Field(min_length=5,max_length=255)
    evidence_ref:str=Field(min_length=3,max_length=255)
class ReviewIn(Input):
    decision:str=Field(pattern="^(verified|rejected|suspended)$")
    reason:str=Field(min_length=3,max_length=500)
class ShareIn(Input):
    skills:str=Field(min_length=1,max_length=1000)
    consent:bool=Field(strict=True)
    share_readiness:bool=Field(strict=True)
    share_certificates:bool=Field(default=False,strict=True)
class RequestIn(Input):
    candidate_id:str=Field(min_length=1,max_length=64)
    job_title:str=Field(min_length=1,max_length=160)
    message:str=Field(min_length=1,max_length=1000)
class DecisionIn(Input):
    decision:str=Field(pattern="^(forwarded|rejected|accepted|declined)$")
class SaveIn(Input):
    saved:bool=Field(strict=True)
class RepresentativeIn(Input):
    representative:str=Field(min_length=2,max_length=160)

@router.post("/registration/employers",status_code=202)
def register(req:CompanyIn,request:Request,db:Session=Depends(get_db)):
    if keycloak_mode():r.fail("Employer SSO onboarding must be configured first",503)
    email=req.email.strip().lower()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+",email):r.fail("Invalid email",422)
    ip=request.client.host if request.client else None
    if ip and db.scalar(select(func.count()).select_from(AuditLog).where(AuditLog.action=="employer.application_submitted",
        AuditLog.ip_address==ip,AuditLog.created_at>=r.now()-datetime.timedelta(hours=1)))>=10:r.fail("Too many applications",429)
    response={"status":"submitted","message":"IREP will review the company and invite eligible representatives."}
    if db.scalar(select(User.id).where(func.lower(User.email)==email).limit(1)) or db.scalar(select(EmployerProfile.id).where(EmployerProfile.email==email)):
        return response
    p=EmployerProfile(id=r.uid("emp_"),college_id=PLATFORM_TENANT,email=email,
        company=r.clean(req.company,160),representative=r.clean(req.representative,160),
        evidence_ref=r.clean(req.evidence_ref,255),status="pending")
    try:
        db.add(p);db.flush();record_audit(db,None,"employer.application_submitted","employer",p.id,
            college_id=PLATFORM_TENANT,ip_address=ip);db.commit()
    except IntegrityError:
        db.rollback()
        if not db.scalar(select(EmployerProfile.id).where(EmployerProfile.email==email)):raise
    return response

@router.get("/admin/employers")
def admin_list(user=Depends(staff_only),db:Session=Depends(get_db),offset:int=Query(0,ge=0)):
    return {"items":[{"id":e.id,"company":e.company,"representative":e.representative,"email":e.email,
        "evidence_ref":e.evidence_ref,"status":e.status,"review_reason":e.review_reason}
        for e in db.scalars(select(EmployerProfile).order_by(EmployerProfile.created_at.desc()).offset(offset).limit(50))]}

@router.post("/admin/employers/{eid}/review")
def review(eid:str,req:ReviewIn,user=Depends(staff_only),db:Session=Depends(get_db)):
    r.lock(db,EmployerProfile,eid);e=db.get(EmployerProfile,eid)
    allowed={"pending":("verified","rejected"),"verified":("suspended",),"suspended":("verified",)}
    if req.decision not in allowed.get(e.status,()):r.fail("Invalid verification transition")
    reason=r.clean(req.reason,500);invite={}
    if req.decision=="verified":
        if keycloak_mode():r.fail("Employer SSO onboarding must be configured first",503)
        if not e.user_id:
            if db.scalar(select(User.id).where(func.lower(User.email)==e.email).limit(1)):r.fail("Existing account requires manual review")
            u=User(id=r.uid("usr_"),college_id=PLATFORM_TENANT,name=e.representative,email=e.email,
                role="employer",hashed_password="",is_active=True,avatar_initials="ER",language_pref="en")
            db.add(u);db.flush();e.user_id=u.id;invite=create_invitation(db,u,user)
        else:
            u=db.get(User,e.user_id)
            if not u or u.role!="employer" or u.college_id!=PLATFORM_TENANT:r.fail("Employer identity conflict")
            u.is_active=True
    if req.decision=="suspended":
        u=db.get(User,e.user_id)
        if u:u.is_active=False
        db.execute(update(RecruitmentRequest).where(RecruitmentRequest.employer_id==e.id,RecruitmentRequest.status.in_(r.OPEN)).values(status="withdrawn"))
    e.status=req.decision;e.review_reason=reason
    if req.decision=="verified":
        r.notify_employer(db,e,"Employer verification complete","Your company is verified. You can discover candidates and submit recruitment requests.",link="/employer/candidates")
    record_audit(db,user,"employer."+req.decision,"employer",eid,{"reason":reason},college_id=PLATFORM_TENANT)
    try:db.commit()
    except IntegrityError as exc:
        db.rollback();raise HTTPException(409,"Employer account conflict") from exc
    return {"status":e.status,**invite}

@router.get("/recruitment/employer/profile")
def company(user=Depends(EMPLOYER),db:Session=Depends(get_db)):
    e=r.verified_employer(db,user)
    return {"company":e.company,"representative":e.representative,"email":e.email,"status":e.status}

@router.put("/recruitment/employer/profile")
def update_company(req:RepresentativeIn,user=Depends(EMPLOYER),db:Session=Depends(get_db)):
    e=r.verified_employer(db,user);r.lock(db,EmployerProfile,e.id);e=r.verified_employer(db,user)
    name=r.clean(req.representative,160)
    if len(name)<2:r.fail("Enter the representative name",422)
    account=db.get(User,user.sub)
    e.representative=name;account.name=name
    record_audit(db,user,"employer.representative_updated","employer",e.id,{},college_id=PLATFORM_TENANT)
    db.commit()
    return {"company":e.company,"representative":e.representative,"email":e.email,"status":e.status}

@router.get("/recruitment/employer/dashboard")
def dashboard(user=Depends(EMPLOYER),db:Session=Depends(get_db)):
    return r.employer_summary(db,user)

@router.get("/recruitment/employer/candidates")
def candidates(user=Depends(EMPLOYER),db:Session=Depends(get_db),offset:int=Query(0,ge=0),saved:bool=False,
               q:str=Query("",max_length=100),college:str=Query("",max_length=160),program:str=Query("",max_length=100)):
    e=r.verified_employer(db,user)
    query=r.eligible_candidates()
    if saved:query=query.where(select(RecruitmentShortlist.id).where(
        RecruitmentShortlist.employer_id==e.id,RecruitmentShortlist.candidate_id==RecruitmentProfile.candidate_id).exists())
    if q.strip():
        term=q.strip().lower()
        query=query.where(or_(func.lower(RecruitmentProfile.skills).contains(term,autoescape=True),
            func.lower(College.name).contains(term,autoescape=True),func.lower(func.coalesce(r.program_name(Student.batch_id), Student.track)).contains(term,autoescape=True)))
    if college.strip():query=query.where(func.lower(College.name).contains(college.strip().lower(),autoescape=True))
    if program.strip():query=query.where(func.lower(func.coalesce(r.program_name(Student.batch_id), Student.track)).contains(program.strip().lower(),autoescape=True))
    ids=db.scalars(query.order_by(RecruitmentProfile.candidate_id).offset(offset).limit(51)).all()
    items=[]
    for cid in ids[:50]:
        try:p,st=r.candidate(db,cid);items.append(r.profile_out(db,e,p,st))
        except HTTPException:continue
    return {"items":items,"has_more":len(ids)>50}

@router.get("/recruitment/employer/candidates/{cid}")
def candidate(cid:str,user=Depends(EMPLOYER),db:Session=Depends(get_db)):
    e=r.verified_employer(db,user);p,st=r.candidate(db,cid)
    return r.profile_out(db,e,p,st)

@router.post("/recruitment/employer/candidates/{cid}/save")
def save(cid:str,req:SaveIn,user=Depends(EMPLOYER),db:Session=Depends(get_db)):
    e,p,st=r.lock_candidate(db,user,cid)
    row=db.scalar(select(RecruitmentShortlist).where(RecruitmentShortlist.employer_id==e.id,RecruitmentShortlist.candidate_id==cid))
    if req.saved and not row:db.add(RecruitmentShortlist(id=r.uid("saved_"),college_id=PLATFORM_TENANT,employer_id=e.id,candidate_id=cid))
    elif not req.saved and row:db.delete(row)
    record_audit(db,user,"recruitment.shortlist","employer",e.id,{"saved":req.saved})
    db.commit();return {"saved":req.saved}

@router.get("/recruitment/employer/requests")
def employer_requests(user=Depends(EMPLOYER),db:Session=Depends(get_db),offset:int=Query(0,ge=0),
                      status:str|None=Query(None,pattern="^(requested|forwarded|accepted|declined|rejected|withdrawn)$")):
    return r.employer_request_page(db,user,offset,status)
@router.post("/recruitment/employer/requests",status_code=201)
def create(req:RequestIn,user=Depends(EMPLOYER),db:Session=Depends(get_db)):
    try:return {"id":r.create_request(db,user,req.candidate_id,req.job_title,req.message)}
    except IntegrityError as exc:
        db.rollback();raise HTTPException(409,"A request already exists") from exc
@router.post("/recruitment/employer/requests/{rid}/withdraw")
def withdraw(rid:str,user=Depends(EMPLOYER),db:Session=Depends(get_db)):
    r.withdraw(db,user,rid);return {"status":"withdrawn"}

@router.get("/recruitment/student/profile")
def profile(user=Depends(STUDENT),db:Session=Depends(get_db)):
    st=r.student_identity(db,user);p=r.current_profile(db,st)
    return {"summary":r.student_summary(db,st),"shared":bool(p and not p.revoked_at and p.college_id==st.college_id),
        "skills":p.skills if p else "","share_readiness":bool(p and p.share_readiness),
        "share_certificates":bool(p and not p.revoked_at and p.college_id==st.college_id and p.share_certificates)}
@router.post("/recruitment/student/share")
def share(req:ShareIn,user=Depends(STUDENT),db:Session=Depends(get_db)):
    if not req.consent:r.fail("Explicit consent required",422)
    r.share(db,user,req.skills,req.share_readiness,req.share_certificates);return {"status":"shared"}
@router.post("/recruitment/student/revoke")
def revoke(user=Depends(STUDENT),db:Session=Depends(get_db)):
    r.revoke(db,user);return {"status":"revoked"}
@router.get("/recruitment/student/requests")
def student_requests(user=Depends(STUDENT),db:Session=Depends(get_db)):
    return {"items":r.rows_for(db,user,"student")}
@router.post("/recruitment/student/requests/{rid}/decision")
def student_decision(rid:str,req:DecisionIn,user=Depends(STUDENT),db:Session=Depends(get_db)):
    r.decide(db,user,rid,req.decision,"student");return {"status":req.decision}

@router.get("/recruitment/college/requests")
def college_requests(user=Depends(COLLEGE),db:Session=Depends(get_db)):
    return {"items":r.rows_for(db,user,"college")}
@router.post("/recruitment/college/requests/{rid}/decision")
def college_decision(rid:str,req:DecisionIn,user=Depends(COLLEGE),db:Session=Depends(get_db)):
    r.decide(db,user,rid,req.decision,"college");return {"status":req.decision}
