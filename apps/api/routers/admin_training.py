"""IREP staff owns native department, batch and trainer provisioning.
The original same-college training boundary is retained until a complete
cross-college membership migration is ready. No tenant impersonation.
"""
import re
import uuid
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ConfigDict
from sqlalchemy import select, func, update
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from core.database import get_db
from core.security import PLATFORM_TENANT
from models.schema import College, Branch, Batch, BatchTrainer, Trainer, User, Student
from routers.student_onboarding import staff_only
from services.audit import record_audit
from services.invitations import create_invitation
from services.notifications import notify_user

router=APIRouter(prefix="/admin/training",tags=["IREP training management"])
class Input(BaseModel):
    model_config=ConfigDict(extra="forbid")
class DepartmentIn(Input):
    name:str=Field(min_length=2,max_length=128)
    code:str=Field(min_length=2,max_length=16,pattern="^[A-Za-z0-9&]+$")
    track:str=Field(min_length=2,max_length=64)
class BatchIn(Input):
    branch_id:str
    short_name:str=Field(min_length=2,max_length=32)
    semester:int=Field(ge=2,le=7,strict=True)
    academic_year:str=Field(pattern=r"^\d{4}-\d{2}$")
class TrainerIn(Input):
    name:str=Field(min_length=2,max_length=128)
    email:str=Field(min_length=5,max_length=255)
    specialization:str=Field(min_length=2,max_length=128)
class AssignmentIn(Input):
    trainer_id:str
    role:str=Field(pattern="^(primary|substitute)$")

def fail(msg,status=409):raise HTTPException(status,msg)
def uid(p):return p+uuid.uuid4().hex
def clean(s):
    s=s.strip()
    if len(s)<2:fail("Enter at least two characters",422)
    return s
def college(db,cid,write=False):
    c=db.get(College,cid)
    if not c or cid==PLATFORM_TENANT or c.status=="suspended":fail("College unavailable",404)
    if write:
        db.execute(update(College).where(College.id==cid).values(id=College.id))
        db.expire(c)
        if c.status=="suspended":fail("College unavailable",404)
    return c
def commit(db):
    try:db.commit()
    except IntegrityError:
        db.rollback();fail("Conflicting record; refresh before retrying")

@router.get("/colleges")
def colleges(user=Depends(staff_only),db:Session=Depends(get_db)):
    return {"items":[{"id":c.id,"name":c.name} for c in db.scalars(select(College).where(
        College.id!=PLATFORM_TENANT,College.status!="suspended").order_by(College.name))]}

@router.get("/{cid}")
def detail(cid:str,user=Depends(staff_only),db:Session=Depends(get_db)):
    college(db,cid)
    departments=db.scalars(select(Branch).where(Branch.college_id==cid).order_by(Branch.name)).all()
    trainers=db.execute(select(Trainer,User).join(User,User.id==Trainer.user_id).where(
        Trainer.college_id==cid,User.college_id==cid,User.role=="trainer",User.is_active.is_(True)).order_by(User.name)).all()
    counts=dict(db.execute(select(Student.batch_id,func.count(Student.id)).where(Student.college_id==cid).group_by(Student.batch_id)).all())
    assignments={}
    for a in db.scalars(select(BatchTrainer).where(BatchTrainer.college_id==cid)):
        assignments.setdefault(a.batch_id,[]).append({"trainer_id":a.trainer_id,"role":a.role})
    return {"departments":[{"id":b.id,"name":b.name,"code":b.code,"track":b.track} for b in departments],
        "trainers":[{"id":t.id,"name":u.name,"email":u.email,"specialization":t.specialization} for t,u in trainers],
        "batches":[{"id":b.id,"name":b.name,"semester":b.semester,"track":b.track,"active":b.is_active,
            "students":counts.get(b.id,0),"trainers":assignments.get(b.id,[])}
            for b in db.scalars(select(Batch).where(Batch.college_id==cid).order_by(Batch.semester,Batch.name))]}

@router.post("/{cid}/departments",status_code=201)
def department(cid:str,req:DepartmentIn,user=Depends(staff_only),db:Session=Depends(get_db)):
    college(db,cid,True)
    code=req.code.upper()
    if db.scalar(select(Branch.id).where(Branch.college_id==cid,func.upper(Branch.code)==code)):fail("Department code already exists")
    b=Branch(id=uid("br_"),college_id=cid,name=clean(req.name),code=code,track=clean(req.track))
    db.add(b);db.flush()
    record_audit(db,user,"training.department_created","branch",b.id,{},college_id=cid)
    commit(db);return {"id":b.id}

@router.post("/{cid}/batches",status_code=201)
def batch(cid:str,req:BatchIn,user=Depends(staff_only),db:Session=Depends(get_db)):
    college(db,cid,True)
    br=db.get(Branch,req.branch_id)
    if not br or br.college_id!=cid:fail("Department not found",404)
    short=clean(req.short_name)
    if int(req.academic_year[-2:])!=(int(req.academic_year[:4])+1)%100:fail("Invalid academic year",422)
    if db.scalar(select(Batch.id).where(Batch.college_id==cid,Batch.branch_id==br.id,
        func.lower(Batch.short_name)==short.lower(),Batch.semester==req.semester,Batch.academic_year==req.academic_year)):fail("Batch already exists")
    b=Batch(id=uid("bat_"),college_id=cid,branch_id=br.id,short_name=short,name=f"{short} · Sem {req.semester}",
        semester=req.semester,academic_year=req.academic_year,track=br.track,is_active=True)
    db.add(b);db.flush()
    record_audit(db,user,"training.batch_created","batch",b.id,{},college_id=cid)
    commit(db);return {"id":b.id}

@router.post("/{cid}/trainers",status_code=201)
def trainer(cid:str,req:TrainerIn,user=Depends(staff_only),db:Session=Depends(get_db)):
    college(db,cid,True)
    email=req.email.strip().lower();name=clean(req.name)
    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+",email):fail("Invalid email",422)
    if db.scalar(select(User.id).where(func.lower(User.email)==email)):fail("An account with this email already exists")
    account=User(id=uid("usr_"),college_id=cid,email=email,name=name,role="trainer",hashed_password="",
        avatar_initials="".join(x[0] for x in name.split()[:2]).upper(),language_pref="en",is_active=True)
    db.add(account)
    try:
        db.flush()
        profile=Trainer(id=uid("trn_"),college_id=cid,user_id=account.id,specialization=clean(req.specialization))
        db.add(profile);db.flush()
        invitation=create_invitation(db,account,user)
        record_audit(db,user,"training.trainer_created","trainer",profile.id,{},college_id=cid)
        commit(db)
        return {"id":profile.id,**invitation}
    except IntegrityError:
        db.rollback();fail("Conflicting trainer account")

@router.post("/{cid}/batches/{bid}/trainers")
def assign(cid:str,bid:str,req:AssignmentIn,user=Depends(staff_only),db:Session=Depends(get_db)):
    college(db,cid,True)
    b=db.get(Batch,bid)
    t=db.get(Trainer,req.trainer_id)
    u=db.get(User,t.user_id) if t else None
    if not b or b.college_id!=cid or not b.is_active:fail("Active batch not found",404)
    if not t or t.college_id!=cid or not u or u.college_id!=cid or u.role!="trainer" or not u.is_active:fail("Active trainer not found",404)
    a=db.scalar(select(BatchTrainer).where(BatchTrainer.batch_id==bid,BatchTrainer.trainer_id==t.id,BatchTrainer.college_id==cid))
    if a and a.role==req.role:return {"status":"assigned"}
    if req.role=="primary" and db.scalar(select(BatchTrainer.id).where(BatchTrainer.batch_id==bid,
        BatchTrainer.college_id==cid,BatchTrainer.role=="primary",BatchTrainer.trainer_id!=t.id)):fail("A primary trainer already exists; review existing assignments before changing ownership")
    if a:a.role=req.role
    else:db.add(BatchTrainer(id=uid("bt_"),college_id=cid,batch_id=bid,trainer_id=t.id,role=req.role))
    record_audit(db,user,"training.trainer_assigned","batch",bid,{"trainer_id":t.id,"role":req.role},college_id=cid)
    notify_user(db,u.id,"Batch assignment updated",b.name,kind="info",link="/trainer/batches")
    commit(db);return {"status":"assigned"}
