"""Shared pytest setup.

Link tags: mark a test with @pytest.mark.link("L07", ...) when it proves a
link in docs/INTERCONNECT.md. With LINK_REPORT=path set, the outcome of every
tagged test is written there as JSON for scripts/link_gate.py.
"""
import json
import os

# The suite signs parents in many times from one client ("testclient") and audit rows outlive a run:
# per-IP OTP limits are lifted here and tested on purpose in tests/test_security_review.py.
os.environ.setdefault("OTP_IP_REQUESTS_PER_WINDOW", "100000")
# A developer's .env may point Study Buddy at a real model (anthropic, gemini): tests never call it.
os.environ["STUDY_BUDDY_ADAPTER"] = "fake"
os.environ["GEMINI_API_KEY"] = ""          # code reviewer stays deterministic; tests that need Gemini mock it
os.environ.setdefault("OTP_IP_VERIFY_FAILS_PER_WINDOW", "100000")
os.environ.setdefault("OTP_RESPONSE_FLOOR_MS", "0")
os.environ.setdefault("LOGIN_IP_FAILS_PER_WINDOW", "100000")     # tested on purpose in tests/test_rate_limits.py        # tested on purpose in tests/test_security_review.py

import pytest

_results: list = []

# Token-only test accounts: some tests sign tokens for users that are not in the demo seed (other
# colleges, a second trainer). Since a token is accepted only for an existing, active user
# (core/active_users.py), they get real rows here. Emails use the reserved .invalid domain.
TOKEN_TEST_USERS = {
    "usr_trainer_01": ("col_demo_001", "trainer"),
    "usr_other_trainer": ("col_other_999", "trainer"),
    "usr_other_99": ("col_other_999", "student"),
    "usr_other_01": ("col_other_999", "student"),
    "usr_x": ("col_other_999", "college_admin"),
    "usr_cse_5_001_x": ("col_demo_001", "student"),
}


@pytest.fixture(autouse=True)
def college_time_zone(monkeypatch):
    """core.production checks that the process runs on India time; CI runners are on UTC. Tests that
    check that rule patch local_utc_offset themselves."""
    from core import production
    monkeypatch.setattr(production, "local_utc_offset", lambda: production.COLLEGE_UTC_OFFSET)


@pytest.fixture(scope="session", autouse=True)
def token_test_users():
    from core.database import SessionLocal
    from core.security import get_password_hash
    from models.schema import User
    db = SessionLocal()
    try:
        for uid, (cid, role) in TOKEN_TEST_USERS.items():
            if db.get(User, uid) is None:
                db.add(User(id=uid, college_id=cid, email=f"{uid}@tests.invalid", role=role, name=uid,
                            avatar_initials="TT", hashed_password=get_password_hash(uid)))
        db.commit()
    finally:
        db.close()
    yield


def pytest_configure(config):
    config.addinivalue_line("markers", "link(*ids): proves the listed interconnect links (L01..L44)")


@pytest.fixture
def stub_judge0_result(monkeypatch):
    """Exercise storage and response filtering using a fixed provider response."""
    from routers import student
    from services.judge0_service import Judge0HttpAdapter, MockJudge0Adapter

    adapter = Judge0HttpAdapter()
    monkeypatch.setattr(adapter, "execute_suite", MockJudge0Adapter().execute_suite)
    monkeypatch.setattr(student, "get_execution_engine", lambda: adapter)


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    rep = outcome.get_result()
    links = [lid for m in item.iter_markers(name="link") for lid in m.args]
    if not links:
        return
    # one record per test: the call phase decides, but a setup/teardown error fails it
    if rep.when == "call" or (rep.when in ("setup", "teardown") and rep.failed):
        _results.append({"test": item.nodeid, "links": links, "outcome": rep.outcome, "phase": rep.when})


def pytest_sessionfinish(session, exitstatus):
    path = os.environ.get("LINK_REPORT")
    if not path:
        return
    merged: dict = {}
    for r in _results:
        prev = merged.get(r["test"])
        if prev is None or r["outcome"] != "passed":
            merged[r["test"]] = r
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"source": "pytest", "results": list(merged.values())}, f, indent=1)


@pytest.fixture
def authorize_records():
    """Open real, short-lived support sessions and close only those opened by this test."""
    from fastapi.testclient import TestClient
    from core.security import PLATFORM_TENANT, create_access_token
    from main import app
    from tests.staff_helpers import management

    client = TestClient(app)
    token = create_access_token({"sub": "usr_irep_super_01", "role": "super_admin", "college_id": PLATFORM_TENANT})
    headers = {"Authorization": f"Bearer {token}"}
    sessions = []

    def authorize(college_id="col_demo_001"):
        result = client.post("/api/v1/admin/support-sessions", headers=headers, json={
            "staff_user_id": "usr_irep_staff_01", "college_id": college_id, "reason": "Verify student records in test"})
        assert result.status_code == 201, result.text
        sessions.append(result.json()["id"])
        return management(college_id)

    yield authorize
    for sid in sessions:
        assert client.post(f"/api/v1/admin/support-sessions/{sid}/end", headers=headers).status_code == 200


@pytest.fixture
def demo_records(authorize_records):
    return authorize_records()
