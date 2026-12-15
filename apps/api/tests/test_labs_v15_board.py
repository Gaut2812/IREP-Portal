"""Labs v1.5 Lab board (screen 50) on the real API: the session events socket, the live board with read-only views,
view requests, message, extend, stop and broadcast (L42), the builder with test runs and publishing (L40),
extra-time, multi-node and Cyber Range requests, and usage with the minutes ledger (L43)."""
import datetime
import json
import sys
import uuid
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select
from starlette.websockets import WebSocketDisconnect

from core.config import settings
from core.database import SessionLocal
from core.tenant import get_trainer_batch_ids
from main import app
from models.schema import (
    AuditLog, Batch, LabApproval, LabAssessment, LabAssessmentAttempt, LabAssessmentBatch, LabAssessmentTask, LabRequest,
    LabSession, LabView, Notification, Student, Trainer, UsageLedger,
)
from services import labs_board as lb
from services import labs_portal as lp
from services import outbox
from services.lab_agent import get_lab_agent
from services.quotas import college_usage
from tests.labs_contract import assert_matches
from tests.test_labs_v15_assessments import _running as _running_assessment  # noqa: F401
from tests.test_labs_v15_assessments import assessment  # noqa: F401  (fixture used by name)
from tests.test_labs_v15_assessments import _h

client = TestClient(app)
BASE = "/api/v1/labs"
PRIYA_ID, ARUN_ID = "std_priya_01", "trn_arun_01"
PRIYA = _h("usr_priya_01", "student")
CLASSMATE = _h("usr_cse_2_001_6c05", "student")
ARUN = _h("usr_arun_01", "trainer")
MEENA = _h("usr_meena_01", "trainer")                     # teaches other batches
KAVITHA = _h("usr_kavitha_01", "college_admin")
OTHER_TRAINER = _h("usr_other_01", "trainer", "col_other_999")
MADE = {"assessments": [], "approvals": []}


@pytest.fixture(autouse=True)
def fast_socket(monkeypatch):
    monkeypatch.setattr(lb, "EVENTS_POLL_SEC", 0.05)
    monkeypatch.setattr(lb, "RESOURCES_EVERY_SEC", 0.1)      # frames keep coming, so a missing one fails, never hangs


@pytest.fixture(autouse=True)
def clean():
    """No live lab for Priya before; everything made here is removed after."""
    since, since_utc = datetime.datetime.now() - datetime.timedelta(seconds=1), datetime.datetime.utcnow() - datetime.timedelta(seconds=1)
    _stop_live()
    yield
    db = SessionLocal()
    made = db.execute(select(LabSession.id).where((LabSession.student_id == PRIYA_ID) | (LabSession.trainer_id == ARUN_ID),
                                                  LabSession.started_at >= since, LabSession.idempotency_key.is_not(None))).scalars().all()
    for sid in made:
        get_lab_agent().stop(sid)
    db.execute(delete(LabView).where(LabView.session_id.in_(made or ["_"])))
    db.execute(delete(UsageLedger).where(UsageLedger.ref_id.in_(made or ["_"])))
    for aid in MADE["assessments"]:
        db.execute(delete(Notification).where(Notification.link == f"/student/labs/assessments/{aid}"))
        atts = db.execute(select(LabAssessmentAttempt.id).where(LabAssessmentAttempt.assessment_id == aid)).scalars().all()
        db.execute(delete(LabAssessmentAttempt).where(LabAssessmentAttempt.id.in_(atts or ["_"])))
        db.execute(delete(LabAssessmentTask).where(LabAssessmentTask.assessment_id == aid))
        db.execute(delete(LabAssessmentBatch).where(LabAssessmentBatch.assessment_id == aid))
        db.execute(delete(LabAssessment).where(LabAssessment.id == aid))
    db.execute(delete(LabSession).where(LabSession.id.in_(made or ["_"])))
    db.execute(delete(LabRequest).where(LabRequest.student_id == PRIYA_ID, LabRequest.requested_at >= since))
    db.execute(delete(LabApproval).where(LabApproval.id.in_(MADE["approvals"] or ["_"])))
    db.execute(delete(Notification).where(Notification.user_id.in_(["usr_priya_01", "usr_arun_01"]),
                                          Notification.created_at >= since_utc, Notification.kind == "lab"))
    db.commit()
    db.close()
    MADE["assessments"].clear()
    MADE["approvals"].clear()


def _stop_live():
    db = SessionLocal()
    for s in db.execute(select(LabSession).where(LabSession.student_id == PRIYA_ID, LabSession.status.in_(["starting", "running"]))).scalars():
        s.status, s.stopped_at, s.stop_reason = "stopped", datetime.datetime.now(), "user"
    db.commit()
    db.close()


def _drain():
    outbox.dispatch_pending(SessionLocal, limit=100_000)


def _practice(kind="linux"):
    r = client.post(f"{BASE}/lab-sessions", json={"kind": kind, "stopActive": True},
                    headers={**PRIYA, "Idempotency-Key": f"test-{uuid.uuid4().hex[:12]}"})
    assert r.status_code == 202, r.text
    _drain()
    return r.json()["sessionId"]


def _err(r, status, code):
    assert r.status_code == status, r.text
    assert r.json()["error"]["code"] == code, r.text


def _ticket(sid, headers=PRIYA):
    return client.get(f"{BASE}/lab-sessions/{sid}", headers=headers).json()["eventsTicket"]


def _until(ws, kind, where=lambda f: True, limit=400):
    """Frames up to and including the first `kind` frame that matches."""
    seen = []
    for _ in range(limit):
        frame = ws.receive_json()
        seen.append(frame)
        if frame["t"] == kind and where(frame):
            return frame
    raise AssertionError(f"no {kind} frame in {[f['t'] for f in seen][-20:]}")


def _batch(student_id=PRIYA_ID):
    db = SessionLocal()
    try:
        return db.get(Student, student_id).batch_id
    finally:
        db.close()


def _audited(action, entity_id):
    db = SessionLocal()
    try:
        return db.execute(select(AuditLog).where(AuditLog.action == action, AuditLog.entity_id == entity_id)).scalars().first() is not None
    finally:
        db.close()


def _path(ws_url):
    """ws://host/api/... -> /api/... (the test client has no host)."""
    return "/" + ws_url.split("://", 1)[1].split("/", 1)[1]


# ------------------------------------------------------------------ events socket and the trainer's live actions (L42)

@pytest.mark.link("L42")
def test_events_socket_carries_message_extend_and_stop():
    sid = _practice()
    view = client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()
    assert_matches(view, "LabSession")
    assert view["eventsTicket"] and view["resources"]["memLimitMb"] == 512

    with client.websocket_connect(f"{BASE}/lab-sessions/{sid}/events") as ws:
        ws.send_text(json.dumps({"t": "hello", "ticket": view["eventsTicket"]}))
        first = _until(ws, "state")
        assert first["session"]["state"] == "running" and first["session"]["sessionId"] == sid
        _until(ws, "resources")

        assert client.post(f"{BASE}/lab-sessions/{sid}/message", json={"text": "Check your PATH"}, headers=ARUN).status_code == 204
        msg = _until(ws, "trainer_message")
        assert msg == {"t": "trainer_message", "from": "Arun Kumar", "text": "Check your PATH"}

        r = client.post(f"{BASE}/lab-sessions/{sid}/extend-by-trainer", json={"minutes": 15, "reason": "Lab overran"}, headers=ARUN)
        assert r.status_code == 200, r.text
        assert_matches(r.json(), "LabSession")
        ext = _until(ws, "deadline_extended")
        assert (ext["addedMin"], ext["by"], ext["trainerName"]) == (15, "trainer", "Arun Kumar")
        assert ext["deadlineAt"] == r.json()["expiresAt"]

        assert client.get(f"{BASE}/lab-sessions/{sid}", headers=PRIYA).json()["trainerMessage"]["text"] == "Check your PATH"
        assert client.post(f"{BASE}/lab-sessions/{sid}/stop-by-trainer", json={"note": "Class is over"}, headers=ARUN).status_code == 202
        last = _until(ws, "state", lambda f: f["session"]["state"] == "stopped")["session"]
        assert (last["endReason"], last["endNote"], last["endedBy"]) == ("trainer_stop", "Class is over", "Arun Kumar")
        with pytest.raises(WebSocketDisconnect) as closed:
            ws.receive_json()
        assert closed.value.code == 1000
    assert _audited("lab_session.extend", sid) and _audited("lab.stop_by_trainer", sid)
    # stopping a stopped lab is not an error
    assert client.post(f"{BASE}/lab-sessions/{sid}/stop-by-trainer", json={}, headers=ARUN).status_code == 202


def test_events_socket_needs_the_sessions_own_ticket():
    sid = _practice()
    for ticket in ("nope", lp.events_ticket(LabSession(id="ls_someone_else"))):
        with client.websocket_connect(f"{BASE}/lab-sessions/{sid}/events") as ws:
            ws.send_text(json.dumps({"t": "hello", "ticket": ticket}))
            with pytest.raises(WebSocketDisconnect) as closed:
                ws.receive_json()
            assert closed.value.code == 4401


def test_idle_warning_comes_before_the_idle_stop():
    sid = _practice()
    db = SessionLocal()
    db.get(LabSession, sid).last_active_at = datetime.datetime.now() - datetime.timedelta(minutes=16)
    db.commit()
    db.close()
    with client.websocket_connect(f"{BASE}/lab-sessions/{sid}/events") as ws:
        ws.send_text(json.dumps({"t": "hello", "ticket": _ticket(sid)}))
        warn = _until(ws, "idle_warning")
        assert warn["idleMin"] == 16
        assert client.post(f"{BASE}/lab-sessions/{sid}/keepalive", headers=PRIYA).status_code == 204


@pytest.mark.link("L42")
def test_live_board_rows_and_guards():
    sid = _practice()
    batch = _batch()
    r = client.get(f"{BASE}/trainer/lab-board/live", headers=ARUN)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "LiveRow", many=True)
    row = next(x for x in r.json() if x["sessionId"] == sid)
    assert (row["studentId"], row["mode"], row["state"], row["beingViewed"]) == (PRIYA_ID, "practice", "running", False)
    assert row["leftMin"] > 0 and row["idleMin"] == 0
    assert any(x["sessionId"] == sid for x in client.get(f"{BASE}/trainer/lab-board/live?batchId={batch}", headers=ARUN).json())

    batches = client.get(f"{BASE}/trainer/batches", headers=ARUN).json()
    assert_matches(batches, "Batch", many=True)
    assert batch in [b["batchId"] for b in batches]

    _err(client.get(f"{BASE}/trainer/lab-board/live?batchId={batch}", headers=MEENA), 404, "NOT_FOUND")
    assert sid not in [x["sessionId"] for x in client.get(f"{BASE}/trainer/lab-board/live", headers=MEENA).json()]
    _err(client.post(f"{BASE}/lab-sessions/{sid}/message", json={"text": "hi"}, headers=MEENA), 404, "SESSION_NOT_FOUND")
    _err(client.post(f"{BASE}/lab-sessions/{sid}/stop-by-trainer", json={}, headers=MEENA), 404, "SESSION_NOT_FOUND")
    assert client.get(f"{BASE}/trainer/lab-board/live", headers=PRIYA).status_code == 403
    assert client.post(f"{BASE}/lab-sessions/{sid}/message", json={"text": "hi"}, headers=KAVITHA).status_code == 403
    assert client.get(f"{BASE}/trainer/lab-board/live", headers=OTHER_TRAINER).status_code == 404


@pytest.mark.link("L42")
def test_a_practice_lab_is_viewed_only_after_the_student_allows_it():
    sid = _practice()
    agent = get_lab_agent()
    agent.tap(sid, "term-1", "priya@irep-linux:~$ echo hello-view\r\nhello-view\r\n")
    home_before = dict(agent.machine(sid).home)
    _err(client.post(f"{BASE}/lab-sessions/{sid}/spectate-links", json={"mode": "read_only"}, headers=ARUN), 409, "VIEW_REQUEST_NEEDED")

    with client.websocket_connect(f"{BASE}/lab-sessions/{sid}/events") as ws:
        ws.send_text(json.dumps({"t": "hello", "ticket": _ticket(sid)}))
        _until(ws, "state")
        r = client.post(f"{BASE}/lab-sessions/{sid}/view-requests", json={"note": "Can I see your terminal?"}, headers=ARUN)
        assert r.status_code == 200, r.text
        assert_matches(r.json(), "ViewRequest")
        rid = r.json()["requestId"]
        ask = _until(ws, "view_request")
        assert (ask["requestId"], ask["trainerName"], ask["note"]) == (rid, "Arun Kumar", "Can I see your terminal?")
        assert client.get(f"{BASE}/lab-sessions/{sid}/view-requests/{rid}", headers=ARUN).json()["status"] == "pending"

        _err(client.post(f"{BASE}/view-requests/{rid}/respond", json={"accept": True}, headers=CLASSMATE), 404, "NOT_FOUND")
        assert client.post(f"{BASE}/view-requests/{rid}/respond", json={"accept": True}, headers=PRIYA).status_code == 204
        started = _until(ws, "spectate_started")
        assert (started["linkId"], started["trainerName"]) == (rid, "Arun Kumar")
        _err(client.post(f"{BASE}/view-requests/{rid}/respond", json={"accept": False}, headers=PRIYA), 409, "CONFLICT")

        got = client.get(f"{BASE}/lab-sessions/{sid}/view-requests/{rid}", headers=ARUN).json()
        assert_matches(got, "ViewRequest")
        assert got["status"] == "accepted" and got["link"]["readOnly"] is True
        assert next(x for x in client.get(f"{BASE}/trainer/lab-board/live", headers=ARUN).json() if x["sessionId"] == sid)["beingViewed"]

        with client.websocket_connect(_path(got["link"]["wsUrl"])) as view:
            view.send_text(json.dumps({"t": "hello", "ticket": got["link"]["ticket"]}))
            assert view.receive_json() == {"t": "ready", "readOnly": True}
            assert b"hello-view" in view.receive_bytes()
            view.send_bytes(b"rm -rf ~\r")                       # a view cannot type: dropped
            view.send_text(json.dumps({"t": "resize", "cols": 10, "rows": 2}))
        assert agent.machine(sid).home == home_before

        assert client.delete(f"{BASE}/lab-sessions/{sid}/spectate-links/{rid}", headers=ARUN).status_code == 204
        assert _until(ws, "spectate_ended")["linkId"] == rid
    assert _audited("lab.spectate_start", sid) and _audited("lab.view_request", sid)

    # declined, and unanswered for a minute (expired)
    rid = client.post(f"{BASE}/lab-sessions/{sid}/view-requests", json={}, headers=ARUN).json()["requestId"]
    assert client.post(f"{BASE}/view-requests/{rid}/respond", json={"accept": False}, headers=PRIYA).status_code == 204
    assert client.get(f"{BASE}/lab-sessions/{sid}/view-requests/{rid}", headers=ARUN).json()["status"] == "declined"
    rid = client.post(f"{BASE}/lab-sessions/{sid}/view-requests", json={}, headers=ARUN).json()["requestId"]
    db = SessionLocal()
    db.get(LabView, rid).requested_at -= datetime.timedelta(minutes=2)
    db.commit()
    db.close()
    assert client.get(f"{BASE}/lab-sessions/{sid}/view-requests/{rid}", headers=ARUN).json()["status"] == "expired"
    _err(client.post(f"{BASE}/view-requests/{rid}/respond", json={"accept": True}, headers=PRIYA), 409, "CONFLICT")


@pytest.mark.link("L42")
def test_two_view_requests_at_the_same_moment_share_one_row(monkeypatch):
    """The API's check runs before either request is saved, so both can miss each other: the partial unique index
    (uq_lab_views_one_pending) decides and the loser returns the winner's request."""
    sid = _practice()
    first = client.post(f"{BASE}/lab-sessions/{sid}/view-requests", json={}, headers=ARUN).json()["requestId"]

    real, calls = lb._open_view_request, []
    def missed_the_first(db, s, trainer):              # the second request's check ran before the first was saved
        calls.append(1)
        return None if len(calls) == 1 else real(db, s, trainer)
    monkeypatch.setattr(lb, "_open_view_request", missed_the_first)

    r = client.post(f"{BASE}/lab-sessions/{sid}/view-requests", json={}, headers=ARUN)
    assert r.status_code == 200, r.text
    assert r.json() == {"requestId": first, "status": "pending"} and len(calls) == 2
    db = SessionLocal()
    try:
        assert db.scalars(select(LabView.id).where(LabView.session_id == sid, LabView.status == "pending")).all() == [first]
    finally:
        db.close()
    assert client.post(f"{BASE}/view-requests/{first}/respond", json={"accept": True}, headers=PRIYA).status_code == 204
    assert client.get(f"{BASE}/lab-sessions/{sid}/view-requests/{first}", headers=ARUN).json()["status"] == "accepted"


def test_a_new_view_request_replaces_one_that_ran_out_of_time():
    """An unanswered request past its minute is still 'pending' in the table until read; asking again expires it
    before the new row is saved, so the unique index does not refuse the new one."""
    sid = _practice()
    old = client.post(f"{BASE}/lab-sessions/{sid}/view-requests", json={}, headers=ARUN).json()["requestId"]
    db = SessionLocal()
    db.get(LabView, old).requested_at -= datetime.timedelta(minutes=2)
    db.commit()
    db.close()
    new = client.post(f"{BASE}/lab-sessions/{sid}/view-requests", json={}, headers=ARUN).json()["requestId"]
    assert new != old
    db = SessionLocal()
    try:
        assert (db.get(LabView, old).status, db.get(LabView, new).status) == ("expired", "pending")
    finally:
        db.close()


@pytest.mark.link("L42")
def test_assessment_view_broadcast_and_stop(assessment):  # noqa: F811
    sid = _running_assessment(assessment)
    try:
        r = client.post(f"{BASE}/lab-sessions/{sid}/spectate-links", json={"mode": "read_only"}, headers=ARUN)
        assert r.status_code == 200, r.text
        assert_matches(r.json(), "SpectateLink")
        link = r.json()
        with client.websocket_connect(f"{BASE}/lab-sessions/{sid}/events") as ws:
            ws.send_text(json.dumps({"t": "hello", "ticket": _ticket(sid)}))
            assert _until(ws, "spectate_started")["linkId"] == link["linkId"]          # a reload still shows the banner
            before = client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["deadlineAt"]
            batch = _batch()
            _err(client.post(f"{BASE}/trainer/batches/{batch}/broadcast", json={}, headers=ARUN), 409, "CONFLICT")
            _err(client.post(f"{BASE}/trainer/batches/{batch}/broadcast", json={"text": "x"}, headers=MEENA), 404, "NOT_FOUND")
            assert client.post(f"{BASE}/trainer/batches/{batch}/broadcast", json={"text": "Ten more minutes", "addMinutes": 10},
                               headers=ARUN).status_code == 204
            frame = _until(ws, "broadcast")
            assert frame == {"t": "broadcast", "from": "Arun Kumar", "text": "Ten more minutes", "addMinutes": 10}
            after = client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["deadlineAt"]
            moved = datetime.datetime.fromisoformat(after) - datetime.datetime.fromisoformat(before)
            assert moved == datetime.timedelta(minutes=10)
        assert _audited("lab.broadcast", batch)

        # stopping an assessment interrupts the attempt; the trainer then resolves it (L41)
        assert client.post(f"{BASE}/lab-sessions/{sid}/stop-by-trainer", json={"note": "Wrong lab"}, headers=ARUN).status_code == 202
        assert client.get(f"{BASE}/assessments/{assessment}", headers=PRIYA).json()["state"] == "interrupted"
    finally:
        db = SessionLocal()
        db.execute(delete(LabView).where(LabView.session_id == sid))
        db.commit()
        db.close()


# ------------------------------------------------------------------ builder, test run, publish (L40)

def _def(batch, **over):
    t = datetime.datetime.now().astimezone()
    body = {
        "title": "Board test: users and folders", "kind": "linux", "batchIds": [batch], "briefMd": "Make a user.",
        "setupScript": "mkdir -p work", "opensAt": (t - datetime.timedelta(minutes=5)).isoformat(),
        "closesAt": (t + datetime.timedelta(days=1)).isoformat(), "timeLimitMin": 30, "selfChecksAllowed": 2, "status": "draft",
        "tasks": [
            {"ordinal": 1, "textMd": "Create the user `ravi`.", "points": 10,
             "check": {"type": "user_exists", "params": {"user": "ravi"}, "timeoutSec": 10}, "failMessage": "No user ravi."},
            {"ordinal": 2, "textMd": "Keep `~/work`.", "points": 5,
             "check": {"type": "script", "params": {}, "script": "test -d ~/work"}, "failMessage": "~/work is gone."},
        ],
    }
    body.update(over)
    return body


def _other_batch():
    db = SessionLocal()
    try:
        arun = db.get(Trainer, ARUN_ID)
        mine = get_trainer_batch_ids(arun, db)
        return db.execute(select(Batch.id).where(Batch.college_id == "col_demo_001", Batch.id.not_in(mine))).scalars().first()
    finally:
        db.close()


@pytest.mark.link("L40")
def test_builder_test_run_and_publish():
    batch = _batch()
    r = client.post(f"{BASE}/trainer/assessments", json=_def(batch), headers=ARUN)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "AssessmentDef")
    d = r.json()
    aid = d["assessmentId"]
    MADE["assessments"].append(aid)
    assert d["status"] == "draft" and [t["ordinal"] for t in d["tasks"]] == [1, 2] and all(t["taskId"] for t in d["tasks"])
    assert aid not in [a["assessmentId"] for a in client.get(f"{BASE}/me/assessments", headers=PRIYA).json()]   # drafts stay hidden
    _err(client.get(f"{BASE}/assessments/{aid}", headers=PRIYA), 404, "NOT_FOUND")

    bad = _def(batch)
    bad["tasks"][0]["check"]["params"] = {}
    _err(client.post(f"{BASE}/trainer/assessments", json=bad, headers=ARUN), 409, "CONFLICT")
    _err(client.post(f"{BASE}/trainer/assessments", json=_def(batch, closesAt=_def(batch)["opensAt"]), headers=ARUN), 409, "CONFLICT")
    other = _other_batch()
    if other:
        _err(client.post(f"{BASE}/trainer/assessments", json=_def(other), headers=ARUN), 404, "NOT_FOUND")
    _err(client.get(f"{BASE}/trainer/assessments/{aid}", headers=MEENA), 404, "NOT_FOUND")
    assert client.get(f"{BASE}/trainer/assessments/{aid}", headers=PRIYA).status_code == 403

    d["title"] = "Board test: users"
    r = client.put(f"{BASE}/trainer/assessments/{aid}", json=d, headers=ARUN)
    assert r.status_code == 200 and r.json()["title"] == "Board test: users"
    assert [t["taskId"] for t in r.json()["tasks"]] == [t["taskId"] for t in d["tasks"]]        # tasks kept, not re-made

    # the test run: the trainer's own machine with the setup script, read through the usual session routes
    r = client.post(f"{BASE}/trainer/assessments/{aid}/test-run", headers=ARUN)
    assert r.status_code == 202, r.text
    assert_matches(r.json(), "LabSession")
    psid = r.json()["sessionId"]
    assert r.json()["mode"] == "preview"
    _err(client.post(f"{BASE}/trainer/assessments/{aid}/test-run/checks", headers=ARUN), 409, "CONFLICT")   # still starting
    _drain()
    s = client.get(f"{BASE}/lab-sessions/{psid}", headers=ARUN).json()
    assert s["state"] == "running" and s["terminals"]
    assert client.post(f"{BASE}/lab-sessions/{psid}/terminals", json={"terminalId": "term-1"}, headers=ARUN).status_code == 200
    _err(client.get(f"{BASE}/lab-sessions/{psid}", headers=PRIYA), 404, "SESSION_NOT_FOUND")
    _err(client.get(f"{BASE}/lab-sessions/{psid}", headers=MEENA), 404, "SESSION_NOT_FOUND")

    r = client.post(f"{BASE}/trainer/assessments/{aid}/test-run/checks", headers=ARUN)
    assert r.status_code == 200, r.text
    assert [t["status"] for t in r.json()["tasks"]] == ["fail", "pass"]
    assert client.get(f"{BASE}/trainer/assessments/{aid}", headers=ARUN).json()["lastTestRunOk"] is False
    get_lab_agent().shell(psid, "term-1").run("sudo useradd -m ravi")
    assert [t["status"] for t in client.post(f"{BASE}/trainer/assessments/{aid}/test-run/checks", headers=ARUN).json()["tasks"]] == ["pass", "pass"]
    assert client.get(f"{BASE}/trainer/assessments/{aid}", headers=ARUN).json()["lastTestRunOk"] is True

    # publish: it appears for the batch, each student is told
    r = client.post(f"{BASE}/trainer/assessments/{aid}/publish", headers=ARUN)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "AssessmentDef")
    assert r.json()["status"] == "open"
    mine = next(a for a in client.get(f"{BASE}/me/assessments", headers=PRIYA).json() if a["assessmentId"] == aid)
    assert_matches(mine, "AssessmentForStudent")
    assert mine["state"] == "open" and mine["setBy"] == "Arun Kumar" and "setupScript" not in mine
    db = SessionLocal()
    told = db.execute(select(Notification).where(Notification.user_id == "usr_priya_01",
                                                 Notification.link == f"/student/labs/assessments/{aid}")).scalars().first()
    db.close()
    assert told is not None and told.title_en == "New lab assessment: Board test: users"
    assert _audited("lab_assessment.publish", aid)
    _err(client.post(f"{BASE}/trainer/assessments/{aid}/publish", headers=ARUN), 409, "CONFLICT")
    _err(client.put(f"{BASE}/trainer/assessments/{aid}", json=d, headers=ARUN), 409, "CONFLICT")              # locked once open

    summaries = client.get(f"{BASE}/trainer/assessments", headers=ARUN).json()
    assert_matches(summaries, "AssessmentSummary", many=True)
    mine = next(a for a in summaries if a["assessmentId"] == aid)
    assert (mine["status"], mine["tasks"], mine["points"], mine["submitted"]) == ("open", 2, 15, 0) and mine["total"] > 0
    assert aid not in [a["assessmentId"] for a in client.get(f"{BASE}/trainer/assessments", headers=MEENA).json()]

    templates = client.get(f"{BASE}/assessment-check-templates", headers=ARUN).json()
    assert_matches(templates, "CheckTemplate", many=True)
    assert len(templates) == 16
    assert client.get(f"{BASE}/assessment-check-templates", headers=PRIYA).status_code == 403


# ------------------------------------------------------------------ requests

def test_extra_time_and_multi_node_requests():
    r = client.post(f"{BASE}/me/lab-requests", json={"type": "extra_time", "reason": "Project deadline", "extraMin": 60}, headers=PRIYA)
    assert r.status_code == 201, r.text
    assert_matches(r.json(), "LabRequest")
    rid = r.json()["requestId"]
    assert (r.json()["status"], r.json()["extraMin"]) == ("pending", 60)
    _err(client.post(f"{BASE}/me/lab-requests", json={"type": "extra_time", "reason": "again"}, headers=PRIYA), 409, "CONFLICT")
    assert client.post(f"{BASE}/me/lab-requests", json={"type": "extra_time", "reason": "x", "extraMin": 10}, headers=PRIYA).status_code == 422

    pending = client.get(f"{BASE}/trainer/lab-requests?status=pending", headers=ARUN).json()
    assert_matches(pending, "LabRequest", many=True)
    mine = next(x for x in pending if x["requestId"] == rid)
    assert mine["meta"]["weeklyLimitMin"] == settings.LAB_WEEKLY_PRACTICE_MIN
    assert rid not in [x["requestId"] for x in client.get(f"{BASE}/trainer/lab-requests", headers=MEENA).json()]
    _err(client.patch(f"{BASE}/trainer/lab-requests/{rid}", json={"decision": "approve"}, headers=MEENA), 404, "NOT_FOUND")
    assert client.get(f"{BASE}/trainer/lab-requests", headers=PRIYA).status_code == 403

    r = client.patch(f"{BASE}/trainer/lab-requests/{rid}", json={"decision": "approve", "extraMin": 90, "note": "Good luck"}, headers=ARUN)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "LabRequest")
    assert (r.json()["status"], r.json()["extraMin"], r.json()["note"]) == ("approved", 90, "Good luck") and r.json()["expiresAt"]
    assert client.get(f"{BASE}/me/lab-usage", headers=PRIYA).json()["weekly"]["limitMin"] == settings.LAB_WEEKLY_PRACTICE_MIN + 90
    assert _audited("lab_request.approve", rid)
    _err(client.patch(f"{BASE}/trainer/lab-requests/{rid}", json={"decision": "deny"}, headers=ARUN), 409, "CONFLICT")
    assert any(x["requestId"] == rid for x in client.get(f"{BASE}/me/lab-requests", headers=PRIYA).json())

    # an approved multi-node request: the next Docker & K8s lab has worker nodes
    r = client.post(f"{BASE}/me/lab-requests", json={"type": "multi_node", "reason": "HA practice"}, headers=PRIYA)
    assert r.status_code == 201, r.text
    assert r.json()["meta"] == {"vcpu": 4, "memGb": 6, "durationMin": 120}
    assert client.patch(f"{BASE}/trainer/lab-requests/{r.json()['requestId']}", json={"decision": "approve"}, headers=ARUN).status_code == 200
    sid = _practice("docker_k8s")
    nodes = client.get(f"{BASE}/lab-sessions/{sid}/cluster", headers=PRIYA).json()["nodes"]
    assert len(nodes) == 3
    assert "irep-worker-2" in get_lab_agent().shell(sid, "term-1").run("kubectl get nodes")


def test_cyber_range_requests_keep_the_l08_rules():
    r = client.post(f"{BASE}/me/lab-requests", json={"type": "cyber_range", "reason": "CTF practice"}, headers=PRIYA)
    if r.status_code == 409:
        assert r.json()["error"]["message"] in ("Cyber Range is not open for your college.",
                                                "You already have a request waiting for your trainer.")
        return
    assert r.status_code == 201, r.text
    MADE["approvals"].append(r.json()["requestId"])
    assert r.json()["meta"]["rulesSigned"] is False
    rid = r.json()["requestId"]
    _err(client.patch(f"{BASE}/trainer/lab-requests/{rid}", json={"decision": "deny"}, headers=ARUN), 409, "CONFLICT")
    r = client.patch(f"{BASE}/trainer/lab-requests/{rid}", json={"decision": "deny", "note": "Sign the rules first"}, headers=ARUN)
    assert r.status_code == 200 and r.json()["status"] == "denied" and r.json()["note"] == "Sign the rules first"
    assert _audited("lab.access_denied", rid)


# ------------------------------------------------------------------ usage (L43)

@pytest.mark.link("L43")
def test_usage_counts_practice_and_assessment_minutes():
    db = SessionLocal()
    labs = lp.lab_items(db, "col_demo_001")
    t = datetime.datetime.now()
    period = t.strftime("%Y-%m")
    billed_before = college_usage(db, "col_demo_001", period)["usage"]["lab_minutes"]["used"]
    made = []
    for mode, kind, ago in (("practice", "linux", 50), ("assessment", "docker_k8s", 40)):
        s = LabSession(id=f"ls_test_{uuid.uuid4().hex[:12]}", college_id="col_demo_001", lab_id=labs[kind].id, student_id=PRIYA_ID,
                       status="running", provider="fake", mode=mode, idempotency_key=f"test-{uuid.uuid4().hex[:12]}",
                       started_at=t - datetime.timedelta(minutes=ago), expires_at=t + datetime.timedelta(minutes=60),
                       last_active_at=t)
        db.add(s)
        db.flush()
        lp.stop(db, s, "user")
        made.append(s.id)
    db.commit()
    ledger = {u.kind: u.amount for u in db.execute(select(UsageLedger).where(UsageLedger.ref_id.in_(made))).scalars()}
    billed_after = college_usage(db, "col_demo_001", period)["usage"]["lab_minutes"]["used"]
    db.close()
    if (t - datetime.timedelta(minutes=50)).month == t.month:      # the sessions started inside this month
        assert ledger == {"lab_minutes": 50.0, "lab_minutes_assessment": 40.0}
        assert billed_after - billed_before == 50                 # assessment minutes are never billed (rule 4)

    r = client.get(f"{BASE}/trainer/lab-board/usage?batchId={_batch()}", headers=ARUN)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "BatchUsage")
    u = r.json()
    me = next(x for x in u["byStudent"] if x["studentId"] == PRIYA_ID)
    assert me["practiceMin"] >= 50 and me["assessmentMin"] >= 40 and me["weeklyLimitMin"] >= settings.LAB_WEEKLY_PRACTICE_MIN
    assert len(u["perDay"]) == 7 and u["perDay"][-1]["date"] == t.date().isoformat()
    assert u["launches"] >= 2 and u["peak"]["count"] >= 1 and u["monthHours"] >= 1.5
    _err(client.get(f"{BASE}/trainer/lab-board/usage?batchId={_batch()}", headers=MEENA), 404, "NOT_FOUND")
    assert client.get(f"{BASE}/trainer/lab-board/usage", headers=PRIYA).status_code == 403
    assert client.get(f"{BASE}/trainer/lab-board/usage", headers=OTHER_TRAINER).status_code == 404
