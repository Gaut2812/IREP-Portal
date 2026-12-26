"""Playwright-only server. Copy the seeded CI database before importing the app.

Only requests from specs opting into the provider contract use test adapters.
No provider selection, fixtures or mock hooks are installed by main:app.
"""
import datetime
import os
import sqlite3
import tempfile
from contextvars import ContextVar
from pathlib import Path

from sqlalchemy.engine import make_url

if os.environ.get("IREP_PLAYWRIGHT") != "1" or os.environ.get("ENVIRONMENT") not in {"development", "test"}:
    raise RuntimeError("This entry point is for the isolated Playwright server only")
source = make_url(os.environ["DATABASE_URL"])
if source.get_backend_name() != "sqlite" or not source.database or Path(source.database).name == "irep.db":
    raise RuntimeError("Set DATABASE_URL to a disposable seeded SQLite database")
workspace = tempfile.TemporaryDirectory(prefix="irep-playwright-")
target = Path(workspace.name) / "browser.db"
with sqlite3.connect(Path(source.database).resolve().as_uri() + "?mode=ro", uri=True) as src, sqlite3.connect(target) as dst:
    src.backup(dst)
src.close()
dst.close()
os.environ.update(DATABASE_URL=f"sqlite:///{target.as_posix()}", JUDGE0_ADAPTER="fake", STUDY_BUDDY_ADAPTER="fake")

from main import app
from core.database import SessionLocal
from models.schema import LabSession, SessionItem
from routers import student, study_buddy
from services.judge0_service import Judge0HttpAdapter, MockJudge0Adapter
from services.study_buddy import FakeBuddyAdapter

# A check-in window independent of seed time, class clashes and previous specs.
with SessionLocal() as db:
    now = datetime.datetime.now()
    # Keep the running Screen 29 fixture current in this private test copy when the seed is old.
    notebook = db.get(LabSession, "ls_demo_priya_notebook")
    if notebook and notebook.status == "running" and notebook.provider == "fake":
        notebook.started_at = now - datetime.timedelta(minutes=38)
        notebook.last_active_at = now
        notebook.expires_at = notebook.started_at + datetime.timedelta(minutes=120)
    db.add(SessionItem(id="pw_attendance", title="Playwright check-in workshop", batch_id="bat_aids_s5_aids",
                       college_id="col_demo_001", session_type="In-lab", scheduled_start=now,
                       scheduled_end=now + datetime.timedelta(hours=1), duration_min=60))
    # screen07-mobile.spec.ts: a class of its own, so it does not depend on the seeded room's state
    db.add(SessionItem(id="pw_live_mobile", title="Playwright phone classroom", batch_id="bat_aids_s5_aids",
                       college_id="col_demo_001", session_type="Live", scheduled_start=now,
                       scheduled_end=now + datetime.timedelta(hours=1), duration_min=60, trainer_name="Arun Kumar"))
    db.commit()

contract = ContextVar("contract", default=False)


@app.middleware("http")
async def provider_fixture(request, call_next):
    marker = contract.set(request.headers.get("X-Playwright-Providers") == "contract")
    try:
        return await call_next(request)
    finally:
        contract.reset(marker)


def execution_fixture():
    if not contract.get():
        return MockJudge0Adapter()
    # Same provider boundary as conftest.stub_judge0_result. No submitted code runs here.
    adapter = Judge0HttpAdapter()
    adapter.execute_suite = MockJudge0Adapter().execute_suite
    return adapter


student.get_execution_engine = execution_fixture
study_buddy.provider_configured = contract.get
study_buddy.get_adapter = FakeBuddyAdapter

# Opt-in only on this isolated, disposable test server. The portal still
# creates the room, handles signed attendance callbacks and finalizes it.
if os.environ.get("IREP_PLAYWRIGHT_INTERVIEW_ADAPTER") == "fixture":
    from core.config import settings

    # LiveKit with test keys and no media server: the API mints real join tokens and checks real signed
    # webhooks (the spec signs them with this secret); browsers cannot connect, which the spec does not need.
    settings.LIVE_CLASS_ADAPTER = "livekit"
    settings.LIVEKIT_API_KEY = "interview-browser-fixture"
    settings.LIVEKIT_API_SECRET = "interview-browser-fixture-secret-0123456789"
    settings.LIVEKIT_URL = "http://127.0.0.1:9"
    settings.LIVEKIT_WS_URL = "ws://127.0.0.1:9"
