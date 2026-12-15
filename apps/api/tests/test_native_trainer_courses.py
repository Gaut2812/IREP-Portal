"""Existing My Courses displays trainer-published native batch courses."""
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from core.database import Base
from core.security import TokenPayload
from models.schema import College,Branch,Batch,BatchTrainer,Trainer,User,Student,Course,LessonProgress
from routers import trainer_courses as t
from services.courses import visible_courses,feed_skill_bar

@pytest.fixture(scope="session",autouse=True)
def token_test_users():yield

def test_native_trainer_course_scope():
    engine=create_engine("sqlite://");Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(College(id="c",college_id="c",name="Demo",code="D"));db.flush()
        db.add(Branch(id="br",college_id="c",name="AI",code="AI"));db.flush()
        db.add_all([Batch(id="b1",college_id="c",branch_id="br",name="First",short_name="First",semester=5),
                    Batch(id="b2",college_id="c",branch_id="br",name="Second",short_name="Second",semester=5)])
        for uid,role in [("t1","trainer"),("t2","trainer"),("u1","student"),("u2","student")]:
            db.add(User(id=uid,email=uid+"@test.invalid",role=role,college_id="c",name=uid,hashed_password="test"))
        db.flush()
        db.add_all([Trainer(id="tr1",college_id="c",user_id="t1"),Trainer(id="tr2",college_id="c",user_id="t2"),
            Student(id="s1",college_id="c",user_id="u1",register_no="A1",batch_id="b1",branch_id="br",semester=5,track="Software Engineering"),
            Student(id="s2",college_id="c",user_id="u2",register_no="A2",batch_id="b2",branch_id="br",semester=5,track="Software Engineering")]);db.flush()
        db.add(BatchTrainer(id="bt",college_id="c",batch_id="b1",trainer_id="tr1"));db.commit()
        a=TokenPayload(sub="t1",role="trainer",college_id="c")
        b=TokenPayload(sub="t2",role="trainer",college_id="c")
        req=t.CourseIn(batch_id="b1",title="Python",description="Learn Python",skill_key="dsa")
        with pytest.raises(HTTPException):t.create(req,b,db)
        db.rollback()
        course=t.create(req,a,db);cid=course["id"]
        assert visible_courses(db,db.get(Student,"s1"))==[]
        with pytest.raises(HTTPException):t.publish(cid,a,db)
        db.rollback()
        with pytest.raises(HTTPException):t.add(cid,t.LessonIn(title="Introduction",body="Content",duration_min=20),b,db)
        db.rollback()
        l=t.add(cid,t.LessonIn(title="Introduction",body="Content",duration_min=20),a,db)
        t.publish(cid,a,db)
        assert [c.id for c in visible_courses(db,db.get(Student,"s1"))]==[cid]
        assert visible_courses(db,db.get(Student,"s2"))==[]
        db.add(LessonProgress(id="lp1",college_id="c",student_id="s1",lesson_id=l["id"]));db.flush()
        assert feed_skill_bar(db,db.get(Student,"s1"),"dsa")==100
        db.commit()
        with pytest.raises(HTTPException):t.add(cid,t.LessonIn(title="Late lesson",body="Content",duration_min=20),a,db)
    engine.dispose()
