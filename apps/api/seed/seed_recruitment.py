"""Add fictional native employer data without resetting the original database."""
import argparse
from sqlalchemy import select
from core.database import SessionLocal
from core.config import settings
from core.security import get_password_hash, PLATFORM_TENANT
from models.schema import User, Student, EmployerProfile, RecruitmentProfile, RecruitmentRequest, College
from seed.repair_demo_profiles import local_demo_database
from services.consent import is_minor
from services.recruitment import now

def seed_recruitment(db,example_consent=False):
    if settings.ENVIRONMENT.lower() not in {"development","dev","local","test"}:return
    local_demo_database()
    c=db.get(College,"col_demo_001")
    if not c or c.code!="DEC":raise RuntimeError("Original fictional demo college missing")
    uid="usr_demo_employer";eid="emp_demo_001"
    u=db.get(User,uid);e=db.get(EmployerProfile,eid)
    if u and (u.role!="employer" or u.email!="recruiter@demo.edu" or u.college_id!=PLATFORM_TENANT):raise RuntimeError("Conflicting demo employer")
    if e and e.user_id!=uid:raise RuntimeError("Conflicting demo employer profile")
    if not u:
        if db.scalar(select(User.id).where(User.email=="recruiter@demo.edu")):raise RuntimeError("Conflicting demo email")
        db.add(User(id=uid,college_id=PLATFORM_TENANT,email="recruiter@demo.edu",role="employer",
            name="Demo Recruiter",avatar_initials="DR",hashed_password=get_password_hash("password123")))
        db.flush()
    if not e:
        db.add(EmployerProfile(id=eid,college_id=PLATFORM_TENANT,user_id=uid,email="recruiter@demo.edu",
            company="Fictional Demo Technologies",representative="Demo Recruiter",evidence_ref="FICTIONAL-SEED",
            status="verified",review_reason="Synthetic demo only"))
        db.flush()
    if example_consent:
        st=db.get(Student,"std_priya_01")
        if not st or st.college_id!="col_demo_001" or st.user_id!="usr_priya_01" or is_minor(st):return
        if db.scalar(select(RecruitmentProfile.id).where(RecruitmentProfile.student_id==st.id)):return
        p=RecruitmentProfile(id="rp_demo_priya",college_id=st.college_id,student_id=st.id,candidate_id="cand_demo_priya",
            skills="Python, SQL, Data Structures (fictional seed)",share_readiness=True,shared_at=now())
        db.add(p);db.flush()
        db.add(RecruitmentRequest(id="rq_demo_001",college_id=st.college_id,employer_id=eid,student_id=st.id,
            candidate_id=p.candidate_id,job_title="Fictional Data Science Intern",message="Sample opportunity for local testing only.",status="requested"))
        db.flush()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--example-consent",action="store_true",help="Add a fictional consent and request for the known demo student, only if never shared")
    args=parser.parse_args();local_demo_database()
    with SessionLocal.begin() as db:seed_recruitment(db,args.example_consent)
    print("Native demo employer seeded. Existing data and passwords retained.")

if __name__=="__main__":main()
