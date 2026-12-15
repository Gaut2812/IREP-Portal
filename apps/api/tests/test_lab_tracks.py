"""Project tracks (docs/labs/REAL_WORLD_LABS_SPEC.md v1.6, F4, D5; phase P0): catalogue, track page, enrolment.

Responses are checked against apps/web/contracts/labs.openapi.yaml. Links L45-L49 are `planned`, so these tests carry
no link tag yet (the link gate fails a planned link with a passing tagged test).
"""
import sys
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import (
    LabMilestoneProgress, LabTrack, LabTrackEnrolment, LabTrackMilestone, OutboxEvent, Student,
)
from seed.seed_lab_tracks import load_track_files, seed_lab_tracks
from services import lab_tracks
from services.outbox import dispatch_pending
from tests.labs_contract import assert_matches

client = TestClient(app)
BASE = "/api/v1/labs"
PRIYA_ID = "std_priya_01"               # AI & Data Science, semester 5


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


PRIYA = _h("usr_priya_01", "student")
ARUN = _h("usr_arun_01", "trainer")
OTHER_COLLEGE_TRACK = "trk_col_other_999_secret-track"


@pytest.fixture(autouse=True)
def _fresh_tracks():
    """Every test starts from the seeded tracks with no enrolments, plus one track that belongs to another college."""
    db = SessionLocal()
    try:
        seed_lab_tracks(db)
        if db.get(LabTrack, OTHER_COLLEGE_TRACK) is None:
            db.add(LabTrack(id=OTHER_COLLEGE_TRACK, college_id="col_other_999", slug="secret-track", title="Other college",
                            role="Backend developer", level="beginner", audience=[], requires=[], min_semester=1,
                            status="published"))
        db.commit()
        yield
    finally:
        db.close()


def _catalogue():
    r = client.get(f"{BASE}/tracks", headers=PRIYA)
    assert r.status_code == 200
    assert_matches(r.json(), "TrackSummary", many=True)
    return {t["slug"]: t for t in r.json()}


def test_seed_files_are_valid_and_loaded():
    slugs = {t["slug"] for t in load_track_files()}
    assert {"linux-server-admin", "campus-event-booking", "sales-forecasting"} <= slugs
    db = SessionLocal()
    try:
        ids = db.execute(select(LabTrack.id).where(LabTrack.college_id == "col_demo_001")).scalars().all()
        assert {f"trk_col_demo_001_{s}" for s in slugs} <= set(ids)
        ms = db.execute(select(LabTrackMilestone).where(LabTrackMilestone.track_id == "trk_col_demo_001_linux-server-admin")).scalars().all()
        assert [m.ordinal for m in sorted(ms, key=lambda m: m.ordinal)] == [1, 2, 3, 4]
    finally:
        db.close()


def test_seed_is_idempotent():
    db = SessionLocal()
    try:
        before = db.execute(select(LabTrackMilestone.id)).scalars().all()
        seed_lab_tracks(db)
        db.commit()
        assert sorted(db.execute(select(LabTrackMilestone.id)).scalars().all()) == sorted(before)
    finally:
        db.close()


def test_catalogue_matches_the_contract_and_applies_unlock_rules():
    tracks = _catalogue()
    assert "secret-track" not in tracks                               # another college's track never shows
    assert tracks["linux-server-admin"]["locked"] is False
    assert tracks["sales-forecasting"]["locked"] is False               # AI & Data Science, semester 3+
    booking = tracks["campus-event-booking"]
    assert booking["locked"] is True and booking["lockReason"] == "Not part of your track."
    assert all(t["enrolment"] is None for t in tracks.values())


def test_lock_reasons_for_semester_and_prerequisite():
    db = SessionLocal()
    try:
        priya = db.get(Student, PRIYA_ID)
        booking = db.get(LabTrack, "trk_col_demo_001_campus-event-booking")
        track, semester = priya.track, priya.semester
        try:
            priya.track = "Software Engineering"
            assert lab_tracks.lock_reason(db, priya, booking) == "Finish Linux Server Admin: Host a College Website milestone 2 first."
            priya.semester = 2
            assert lab_tracks.lock_reason(db, priya, booking) == "Unlocks in semester 3."
        finally:
            priya.track, priya.semester = track, semester
            db.rollback()
    finally:
        db.close()


def test_track_page_hides_checks_and_shows_milestones():
    r = client.get(f"{BASE}/tracks/linux-server-admin", headers=PRIYA)
    assert r.status_code == 200
    body = r.json()
    assert_matches(body, "TrackDetail")
    assert body["repoUrl"] is None and body["enrolment"] is None
    assert [m["state"] for m in body["milestoneList"]] == ["locked"] * 4
    assert body["milestoneList"][1] == {"ordinal": 2, "title": "Serve the site with nginx", "labKind": "linux",
                                        "estMinutes": 60, "tasks": 3, "state": "locked", "bestScore": None}
    assert "check" not in r.text and "hints" not in r.text


def test_enrol_provisions_the_repo_through_the_outbox():
    r = client.post(f"{BASE}/tracks/linux-server-admin/enrol", headers=PRIYA)
    assert r.status_code == 201
    assert_matches(r.json(), "TrackEnrolment")
    assert r.json()["state"] == "provisioning" and r.json()["repoUrl"] is None
    eid = r.json()["enrolmentId"]

    db = SessionLocal()
    try:
        ev = db.execute(select(OutboxEvent).where(OutboxEvent.event_type == "forge.fork_template",
                                                  OutboxEvent.entity_id == eid)).scalar_one()
        assert ev.status == "pending" and ev.college_id == "col_demo_001"
        states = db.execute(select(LabTrackMilestone.ordinal, LabMilestoneProgress.state)
                            .join(LabMilestoneProgress, LabMilestoneProgress.milestone_id == LabTrackMilestone.id)
                            .where(LabMilestoneProgress.enrolment_id == eid).order_by(LabTrackMilestone.ordinal)).all()
        assert [s for _, s in states] == ["available", "locked", "locked", "locked"]
    finally:
        db.close()

    dispatch_pending(SessionLocal)
    dispatch_pending(SessionLocal)                                     # idempotent: a second pass changes nothing
    detail = client.get(f"{BASE}/tracks/linux-server-admin", headers=PRIYA).json()
    assert detail["enrolment"] == {"state": "active", "completedMilestones": 0}
    assert detail["repoUrl"] == "http://git.lab.irep/priya-std_priya_01/linux-server-admin.git"
    assert detail["milestoneList"][0]["state"] == "available"


def test_enrolling_twice_returns_the_first_enrolment():
    first = client.post(f"{BASE}/tracks/sales-forecasting/enrol", headers=PRIYA)
    again = client.post(f"{BASE}/tracks/sales-forecasting/enrol", headers=PRIYA)
    assert first.status_code == 201 and again.status_code == 200
    assert again.json()["enrolmentId"] == first.json()["enrolmentId"]
    db = SessionLocal()
    try:
        n = db.execute(select(LabTrackEnrolment).where(LabTrackEnrolment.student_id == PRIYA_ID)).scalars().all()
        assert len(n) == 1
    finally:
        db.close()


def test_a_locked_track_cannot_be_enrolled():
    r = client.post(f"{BASE}/tracks/campus-event-booking/enrol", headers=PRIYA)
    assert r.status_code == 409
    assert r.json() == {"error": {"code": "TRACK_LOCKED", "message": "Not part of your track."}}


def test_another_colleges_track_is_not_found():
    assert client.get(f"{BASE}/tracks/secret-track", headers=PRIYA).status_code == 404
    assert client.post(f"{BASE}/tracks/secret-track/enrol", headers=PRIYA).status_code == 404
    assert client.get(f"{BASE}/tracks/no-such-track", headers=PRIYA).status_code == 404


def test_wrong_role_is_refused():
    assert client.get(f"{BASE}/tracks", headers=ARUN).status_code == 403
    assert client.post(f"{BASE}/tracks/linux-server-admin/enrol", headers=ARUN).status_code == 403


def teardown_module():
    db = SessionLocal()
    try:
        seed_lab_tracks(db)
        db.execute(delete(LabTrack).where(LabTrack.id == OTHER_COLLEGE_TRACK))
        db.commit()
    finally:
        db.close()
