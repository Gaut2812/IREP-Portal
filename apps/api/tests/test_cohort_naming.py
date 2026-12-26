from sqlalchemy import create_engine
from sqlalchemy.orm import Session
import pytest

from core.database import Base
from core.security import PLATFORM_TENANT, TokenPayload
from models.schema import Batch, Branch, College, Student, User
from routers.training_administration import BatchIn, ProgramIn, create_batch, create_program
from seed.rename_demo_cohorts import rename_demo_cohorts
from services.cohort_naming import cohort_reference


@pytest.fixture(scope="session", autouse=True)
def token_test_users():
    yield


def test_demo_rename_preserves_identity_and_scores_and_is_idempotent():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        college = "col_demo_001"
        db.add(College(id=college, college_id=college, name="Demo", code="DEC"))
        db.add(Branch(id="br_it", college_id=college, name="IT", code="IT"))
        db.flush()
        batch = Batch(id="bat_it_s4_ita", college_id=college, branch_id="br_it",
                      name="IT-A · Sem 4", short_name="IT-A", semester=4, academic_year="2026-27")
        db.add(batch)
        db.add(User(id="learner", college_id=college, name="Learner", email="learner@fixture.invalid",
                    role="student", hashed_password="fixture"))
        db.flush()
        student = Student(id="learner_profile", college_id=college, user_id="learner",
                          register_no="123", batch_id=batch.id, batch_name=batch.name,
                          readiness_score=71, attendance_pct=87)
        db.add(student)
        db.commit()
        assert rename_demo_cohorts(db)[0]["changed"]
        assert batch.short_name == "IT-A"
        rename_demo_cohorts(db, apply=True)
        db.commit()
        assert batch.id == student.batch_id == "bat_it_s4_ita"
        assert batch.name == batch.short_name == student.batch_name == "IREP Learning Group 01"
        assert (student.readiness_score, student.attendance_pct) == (71, 87)
        assert not rename_demo_cohorts(db)[0]["changed"]


def test_automatic_names_are_unique_across_programs():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(User(id="staff", college_id=PLATFORM_TENANT, name="Staff", email="staff@fixture.invalid",
                    role="irep_admin", hashed_password="fixture"))
        db.commit()
        staff = TokenPayload(sub="staff", college_id=PLATFORM_TENANT, role="irep_admin")
        names = []
        for label in ("Program A", "Program B"):
            pid = create_program(ProgramIn(name=label, track="Engineering"), staff, db)["id"]
            bid = create_batch(pid, BatchIn(name="IREP Cohort", short_name="IREP Cohort",
                               semester=5, academic_year="2026-27", capacity=40), staff, db)["id"]
            names.append(db.get(Batch, bid).short_name)
        assert names == ["IREP Learning Group 07", "IREP Learning Group 08"]
        assert cohort_reference(names[0], "2026-27") == "IREP-LG-2026-007"
