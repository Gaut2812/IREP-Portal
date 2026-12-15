"""Labs v1.5 contract, slice 3 (plan M3): terminals. A grant with a one-minute ticket
(POST /lab-sessions/{id}/terminals), and with the fake lab-agent the API's own terminal socket
(labs.ws.md §2: hello with the ticket, ready, binary data both ways, ping/pong)."""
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

from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import LabSession, UsageLedger
from services import outbox
from services.lab_agent_fake.shell import Shell
from services.labs_portal import terminal_ticket
from tests.labs_contract import assert_matches

client = TestClient(app)
BASE = "/api/v1/labs"
PRIYA_ID = "std_priya_01"
WS = "/api/v1/labs/fake-agent/terminal"


def _h(sub, role, college_id="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token({"sub": sub, "role": role, "college_id": college_id, "name": sub})}


PRIYA = _h("usr_priya_01", "student")


@pytest.fixture(autouse=True)
def clean():
    since = datetime.datetime.now() - datetime.timedelta(seconds=1)
    db = SessionLocal()
    for s in db.execute(select(LabSession).where(LabSession.student_id == PRIYA_ID, LabSession.status.in_(["starting", "running"]),
                                                 LabSession.mode == "practice")).scalars():
        s.status, s.stopped_at, s.stop_reason = "stopped", datetime.datetime.now(), "user"
    db.commit()
    db.close()
    yield
    db = SessionLocal()
    made = db.execute(select(LabSession.id).where(LabSession.student_id == PRIYA_ID, LabSession.started_at >= since,
                                                  LabSession.idempotency_key.is_not(None))).scalars().all()
    if made:
        db.execute(delete(UsageLedger).where(UsageLedger.ref_id.in_(made)))
        db.execute(delete(LabSession).where(LabSession.id.in_(made)))
    db.commit()
    db.close()


def _running_lab(kind="linux"):
    r = client.post(f"{BASE}/lab-sessions", json={"kind": kind, "stopActive": True},
                    headers={**PRIYA, "Idempotency-Key": f"test-{uuid.uuid4().hex[:12]}"})
    assert r.status_code == 202, r.text
    outbox.dispatch_pending(SessionLocal, limit=100_000)
    return client.get(f"{BASE}/lab-sessions/{r.json()['sessionId']}", headers=PRIYA).json()


def _type(ws, text):
    ws.send_bytes(text.encode())
    out = ""
    while not out.rstrip().endswith("$"):
        out += ws.receive_bytes().decode()
    return out


def test_a_running_lab_comes_with_terminal_1_and_a_grant_matches_the_contract():
    s = _running_lab()
    assert s["terminals"] == [{"terminalId": "term-1", "name": "Terminal 1"}]
    r = client.post(f"{BASE}/lab-sessions/{s['sessionId']}/terminals", json={"terminalId": "term-1"}, headers=PRIYA)
    assert r.status_code == 200
    g = r.json()
    assert_matches(g, "TerminalGrant")
    assert (g["terminalId"], g["adapter"], g["expiresIn"]) == ("term-1", "agent", 60)
    assert g["wsUrl"].startswith("ws://") and g["wsUrl"].endswith(WS)
    assert g["ticket"] not in g["wsUrl"]                           # the ticket goes in the hello frame only

    second = client.post(f"{BASE}/lab-sessions/{s['sessionId']}/terminals", json={"name": "logs"}, headers=PRIYA).json()
    assert second["terminalId"] == "term-2"
    names = [t["name"] for t in client.get(f"{BASE}/lab-sessions/{s['sessionId']}", headers=PRIYA).json()["terminals"]]
    assert names == ["Terminal 1", "logs"]
    assert client.delete(f"{BASE}/lab-sessions/{s['sessionId']}/terminals/term-2", headers=PRIYA).status_code == 204
    missing = client.post(f"{BASE}/lab-sessions/{s['sessionId']}/terminals", json={"terminalId": "term-2"}, headers=PRIYA)
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "NOT_FOUND"


def test_the_terminal_socket_runs_a_shell_on_the_home_folder():
    s = _running_lab()
    g = client.post(f"{BASE}/lab-sessions/{s['sessionId']}/terminals", json={"terminalId": "term-1"}, headers=PRIYA).json()
    with client.websocket_connect(WS) as ws:
        ws.send_text(json.dumps({"t": "hello", "ticket": g["ticket"], "cols": 120, "rows": 32}))
        assert json.loads(ws.receive_text()) == {"t": "ready", "readOnly": False}
        welcome = ws.receive_bytes().decode()
        assert "Welcome to Ubuntu 24.04.1 LTS (IREP practice lab)" in welcome and "priya@irep-linux" in welcome
        out = _type(ws, "mkdir -p work && cd work && echo hello lab > note.txt && cat note.txt\r")
        assert "hello lab" in out and "~/work" in out
        assert "No such file or directory" in _type(ws, "cat nope.txt\r")
        assert "Permission denied" in _type(ws, "cat /etc/shadow\r")
        ws.send_text(json.dumps({"t": "ping", "ts": 12.5}))
        assert json.loads(ws.receive_text()) == {"t": "pong", "ts": 12.5}
    # the file is in the practice home, so the next lab has it
    client.delete(f"{BASE}/lab-sessions/{s['sessionId']}", headers=PRIYA)
    outbox.dispatch_pending(SessionLocal, limit=100_000)
    s2 = _running_lab()
    g2 = client.post(f"{BASE}/lab-sessions/{s2['sessionId']}/terminals", json={"terminalId": "term-1"}, headers=PRIYA).json()
    with client.websocket_connect(WS) as ws:
        ws.send_text(json.dumps({"t": "hello", "ticket": g2["ticket"]}))
        ws.receive_text()
        ws.receive_bytes()
        assert "hello lab" in _type(ws, "cat ~/work/note.txt\r")


def test_bad_tickets_and_ended_labs_are_refused():
    with client.websocket_connect(WS) as ws:
        ws.send_text(json.dumps({"t": "hello", "ticket": "not-a-ticket"}))
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_text()
        assert e.value.code == 4401
    # an access token is not a ticket
    with client.websocket_connect(WS) as ws:
        ws.send_text(json.dumps({"t": "hello", "ticket": PRIYA["Authorization"].split()[1]}))
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_text()
        assert e.value.code == 4401
    s = _running_lab()
    db = SessionLocal()
    ticket = terminal_ticket(db.get(LabSession, s["sessionId"]), "term-1")
    db.close()
    client.delete(f"{BASE}/lab-sessions/{s['sessionId']}", headers=PRIYA)
    with client.websocket_connect(WS) as ws:
        ws.send_text(json.dumps({"t": "hello", "ticket": ticket}))
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_text()
        assert e.value.code == 4404


def test_terminal_grants_are_the_owners_only():
    s = _running_lab()
    other = _h("usr_cse_2_001_6c05", "student")
    r = client.post(f"{BASE}/lab-sessions/{s['sessionId']}/terminals", json={}, headers=other)
    assert r.status_code == 404 and r.json()["error"]["code"] == "SESSION_NOT_FOUND"
    assert client.post(f"{BASE}/lab-sessions/{s['sessionId']}/terminals", json={}, headers=_h("usr_other_01", "student", "col_other_999")).status_code == 404
    assert client.post(f"{BASE}/lab-sessions/{s['sessionId']}/terminals", json={}, headers=_h("usr_arun_01", "trainer")).status_code == 404
    assert client.post(f"{BASE}/lab-sessions/{s['sessionId']}/terminals", json={},
                       headers=_h("usr_kavitha_01", "college_admin")).status_code == 403


def test_shell_line_editing_and_chains():
    home = {"notes.md": "# Notes\n", "projects/.keep": ""}
    sh = Shell(home, "priya", "irep-linux", "Welcome")
    assert "\b \b" in sh.input("lx\x7f")                          # Backspace rubs out
    assert "notes.md" in sh.input("s\r") and "projects" in sh.input("ls\r")
    assert "^C" in sh.input("rm -r projects\x03")                 # Ctrl+C drops the line
    assert "projects" in sh.run("ls")
    assert sh.run("cd nowhere && echo never").startswith("bash: cd: nowhere")
    assert sh.run("false_cmd ; echo after").endswith("after")
    sh.run("echo one > a.txt; echo two >> a.txt")
    assert home["a.txt"] == "one\ntwo\n"
    assert sh.run("cd ..") == "bash: cd: ..: Permission denied"   # never leaves the home folder
