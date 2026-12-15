"""Native onboarding uses original accounts and profiles, not preview identities."""
import datetime
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, select, func
from sqlalchemy.orm import Session
from starlette.requests import Request
from core.database import Base
from core.config import settings
from core.security import TokenPayload, get_password_hash, verify_password
from models.schema import College, Branch, Batch, BatchTrainer, Trainer, User, Student, StudentApplication
from routers import student_onboarding as o
from services.invitations import accept

@pytest.fixture(scope="session",autouse=True)
def token_test_users():
    # These tests must never touch the configured local database.
    yield

def test_native_onboarding_and_existing_profile(monkeypatch):
    monkeypatch.setattr(settings,"AUTH_PROVIDER","local")
    monkeypatch.setattr(settings,"NOTIFY_ADAPTER","fake")
    engine=create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([College(id="c1",college_id="c1",name="One",code="ONE",status="active"),
                    College(id="c2",college_id="c2",name="Two",code="TWO",status="active")]);db.flush()
        db.add_all([Branch(id="br1",college_id="c1",name="AI & DS",code="AI"),
                    Branch(id="br2",college_id="c2",name="AI & DS",code="AI"),
                    User(id="staff",college_id="irep_platform",name="Staff",role="irep_admin",email="staff@test.invalid",hashed_password=get_password_hash("staff-test-password")),
                    User(id="trainer",college_id="c1",name="Trainer",role="trainer",email="trainer@test.invalid",hashed_password=get_password_hash("trainer-test-password"))]);db.flush()
        db.add_all([Batch(id="b1",college_id="c1",branch_id="br1",name="AI",short_name="AI",semester=5),
                    Batch(id="b2",college_id="c2",branch_id="br2",name="Other",short_name="Other",semester=5),
                    Trainer(id="t1",college_id="c1",user_id="trainer")]);db.flush()
        db.add(BatchTrainer(id="bt1",college_id="c1",batch_id="b1",trainer_id="t1"));db.commit()
        staff=TokenPayload(sub="staff",role="irep_admin",college_id="irep_platform",name="Staff")
        req=Request({"type":"http","method":"POST","path":"/registration/applications","headers":[],"client":("127.0.0.1",1234)})
        data=o.ApplicationIn(name="New Student",email="new@test.invalid",register_no="REG123",college_id="c1",branch_id="br1",semester=5,date_of_birth=datetime.date(2005,1,1))
        assert o.apply(data,req,db)["status"]=="submitted"
        o.apply(data,req,db)
        assert db.scalar(select(func.count()).select_from(StudentApplication))==1
        assert db.scalar(select(func.count()).select_from(Student))==0
        aid=db.scalar(select(StudentApplication.id))
        with pytest.raises(HTTPException): o.allocate(aid,o.AllocateIn(batch_id="b1"),staff,db)
        db.rollback()
        o.review(aid,o.ReviewIn(decision="verified",reason="Staff checked college records"),staff,db)
        assert [b["id"] for b in o.batches(aid,staff,db)["items"]]==["b1"]
        with pytest.raises(HTTPException): o.allocate(aid,o.AllocateIn(batch_id="b2"),staff,db)
        db.rollback()
        result=o.allocate(aid,o.AllocateIn(batch_id="b1"),staff,db)
        student=db.get(Student,result["student_id"])
        assert student.college_id=="c1" and student.batch_id=="b1" and student.problems_solved==0
        assert db.get(Trainer,"t1").user_id=="trainer"
        assert verify_password("trainer-test-password",db.get(User,"trainer").hashed_password)
        token=result["invite_link"].split("#token=")[1]
        user=accept(db,token,"Strong-new-password-123!")
        db.commit()
        assert user.id==student.user_id and verify_password("Strong-new-password-123!",user.hashed_password)
        with pytest.raises(HTTPException): o.allocate(aid,o.AllocateIn(batch_id="b1"),staff,db)
        db.rollback()
        assert db.scalar(select(func.count()).select_from(Student))==1
    engine.dispose()
