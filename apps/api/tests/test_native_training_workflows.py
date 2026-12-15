"""Check native trainer-to-student operations on an isolated database."""
import datetime
import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from fastapi import HTTPException
from core.database import Base
from core.security import TokenPayload
from models.schema import College, Branch, Batch, Trainer, User, Student, SessionItem, Notification
from routers import admin_training as a, schedule as s, discussions as d
from services.live_sessions import build_student_live

@pytest.fixture(scope="session",autouse=True)
def token_test_users():yield

def test_native_training_workflows(monkeypatch):
    monkeypatch.setattr(d,"publish_sync",lambda *args,**kwargs:None)
    engine=create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(College(id="c",college_id="c",name="Demo",code="DEMO",status="active"))
        db.add_all([User(id="staff",college_id="irep_platform",role="irep_admin",name="Staff",email="staff@test.invalid",hashed_password="test"),
                    User(id="tu",college_id="c",role="trainer",name="Trainer",email="trainer@test.invalid",hashed_password="test"),
                    User(id="su",college_id="c",role="student",name="Student",email="student@test.invalid",hashed_password="test"),
                    User(id="other",college_id="c",role="student",name="Other",email="other@test.invalid",hashed_password="test")])
        db.flush();db.add(Trainer(id="t",college_id="c",user_id="tu"));db.commit()
        staff=TokenPayload(sub="staff",role="irep_admin",college_id="irep_platform")
        trainer=TokenPayload(sub="tu",role="trainer",college_id="c",name="Trainer")
        student=TokenPayload(sub="su",role="student",college_id="c")
        other=TokenPayload(sub="other",role="student",college_id="c")
        br=a.department("c",a.DepartmentIn(name="AI and DS",code="AI",track="AI & DS"),staff,db)["id"]
        bid=a.batch("c",a.BatchIn(branch_id=br,short_name="AI-A",semester=5,academic_year="2026-27"),staff,db)["id"]
        a.assign("c",bid,a.AssignmentIn(trainer_id="t",role="primary"),staff,db)
        db.add_all([Student(id="s",college_id="c",user_id="su",register_no="S01",batch_id=bid,branch_id=br,semester=5),Student(id="o",college_id="c",user_id="other",register_no="S02",branch_id=br,semester=5)])
        db.commit()
        start=datetime.datetime.now()+datetime.timedelta(days=2)
        req=s.ProposalIn(kind="new",batch_id=bid,title="Python class",start=start,end=start+datetime.timedelta(hours=1),reason="Learning session")
        result=s.propose(req,trainer,db)
        assert result["status"]=="approved"
        assert db.get(SessionItem,result["session_id"]).batch_id==bid
        assert build_student_live(db,db.get(Student,"s"))["hero"]["id"]==result["session_id"]
        assert db.scalar(select(Notification.id).where(Notification.user_id=="su",Notification.title_en=="New class: Python class"))
        with pytest.raises(HTTPException):s.propose(req,trainer,db)
        db.rollback()
        group=d.create_group(d.GroupIn(name="Python doubts",batch_id=bid),trainer,db)["id"]
        assert group in [g["id"] for g in d.list_groups(student,db)["groups"]]
        d.post_message(group,d.MessageIn(message_text="Hello class"),trainer,db)
        assert d.get_messages(group,None,student,db)["messages"][-1]["message_text"]=="Hello class"
        d.post_message(group,d.MessageIn(message_text="Hello trainer"),student,db)
        assert d.get_messages(group,None,trainer,db)["messages"][-1]["message_text"]=="Hello trainer"
        with pytest.raises(HTTPException):d.get_messages(group,None,other,db)
    engine.dispose()
