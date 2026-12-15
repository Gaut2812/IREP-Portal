"""Screen 19 College Dashboard: aggregates equal direct queries, filters, roles, downloads."""
import sys
from pathlib import Path

api_root = str(Path(__file__).resolve().parents[1])
if api_root not in sys.path:
    sys.path.insert(0, api_root)

from fastapi.testclient import TestClient
from sqlalchemy import select, func

from main import app
from core.database import SessionLocal
from core.security import create_access_token
from models.schema import Student, Branch, User

client = TestClient(app)


def _token(sub: str, role: str, college_id: str = "col_demo_001", name: str = "Dr. Kavitha"):
    return {"Authorization": f"Bearer {create_access_token({'sub': sub, 'role': role, 'college_id': college_id, 'name': name})}"}


ADMIN = _token("usr_kavitha_01", "college_admin")


def test_overview_matches_source_tables():
    res = client.get("/api/v1/college/overview", headers=ADMIN)
    assert res.status_code == 200
    d = res.json()
    with SessionLocal() as db:
        students = list(db.scalars(select(Student).join(User, User.id == Student.user_id).where(
            Student.college_id == "col_demo_001", User.college_id == Student.college_id,
            User.role == "student", User.is_active.is_(True))))
        assert d["kpis"]["students_enrolled"]["value"] == len(students) == d["readiness_total"]
        assert d["kpis"]["students_enrolled"]["branches"] == len({st.branch_id for st in students})
        assert sum(r["count"] for r in d["readiness_distribution"]) == len(students)
        known = {"Placement Ready", "Nearly Ready", "Needs Support"}
        for row in d["readiness_distribution"]:
            assert row["count"] == sum((st.readiness_band if st.readiness_band in known else "Not evaluated") == row["band"] for st in students)
        assert sum(b["students"] for b in d["batch_readiness"]) == len(students)
        for b in d["batch_readiness"]:
            if b["batch_id"] is not None:
                assert b["students"] == sum(st.batch_id == b["batch_id"] for st in students)
        for branch in d["branch_readiness"]:
            members = [st for st in students if st.branch_id == branch["branch_id"]]
            evaluated = [st for st in members if st.readiness_band in known]
            assert branch["students"] == len(members)
            assert branch["avg_score"] == (round(sum(st.readiness_score for st in evaluated) / len(evaluated)) if evaluated else None)
    assert set(d["kpis"]) == {"students_enrolled"}
    assert not {"mou_reports", "upcoming_events", "cumulative_certifications", "labs"} & d.keys()


def test_semester_filter():
    d = client.get("/api/v1/college/overview?semester=6", headers=ADMIN).json()
    db = SessionLocal()
    try:
        sem6 = db.execute(select(func.count(Student.id)).filter_by(college_id="col_demo_001", semester=6)).scalar_one()
    finally:
        db.close()
    assert d["kpis"]["students_enrolled"]["value"] == sem6 == 112
    assert d["filters"]["semester"] == 6
    assert client.get("/api/v1/college/overview?semester=1", headers=ADMIN).status_code == 422


def test_tamil_labels():
    d = client.get("/api/v1/college/overview?lang=ta", headers=ADMIN).json()
    assert d["readiness_distribution"][0]["label"] == "வேலைவாய்ப்புக்கு தயார்"
    assert len(d["readiness_distribution"]) == 4


def test_trainer_and_parent_cannot_open():
    assert client.get("/api/v1/college/overview", headers=_token("usr_arun_01", "trainer")).status_code == 403
    assert client.get("/api/v1/college/overview", headers=_token("usr_ramesh_01", "parent")).status_code == 403
    assert client.get("/api/v1/college/overview", headers=_token("usr_priya_01", "student")).status_code == 403


def test_other_college_is_empty():
    d = client.get("/api/v1/college/overview", headers=_token("usr_x", "college_admin", college_id="col_other_999")).json()
    assert d["kpis"]["students_enrolled"]["value"] == 0
    assert d["branch_readiness"] == [] and sum(r["count"] for r in d["readiness_distribution"]) == 0


def test_college_report_routes_are_retired():
    assert client.get("/api/v1/college/reports", headers=ADMIN).status_code == 403
    assert client.get("/api/v1/college/reports/rep_sep_progress/download", headers=ADMIN).status_code == 403
    assert client.post("/api/v1/college/reports/generate", json={"report_type": "readiness"}, headers=ADMIN).status_code == 403

def test_college_events_are_not_disclosed_on_overview():
    d = client.get("/api/v1/college/overview", headers=ADMIN).json()
    assert "upcoming_events" not in d
    assert client.get("/api/v1/college/events", headers=ADMIN).status_code == 403
