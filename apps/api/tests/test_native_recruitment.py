"""Native employer requests and consent use the original Student and User tables."""
import datetime
import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine,select
from sqlalchemy.orm import Session
from core.database import Base
from core.security import TokenPayload
from models.schema import Certificate, College, User, Student, EmployerProfile, RecruitmentProfile, Notification
from services import recruitment as r

@pytest.fixture(scope="session",autouse=True)
def token_test_users():yield

def test_recruitment_routing_and_consent():
    engine=create_engine("sqlite://");Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add_all([College(id="c1",college_id="c1",name="One",code="C1",status="active"),College(id="c2",college_id="c2",name="Two",code="C2",status="active")]);db.flush()
        for uid,role,cid in [("student","student","c1"),("other","student","c2"),("college","college_admin","c1"),("wrong","college_admin","c2"),("emp","employer","irep_platform")]:
            db.add(User(id=uid,email=uid+"@test.invalid",name=uid,role=role,college_id=cid,hashed_password="not a login password"))
        db.flush()
        db.add_all([Student(id="s1",user_id="student",college_id="c1",register_no="ABC",date_of_birth=datetime.date(2000,1,1)),
                    Student(id="s2",user_id="other",college_id="c2",register_no="DEF",date_of_birth=datetime.date(2000,1,1)),
                    EmployerProfile(id="e1",user_id="emp",college_id="irep_platform",company="Demo",representative="Demo",email="emp@test.invalid",evidence_ref="test",status="verified")]);db.commit()
        student=TokenPayload(sub="student",role="student",college_id="c1")
        employer=TokenPayload(sub="emp",role="employer",college_id="irep_platform")
        college=TokenPayload(sub="college",role="college_admin",college_id="c1")
        wrong=TokenPayload(sub="wrong",role="college_admin",college_id="c2")
        r.share(db,student,"Python, SQL",True)
        p=db.scalar(select(RecruitmentProfile));candidate_id=p.candidate_id
        assert r.profile_out(db,r.verified_employer(db,employer),p,db.get(Student,"s1"))["readiness"] is None
        db.add_all([Certificate(id=state, student_id="s1",college_id="c1",title=state,status=state,
                                issuer="Issuer",credential_id="secret",proof_key="private")
                    for state in ["earned","pending_proof","revoked","rejected"]])
        db.commit()
        def view():
            return r.profile_out(db,r.verified_employer(db,employer),p,db.get(Student,"s1"))
        assert "certificates" not in view()
        r.share(db,student,"Python, SQL",True,share_certificates=True)
        shared = view()["certificates"]
        assert [c["title"] for c in shared] == ["earned"]
        assert "secret" not in str(shared) and "private" not in str(shared)
        r.share(db,student,"Python, SQL",True,share_certificates=False)
        assert "certificates" not in view()
        assert r.employer_summary(db,employer)["available_candidates"]==1
        rid=r.create_request(db,employer,candidate_id,"Intern","Demo role")
        assert r.employer_summary(db,employer)["awaiting_college"]==1
        assert db.scalar(select(Notification).where(Notification.user_id=="emp")).title_en=="Recruitment request submitted"
        assert r.employer_request_page(db,employer,status="requested")["items"][0]["id"]==rid
        assert r.employer_request_page(db,employer,status="forwarded")["items"]==[]
        assert r.profile_out(db,r.verified_employer(db,employer),p,db.get(Student,"s1"))["request_id"]==rid
        assert r.rows_for(db,student,"student")==[]
        with pytest.raises(HTTPException):r.decide(db,wrong,rid,"forwarded","college")
        db.rollback()
        r.decide(db,college,rid,"forwarded","college")
        r.decide(db,college,rid,"forwarded","college")
        assert len(db.scalars(select(Notification).where(Notification.user_id=="emp",Notification.title_en=="College forwarded your request")).all())==1
        assert r.rows_for(db,student,"student")[0]["status"]=="forwarded"
        r.decide(db,student,rid,"accepted","student")
        assert r.rows_for(db,employer,"employer")[0]["status"]=="accepted"
        assert r.employer_summary(db,employer)["interested"]==1
        assert db.scalar(select(Notification).where(Notification.user_id=="emp",Notification.title_en=="Student expressed interest")).college_id=="irep_platform"
        r.revoke(db,student)
        assert r.rows_for(db,employer,"employer")[0]["status"]=="withdrawn"
        assert r.employer_summary(db,employer)["available_candidates"]==0
        assert db.scalar(select(Notification).where(Notification.user_id=="emp",Notification.title_en=="Recruitment request no longer available")) is not None
        assert db.scalars(select(Notification).where(Notification.user_id=="wrong")).all()==[]
        assert r.employer_summary(db,employer)["interested"]==0
        assert r.employer_request_page(db,employer,status="withdrawn")["items"][0]["id"]==rid
        with pytest.raises(HTTPException):r.candidate(db,candidate_id)
        r.share(db,student,"Python",False)
        assert db.scalar(select(RecruitmentProfile)).candidate_id!=candidate_id
    engine.dispose()
