"""L34: graded lab assessments are evidence for the readiness component they feed (LAB_SKILL), so the check that
holds a score back until every component has evidence (has_complete_inputs) sees what compute_snapshot scores."""
import sys
from types import SimpleNamespace
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest

from core.database import SessionLocal
from models.schema import Student
from services import readiness


@pytest.mark.link("L34")
@pytest.mark.parametrize("lab_pcts,complete", [([80.0], True), ([], False)])
def test_lab_assessments_count_as_evidence_for_their_component(monkeypatch, lab_pcts, complete):
    weights = {"dsa": 0.5, readiness.LAB_SKILL: 0.5}                    # no attendance: only skills decide
    monkeypatch.setattr(readiness, "get_config", lambda db, college_id: SimpleNamespace(weights=weights))
    monkeypatch.setattr(readiness, "student_skills", lambda db, st: {"dsa": 70})   # no course score for LAB_SKILL
    monkeypatch.setattr(readiness, "lab_assessment_pcts", lambda db, st: lab_pcts)
    db = SessionLocal()
    try:
        student = db.get(Student, "std_priya_01")
        assert readiness.has_complete_inputs(db, student) is complete
    finally:
        db.close()
