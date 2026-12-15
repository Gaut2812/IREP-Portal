"""Trainer-authored lessons use the original Course and LessonProgress tables."""
import datetime
import uuid
from fastapi import APIRouter,Depends,HTTPException
from pydantic import BaseModel,Field,ConfigDict
from sqlalchemy import select,func,update
from sqlalchemy.orm import Session
from core.database import get_db
from core.security import require_role,oauth2_scheme
from models.schema import Batch, Trainer, User, Course, Lesson, LessonProgress, Student
from services.audit import record_audit
from services.notifications import notify_user
from services.readiness import SKILL_LABELS
from services.training_scope import assigned_batches, batch_students
router=APIRouter(prefix="/trainer/courses",tags=["Trainer courses"])
TRAINER=require_role(["trainer"])

def actor(user=Depends(TRAINER),token=Depends(oauth2_scheme)):
    if not token:raise HTTPException(401,"Sign in required")
    return user

class Input(BaseModel):model_config=ConfigDict(extra="forbid")
class CourseIn(Input):
    batch_id:str=Field(min_length=1,max_length=64)
    title:str=Field(min_length=2,max_length=255)
    description:str=Field(min_length=1,max_length=5000)
    skill_key:str=Field(min_length=1,max_length=32)
class LessonIn(Input):
    title:str=Field(min_length=2,max_length=255)
    body:str=Field(min_length=1,max_length=20000)
    duration_min:int=Field(ge=1,le=180,strict=True)

def fail(message,status=409):raise HTTPException(status,message)
def text(s):
    s=s.strip()
    if not s:fail("Text required",422)
    return s
def uid(p):return p+uuid.uuid4().hex

def trainer(db,user):
    u=db.get(User,user.sub)
    rows=db.scalars(select(Trainer).where(Trainer.user_id==user.sub,Trainer.college_id==user.college_id)).all()
    if not u or not u.is_active or u.role!="trainer" or u.college_id!=user.college_id or len(rows)!=1:
        fail("Trainer profile unavailable",403)
    return rows[0]
def owned(db,user,cid,write=False):
    t=trainer(db,user)
    c=db.get(Course,cid)
    batch = db.scalar(assigned_batches(t).where(Batch.id == c.batch_id)) if c else None
    if not batch or c.college_id != batch.college_id or c.author_trainer_id != t.id:
        fail("Course unavailable",404)
    if write:
        db.execute(update(Course).where(Course.id==cid).values(id=Course.id))
        db.expire(c)
        if c.status!="draft":fail("Published course is locked; progress is retained")
    return c

def out(db,c):
    count=db.scalar(select(func.count()).select_from(Lesson).where(Lesson.course_id==c.id))
    return {"id":c.id,"title":c.title_en,"description":c.description_en,"batch_id":c.batch_id,
        "skill_key":c.skill_key,"status":c.status,"lessons":count}

@router.get("")
def listing(user=Depends(actor),db:Session=Depends(get_db)):
    t=trainer(db,user);batches=db.scalars(assigned_batches(t).order_by(Batch.name)).all()
    ids=[b.id for b in batches]
    rows=db.scalars(select(Course).join(Batch, Batch.id == Course.batch_id).where(
        Course.college_id == Batch.college_id,Course.author_trainer_id==t.id,
        Course.batch_id.in_(ids)).order_by(Course.created_at.desc())).all()
    return {"batches":[{"id":b.id,"name":b.name,"track":b.track} for b in batches],
        "courses":[out(db,c) for c in rows],"skills":[{"key":k,"label":v["en"]} for k,v in SKILL_LABELS.items()]}

@router.post("",status_code=201)
def create(req:CourseIn,user=Depends(actor),db:Session=Depends(get_db)):
    t=trainer(db,user);b=db.scalar(assigned_batches(t).where(Batch.id==req.batch_id))
    if not b:fail("Choose an assigned active batch",403)
    if req.skill_key not in SKILL_LABELS:fail("Choose a supported skill",422)
    c=Course(id=uid("course_"),college_id=b.college_id,author_trainer_id=t.id,batch_id=b.id,
        title_en=text(req.title),description_en=text(req.description),track=b.track,semester=b.semester,
        skill_key=req.skill_key,status="draft")
    db.add(c);db.flush()
    record_audit(db,user,"trainer.course_created","course",c.id,{"batch_id":b.id})
    db.commit();return out(db,c)

@router.get("/{cid}")
def detail(cid:str,user=Depends(actor),db:Session=Depends(get_db)):
    c=owned(db,user,cid)
    lessons = db.scalars(select(Lesson).where(Lesson.course_id == cid, Lesson.college_id == c.college_id)
                         .order_by(Lesson.position, Lesson.id)).all()
    progress = []
    if c.status == "published":
        roster = db.execute(batch_students().add_columns(User.name).where(Student.batch_id == c.batch_id)
                            .order_by(User.name, Student.id)).all()
        counts = dict(db.execute(
            select(LessonProgress.student_id, func.count(LessonProgress.id))
            .join(Lesson, Lesson.id == LessonProgress.lesson_id)
            .where(Lesson.course_id == cid, LessonProgress.student_id.in_([s.id for s, _ in roster]))
            .group_by(LessonProgress.student_id)
        ).all())
        progress = [{"id": s.id, "name": name, "completed": counts.get(s.id, 0)} for s, name in roster]
    return {**out(db,c), "progress": progress, "items": [
        {"id": l.id, "title": l.title_en, "body": l.body_en, "position": l.position,
         "duration_min": l.duration_min} for l in lessons]}

@router.post("/{cid}/lessons",status_code=201)
def add(cid:str,req:LessonIn,user=Depends(actor),db:Session=Depends(get_db)):
    c=owned(db,user,cid,True)
    pos=db.scalar(select(func.coalesce(func.max(Lesson.position),0)).where(Lesson.course_id==cid))+1
    if pos>100:fail("Maximum 100 lessons per course")
    l=Lesson(id=uid("lesson_"),college_id=c.college_id,course_id=c.id,position=pos,
        title_en=text(req.title),body_en=text(req.body),duration_min=req.duration_min)
    db.add(l);db.flush();record_audit(db,user,"trainer.lesson_added","course",cid,{"lesson_id":l.id})
    db.commit();return {"id":l.id,"position":pos}

@router.post("/{cid}/publish")
def publish(cid:str,user=Depends(actor),db:Session=Depends(get_db)):
    c=owned(db,user,cid,True)
    if not db.scalar(select(func.count()).select_from(Lesson).where(Lesson.course_id==cid)):
        fail("Add at least one lesson")
    c.status="published";c.published_at=datetime.datetime.utcnow()
    record_audit(db,user,"trainer.course_published","course",cid,{"batch_id":c.batch_id})
    for student in db.scalars(batch_students().where(Student.batch_id == c.batch_id)):
        notify_user(db, student.user_id, "Course published", c.title_en, kind="learning",
                    link=f"/student/courses/{c.id}")
    db.commit();return out(db,c)
