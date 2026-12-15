"""Non-destructive repair of the original, known fictional trainer profiles.

Never re-run the legacy full demo seeder merely to repair a profile: that
seeder intentionally resets some demo activity and billing state.
"""
import argparse
from pathlib import Path
from sqlalchemy import select, func, inspect
from sqlalchemy.orm import Session
from core.config import settings
from core.database import SessionLocal, engine
from models.schema import College, User, Trainer, BatchTrainer, Student, ParentStudent

DEMO_COLLEGE = "col_demo_001"

def local_demo_database():
    url = engine.url
    if settings.ENVIRONMENT.lower() not in {"development","dev","local","test"}:
        raise RuntimeError("Demo repair requires a local development environment")
    if url.get_backend_name() == "sqlite":
        if not url.database or Path(url.database).name == "irep_v2_phase1.db":
            raise RuntimeError("Use the original local database, not the preview database")
    elif url.get_backend_name() == "postgresql":
        if url.host not in {"localhost","127.0.0.1","::1"}:
            raise RuntimeError("Refusing demo repair on a non-loopback database")
    else:
        raise RuntimeError("Unsupported local database")

def repair_demo_trainers(db: Session, repair=True):
    college = db.get(College, DEMO_COLLEGE)
    if not college or college.code != "DEC":
        return []
    from seed.seed_cohort import EXTRA_TRAINERS
    definitions = [("usr_arun_01","trn_arun_01","Arun Kumar","arun.k@demo.edu","AK",
                    "Senior Technical Trainer","AI & Cloud Systems"), *EXTRA_TRAINERS]
    result = []
    for uid, tid, _, email, _, designation, specialization in definitions:
        user = db.get(User, uid)
        if user is None:
            result.append((email, "account missing; restore from original backup or fresh demo seed"))
            continue
        if (user.email, user.role, user.college_id) != (email, "trainer", DEMO_COLLEGE):
            raise RuntimeError("Canonical demo account identity conflicts: " + uid)
        profiles = db.scalars(select(Trainer).where(Trainer.user_id == uid)).all()
        if profiles:
            if len(profiles) != 1 or profiles[0].college_id != DEMO_COLLEGE:
                raise RuntimeError("Ambiguous trainer profile: " + uid)
            if profiles[0].id != tid:
                result.append((email, "existing noncanonical profile retained; inspect assignments"))
            else:
                count = db.scalar(select(func.count()).select_from(BatchTrainer).where(
                    BatchTrainer.trainer_id == tid, BatchTrainer.college_id == DEMO_COLLEGE))
                result.append((email, "profile exists; {} assigned batches".format(count)))
            continue
        if db.get(Trainer, tid):
            raise RuntimeError("Conflicting trainer profile ID: " + tid)
        if repair:
            local_demo_database()
            db.add(Trainer(id=tid, college_id=DEMO_COLLEGE, user_id=uid,
                designation=designation, specialization=specialization))
            db.flush()
        result.append((email, "profile restored" if repair else "profile missing"))
    return result

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repair",action="store_true",help="Restore missing known demo trainer profiles only")
    args=parser.parse_args()
    local_demo_database()
    tables=set(inspect(engine).get_table_names())
    if not {"users","colleges","students","trainers","batch_trainers","parent_student"}.issubset(tables):
        raise SystemExit("Original schema missing. Check .env and initialize only a new, empty demo database.")
    with SessionLocal.begin() as db:
        if not db.get(College, DEMO_COLLEGE):
            raise SystemExit("Original demo college not found. Check database configuration; nothing changed.")
        for email,status in repair_demo_trainers(db,args.repair):
            print(email+": "+status)
        print("Original demo students:",db.scalar(select(func.count()).select_from(Student).where(Student.college_id==DEMO_COLLEGE)))
        print("Original parent links:",db.scalar(select(func.count()).select_from(ParentStudent).where(ParentStudent.college_id==DEMO_COLLEGE)))
        print("Existing passwords, assignments, scores and other records were not changed.")

if __name__=="__main__":
    main()
