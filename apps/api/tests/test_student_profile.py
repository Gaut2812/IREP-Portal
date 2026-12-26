"""Student settings · My profile: photo upload and change requests approved by IREP staff (L44)."""
import sys
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from core.database import SessionLocal
from core.security import PLATFORM_TENANT, create_access_token
from main import app
from models.schema import AuditLog, Branch, Notification, ProfileChangeRequest, Student, User

client = TestClient(app)
API = "/api/v1"
PRIYA = {"Authorization": "Bearer " + create_access_token({"sub": "usr_priya_01", "role": "student", "college_id": "col_demo_001"})}
KAVITHA = {"Authorization": "Bearer " + create_access_token({"sub": "usr_kavitha_01", "role": "college_admin", "college_id": "col_demo_001"})}
OTHER_ADMIN = {"Authorization": "Bearer " + create_access_token({"sub": "usr_x", "role": "college_admin", "college_id": "col_other_999"})}
TRAINER = {"Authorization": "Bearer " + create_access_token({"sub": "usr_arun_01", "role": "trainer", "college_id": "col_demo_001"})}
STAFF = {"Authorization": "Bearer " + create_access_token({"sub": "usr_irep_staff_01", "role": "irep_admin", "college_id": PLATFORM_TENANT})}
REVIEW = f"{API}/admin/colleges/col_demo_001/profile-requests"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64


@pytest.fixture
def priya_state():
    """Restore Priya's email, department and photo, and drop the test's requests."""
    db = SessionLocal()
    u = db.get(User, "usr_priya_01")
    st = db.execute(select(Student).where(Student.user_id == u.id)).scalar_one()
    saved = (u.email, u.avatar_key, st.branch_id, st.branch)
    db.execute(delete(ProfileChangeRequest).where(ProfileChangeRequest.student_id == st.id))
    db.commit()
    yield st.id
    db.expire_all()                     # the test changed these rows through the API; reload before restoring
    u = db.get(User, "usr_priya_01")
    st = db.get(Student, st.id)
    u.email, u.avatar_key, st.branch_id, st.branch = saved
    db.execute(delete(ProfileChangeRequest).where(ProfileChangeRequest.student_id == st.id))
    db.commit()
    db.close()


def _other_branch(student_id: str) -> str:
    db = SessionLocal()
    try:
        st = db.get(Student, student_id)
        return db.execute(select(Branch.id).where(Branch.college_id == st.college_id, Branch.id != st.branch_id)).scalars().first()
    finally:
        db.close()


def test_profile_shows_current_details(priya_state):
    r = client.get(f"{API}/student/profile", headers=PRIYA)
    assert r.status_code == 200
    body = r.json()
    assert body["email"] == "priya.r@demo.edu"
    assert body["college_name"] and body["department"]
    assert body["departments"] and body["requests"] == []


def test_photo_upload_replace_and_remove(priya_state):
    r = client.put(f"{API}/student/profile/photo", headers=PRIYA, files={"file": ("me.png", PNG, "image/png")})
    assert r.status_code == 200 and r.json()["has_photo"] is True
    got = client.get(f"{API}/student/profile/photo", headers=PRIYA)
    assert got.status_code == 200 and got.content == PNG and got.headers["content-type"].startswith("image/png")
    assert client.get(f"{API}/student/profile", headers=PRIYA).json()["has_photo"] is True
    assert client.delete(f"{API}/student/profile/photo", headers=PRIYA).json()["has_photo"] is False
    assert client.get(f"{API}/student/profile/photo", headers=PRIYA).status_code == 404
    assert client.get(f"{API}/student/profile/photo?optional=true", headers=PRIYA).status_code == 204


def test_photo_rejects_non_images(priya_state):
    r = client.put(f"{API}/student/profile/photo", headers=PRIYA, files={"file": ("x.pdf", b"%PDF-1.4 hello", "application/pdf")})
    assert r.status_code == 422


def test_profile_is_student_only():
    assert client.get(f"{API}/student/profile", headers=TRAINER).status_code == 403
    assert client.put(f"{API}/student/profile/photo", headers=KAVITHA, files={"file": ("me.png", PNG, "image/png")}).status_code == 403
    assert client.get(REVIEW, headers=PRIYA).status_code == 403
    assert client.get(REVIEW, headers=KAVITHA).status_code == 403


@pytest.mark.link("L44")
def test_department_change_applies_after_staff_approval(priya_state):
    target = _other_branch(priya_state)
    assert target, "seed needs a second branch"
    r = client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "department", "value": target, "reason": "Moved"})
    assert r.status_code == 201 and r.json()["status"] == "pending"
    rid = r.json()["id"]
    # one pending request per field
    assert client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "department", "value": target}).status_code == 409
    # nothing changes before approval
    db = SessionLocal()
    assert db.get(Student, priya_state).branch_id != target
    db.close()
    items = client.get(REVIEW, headers=STAFF).json()["items"]
    assert any(i["id"] == rid and i["student_name"] == "Priya R" for i in items)
    a = client.post(f"{REVIEW}/{rid}/approve", headers=STAFF, json={})
    assert a.status_code == 200 and a.json()["applied"] is True
    db = SessionLocal()
    try:
        assert db.get(Student, priya_state).branch_id == target
        assert db.execute(select(AuditLog).where(AuditLog.entity_id == rid, AuditLog.action == "profile_change.approved")).first()
        assert db.execute(select(Notification).where(Notification.user_id == "usr_priya_01", Notification.title_ta.like("%ஒப்புதல் பெற்றது%"))).first()
    finally:
        db.close()
    assert client.post(f"{REVIEW}/{rid}/approve", headers=STAFF, json={}).status_code == 409


@pytest.mark.link("L44")
def test_email_change_approved_changes_sign_in(priya_state):
    r = client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "email", "value": "Priya.New@Demo.edu"})
    assert r.status_code == 201
    client.post(f"{REVIEW}/{r.json()['id']}/approve", headers=STAFF, json={})
    assert client.get(f"{API}/student/profile", headers=PRIYA).json()["email"] == "priya.new@demo.edu"


def test_email_taken_blocks_approval(priya_state):
    r = client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "email", "value": "arun.k@demo.edu"})
    assert client.post(f"{REVIEW}/{r.json()['id']}/approve", headers=STAFF, json={}).status_code == 409


def test_bad_values_are_refused(priya_state):
    assert client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "email", "value": "not-an-email"}).status_code == 422
    assert client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "department", "value": "br_nowhere"}).status_code == 422
    assert client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "role", "value": "admin"}).status_code == 422


def test_college_name_request_rejected_with_reason_and_tamil(priya_state):
    r = client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "college_name", "value": "Another College"})
    rid = r.json()["id"]
    assert client.post(f"{REVIEW}/{rid}/reject", headers=STAFF, json={}).status_code == 422
    out = client.post(f"{REVIEW}/{rid}/reject", headers=STAFF, json={"note": "You are enrolled here"})
    assert out.status_code == 200 and out.json()["status"] == "rejected"
    db = SessionLocal()
    try:
        n = db.execute(select(Notification).where(Notification.user_id == "usr_priya_01", Notification.title_ta.like("%ஏற்கப்படவில்லை%"))).first()
        assert n
    finally:
        db.close()


def test_student_can_cancel_pending(priya_state):
    rid = client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "college_name", "value": "Typo Fix College"}).json()["id"]
    assert client.post(f"{API}/student/profile/change-requests/{rid}/cancel", headers=PRIYA).json()["status"] == "cancelled"
    assert client.post(f"{REVIEW}/{rid}/approve", headers=STAFF, json={}).status_code == 409


def test_college_cannot_review_and_staff_must_use_correct_affiliation(priya_state):
    rid = client.post(f"{API}/student/profile/change-requests", headers=PRIYA, json={"field": "college_name", "value": "Typo Fix College"}).json()["id"]
    for headers in (KAVITHA, OTHER_ADMIN, TRAINER, PRIYA):
        assert client.get(REVIEW, headers=headers).status_code in (401, 403)
        assert client.post(f"{REVIEW}/{rid}/approve", headers=headers, json={}).status_code in (401, 403)
        assert client.post(f"{REVIEW}/{rid}/reject", headers=headers, json={"note": "x"}).status_code in (401, 403)
    wrong = f"{API}/admin/colleges/col_other_999/profile-requests"
    assert all(i["id"] != rid for i in client.get(wrong, headers=STAFF).json()["items"])
    assert client.post(f"{wrong}/{rid}/approve", headers=STAFF, json={}).status_code == 404
    assert client.post(f"{wrong}/{rid}/reject", headers=STAFF, json={"note": "x"}).status_code == 404
