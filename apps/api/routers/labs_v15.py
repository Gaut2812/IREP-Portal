"""Labs v1.5 contract for the Linux Sandbox and Docker & Kubernetes labs: apps/web/contracts/labs.openapi.yaml,
mounted at /api/v1/labs (three v1.5 paths clash with existing /api/v1 routes; the contract explains).

Served: what the Virtual Labs page (S1) and the assessment intro (S5) read; the practice session lifecycle (M2);
terminals (M3: grants with a one-minute ticket; with the fake agent the API also serves the terminal socket); the
home folder (M4); the Docker & K8s tabs (M5); lab assessments (M6, auto-submit at the deadline); the session events
socket (labs.ws.md §1); and the trainer's Lab board, screen 50 (services/labs_board.py): live rows, read-only views
and view requests, message, extend, stop, broadcast (L42), the builder with test runs and publishing (L40), results,
feedback, retries (L41), requests for extra time, multi-node clusters and Cyber Range, and usage (L43).
Lab text is English only; errors have the contract's shape ({"error": {"code", "message"}}), with no Tamil variant
(CLAUDE.md rule 9 exception).
"""
import asyncio
import datetime
import json
import time
from typing import List, Literal, Optional

from urllib.parse import quote

from fastapi import APIRouter, Depends, File, Header, Request, Response, UploadFile, WebSocket
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile as StarletteUpload
from starlette.formparsers import MultiPartException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.database import SessionLocal, get_db
from core.security import TokenPayload, require_role
from core.tenant import get_student_for_user
from services import labs_board as lb
from services import labs_portal as lp
from services.labs_portal import LabsError

router = APIRouter(prefix="/labs", tags=["Labs v1.5"])
student_only = require_role(["student"])
trainer_only = require_role(["trainer"])


def _trainer(db: Session, current_user: TokenPayload):
    from core.tenant import get_trainer_for_user
    return get_trainer_for_user(current_user, db)


async def labs_error_handler(_request, exc: LabsError) -> JSONResponse:
    return JSONResponse(status_code=exc.status, content=exc.body())


# ------------------------------------------------------------------ student: Virtual Labs (S1)

@router.get("/me/practice-envs")
def list_practice_envs(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    return lp.practice_envs(db, get_student_for_user(current_user, db))


@router.get("/me/lab-usage")
def get_lab_usage(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    return lp.lab_usage(db, get_student_for_user(current_user, db))


@router.get("/status")
def get_labs_status(_user: TokenPayload = Depends(require_role(["student", "trainer"]))):
    return lp.labs_status()


@router.get("/me/lab-requests")
def list_my_lab_requests(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    """The student's own requests: Cyber Range access (the L08 queue), extra practice time, a multi-node cluster."""
    return lb.my_requests(db, get_student_for_user(current_user, db))


class NewLabRequestIn(BaseModel):
    type: Literal["extra_time", "multi_node", "cyber_range"]
    reason: str = Field(min_length=1, max_length=300)
    extraMin: Optional[int] = Field(default=None, ge=15, le=600)


@router.post("/me/lab-requests", status_code=201)
def create_lab_request(body: NewLabRequestIn, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    """Tells the batch's trainers (outbox). 409 CONFLICT while a request of the same type is waiting."""
    out = lb.create_request(db, get_student_for_user(current_user, db), current_user, body.type, body.reason, body.extraMin)
    db.commit()
    return out


@router.get("/lab-sessions/active")
def list_active_sessions(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student = get_student_for_user(current_user, db)
    labs = lp.lab_items(db, student.college_id)
    for s in lp._live(db, student.id, [x.id for x in labs.values()]):
        lp.settle(db, s)
    db.commit()
    return lp.active_sessions(db, student)


# ------------------------------------------------------------------ student: practice session lifecycle (M2)

class StartPracticeIn(BaseModel):
    kind: Literal["linux", "docker_k8s"]
    stopActive: bool = False


class ExtendIn(BaseModel):
    minutes: Literal[30]


@router.post("/lab-sessions", status_code=202)
def start_practice_session(body: StartPracticeIn,
                           idempotency_key: str = Header(..., alias="Idempotency-Key", min_length=8, max_length=64),
                           current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student = get_student_for_user(current_user, db)
    s = lp.start_practice(db, student, body.kind, body.stopActive, idempotency_key)
    db.commit()
    return lp.session_view(db, s, lp.lab_items(db, student.college_id))


def _mine(db: Session, current_user: TokenPayload, session_id: str):
    """The caller's lab: a student's own session, or (trainer) the trainer's own test-run machine."""
    if current_user.role == "trainer":
        return None, lb.own_preview(db, _trainer(db, current_user), session_id)
    student = get_student_for_user(current_user, db)
    return student, lp.own_session(db, student, session_id)


student_or_tester = require_role(["student", "trainer"])


@router.get("/lab-sessions/{session_id}")
def get_session(session_id: str, current_user: TokenPayload = Depends(student_or_tester), db: Session = Depends(get_db)):
    _, s = _mine(db, current_user, session_id)
    lp.settle(db, s)
    db.commit()
    return lp.session_view(db, s, lp.lab_items(db, s.college_id))


@router.delete("/lab-sessions/{session_id}", status_code=202)
def stop_session(session_id: str, current_user: TokenPayload = Depends(student_or_tester), db: Session = Depends(get_db)):
    _, s = _mine(db, current_user, session_id)
    if s.mode == "assessment":
        raise LabsError(409, "CONFLICT", "Submit the assessment to end it.")
    lp.stop(db, s, "user")
    db.commit()
    return lp.session_view(db, s, lp.lab_items(db, s.college_id))


@router.post("/lab-sessions/{session_id}/keepalive", status_code=204)
def keep_alive(session_id: str, current_user: TokenPayload = Depends(student_or_tester), db: Session = Depends(get_db)):
    _, s = _mine(db, current_user, session_id)
    lp.settle(db, s)
    if s.status in lp.LIVE_STATUSES:
        s.last_active_at = lp.now()
    db.commit()
    return Response(status_code=204)


@router.post("/lab-sessions/{session_id}/extend")
def extend_session(session_id: str, _body: ExtendIn, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student, s = _mine(db, current_user, session_id)
    lp.settle(db, s)
    lp.extend(db, s)
    db.commit()
    return lp.session_view(db, s, lp.lab_items(db, student.college_id))


@router.post("/lab-sessions/{session_id}/reset", status_code=202)
def reset_session(session_id: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _mine(db, current_user, session_id)
    lp.reset(db, s)
    db.commit()
    return Response(status_code=202)


@router.post("/lab-sessions/{session_id}/notify-when-ready", status_code=204)
def notify_when_ready(session_id: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _mine(db, current_user, session_id)
    lp.notify_when_ready(db, s)
    db.commit()
    return Response(status_code=204)


# ------------------------------------------------------------------ student: assessments (S1 cards, S5 intro)

@router.get("/me/assessments")
def list_my_assessments(current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student = get_student_for_user(current_user, db)
    mine = lp.assessments_for(db, student)
    lp.settle_mine(db, student, mine)
    db.commit()
    return [lp.assessment_for_student(db, a, student) for a in mine]


@router.get("/assessments/{assessment_id}")
def get_assessment(assessment_id: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    """404 NOT_FOUND for another college's assessment, a draft, or one not set for the student's batch."""
    student = get_student_for_user(current_user, db)
    a = lp.own_assessment(db, student, assessment_id)
    lp.settle_mine(db, student, [a])
    db.commit()
    return lp.assessment_for_student(db, a, student)


class StartAssessmentIn(BaseModel):
    stopActive: bool = False


@router.post("/assessments/{assessment_id}/start", status_code=202)
def start_assessment(assessment_id: str, body: Optional[StartAssessmentIn] = None,
                     idempotency_key: str = Header(..., alias="Idempotency-Key", min_length=8, max_length=64),
                     current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    """A fresh lab with the trainer's setup; Continue returns the running one. Never blocked by the weekly limit."""
    student = get_student_for_user(current_user, db)
    try:
        s = lp.start_assessment(db, student, assessment_id, bool(body and body.stopActive), idempotency_key)
    except LabsError:
        db.commit()                       # an auto-submit or interruption found on the way is kept
        raise
    db.commit()
    return lp.session_view(db, s, lp.lab_items(db, student.college_id))


@router.post("/assessments/{assessment_id}/self-check")
def self_check(assessment_id: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student = get_student_for_user(current_user, db)
    try:
        out = lp.self_check(db, student, assessment_id)
    except LabsError:
        db.commit()
        raise
    db.commit()
    return out


@router.post("/assessments/{assessment_id}/submit")
def submit_assessment(assessment_id: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student = get_student_for_user(current_user, db)
    try:
        out = lp.submit(db, student, assessment_id)
    except LabsError:
        db.commit()
        raise
    db.commit()
    return out


@router.get("/assessments/{assessment_id}/my-result")
def get_my_result(assessment_id: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student = get_student_for_user(current_user, db)
    try:
        out = lp.my_result(db, student, assessment_id)
    except LabsError:
        db.commit()
        raise
    db.commit()
    return out


@router.get("/students/{student_id}/lab-readiness-input")
def get_lab_readiness_input(student_id: str, current_user: TokenPayload = Depends(require_role(["student", "trainer"])),
                            db: Session = Depends(get_db)):
    """L34: graded lab assessments feed readiness. The student (own) and the trainers of their batch. College accounts
    see readiness on their own screens only (core/security.college_route_allowed)."""
    from core.tenant import get_trainer_batch_ids, get_trainer_for_user
    from models.schema import Student
    st = db.execute(select(Student).where(Student.id == student_id, Student.college_id == current_user.college_id)).scalar_one_or_none()
    allowed = st is not None
    if allowed and current_user.role == "student":
        allowed = get_student_for_user(current_user, db).id == st.id
    elif allowed and current_user.role == "trainer":
        allowed = st.batch_id in set(get_trainer_batch_ids(get_trainer_for_user(current_user, db), db))
    if not allowed:
        raise LabsError(404, "NOT_FOUND", "This student was not found.")
    return lp.lab_readiness_input(db, st)


# ------------------------------------------------------------------ student: terminals (M3)

class OpenTerminalIn(BaseModel):
    name: Optional[str] = Field(default=None, max_length=40)
    terminalId: Optional[str] = None


def _terminal_ws_url(request: Request) -> str:
    """Where the browser connects. The real agent will give its own host (LAB_AGENT_URL, plan §11); the fake
    agent's socket is served by this API."""
    return str(request.url_for("fake_agent_terminal")).replace("http://", "ws://", 1).replace("https://", "wss://", 1)


@router.post("/lab-sessions/{session_id}/terminals")
def open_terminal(session_id: str, request: Request, body: Optional[OpenTerminalIn] = None,
                  current_user: TokenPayload = Depends(student_or_tester), db: Session = Depends(get_db)):
    _, s = _mine(db, current_user, session_id)
    lp.settle(db, s)
    grant = lp.open_terminal(db, s, body.name if body else None, body.terminalId if body else None, _terminal_ws_url(request))
    db.commit()
    return grant


@router.delete("/lab-sessions/{session_id}/terminals/{terminal_id}", status_code=204)
def close_terminal(session_id: str, terminal_id: str, current_user: TokenPayload = Depends(student_or_tester),
                   db: Session = Depends(get_db)):
    _, s = _mine(db, current_user, session_id)
    if s.status == "running":
        lp.get_lab_agent().close_terminal(s.id, terminal_id)
    return Response(status_code=204)


# ------------------------------------------------------------------ student: files (M4)

_TEXT_BODY = {"requestBody": {"required": True, "content": {"text/plain": {"schema": {"type": "string"}}}}}
_TEXT_OUT = {200: {"content": {"text/plain": {"schema": {"type": "string"}}}}}
_ZIP_OUT = {200: {"content": {"application/zip": {"schema": {"type": "string", "format": "binary"}}}}}
_BIN_OUT = {200: {"content": {"application/octet-stream": {"schema": {"type": "string", "format": "binary"}}}}}
_BATCH_BODY = {"requestBody": {"required": True, "content": {"multipart/form-data": {"schema": {
    "type": "object", "properties": {
        "files": {"type": "array", "items": {"type": "string", "format": "binary"}},
        "onClash": {"type": "string", "enum": ["replace", "keep_both", "skip"]}}}}}}}


def _settled(db: Session, current_user: TokenPayload, session_id: str):
    """The caller's session after the idle and max-age rules; a lab that just stopped answers 404."""
    student, s = _mine(db, current_user, session_id)
    lp.settle(db, s)
    db.commit()
    return student, s


def _attachment(result: tuple) -> Response:
    data, media, name = result
    plain = name.encode("ascii", "replace").decode().replace('"', "_").replace("?", "_")
    return Response(data, media_type=media, headers={
        "Content-Disposition": f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(name)}",
        "Cache-Control": "no-store"})


@router.get("/lab-sessions/{session_id}/tree")
def get_tree(session_id: str, path: str = "", current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return lp.tree(s, path)


@router.get("/lab-sessions/{session_id}/files", response_class=Response, responses=_TEXT_OUT)
def read_file(session_id: str, path: str = "", current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return Response(lp.read_text(s, path), media_type="text/plain; charset=utf-8", headers={"Cache-Control": "no-store"})


@router.put("/lab-sessions/{session_id}/files", status_code=204, openapi_extra=_TEXT_BODY)
async def write_file(session_id: str, request: Request, path: str = "",
                     current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    if int(request.headers.get("content-length") or 0) > lp.MAX_EDIT_BYTES:
        raise LabsError(413, "FILE_TOO_LARGE", "Files edited here can be at most 1 MB.")
    _, s = _settled(db, current_user, session_id)
    lp.write_text(s, path, await request.body())
    db.commit()
    return Response(status_code=204)


@router.post("/lab-sessions/{session_id}/upload", status_code=204)
def upload_file(session_id: str, path: str = "", file: UploadFile = File(...),
                current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    lp.upload(s, path, file.filename or "upload", file.file.read(lp.MAX_UPLOAD_BYTES + 1))
    db.commit()
    return Response(status_code=204)


@router.post("/lab-sessions/{session_id}/upload-batch", openapi_extra=_BATCH_BODY)
async def upload_batch(session_id: str, request: Request, path: str = "",
                       current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    """Folder upload: each part's file name is its path inside the folder."""
    if int(request.headers.get("content-length") or 0) > lp.MAX_BATCH_BYTES + 1024 * 1024:
        lp.batch_limits(0, lp.MAX_BATCH_BYTES + 1)
    _, s = _settled(db, current_user, session_id)
    if s.mode == "assessment" and s.status == "running":
        raise LabsError(403, "TRANSFER_DISABLED_IN_ASSESSMENT", "File transfer is off during assessments.")
    try:
        form = await request.form(max_files=lp.MAX_BATCH_FILES + 1, max_fields=10)
    except MultiPartException:
        lp.batch_limits(lp.MAX_BATCH_FILES + 1, 0)
    parts = []
    for part in form.getlist("files"):
        if isinstance(part, StarletteUpload):
            parts.append((part.filename or "upload", await part.read()))
    result = lp.upload_batch(s, path, parts, str(form.get("onClash") or "skip"))
    db.commit()
    return result


@router.get("/lab-sessions/{session_id}/download", response_class=Response, responses=_ZIP_OUT)
def download_home(session_id: str, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return _attachment(lp.download(s, "home"))


@router.get("/lab-sessions/{session_id}/download-file", response_class=Response, responses=_BIN_OUT)
def download_file(session_id: str, path: str = "", current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return _attachment(lp.download(s, "file", path))


@router.get("/lab-sessions/{session_id}/download-folder", response_class=Response, responses=_ZIP_OUT)
def download_folder(session_id: str, path: str = "", current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return _attachment(lp.download(s, "folder", path))


class DownloadLinkIn(BaseModel):
    kind: Literal["file", "folder", "home"]
    path: Optional[str] = None


class SavedHomeLinkIn(BaseModel):
    kind: Literal["linux", "docker_k8s"]


def _link(request: Request, token: str, expires_at: str) -> dict:
    return {"url": str(request.url_for("labs_download", token=token)), "expiresAt": expires_at}


@router.post("/lab-sessions/{session_id}/download-links")
def create_download_link(session_id: str, body: DownloadLinkIn, request: Request,
                         current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student, s = _settled(db, current_user, session_id)
    return _link(request, *lp.download_link(student, body.kind, body.path or "", s=s))


@router.get("/lab-sessions/{session_id}/changes")
def list_changes(session_id: str, since: Optional[str] = None,
                 current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return lp.changes(s, since)


@router.get("/me/home-folder/download", response_class=Response, responses=_ZIP_OUT)
def download_saved_home(kind: Literal["linux", "docker_k8s"],
                        current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    return _attachment(lp.saved_home(get_student_for_user(current_user, db), kind))


@router.post("/me/home-folder/download-links")
def create_saved_home_link(body: SavedHomeLinkIn, request: Request,
                           current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    student = get_student_for_user(current_user, db)
    return _link(request, *lp.download_link(student, "home", kind=body.kind))


@router.get("/downloads/{token}", name="labs_download", response_class=Response, responses=_BIN_OUT)
def redeem_download_link(token: str, db: Session = Depends(get_db)):
    """A signed link (60 s) the browser opens directly: it carries no bearer token. Checked again here."""
    return _attachment(lp.redeem_link(db, token))


# ------------------------------------------------------------------ trainer: results, feedback, retry, resolve (L41)


class UpdateSubmissionIn(BaseModel):
    score: Optional[float] = Field(default=None, ge=0)
    feedback: Optional[str] = Field(default=None, max_length=2000)
    reason: Optional[str] = Field(default=None, max_length=200)


class ResolveIn(BaseModel):
    action: Literal["retry", "grade_last_check"]
    note: Optional[str] = Field(default=None, max_length=300)


class RetryIn(BaseModel):
    studentId: str


class RemindIn(BaseModel):
    studentIds: list = Field(min_length=1)


def _committed(db: Session, fn):
    try:
        out = fn()
    except LabsError:
        db.commit()                       # auto-submits found on the way are kept
        raise
    db.commit()
    return out


@router.get("/trainer/assessments/{assessment_id}/results")
def get_assessment_results(assessment_id: str, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    return _committed(db, lambda: lp.results(db, _trainer(db, current_user), assessment_id))


@router.patch("/trainer/submissions/{submission_id}")
def update_submission(submission_id: str, body: UpdateSubmissionIn, current_user: TokenPayload = Depends(trainer_only),
                      db: Session = Depends(get_db)):
    """Feedback, or a score change with a reason. Audited; the student is told (L41, release rule §13.5)."""
    return _committed(db, lambda: lp.update_submission(db, _trainer(db, current_user), current_user, submission_id,
                                                       body.score, body.feedback, body.reason))


@router.post("/trainer/assessments/{assessment_id}/retry", status_code=204)
def grant_retry(assessment_id: str, body: RetryIn, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    _committed(db, lambda: lp.grant_retry(db, _trainer(db, current_user), current_user, assessment_id, body.studentId))
    return Response(status_code=204)


@router.post("/trainer/attempts/{attempt_id}/resolve")
def resolve_attempt(attempt_id: str, body: ResolveIn, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    return _committed(db, lambda: lp.resolve_attempt(db, _trainer(db, current_user), current_user, attempt_id, body.action, body.note))


@router.post("/trainer/assessments/{assessment_id}/remind", status_code=204)
def remind_students(assessment_id: str, body: RemindIn, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    _committed(db, lambda: lp.remind(db, _trainer(db, current_user), assessment_id, [str(x) for x in body.studentIds]))
    return Response(status_code=204)


@router.get("/trainer/submissions/{submission_id}/files", response_class=Response, responses=_ZIP_OUT)
def download_submission_files(submission_id: str, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    return _attachment(lp.submission_files(db, _trainer(db, current_user), submission_id))


# ------------------------------------------------------------------ student: Docker & K8s tabs (M5)

class YamlIn(BaseModel):
    yaml: str


@router.get("/lab-sessions/{session_id}/cluster")
def get_cluster(session_id: str, namespace: Optional[str] = None,
                current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return lp.cluster(s, namespace)


@router.post("/lab-sessions/{session_id}/yaml/validate")
def validate_yaml(session_id: str, body: YamlIn, current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return lp.validate_yaml(s, body.yaml)


@router.get("/lab-sessions/{session_id}/logs")
def get_logs(session_id: str, pod: str, container: Optional[str] = None, tail: int = 200,
             current_user: TokenPayload = Depends(student_only), db: Session = Depends(get_db)):
    _, s = _settled(db, current_user, session_id)
    return lp.logs(s, pod, tail)


@router.websocket("/fake-agent/terminal", name="fake_agent_terminal")
async def fake_agent_terminal(ws: WebSocket):
    """The fake lab-agent's terminal socket (labs.ws.md §2): first text frame {"t":"hello","ticket"}, then binary
    terminal data both ways and JSON control frames. Development and tests only: refused unless the lab-agent
    is the fake. Closes 4401 for a bad or expired ticket, 4404 when the lab or terminal is gone.
    Terminal data is never logged."""
    await ws.accept()
    try:
        agent = lp.get_lab_agent()
    except lp.LabsUnavailable:
        await ws.close(code=4404)
        return
    if agent.name != "fake":
        await ws.close(code=4404)
        return
    try:
        hello = json.loads(await ws.receive_text())
    except Exception:
        await ws.close(code=4400)
        return
    claims = lp.read_ticket(hello.get("ticket", "")) if isinstance(hello, dict) and hello.get("t") == "hello" else None
    if claims is None:
        await ws.close(code=4401)
        return
    sid, tid = claims["sid"], claims["tid"]
    with SessionLocal() as db:
        s = db.get(lp.LabSession, sid)
        live = s is not None and s.status == "running" and s.student_id == claims["stu"]
    if not live or not agent.has(sid):
        await ws.close(code=4404)
        return
    try:
        shell = agent.shell(sid, tid)
    except KeyError:
        await ws.close(code=4404)
        return
    await ws.send_text(json.dumps({"t": "ready", "readOnly": False}))
    welcome = shell.welcome()
    agent.tap(sid, tid, welcome)                      # what a trainer's read-only view replays
    await ws.send_bytes(welcome.encode())
    while True:
        msg = await ws.receive()
        if msg["type"] == "websocket.disconnect":
            return
        if not agent.has(sid):                       # the lab stopped while the terminal was open
            await ws.send_text(json.dumps({"t": "exit", "code": 0, "reason": "lab stopped"}))
            await ws.close(code=1000)
            return
        if msg.get("bytes") is not None:
            out = shell.input(msg["bytes"].decode("utf-8", errors="replace"))
            if out:
                agent.tap(sid, tid, out)
                await ws.send_bytes(out.encode())
        elif msg.get("text"):
            try:
                ctl = json.loads(msg["text"])
            except ValueError:
                continue
            if ctl.get("t") == "ping":
                await ws.send_text(json.dumps({"t": "pong", "ts": ctl.get("ts")}))


# ------------------------------------------------------------------ session events socket (labs.ws.md §1)

@router.websocket("/lab-sessions/{session_id}/events")
async def session_events(ws: WebSocket, session_id: str):
    """Server to client only. First text frame {"t":"hello","ticket"} with the session's eventsTicket (never in the
    URL). Then JSON events: state, timer, resources, trainer messages, extensions, views, warnings, submitted.
    Closes 4401 for a bad or expired ticket, 1000 once the lab has ended (after its last state)."""
    await ws.accept()
    try:
        hello = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=10))
    except Exception:
        await ws.close(code=4400)
        return
    claims = lp.read_events_ticket(hello.get("ticket", "")) if isinstance(hello, dict) and hello.get("t") == "hello" else None
    if claims is None or claims.get("sid") != session_id:
        await ws.close(code=4401)
        return
    cursor = lb.EventsCursor(session_id)

    def poll():
        with SessionLocal() as db:
            out = lb.poll_events(db, cursor)
            db.commit()                      # the lab's clock may have stopped it or auto-submitted
            return out

    try:
        while True:
            frames, done = await run_in_threadpool(poll)
            for frame in frames:
                await ws.send_text(json.dumps(frame))
            if done:
                await ws.close(code=1000)
                return
            try:
                msg = await asyncio.wait_for(ws.receive(), timeout=lb.EVENTS_POLL_SEC)
                if msg["type"] == "websocket.disconnect":
                    return
            except asyncio.TimeoutError:
                pass
    except Exception:                        # the client went away mid-send
        return


# ------------------------------------------------------------------ trainer: Lab board live (L42)

def _spectate_ws_url(request: Request) -> str:
    """Where the trainer's read-only view connects (the fake agent's view socket in development)."""
    return str(request.url_for("fake_agent_spectate")).replace("http://", "ws://", 1).replace("https://", "wss://", 1)


class SpectateIn(BaseModel):
    mode: Literal["read_only"]


class ViewRequestIn(BaseModel):
    note: Optional[str] = Field(default=None, max_length=200)


class RespondIn(BaseModel):
    accept: bool


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=500)


class TrainerExtendIn(BaseModel):
    minutes: int = Field(ge=1, le=120)
    reason: Optional[str] = Field(default=None, max_length=200)


class StopIn(BaseModel):
    note: Optional[str] = Field(default=None, max_length=300)


class BroadcastIn(BaseModel):
    text: Optional[str] = Field(default=None, max_length=500)
    addMinutes: Optional[int] = Field(default=None, ge=1, le=120)


@router.get("/trainer/batches")
def list_trainer_batches(current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    return lb.trainer_batches(db, _trainer(db, current_user))


@router.get("/trainer/lab-board/live")
def list_live_sessions(batchId: Optional[str] = None, current_user: TokenPayload = Depends(trainer_only),
                       db: Session = Depends(get_db)):
    return _committed(db, lambda: lb.live_rows(db, _trainer(db, current_user), batchId))


@router.post("/lab-sessions/{session_id}/spectate-links")
def create_spectate_link(session_id: str, _body: SpectateIn, request: Request, current_user: TokenPayload = Depends(trainer_only),
                         db: Session = Depends(get_db)):
    """Assessments only, without asking; practice labs need the student's yes (409 VIEW_REQUEST_NEEDED). Audited."""
    return _committed(db, lambda: lb.spectate(db, _trainer(db, current_user), current_user, session_id, _spectate_ws_url(request)))


@router.delete("/lab-sessions/{session_id}/spectate-links/{link_id}", status_code=204)
def end_spectate(session_id: str, link_id: str, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    _committed(db, lambda: lb.end_spectate(db, _trainer(db, current_user), current_user, session_id, link_id))
    return Response(status_code=204)


@router.post("/lab-sessions/{session_id}/view-requests")
def create_view_request(session_id: str, body: Optional[ViewRequestIn] = None, current_user: TokenPayload = Depends(trainer_only),
                        db: Session = Depends(get_db)):
    return _committed(db, lambda: lb.create_view_request(db, _trainer(db, current_user), current_user, session_id,
                                                         body.note if body else None))


@router.get("/lab-sessions/{session_id}/view-requests/{request_id}")
def get_view_request(session_id: str, request_id: str, request: Request, current_user: TokenPayload = Depends(trainer_only),
                     db: Session = Depends(get_db)):
    return _committed(db, lambda: lb.get_view_request(db, _trainer(db, current_user), session_id, request_id,
                                                      _spectate_ws_url(request)))


@router.post("/view-requests/{request_id}/respond", status_code=204)
def respond_to_view_request(request_id: str, body: RespondIn, current_user: TokenPayload = Depends(student_only),
                            db: Session = Depends(get_db)):
    """The student allows or declines a trainer's request to view a practice lab (no answer in 60 s means no)."""
    _committed(db, lambda: lb.respond_view_request(db, get_student_for_user(current_user, db), current_user, request_id, body.accept))
    return Response(status_code=204)


@router.post("/lab-sessions/{session_id}/message", status_code=204)
def message_student(session_id: str, body: MessageIn, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    """A one-way note shown in the student's lab (chat_policy.can_send_lab_notice); not a chat."""
    _committed(db, lambda: lb.message(db, _trainer(db, current_user), current_user, session_id, body.text))
    return Response(status_code=204)


@router.post("/lab-sessions/{session_id}/extend-by-trainer")
def extend_by_trainer(session_id: str, body: TrainerExtendIn, current_user: TokenPayload = Depends(trainer_only),
                      db: Session = Depends(get_db)):
    return _committed(db, lambda: lb.extend_by_trainer(db, _trainer(db, current_user), current_user, session_id,
                                                       body.minutes, body.reason))


@router.post("/lab-sessions/{session_id}/stop-by-trainer", status_code=202)
def stop_by_trainer(session_id: str, body: Optional[StopIn] = None, current_user: TokenPayload = Depends(trainer_only),
                    db: Session = Depends(get_db)):
    _committed(db, lambda: lb.stop_by_trainer(db, _trainer(db, current_user), current_user, session_id, body.note if body else None))
    return Response(status_code=202)


@router.post("/trainer/batches/{batch_id}/broadcast", status_code=204)
def broadcast(batch_id: str, body: BroadcastIn, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    _committed(db, lambda: lb.broadcast(db, _trainer(db, current_user), current_user, batch_id, body.text, body.addMinutes))
    return Response(status_code=204)


# ------------------------------------------------------------------ trainer: assessments, builder, test run, publish (L40)

class CheckIn(BaseModel):
    type: str
    params: dict = Field(default_factory=dict)
    script: Optional[str] = None
    timeoutSec: Optional[int] = Field(default=None, ge=1, le=120)


class TaskDefIn(BaseModel):
    taskId: Optional[str] = None
    ordinal: int
    textMd: str
    points: float = Field(ge=0)
    check: CheckIn
    failMessage: str


class AssessmentDefIn(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    kind: Literal["linux", "docker_k8s"]
    batchIds: List[str]
    briefMd: str
    setupScript: Optional[str] = None
    opensAt: datetime.datetime
    closesAt: datetime.datetime
    timeLimitMin: int = Field(ge=1)
    selfChecksAllowed: int = Field(ge=0, le=5)
    tasks: List[TaskDefIn]
    status: Optional[str] = None             # the server owns it; publish changes it
    lastTestRunOk: Optional[bool] = None
    assessmentId: Optional[str] = None


@router.get("/trainer/assessments")
def list_trainer_assessments(batchId: Optional[str] = None, current_user: TokenPayload = Depends(trainer_only),
                             db: Session = Depends(get_db)):
    return lb.assessment_summaries(db, _trainer(db, current_user), batchId)


@router.post("/trainer/assessments")
def create_assessment(body: AssessmentDefIn, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    """A draft. Students see it only after publish."""
    out = lb.save_assessment(db, _trainer(db, current_user), body.model_dump())
    db.commit()
    return out


@router.get("/trainer/assessments/{assessment_id}")
def get_assessment_def(assessment_id: str, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    return lb.def_view(db, lb.own_assessment_def(db, _trainer(db, current_user), assessment_id))


@router.put("/trainer/assessments/{assessment_id}")
def update_assessment(assessment_id: str, body: AssessmentDefIn, current_user: TokenPayload = Depends(trainer_only),
                      db: Session = Depends(get_db)):
    trainer = _trainer(db, current_user)
    out = lb.save_assessment(db, trainer, body.model_dump(), lb.own_assessment_def(db, trainer, assessment_id))
    db.commit()
    return out


@router.post("/trainer/assessments/{assessment_id}/test-run", status_code=202)
def start_test_run(assessment_id: str, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    """The trainer's own machine with the setup script; read and typed into through the usual session routes."""
    s = lb.test_run(db, _trainer(db, current_user), assessment_id)
    db.commit()
    return lp.session_view(db, s, lp.lab_items(db, s.college_id))


@router.post("/trainer/assessments/{assessment_id}/test-run/checks")
def run_test_checks(assessment_id: str, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    return _committed(db, lambda: lb.test_checks(db, _trainer(db, current_user), assessment_id))


@router.post("/trainer/assessments/{assessment_id}/publish")
def publish_assessment(assessment_id: str, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    """L40: the assessment appears for its batches; each student is notified (outbox). Audited."""
    out = lb.publish(db, _trainer(db, current_user), current_user, assessment_id)
    db.commit()
    return out


@router.get("/assessment-check-templates")
def list_check_templates(_user: TokenPayload = Depends(trainer_only)):
    return lb.CHECK_TEMPLATES


# ------------------------------------------------------------------ trainer: requests and usage (L43)

class DecideRequestIn(BaseModel):
    decision: Literal["approve", "deny"]
    expiresAt: Optional[datetime.datetime] = None
    extraMin: Optional[int] = Field(default=None, ge=15, le=600)
    note: Optional[str] = Field(default=None, max_length=300)


@router.get("/trainer/lab-requests")
def list_lab_requests(status: Optional[Literal["pending", "approved", "denied"]] = None,
                      current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    return lb.trainer_requests(db, _trainer(db, current_user), status)


@router.patch("/trainer/lab-requests/{request_id}")
def decide_lab_request(request_id: str, body: DecideRequestIn, current_user: TokenPayload = Depends(trainer_only),
                       db: Session = Depends(get_db)):
    out = lb.decide_request(db, _trainer(db, current_user), current_user, request_id, body.decision, body.expiresAt,
                            body.extraMin, body.note)
    db.commit()
    return out


@router.get("/trainer/lab-board/usage")
def get_batch_usage(batchId: Optional[str] = None, current_user: TokenPayload = Depends(trainer_only), db: Session = Depends(get_db)):
    return lb.batch_usage(db, _trainer(db, current_user), batchId)


# ------------------------------------------------------------------ fake agent: read-only view socket

@router.websocket("/fake-agent/spectate", name="fake_agent_spectate")
async def fake_agent_spectate(ws: WebSocket):
    """The fake lab-agent's read-only view (labs.ws.md §4): hello with the link's ticket, then {"t":"ready",
    "readOnly":true} and the student's first terminal as binary frames. Nothing the viewer sends is ever passed to
    the terminal: frames are read only to notice a disconnect. Ends when the view ends or the lab stops.
    Development and tests only (the real agent's view is not built: the API answers 503 there)."""
    await ws.accept()
    try:
        agent = lp.get_lab_agent()
    except lp.LabsUnavailable:
        await ws.close(code=4404)
        return
    if agent.name != "fake":
        await ws.close(code=4404)
        return
    try:
        hello = json.loads(await asyncio.wait_for(ws.receive_text(), timeout=10))
    except Exception:
        await ws.close(code=4400)
        return
    claims = lb.read_spectate_ticket(hello.get("ticket", "")) if isinstance(hello, dict) and hello.get("t") == "hello" else None
    if claims is None:
        await ws.close(code=4401)
        return
    sid, vid = claims["sid"], claims["vid"]

    def live() -> bool:
        with SessionLocal() as db:
            return lb.view_is_live(db, vid, sid)

    terms = agent.terminals(sid) if agent.has(sid) else []
    if not terms or not await run_in_threadpool(live):
        await ws.close(code=4404)
        return
    tid = terms[0]["terminalId"]
    await ws.send_text(json.dumps({"t": "ready", "readOnly": True}))
    offset, checked = 0, time.monotonic()
    try:
        while True:
            text, offset = agent.screen_since(sid, tid, offset)
            if text:
                await ws.send_bytes(text.encode())
            if time.monotonic() - checked >= 2:
                checked = time.monotonic()
                if not agent.has(sid) or not await run_in_threadpool(live):
                    await ws.send_text(json.dumps({"t": "exit", "code": 0, "reason": "view ended"}))
                    await ws.close(code=1000)
                    return
            try:
                msg = await asyncio.wait_for(ws.receive(), timeout=0.3)
                if msg["type"] == "websocket.disconnect":
                    return
            except asyncio.TimeoutError:
                pass
    except Exception:
        return
