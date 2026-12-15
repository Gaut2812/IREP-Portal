"""Labs v1.5 contract, slice 4 (plan M4): the home folder. Tree, read and save (1 MB), upload (10 MB) and
folder upload (100 MB / 2,000 files, onClash), downloads (file, folder, home, saved home), 60-second signed
links, and /changes for the browser's folder link. Transfers are off in assessment sessions."""
import datetime
import hashlib
import io
import sys
import uuid
import zipfile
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
from models.schema import LabSession, UsageLedger
from services import labs_portal as lp
from services import outbox
from services.lab_agent import get_lab_agent
from tests.labs_contract import assert_matches

client = TestClient(app)
BASE = "/api/v1/labs"
PRIYA_ID = "std_priya_01"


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
    for sid in made:
        get_lab_agent().stop(sid)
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
    return r.json()["sessionId"]


def _url(sid, path):
    return f"{BASE}/lab-sessions/{sid}{path}"


def _err(r, status, code):
    assert r.status_code == status, r.text
    assert r.json()["error"]["code"] == code, r.text


def test_tree_read_and_save_round_trip():
    sid = _running_lab()
    r = client.get(_url(sid, "/tree"), headers=PRIYA)
    assert r.status_code == 200
    assert_matches(r.json(), "Tree")
    names = [(e["name"], e["type"]) for e in r.json()["entries"]]
    assert names[0] == ("projects", "dir") and ("notes.md", "file") in names      # folders first, .keep hidden

    folder = f"m4-{uuid.uuid4().hex[:6]}"
    r = client.put(_url(sid, "/files"), params={"path": f"{folder}/hello.sh"}, content="echo hi\n".encode(),
                   headers={**PRIYA, "Content-Type": "text/plain"})
    assert r.status_code == 204, r.text                                            # parent folders are made
    r = client.get(_url(sid, "/files"), params={"path": f"~/{folder}/hello.sh"}, headers=PRIYA)
    assert r.status_code == 200 and r.text == "echo hi\n" and r.headers["content-type"].startswith("text/plain")
    entry = client.get(_url(sid, "/tree"), params={"path": folder}, headers=PRIYA).json()["entries"][0]
    assert entry["name"] == "hello.sh" and entry["sizeBytes"] == 8 and entry["mtime"]


def test_paths_outside_home_missing_ones_and_size_limits():
    sid = _running_lab()
    _err(client.get(_url(sid, "/tree"), params={"path": "../etc"}, headers=PRIYA), 404, "NOT_FOUND")
    _err(client.get(_url(sid, "/tree"), params={"path": "nope"}, headers=PRIYA), 404, "NOT_FOUND")
    _err(client.get(_url(sid, "/files"), params={"path": "../../etc/passwd"}, headers=PRIYA), 404, "NOT_FOUND")
    _err(client.get(_url(sid, "/files"), params={"path": "projects"}, headers=PRIYA), 404, "NOT_FOUND")
    _err(client.put(_url(sid, "/files"), params={"path": "../x"}, content=b"x", headers=PRIYA), 404, "NOT_FOUND")
    _err(client.put(_url(sid, "/files"), params={"path": "notes.md/x"}, content=b"x", headers=PRIYA), 404, "NOT_FOUND")

    big = b"a" * (lp.MAX_EDIT_BYTES + 1)
    _err(client.put(_url(sid, "/files"), params={"path": "big.txt"}, content=big, headers=PRIYA), 413, "FILE_TOO_LARGE")
    get_lab_agent().write_bytes(sid, "big-read.txt", big)                         # e.g. made in the terminal
    _err(client.get(_url(sid, "/files"), params={"path": "big-read.txt"}, headers=PRIYA), 413, "FILE_TOO_LARGE")


def test_a_full_home_folder_refuses_saves_and_uploads(monkeypatch):
    sid = _running_lab()
    monkeypatch.setattr(lp, "HOME_LIMIT_BYTES", 10)
    r = client.put(_url(sid, "/files"), params={"path": "q.txt"}, content=b"x" * 20, headers=PRIYA)
    _err(r, 507, "HOME_QUOTA_FULL")
    assert r.json()["error"]["message"] == "Your home folder is full (2 GB)."
    _err(client.post(_url(sid, "/upload"), files={"file": ("q.bin", b"x" * 20)}, headers=PRIYA), 507, "HOME_QUOTA_FULL")


def test_upload_keeps_bytes_and_refuses_a_clash_or_a_big_file():
    sid = _running_lab()
    name = f"pic-{uuid.uuid4().hex[:6]}.bin"
    data = bytes(range(256))                                                       # not UTF-8: must survive
    r = client.post(_url(sid, "/upload"), params={"path": "projects"}, files={"file": (name, data)}, headers=PRIYA)
    assert r.status_code == 204, r.text
    r = client.get(_url(sid, "/download-file"), params={"path": f"projects/{name}"}, headers=PRIYA)
    assert r.status_code == 200 and r.content == data
    assert name in r.headers["content-disposition"] and r.headers["content-type"] == "application/octet-stream"

    r = client.post(_url(sid, "/upload"), params={"path": "projects"}, files={"file": (name, b"again")}, headers=PRIYA)
    _err(r, 409, "CONFLICT")
    assert r.json()["error"]["message"] == f"{name} already exists."
    big = b"x" * (lp.MAX_UPLOAD_BYTES + 1)
    _err(client.post(_url(sid, "/upload"), files={"file": ("big.bin", big)}, headers=PRIYA), 413, "FILE_TOO_LARGE")
    _err(client.post(_url(sid, "/upload"), params={"path": "../.."}, files={"file": ("x.txt", b"x")}, headers=PRIYA), 404, "NOT_FOUND")


def test_folder_upload_skips_clashes_and_bad_paths_or_keeps_both():
    sid = _running_lab()
    root = f"site-{uuid.uuid4().hex[:6]}"
    parts = [("files", (f"{root}/index.html", b"<h1>hi</h1>")), ("files", (f"{root}/css/app.css", b"body{}")),
             ("files", (f"{root}/../../escape.txt", b"in")), ("files", ("notes.md/under-a-file.txt", b"no"))]
    r = client.post(_url(sid, "/upload-batch"), files=parts, headers=PRIYA)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "UploadBatchResult")
    assert r.json() == {"saved": 3, "skipped": [{"path": "notes.md/under-a-file.txt", "reason": "outside_home"}]}
    assert client.get(_url(sid, "/files"), params={"path": f"{root}/css/app.css"}, headers=PRIYA).text == "body{}"
    # ".." segments become "_", as in the mock: the part lands inside the folder, never above it
    assert client.get(_url(sid, "/files"), params={"path": f"{root}/_/_/escape.txt"}, headers=PRIYA).text == "in"

    again = [("files", (f"{root}/index.html", b"v2"))]
    r = client.post(_url(sid, "/upload-batch"), files=again, headers=PRIYA)                         # default: skip
    assert r.json() == {"saved": 0, "skipped": [{"path": f"{root}/index.html", "reason": "clash"}]}
    r = client.post(_url(sid, "/upload-batch"), files=again, data={"onClash": "keep_both"}, headers=PRIYA)
    assert r.json()["saved"] == 1
    assert client.get(_url(sid, "/files"), params={"path": f"{root}/index (2).html"}, headers=PRIYA).text == "v2"
    client.post(_url(sid, "/upload-batch"), files=again, data={"onClash": "keep_both"}, headers=PRIYA)
    assert client.get(_url(sid, "/files"), params={"path": f"{root}/index (3).html"}, headers=PRIYA).status_code == 200
    r = client.post(_url(sid, "/upload-batch"), files=again, data={"onClash": "replace"}, headers=PRIYA)
    assert r.json() == {"saved": 1, "skipped": []}
    assert client.get(_url(sid, "/files"), params={"path": f"{root}/index.html"}, headers=PRIYA).text == "v2"


def test_folder_upload_limits(monkeypatch):
    sid = _running_lab()
    monkeypatch.setattr(lp, "MAX_BATCH_FILES", 2)
    parts = [("files", (f"f{i}.txt", b"x")) for i in range(3)]
    r = client.post(_url(sid, "/upload-batch"), files=parts, headers=PRIYA)
    _err(r, 413, "FILE_TOO_LARGE")
    assert r.json()["error"]["message"] == "A folder upload can be at most 100 MB and 2,000 files."


def test_downloads_zip_the_folder_and_the_home():
    sid = _running_lab()
    root = f"zip-{uuid.uuid4().hex[:6]}"
    agent = get_lab_agent()
    agent.write_bytes(sid, f"{root}/a.txt", b"A")
    agent.write_bytes(sid, f"{root}/sub/b.txt", b"B")
    r = client.get(_url(sid, "/download-folder"), params={"path": root}, headers=PRIYA)
    assert r.status_code == 200 and r.headers["content-type"] == "application/zip"
    assert f'filename="{root}.zip"' in r.headers["content-disposition"]
    z = zipfile.ZipFile(io.BytesIO(r.content))
    assert sorted(z.namelist()) == ["a.txt", "sub/b.txt"] and z.read("sub/b.txt") == b"B"

    agent.shell(sid, "term-1").input(f"mkdir {root}-empty\r")
    r = client.get(_url(sid, "/download"), headers=PRIYA)
    names = zipfile.ZipFile(io.BytesIO(r.content)).namelist()
    assert f"{root}/a.txt" in names and "notes.md" in names and f"{root}-empty/" in names   # empty folders kept
    assert not any(n.endswith(".keep") for n in names)
    _err(client.get(_url(sid, "/download-folder"), params={"path": "notes.md"}, headers=PRIYA), 404, "NOT_FOUND")
    _err(client.get(_url(sid, "/download-file"), params={"path": "projects"}, headers=PRIYA), 404, "NOT_FOUND")

    r = client.get(f"{BASE}/me/home-folder/download", params={"kind": "linux"}, headers=PRIYA)   # no lab needed
    assert r.status_code == 200 and f"{root}/a.txt" in zipfile.ZipFile(io.BytesIO(r.content)).namelist()


def test_signed_links_open_without_a_token_for_60_seconds_only():
    sid = _running_lab()
    get_lab_agent().write_bytes(sid, "link.txt", b"linked")
    r = client.post(_url(sid, "/download-links"), json={"kind": "file", "path": "link.txt"}, headers=PRIYA)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "DownloadLink")
    url = r.json()["url"]
    assert url.startswith("http") and "/api/v1/labs/downloads/" in url
    got = client.get(url)                                                          # no Authorization header
    assert got.status_code == 200 and got.content == b"linked"

    for body in ({"kind": "folder", "path": "projects"}, {"kind": "home"}):
        link = client.post(_url(sid, "/download-links"), json=body, headers=PRIYA).json()["url"]
        assert client.get(link).headers["content-type"] == "application/zip"
    _err(client.post(_url(sid, "/download-links"), json={"kind": "file", "path": "projects"}, headers=PRIYA), 404, "NOT_FOUND")
    saved = client.post(f"{BASE}/me/home-folder/download-links", json={"kind": "linux"}, headers=PRIYA).json()
    assert_matches(saved, "DownloadLink")
    assert client.get(saved["url"]).status_code == 200

    _err(client.get(f"{BASE}/downloads/not-a-token"), 404, "NOT_FOUND")
    client.delete(_url(sid, ""), headers=PRIYA)
    outbox.dispatch_pending(SessionLocal, limit=100_000)
    _err(client.get(url), 404, "SESSION_NOT_FOUND")                               # the lab stopped: link is dead


def test_changes_list_newer_files_with_their_hash():
    sid = _running_lab()
    r = client.get(_url(sid, "/changes"), headers=PRIYA)
    assert r.status_code == 200
    assert_matches(r.json(), "Changes")
    assert all(not f["path"].endswith("/") for f in r.json()["files"])
    last = max(f["mtime"] for f in r.json()["files"])
    assert client.get(_url(sid, "/changes"), params={"since": last}, headers=PRIYA).json() == {"files": []}

    get_lab_agent().shell(sid, "term-1").input("echo new > fresh.txt\r")        # terminal writes count too
    files = client.get(_url(sid, "/changes"), params={"since": last}, headers=PRIYA).json()["files"]
    assert [f["path"] for f in files] == ["fresh.txt"]
    assert files[0]["sha256"] == hashlib.sha256(b"new\n").hexdigest() and files[0]["sizeBytes"] == 4


def test_transfers_are_off_in_assessments_but_the_editor_still_works():
    sid = _running_lab()
    db = SessionLocal()
    db.get(LabSession, sid).mode = "assessment"
    db.commit()
    db.close()
    assert client.get(_url(sid, "/tree"), headers=PRIYA).status_code == 200
    assert client.put(_url(sid, "/files"), params={"path": "answer.txt"}, content=b"ok", headers=PRIYA).status_code == 204
    for method, path, kw in [("post", "/upload", {"files": {"file": ("a.txt", b"a")}}),
                             ("post", "/upload-batch", {"files": [("files", ("a.txt", b"a"))]}),
                             ("get", "/download", {}), ("get", "/download-file", {"params": {"path": "answer.txt"}}),
                             ("get", "/download-folder", {"params": {"path": "projects"}}),
                             ("post", "/download-links", {"json": {"kind": "home"}}), ("get", "/changes", {})]:
        r = getattr(client, method)(_url(sid, path), headers=PRIYA, **kw)
        _err(r, 403, "TRANSFER_DISABLED_IN_ASSESSMENT")
        assert r.json()["error"]["message"] == "File transfer is off during assessments."


def test_files_are_the_owners_only_and_need_a_running_lab():
    sid = _running_lab()
    classmate = _h("usr_cse_2_001_6c05", "student")
    other_college = _h("usr_other_01", "student", "col_other_999")
    _err(client.get(_url(sid, "/tree"), headers=classmate), 404, "SESSION_NOT_FOUND")
    _err(client.post(_url(sid, "/download-links"), json={"kind": "home"}, headers=classmate), 404, "SESSION_NOT_FOUND")
    assert client.get(_url(sid, "/tree"), headers=other_college).status_code == 404               # never 403
    assert client.get(_url(sid, "/download"), headers=other_college).status_code == 404
    assert client.get(_url(sid, "/tree"), headers=_h("usr_trainer_01", "trainer")).status_code == 403
    assert client.get(f"{BASE}/me/home-folder/download", params={"kind": "linux"},
                      headers=_h("usr_trainer_01", "trainer")).status_code == 403

    client.delete(_url(sid, ""), headers=PRIYA)
    outbox.dispatch_pending(SessionLocal, limit=100_000)
    _err(client.get(_url(sid, "/tree"), headers=PRIYA), 404, "SESSION_NOT_FOUND")
    _err(client.put(_url(sid, "/files"), params={"path": "x.txt"}, content=b"x", headers=PRIYA), 404, "SESSION_NOT_FOUND")
