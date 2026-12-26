"""Practical assignments for student workspaces: publish, change, start, check, submit, review.

Work is saved in the database and in file storage. Only an explicit submission shares a snapshot with the trainer.
Approved marks count for readiness only where an administrator gave them a weight (services/readiness.set_lab_weight).
"""
import datetime as dt
import json
import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import require_role
from core.tenant import get_student_for_user, get_trainer_for_user, get_user_name
from models.schema import Batch, LabPractical, LabPracticalWork, Student, User
from routers.dev_workspaces import authenticated, identity
from services.audit import record_audit
from services.notifications import notify_user, notify_users
from services.storage import get_storage
from services.training_scope import assigned_batches, batch_students
from services.workspace_provider import provider

router = APIRouter(prefix="/projects", dependencies=[Depends(authenticated)])
student = require_role(["student"])
trainer = require_role(["trainer"])
STATES = {"open": ("closed", "archived"), "closed": ("open", "archived"), "archived": ("closed",)}


class Check(BaseModel):
    """Runs in the student's workspace. Passes with exit code 0 and the expected text in the output."""
    name: str = Field(min_length=1, max_length=100)
    command: str = Field(min_length=1, max_length=1000)
    expected: str = Field(default="", max_length=500)


class Limits(BaseModel):
    """Less than the lab's usual size. Virtual machines keep their size, only the time applies to them."""
    cpu: int | None = Field(default=None, ge=1, le=4)
    ram: int | None = Field(default=None, ge=1, le=8, description="GiB")
    minutes: int | None = Field(default=None, ge=10, le=480, description="Length of one session")
    gpu: bool = True


class Change(BaseModel):
    title: str = Field(min_length=1, max_length=128)
    due: dt.date
    difficulty: str = Field(max_length=32)
    instructions: str = Field(min_length=1, max_length=6000)
    criteria: str = Field(min_length=1, max_length=2000)
    checks: list[Check] = Field(default_factory=list, max_length=10)
    students: list[str] | None = Field(default=None, min_length=1, max_length=500, description="None: the whole batch")
    limits: Limits | None = None
    files: list[dict[str, str | bool]] | None = Field(default=None, max_length=250, description="None: keep the starter files")


class Brief(Change):
    batch: str
    lab: str
    tech: str
    mode: str | None = Field(default=None, max_length=40)
    program: str
    runtime: str
    files: list[dict[str, str | bool]] = Field(max_length=250)


class State(BaseModel):
    status: Literal["open", "closed", "archived"]
    due: dt.date | None = None


class Session_(BaseModel):
    project: str = Field(min_length=1, max_length=100)
    session: str = Field(default="", max_length=32)


class Evidence(Session_):
    name: str = Field(min_length=1, max_length=128)
    description: str = Field(max_length=4000)
    outcomes: str = Field(max_length=4000)
    files: list[dict[str, str | bool]] = Field(max_length=250)


class Review(BaseModel):
    status: Literal["Under review", "Changes requested", "Approved", "Completed"]
    marks: int | None = Field(default=None, ge=0, le=100)
    feedback: str = Field(max_length=4000)


def store(files, folder, key):
    data = json.dumps(files, ensure_ascii=False).encode()
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(413, "The limit is 5 MB including encoding")
    return get_storage().put(f"lab-practicals/{folder}/{key}.json", data, "application/json")


def load(key):
    return json.loads(get_storage().get(key))


def batches(user, db):
    return set(db.scalars(assigned_batches(get_trainer_for_user(user, db)).with_only_columns(Batch.id)))


def current(user, db):
    st = get_student_for_user(user, db)
    return db.scalar(batch_students().where(Student.id == st.id))


def assigned(db, key, batch_ids, owner=None) -> LabPractical:
    row = db.get(LabPractical, key)
    if not row or row.batch_id not in batch_ids or (owner and row.trainer_user_id != owner):
        raise HTTPException(404, "Assignment unavailable")
    return row


def given(db, key, st) -> LabPractical:
    """An assignment of this student: of the batch, and for them if the trainer chose students."""
    row = assigned(db, key, {st.batch_id} if st else set())
    if row.student_ids is not None and st.id not in row.student_ids:
        raise HTTPException(404, "Assignment unavailable")
    return row


def versions(db, key, sid, started=False):
    rows = db.scalars(select(LabPracticalWork).filter_by(practical_id=key, student_id=sid).order_by(LabPracticalWork.version)).all()
    return rows if started else [r for r in rows if r.version]


def stamp(when):
    return when and int(when.replace(tzinfo=dt.timezone.utc).timestamp() * 1000)


def shown(row: LabPracticalWork):
    return dict(row.evidence, id=row.id, assignment=row.practical_id, status=row.status, results=row.results, when=stamp(row.created_at),
                marks=row.marks, feedback=row.feedback, reviewed=stamp(row.reviewed_at), version=row.version, revision=row.revision)


def recipients(db, row) -> list[str]:
    query = batch_students().where(Student.batch_id == row.batch_id).with_only_columns(Student.user_id)
    return list(db.scalars(query if row.student_ids is None else query.where(Student.id.in_(row.student_ids))))


def chosen(db, batch_id, students):
    """Student ids that really are in the batch. Anything else is refused, not ignored."""
    if students is None:
        return None
    found = set(db.scalars(batch_students().where(Student.batch_id == batch_id, Student.id.in_(students)).with_only_columns(Student.id)))
    if found != set(students):
        raise HTTPException(422, "Choose students of this batch")
    return sorted(found)


def run_checks(practical, body, actor, runtime):
    """What the trainer's commands really print in the student's running workspace. None when it is not running."""
    if not practical.checks or not body.session:
        return None
    reply = runtime.request("verify", **actor, project=body.project, session=body.session,
                            commands=[c["command"] for c in practical.checks])["results"]
    return [dict(name=c["name"], ok=r["code"] == 0 and c["expected"] in r["output"], code=r["code"], output=r["output"][-2000:])
            for c, r in zip(practical.checks, reply)]


@router.get("/students/{batch}")
def students(batch: str, user=Depends(trainer), db: Session = Depends(get_db)):
    """Names to choose from when an assignment is for some students only."""
    if batch not in batches(user, db):
        raise HTTPException(404, "Batch unavailable")
    rows = db.execute(batch_students().where(Student.batch_id == batch).with_only_columns(Student.id, User.name, Student.register_no).order_by(User.name))
    return {"students": [dict(id=i, name=n, register=r) for i, n, r in rows]}


@router.post("")
def publish(req: Brief, user=Depends(trainer), db: Session = Depends(get_db)):
    if req.batch not in batches(user, db):
        raise HTTPException(404, "Batch unavailable")
    if req.due < dt.date.today():
        raise HTTPException(422, "Choose a future deadline")
    batch, key = db.get(Batch, req.batch), uuid.uuid4().hex
    brief = req.model_dump(mode="json", exclude={"files", "checks", "batch", "due", "students", "limits"})
    row = LabPractical(id=key, college_id=batch.college_id, batch_id=batch.id, trainer_user_id=user.sub, due=req.due, brief=brief,
                       checks=[c.model_dump() for c in req.checks], files_key=store(req.files, "starters", key),
                       student_ids=chosen(db, batch.id, req.students), limits=req.limits and req.limits.model_dump(),
                       status="open", revision=1, created_at=dt.datetime.utcnow())
    db.add(row)
    record_audit(db, user, "lab.practical_published", "lab_practical", key, {"batch": batch.id, "lab": req.lab, "students": row.student_ids})
    notify_users(db, recipients(db, row), "New lab assignment", f"{req.title}. Due {req.due:%d %b %Y}.",
                 title_ta="புதிய ஆய்வகப் பணி", link="/student/labs")
    db.commit()
    return {"id": key}


@router.put("/{key}")
def change(key: str, req: Change, user=Depends(trainer), db: Session = Depends(get_db)):
    """The earlier text stays in the history. Submitted work keeps the number of the revision it was made for."""
    row = assigned(db, key, batches(user, db), user.sub)
    if row.status == "archived":
        raise HTTPException(409, "Restore the assignment before you change it")
    if req.due < dt.date.today() and req.due != row.due:
        raise HTTPException(422, "Choose a future deadline")
    row.revisions = [*(row.revisions or []), dict(
        revision=row.revision, until=stamp(dt.datetime.utcnow()), by=user.sub, due=str(row.due), brief=row.brief, checks=row.checks,
        students=row.student_ids, limits=row.limits, files_key=row.files_key)][-50:]
    before = dict(due=str(row.due), title=row.brief["title"])
    row.brief = {**row.brief, **req.model_dump(include={"title", "difficulty", "instructions", "criteria"})}
    row.due, row.checks, row.revision = req.due, [c.model_dump() for c in req.checks], row.revision + 1
    row.student_ids, row.limits = chosen(db, row.batch_id, req.students), req.limits and req.limits.model_dump()
    if req.files is not None:
        row.files_key = store(req.files, "starters", f"{key}-{row.revision}")  # The old files stay for the history.
    record_audit(db, user, "lab.practical_changed", "lab_practical", key, {"revision": row.revision, "before": before, "due": str(req.due)})
    notify_users(db, recipients(db, row), "Lab assignment changed", f"{req.title}. Due {req.due:%d %b %Y}. Read the instructions again.",
                 title_ta="ஆய்வகப் பணி மாற்றப்பட்டது", link="/student/labs")
    db.commit()
    return {"id": key, "revision": row.revision}


@router.post("/{key}/state")
def set_state(key: str, req: State, user=Depends(trainer), db: Session = Depends(get_db)):
    """Close, open again, archive, restore. Nothing is deleted."""
    row = assigned(db, key, batches(user, db), user.sub)
    if req.status not in STATES[row.status]:
        raise HTTPException(409, f"This assignment is {row.status}")
    if req.status == "open":
        row.due = req.due or row.due
        if row.due < dt.date.today():
            raise HTTPException(422, "Choose a new deadline to open the assignment again")
    before, row.status = row.status, req.status
    record_audit(db, user, "lab.practical_" + {"open": "reopened"}.get(req.status, req.status), "lab_practical", key, {"before": before, "due": str(row.due)})
    if req.status != "archived" and before != "archived":
        text = f"{row.brief['title']}. " + (f"Open until {row.due:%d %b %Y}." if req.status == "open" else "New submissions are closed.")
        notify_users(db, recipients(db, row), "Lab assignment reopened" if req.status == "open" else "Lab assignment closed", text,
                     title_ta="ஆய்வகப் பணி மீண்டும் திறக்கப்பட்டது" if req.status == "open" else "ஆய்வகப் பணி மூடப்பட்டது", link="/student/labs")
    db.commit()
    return {"status": row.status, "due": str(row.due)}


@router.delete("/{key}")
def delete(key: str, user=Depends(trainer), db: Session = Depends(get_db)):
    """Only while nobody has submitted. The students' projects are their own and stay."""
    row = assigned(db, key, batches(user, db), user.sub)
    if db.scalar(select(LabPracticalWork.id).where(LabPracticalWork.practical_id == key, LabPracticalWork.version > 0).limit(1)):
        raise HTTPException(409, "Students have submitted work. Archive the assignment instead.")
    for work in db.scalars(select(LabPracticalWork).filter_by(practical_id=key)):
        db.delete(work)
    db.flush()
    record_audit(db, user, "lab.practical_deleted", "lab_practical", key, {"title": row.brief["title"], "batch": row.batch_id})
    db.delete(row)
    db.commit()
    return {}


@router.get("/{key}/history")
def history(key: str, user=Depends(trainer), db: Session = Depends(get_db)):
    row = assigned(db, key, batches(user, db), user.sub)
    return {"revision": row.revision, "revisions": [{k: v for k, v in r.items() if k != "files_key"} for r in row.revisions or []]}


@router.get("")
def index(user=Depends(require_role(["student", "trainer"])), db: Session = Depends(get_db)):
    """Three queries, however many assignments and students there are."""
    teacher = user.role == "trainer"
    st = None if teacher else current(user, db)
    allowed = batches(user, db) if teacher else {st.batch_id} if st else set()
    query = select(LabPractical, User.name).outerjoin(User, User.id == LabPractical.trainer_user_id).where(
        LabPractical.batch_id.in_(allowed)).order_by(LabPractical.created_at)
    rows = db.execute(query.where(LabPractical.trainer_user_id == user.sub) if teacher else query).all()
    if not teacher:
        rows = [(r, n) for r, n in rows if r.student_ids is None or st.id in r.student_ids]
    done = select(LabPracticalWork, User.name).join(Student, Student.id == LabPracticalWork.student_id).join(User, User.id == Student.user_id).join(
        LabPractical, LabPractical.id == LabPracticalWork.practical_id).where(LabPractical.id.in_([r.id for r, _ in rows]))
    if teacher:  # Only students who are still in the batch.
        done = done.where(Student.batch_id == LabPractical.batch_id, Student.id.in_(batch_students().with_only_columns(Student.id)))
    else:
        done = done.where(Student.id == (st.id if st else None))
    progress = {}
    for work, name in db.execute(done.order_by(LabPracticalWork.version)):
        entry = progress.setdefault((work.practical_id, work.student_id),
                                    dict(assignment=work.practical_id, student=work.student_id, name=name, versions=[]))
        if work.version:
            entry["versions"].append(shown(work))
    # An archived assignment stays visible to a student who worked on it.
    if not teacher:
        rows = [(r, n) for r, n in rows if r.status != "archived" or (r.id, st.id) in progress]
    return {"assignments": [dict(r.brief, id=r.id, batch=r.batch_id, due=str(r.due), trainer=name or "", status=r.status, revision=r.revision,
                                 limits=r.limits, checks=r.checks if teacher else [c["name"] for c in r.checks],
                                 **({"students": r.student_ids} if teacher else {})) for r, name in rows],
            "progress": list(progress.values()), "batch": st.batch_id if st else None}


@router.post("/{key}/start")
def start(key: str, user=Depends(student), db: Session = Depends(get_db)):
    st = current(user, db)
    practical = given(db, key, st)
    if not versions(db, key, st.id, started=True):
        if practical.status != "open":
            raise HTTPException(409, "The trainer has closed this assignment")
        db.add(LabPracticalWork(id=uuid.uuid4().hex, college_id=st.college_id, practical_id=key, student_id=st.id, version=0,
                                status="In progress", evidence={}, created_at=dt.datetime.utcnow()))
        try:
            db.commit()
        except IntegrityError:  # Two tabs started it together.
            db.rollback()
    return {"files": load(practical.files_key)}


@router.post("/{key}/check")
def check(key: str, req: Session_, user=Depends(student), actor=Depends(identity), runtime=Depends(provider), db: Session = Depends(get_db)):
    practical = given(db, key, current(user, db))
    if practical.checks and not req.session:
        raise HTTPException(409, "Start the workspace to run the checks")
    db.commit()  # The commands can take a minute. No transaction stays open.
    return {"results": run_checks(practical, req, actor, runtime) or []}


@router.post("/{key}/submit")
def submit(key: str, req: Evidence, user=Depends(student), actor=Depends(identity), runtime=Depends(provider), db: Session = Depends(get_db)):
    st = current(user, db)
    practical = given(db, key, st)
    rows = versions(db, key, st.id, started=True)
    asked = bool(rows) and rows[-1].status == "Changes requested"  # The trainer waits for this version, also after closing.
    if practical.status != "open" and not asked:
        raise HTTPException(409, "The trainer has closed this assignment")
    if not rows or (len(rows) == 1 and practical.due < dt.date.today()):
        raise HTTPException(409, "Start the assignment before its deadline")
    if rows[-1].version and not asked:
        raise HTTPException(409, "Already submitted")
    version, name = rows[-1].version + 1, uuid.uuid4().hex
    db.commit()
    results = run_checks(practical, req, actor, runtime)
    db.add(LabPracticalWork(
        id=name, college_id=st.college_id, practical_id=key, student_id=st.id, version=version, revision=practical.revision,
        status="Resubmitted" if version > 1 else "Submitted", evidence=req.model_dump(exclude={"files", "session"}),
        results=results, files_key=store(req.files, "work", name), created_at=dt.datetime.utcnow()))
    record_audit(db, user, "lab.practical_submitted", "lab_practical", key, {"version": version, "revision": practical.revision})
    notify_user(db, practical.trainer_user_id, "Lab work submitted", f"{get_user_name(db, user.sub)} · {practical.brief['title']}",
                title_ta="ஆய்வகப் பணி சமர்ப்பிக்கப்பட்டது", link="/trainer/labs/assignments")
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "Already submitted") from None
    return {"id": name, "results": results}


def authorized(key, sid, user, db):
    allowed = batches(user, db)
    batch = db.scalar(batch_students().where(Student.id == sid).with_only_columns(Student.batch_id))
    if batch not in allowed:
        raise HTTPException(404, "Student unavailable")
    assigned(db, key, {batch}, user.sub)
    return versions(db, key, sid)


@router.get("/{key}/{sid}/{version}")
def snapshot(key: str, sid: str, version: str, user=Depends(trainer), db: Session = Depends(get_db)):
    for row in authorized(key, sid, user, db):
        if row.id == version:
            return dict(shown(row), files=load(row.files_key))
    raise HTTPException(404, "Submission unavailable")


@router.post("/{key}/{sid}/{version}/review")
def review(key: str, sid: str, version: str, req: Review, user=Depends(trainer), db: Session = Depends(get_db)):
    rows = authorized(key, sid, user, db)
    last = rows[-1] if rows else None
    if not last or last.id != version or last.status in ("Changes requested", "Completed"):
        raise HTTPException(409, "Refresh to review the latest version")
    if last.status == "Approved" and req.status != "Completed":
        raise HTTPException(409, "Approved work can only be marked completed")
    if req.status != "Under review" and (req.marks is None or not req.feedback.strip()):
        raise HTTPException(422, "Provide marks and feedback")
    last.status, last.marks, last.feedback, last.reviewed_by = req.status, req.marks, req.feedback, user.sub
    last.reviewed_at = dt.datetime.utcnow()
    record_audit(db, user, "lab.practical_reviewed", "lab_practical_work", last.id, {"status": req.status, "marks": req.marks})
    if req.status != "Under review":
        title = db.get(LabPractical, key).brief["title"]
        notify_user(db, db.scalar(select(Student.user_id).where(Student.id == sid)), "Lab feedback is ready", f"{title}: {req.status}",
                    title_ta="ஆய்வகக் கருத்து தயார்", link="/student/labs?view=assigned")
    db.commit()
    return {"status": req.status}
