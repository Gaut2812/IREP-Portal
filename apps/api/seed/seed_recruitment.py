"""Add fictional native employer data without resetting the original database."""
import argparse
import hashlib
from sqlalchemy import select
from core.database import SessionLocal
from core.config import settings
from core.security import get_password_hash, PLATFORM_TENANT
from models.schema import User, Student, EmployerProfile, RecruitmentProfile, RecruitmentRequest, RecruitmentShortlist, College, Notification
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
    profile=db.get(EmployerProfile,eid)
    account=db.get(User,uid)
    if profile.status=="verified" and account.is_active and not db.get(Notification,"ntf_demo_employer_welcome"):
        db.add(Notification(id="ntf_demo_employer_welcome",college_id=PLATFORM_TENANT,user_id=uid,
            kind="recruitment",title_en="Welcome to IREP recruitment",
            body_en="Your fictional demo employer is verified. Discover talent or review recruitment requests.",
            link="/employer/candidates",channel="in_app",delivery_status="delivered"))
        db.flush()
    if example_consent:
        # Only the exact identities from the original synthetic demo cohort.
        # Do not re-enable sharing or modify an existing profile.
        specs=[("std_priya_01","usr_priya_01","Priya R","Python, SQL, Data Structures",True)]
        for batch,stem,name,skills in [
            ("bat_aids_s5_aids","aids_5_001","Sneha N","Python, Machine Learning, Pandas"),
            ("bat_aids_s5_aids","aids_5_002","Vikram R","Python, SQL, Cloud Computing"),
            ("bat_cse_s5_cseb","cse_5_001","Karthik S","Java, Data Structures, Git"),
            ("bat_it_s4_ita","it_4_001","Divya M","JavaScript, React, SQL"),
        ]:
            suffix=stem+"_"+hashlib.sha1(("col_demo_001:"+batch+":"+stem).encode()).hexdigest()[:4]
            specs.append(("std_"+suffix,"usr_"+suffix,name,skills,False))
        for sid,uid,name,skills,initial in specs:
            st=db.get(Student,sid);account=db.get(User,uid)
            if not st or not account or st.college_id!="col_demo_001" or st.user_id!=uid or account.name!=name or account.role!="student" or account.college_id!="col_demo_001" or not account.is_active or is_minor(st):
                continue
            if db.scalar(select(RecruitmentProfile.id).where(RecruitmentProfile.student_id==st.id)):
                continue
            pid="rp_demo_priya" if initial else "rp_demo_"+sid
            cid="cand_demo_priya" if initial else "cand_demo_"+sid
            p=RecruitmentProfile(id=pid,college_id=st.college_id,student_id=st.id,candidate_id=cid,
                skills=skills+" (fictional seed)",share_readiness=True,shared_at=now())
            db.add(p);db.flush()
            if initial:
                db.add(RecruitmentRequest(id="rq_demo_001",college_id=st.college_id,employer_id=eid,student_id=st.id,
                    candidate_id=p.candidate_id,job_title="Fictional Data Science Intern",message="Sample opportunity for local testing only.",status="requested"))
            elif name=="Sneha N":
                db.add(RecruitmentShortlist(id="saved_demo_sneha",college_id=PLATFORM_TENANT,employer_id=eid,candidate_id=cid))
            db.flush()

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--example-consent",action="store_true",help="Add fictional sharing for known original demo students, one request and one shortlist entry; never overwrite existing consent")
    args=parser.parse_args();local_demo_database()
    with SessionLocal.begin() as db:seed_recruitment(db,args.example_consent)
    print("Native demo employer seeded. Existing data and passwords retained.")

if __name__=="__main__":main()
