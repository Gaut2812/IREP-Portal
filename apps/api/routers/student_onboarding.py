"""Student affiliation verification and training allocation through invitations."""
import datetime
import re
import uuid
from fastapi import APIRouter, Depends, Header, HTTPException, Request, Query
from pydantic import BaseModel, Field, ConfigDict
from sqlalchemy import and_, or_, select, func, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from core.database import get_db
from core.security import TokenPayload, PLATFORM_TENANT
from core.staff_scope import staff_only
from models.schema import StudentApplication, College, Branch, Batch, BatchTrainer, ProgramBatch, Trainer, TrainingProgram, User, Student, AuditLog
from services.audit import record_audit
from services.discussion_access import add_allocated_student
from services.invitations import create_invitation
from services.quotas import active_mou
from services.training_scope import reserve_program_seat

router=APIRouter(tags=["Student onboarding"])
class Input(BaseModel):
    model_config=ConfigDict(extra="forbid")

class ApplicationIn(Input):
    name:str=Field(min_length=2,max_length=255)
    email:str=Field(min_length=5,max_length=255)
    register_no:str=Field(min_length=2,max_length=64)
    college_id:str=Field(min_length=1,max_length=64)
    branch_id:str=Field(min_length=1,max_length=64)
    semester:int=Field(ge=2,le=7,strict=True)
    date_of_birth:datetime.date
    program_id:str|None=Field(default=None,min_length=1,max_length=64)

class ReviewIn(Input):
    decision:str=Field(pattern="^(verified|rejected)$")
    reason:str=Field(min_length=3,max_length=500)

class AllocateIn(Input):
    batch_id:str=Field(min_length=1,max_length=64)

def uid(prefix):
    return prefix+uuid.uuid4().hex

def active_college(db,cid):
    college=db.get(College,cid)
    if not college or college.id == PLATFORM_TENANT or not db.scalar(
        select(College.id).where(College.id == cid, registration_enabled())
    ):
        raise HTTPException(409, "An eligible college is required")
    return college

def registration_enabled():
    enabled = College.features["affiliation_directory"].as_boolean()
    return and_(College.status != "suspended", or_(
        enabled.is_(True), and_(College.status == "active", enabled.is_(None))
    ))

def department(db,cid,bid):
    branch=db.get(Branch,bid)
    if not branch or branch.college_id!=cid:
        raise HTTPException(409,"Department does not belong to the selected college")
    return branch

def conflict(db,email,reg):
    return bool(db.scalar(select(User.id).where(func.lower(User.email)==email).limit(1)) or
                db.scalar(select(Student.id).where(func.upper(Student.register_no)==reg).limit(1)))

def app_row(db,aid):
    row=db.get(StudentApplication,aid)
    if not row:
        raise HTTPException(404,"Application not found")
    return row

def transition(db,row,old,new,**values):
    if db.execute(update(StudentApplication).where(StudentApplication.id==row.id,
            StudentApplication.status==old).values(status=new,**values)).rowcount!=1:
        raise HTTPException(409,"Application state changed; refresh")
    db.expire(row)

@router.get("/registration/directory")
def directory(db:Session=Depends(get_db)):
    colleges=db.scalars(select(College).where(registration_enabled(), College.id != PLATFORM_TENANT).order_by(College.name)).all()
    branches=db.scalars(select(Branch).where(Branch.college_id.in_([c.id for c in colleges])).order_by(Branch.name)).all()
    return {"colleges":[{"id":c.id,"name":c.name} for c in colleges],
        "departments":[{"id":b.id,"college_id":b.college_id,"name":b.name} for b in branches],
        "programs":[{"id":p.id,"name":p.name,"track":p.track} for p in db.scalars(select(TrainingProgram).order_by(TrainingProgram.name))]}

@router.post("/registration/applications",status_code=202)
def apply(req:ApplicationIn,request:Request,db:Session=Depends(get_db)):
    ip=request.client.host if request.client else None
    since=datetime.datetime.utcnow()-datetime.timedelta(hours=1)
    if ip and db.scalar(select(func.count()).select_from(AuditLog).where(
        AuditLog.action=="onboarding.application_submitted",AuditLog.ip_address==ip,AuditLog.created_at>=since))>=10:
        raise HTTPException(429,"Too many applications. Try again later.")
    name,email,reg=req.name.strip(),req.email.strip().lower(),req.register_no.strip().upper()
    today=datetime.date.today()
    age=today.year-req.date_of_birth.year-((today.month,today.day)<(req.date_of_birth.month,req.date_of_birth.day))
    if len(name)<2 or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+",email) or not re.fullmatch(r"[A-Z0-9_-]{2,64}",reg) or not 18<=age<=100:
        raise HTTPException(422,"Check your details. Applicants under 18 must contact IREP for authorized onboarding.")
    active_college(db,req.college_id);department(db,req.college_id,req.branch_id)
    if req.program_id is not None and db.get(TrainingProgram,req.program_id) is None:
        raise HTTPException(422,"Choose an available IREP training program")
    # Same generic result for an existing application/account: no public account probing.
    if conflict(db,email,reg) or db.scalar(select(StudentApplication.id).where(
        (StudentApplication.email==email)|(StudentApplication.register_no==reg)).limit(1)):
        return {"status":"submitted","message":"If eligible, IREP will review your application and send an invitation."}
    row=StudentApplication(id=uid("app_"),college_id=req.college_id,branch_id=req.branch_id,
        name=name,email=email,register_no=reg,semester=req.semester,date_of_birth=req.date_of_birth,
        program_id=req.program_id,status="pending")
    try:
        db.add(row);db.flush()
        record_audit(db,None,"onboarding.application_submitted","student_application",row.id,
            college_id=row.college_id,ip_address=ip)
        db.commit()
    except IntegrityError:
        db.rollback()
        # Concurrent duplicate applications also receive the same response.
        if not db.scalar(select(StudentApplication.id).where(
            (StudentApplication.email==email)|(StudentApplication.register_no==reg)).limit(1)):
            raise
    return {"status":"submitted","message":"If eligible, IREP will review your application and send an invitation."}

@router.get("/admin/student-applications")
def applications(offset:int=Query(0,ge=0),limit:int=Query(50,ge=1,le=100),
                 user=Depends(staff_only),db:Session=Depends(get_db)):
    rows=db.execute(select(StudentApplication,College.name,Branch.name).join(
        College,College.id==StudentApplication.college_id).join(Branch,Branch.id==StudentApplication.branch_id)
        .order_by(StudentApplication.created_at.desc(),StudentApplication.id).offset(offset).limit(limit)).all()
    total=db.scalar(select(func.count()).select_from(StudentApplication))
    program_names=dict(db.execute(select(TrainingProgram.id,TrainingProgram.name)).all())
    return {"total":total,"items":[{"id":r.id,"name":r.name,"email":r.email,"register_no":r.register_no,
        "college":cn,"department":dn,"semester":r.semester,"status":r.status,
        "review_reason":r.review_reason,"student_id":r.student_id,"program_id":r.program_id,
        "program":program_names.get(r.program_id)} for r,cn,dn in rows]}

@router.post("/admin/student-applications/{aid}/review")
def review(aid:str,req:ReviewIn,user=Depends(staff_only),db:Session=Depends(get_db)):
    row=app_row(db,aid)
    reason=req.reason.strip()
    if len(reason)<3:
        raise HTTPException(422,"A verification reason is required")
    if row.status!="pending":
        raise HTTPException(409,"Only pending applications may be reviewed")
    if req.decision=="verified":
        active_college(db,row.college_id);department(db,row.college_id,row.branch_id)
        if conflict(db,row.email,row.register_no):
            raise HTTPException(409,"Existing account or register number requires review")
    transition(db,row,"pending",req.decision,reviewed_by=user.sub,review_reason=reason)
    record_audit(db,user,"onboarding."+req.decision,"student_application",aid,
        {"reason":reason},college_id=row.college_id)
    db.commit()
    return {"status":req.decision}

def eligible_batches(db,row):
    enrollment_count = (select(func.count(Student.id)).where(Student.batch_id == Batch.id)
                        .correlate(Batch).scalar_subquery())
    program_batch = and_(Batch.college_id == PLATFORM_TENANT, ProgramBatch.batch_id.is_not(None),
                         enrollment_count < ProgramBatch.capacity)
    query = select(Batch).join(ProgramBatch, ProgramBatch.batch_id == Batch.id).where(
        program_batch, Batch.semester==row.semester,Batch.is_active.is_(True))
    if row.program_id is not None:
        query = query.where(ProgramBatch.program_id == row.program_id)
    # Older applications lack a preference: staff must confirm the program before allocating.
    return query.where(
        select(BatchTrainer.id).join(Trainer,Trainer.id==BatchTrainer.trainer_id)
        .join(User,User.id==Trainer.user_id).where(BatchTrainer.batch_id==Batch.id,
            BatchTrainer.college_id==Batch.college_id,
            or_(Batch.college_id == PLATFORM_TENANT, Trainer.college_id == row.college_id),
            User.college_id==Trainer.college_id,User.role=="trainer",User.is_active.is_(True)).exists())

@router.get("/admin/student-applications/{aid}/batches")
def batches(aid:str,user=Depends(staff_only),db:Session=Depends(get_db)):
    row=app_row(db,aid)
    if row.status!="verified":
        raise HTTPException(409,"Verify application first")
    active_college(db,row.college_id)
    return {"items":[{"id":b.id,"name":b.name,"track":b.track,"program":p.name}
        for b,p in db.execute(eligible_batches(db,row).add_columns(TrainingProgram)
            .join(TrainingProgram,TrainingProgram.id==ProgramBatch.program_id).order_by(TrainingProgram.name,Batch.name))]}

@router.post("/admin/student-applications/{aid}/allocate")
def allocate(aid:str,req:AllocateIn,user=Depends(staff_only),db:Session=Depends(get_db)):
    row=app_row(db,aid)
    if row.status!="verified":
        raise HTTPException(409,"Only verified applications can be allocated")
    # Lock the college and recheck eligibility in this transaction.
    db.execute(update(College).where(College.id==row.college_id).values(status=College.status))
    active_college(db,row.college_id)
    branch=department(db,row.college_id,row.branch_id)
    batch=db.scalar(eligible_batches(db,row).where(Batch.id==req.batch_id))
    if not batch:
        raise HTTPException(409,"Choose an active matching batch with an active trainer")
    batch = reserve_program_seat(db, batch.id)
    program_batch = db.get(ProgramBatch, batch.id)
    if row.program_id is not None and row.program_id != program_batch.program_id:
        raise HTTPException(409,"The batch must belong to the chosen training program")
    if conflict(db,row.email,row.register_no):
        raise HTTPException(409,"Existing account or register number requires review")
    mou=active_mou(db,row.college_id)
    count=db.scalar(select(func.count()).select_from(Student).where(Student.college_id==row.college_id))
    if mou and count>=mou.students_cap:
        raise HTTPException(409,"College student allowance reached")
    # Claim the application before provisioning; duplicate requests cannot create accounts.
    transition(db,row,"verified","allocated")
    try:
        account=User(id=uid("usr_"),college_id=row.college_id,name=row.name,email=row.email,
            role="student",hashed_password="",avatar_initials="".join(x[0] for x in row.name.split()[:2]).upper(),
            language_pref="en",is_active=True)
        db.add(account);db.flush()
        student=Student(id=uid("std_"),college_id=row.college_id,user_id=account.id,
            register_no=row.register_no,branch=branch.name,branch_id=branch.id,semester=batch.semester,
            batch_name=batch.name,batch_id=batch.id,
            track=batch.track,
            academic_year=batch.academic_year,
            date_of_birth=row.date_of_birth,readiness_score=0,readiness_band="Not evaluated",
            readiness_delta=0,problems_solved=0,attendance_pct=0,streak_days=0)
        db.add(student);db.flush()
        add_allocated_student(db, student)
        row.student_id=student.id
        row.program_id=program_batch.program_id
        invite=create_invitation(db,account,user)
        record_audit(db,user,"onboarding.allocated","student_application",aid,
            {"student_id":student.id,"batch_id":batch.id},college_id=row.college_id)
        db.commit()
        return {"status":"allocated","student_id":student.id,**invite}
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409,"Concurrent account conflict; refresh and review") from exc
