"""Screen 22 · Assessments (trainer): problems and tests down to 24 and 23, results back (L13);
the IREP question and problem banks from 46 (L37). Spec: docs/screens/22-assessments.md"""
import datetime
import uuid
from typing import List, Literal, Optional
from collections import Counter

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import PLATFORM_TENANT, TokenPayload, require_role
from core.tenant import get_trainer_for_user, get_user_name
from models.schema import (AttemptAnswer, AuditLog, Batch, CodingHintUsage, CodingProblem, CodingSubmission, DriveRound, PracticeQuestion, PracticeTest, ProctorEvent, Student,
                           TestAttempt, TestCase, User)
from services.cohort_naming import group_names
from services.audit import record_audit
from services.assessments import availability, caller_student, trainer_items
from services.code_harness import STDIO_TEMPLATES
from services.practice import practice_overview, score_ratio
from services.notifications import notify_user
from services.training_scope import assigned_batches, batch_students

router = APIRouter(tags=["Assessments"])
TRAINER = require_role(["trainer"])
STAFF = require_role(["irep_admin"])
KINDS = {"problem": CodingProblem, "test": PracticeTest}
DIFFICULTIES = ("Easy", "Medium", "Hard")
OPTIONS = ("A", "B", "C", "D")


class CaseIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    input_data: str = Field(max_length=20000)
    expected_output: str = Field(max_length=20000)
    is_hidden: bool = False
    explanation: Optional[str] = Field(default=None, max_length=4000)


class Assignment(BaseModel):
    batch_ids: List[str] = Field(default_factory=list)
    starts_at: Optional[datetime.datetime] = None
    due_at: Optional[datetime.datetime] = None


class ProblemIn(Assignment):
    supported_languages: List[Literal["python", "java", "cpp", "javascript"]] = Field(default_factory=lambda: list(STDIO_TEMPLATES), min_length=1, max_length=4)
    time_limit_ms: int = Field(default=2000, ge=500, le=10000)
    memory_limit_mb: int = Field(default=256, ge=16, le=1024)
    starter_codes: dict[str, str] = Field(default_factory=dict, max_length=4)
    title: str = Field(min_length=3, max_length=255)
    statement: str = Field(min_length=10, max_length=20000)
    constraints: str = Field(default="", max_length=4000)
    difficulty: str = "Medium"
    topic: str = Field(default="General", max_length=64)
    example_input: Optional[str] = None
    example_output: Optional[str] = None
    trainer_notes: Optional[str] = Field(default=None, max_length=4000)
    starter_code: str = Field(default="def solve():\n    pass\n", max_length=20000)
    cases: List[CaseIn] = Field(min_length=1, max_length=50)


class QuestionIn(BaseModel):
    difficulty: Optional[Literal["Easy", "Medium", "Hard"]] = None
    question_text: str = Field(min_length=5, max_length=4000)
    option_a: str = Field(min_length=1, max_length=255)
    option_b: str = Field(min_length=1, max_length=255)
    option_c: str = Field(min_length=1, max_length=255)
    option_d: str = Field(min_length=1, max_length=255)
    correct_option: str
    section_name: str = Field(default="Quantitative", max_length=64)
    topic: str = Field(default="General", max_length=64)
    explanation: Optional[str] = Field(default=None, max_length=4000)


class TestIn(Assignment):
    marks_per_question: int = Field(default=1, ge=1, le=100)
    title: str = Field(min_length=3, max_length=255)
    category: str = Field(default="Aptitude", max_length=128)
    duration_min: int = Field(default=30, ge=5, le=180)
    questions: List[QuestionIn] = Field(min_length=1, max_length=100)


class PublishIn(Assignment):
    batch_ids: List[str] = Field(min_length=1)
    replace_groups: bool = False


class NotesIn(BaseModel):
    trainer_notes: Optional[str] = Field(default=None, max_length=4000)


# ------------------------------------------------------------------ builders (shared by 22 and the 46 bank)

def _set_content(db, item, req):
    if len(req.title.strip()) < 3:
        raise HTTPException(422, "Add a title with at least three characters.")
    item.title = req.title.strip()
    if isinstance(req, ProblemIn):
        if req.difficulty not in DIFFICULTIES or len(req.statement.strip()) < 10:
            raise HTTPException(422, "Choose a difficulty and add a description of at least ten characters.")
        sample = next((case for case in req.cases if not case.is_hidden), None)
        if not sample:
            raise HTTPException(422, "Add at least one visible sample case")
        if any(k not in STDIO_TEMPLATES or len(v) > 20000 for k, v in req.starter_codes.items()):
            raise HTTPException(422, "Check the language and length of your starter code.")
        if item.io_mode == "function" and req.supported_languages != ["python"]:
            raise HTTPException(422, "Function problems run in Python.")
        for key in ("statement", "constraints", "difficulty", "topic", "trainer_notes", "time_limit_ms",
                    "memory_limit_mb", "supported_languages"):
            setattr(item, key, getattr(req, key))
        item.example_input = req.example_input if req.example_input is not None else sample.input_data
        item.example_output = req.example_output if req.example_output is not None else sample.expected_output
        item.starter_codes = req.starter_codes or {"python": req.starter_code}
        item.starter_code = item.starter_codes.get("python", "")
        db.flush()
        for i, case in enumerate(req.cases, 1):
            db.add(TestCase(id=f"tc_{uuid.uuid4().hex[:16]}", college_id=item.college_id,
                            problem_id=item.id, test_order=i, **case.model_dump()))
    else:
        if any(q.correct_option not in OPTIONS or len(q.question_text.strip()) < 5 or
               not all(value.strip() for value in (q.option_a, q.option_b, q.option_c, q.option_d)) for q in req.questions):
            raise HTTPException(422, "Each question needs text, four options and a correct answer.")
        item.category, item.duration_min = req.category, req.duration_min
        item.marks_per_question = req.marks_per_question
        item.total_questions = len(req.questions)
        item.sections_json = dict(Counter(q.section_name for q in req.questions))
        db.flush()
        for i, q in enumerate(req.questions, 1):
            db.add(PracticeQuestion(id=f"pq_{uuid.uuid4().hex[:16]}", college_id=item.college_id,
                                    test_id=item.id, question_number=i, **q.model_dump()))


def _initial(status):
    return dict(status=status, batch_ids=None if status == "published" else [],
                published_at=datetime.datetime.utcnow() if status == "published" else None)


def _new_problem(db, college_id, req, author, status_):
    pid = f"prob_{uuid.uuid4().hex[:16]}"
    item = CodingProblem(id=pid, college_id=college_id, slug=pid, io_mode="stdio", trainer_author=author,
                         company_tags="", week_info="", **_initial(status_))
    db.add(item)
    _set_content(db, item, req)
    return item


def _new_test(db, college_id, req, status_):
    item = PracticeTest(id=f"test_{uuid.uuid4().hex[:16]}", college_id=college_id,
                        single_attempt=status_ == "draft", **_initial(status_))
    db.add(item)
    _set_content(db, item, req)
    return item


def _copy(db: Session, kind: str, src, college_id: str):
    """Import a bank item into a college as a draft (L37)."""
    if kind == "problem":
        p = CodingProblem(id=f"prob_{uuid.uuid4().hex[:16]}", college_id=college_id, status="draft", batch_ids=[], source_id=src.id,
                          **{k: getattr(src, k) for k in ("title", "difficulty", "topic", "company_tags", "week_info", "statement", "example_input",
                                                          "example_output", "constraints", "time_limit_ms", "memory_limit_mb", "starter_codes",
                                                          "starter_code", "trainer_notes", "trainer_author", "io_mode", "supported_languages")})
        p.slug = p.id
        db.add(p)
        db.flush()
        for c in db.execute(select(TestCase).where(TestCase.problem_id == src.id).order_by(TestCase.test_order)).scalars():
            db.add(TestCase(id=f"tc_{uuid.uuid4().hex[:16]}", college_id=college_id, problem_id=p.id, test_order=c.test_order,
                            is_hidden=c.is_hidden, name=c.name, input_data=c.input_data, expected_output=c.expected_output, explanation=c.explanation))
        return p
    t = PracticeTest(id=f"test_{uuid.uuid4().hex[:16]}", college_id=college_id, status="draft", batch_ids=[], source_id=src.id,
                     single_attempt=True,
                     **{k: getattr(src, k) for k in ("title", "category", "duration_min", "total_questions", "sections_json", "marks_per_question")})
    db.add(t)
    db.flush()
    for q in db.execute(select(PracticeQuestion).where(PracticeQuestion.test_id == src.id).order_by(PracticeQuestion.question_number)).scalars():
        db.add(PracticeQuestion(id=f"pq_{uuid.uuid4().hex[:16]}", college_id=college_id, test_id=t.id,
                                **{k: getattr(q, k) for k in ("question_number", "section_name", "topic", "question_text", "option_a", "option_b",
                                                              "option_c", "option_d", "correct_option", "explanation", "difficulty")}))
    return t


def _row(kind: str, item, batch_names: dict) -> dict:
    out = {"kind": kind, "id": item.id, "title": item.title, "status": item.status,
           "batch_ids": item.batch_ids, "batches": "all" if item.batch_ids is None else [batch_names.get(b, b) for b in item.batch_ids],
           "availability": availability(item),
           "starts_at": item.starts_at.astimezone().isoformat() if item.starts_at else None,
           "due_at": item.due_at.astimezone().isoformat() if item.due_at else None, "source_id": item.source_id}
    if kind == "problem":
        out.update({"difficulty": item.difficulty, "topic": item.topic, "trainer_notes": item.trainer_notes})
    else:
        out.update({"category": item.category, "questions": item.total_questions, "duration_min": item.duration_min,
                    "single_attempt": item.single_attempt, "marks_per_question": item.marks_per_question,
                    "total_marks": item.total_questions * item.marks_per_question})
    return out


# ------------------------------------------------------------------ Screen 22 (trainer)

def _mine(db: Session, user: TokenPayload) -> List[str]:
    trainer = get_trainer_for_user(user, db)
    return list(db.scalars(assigned_batches(trainer).with_only_columns(Batch.id)))


def _item(db: Session, kind: str, item_id: str, user: TokenPayload):
    model = KINDS.get(kind)
    if model is None:
        raise HTTPException(status_code=404, detail="Not found")
    item = db.scalar(trainer_items(model, user).where(model.id == item_id))
    if item is None:
        raise HTTPException(status_code=404, detail="Not found")
    return item


# "Delete" keeps what other records need (decision D2): an item students used is hidden (status "deleted") so
# results, readiness and reports stay correct; an item nobody used is removed for good.
DELETED = "deleted"


def _dates(item, req):
    def local(value):
        return value.astimezone().replace(tzinfo=None) if value and value.tzinfo else value

    start = local(req.starts_at) if "starts_at" in req.model_fields_set else item.starts_at
    due = local(req.due_at) if "due_at" in req.model_fields_set else item.due_at
    if due and (due <= datetime.datetime.now() or (start and start >= due)):
        raise HTTPException(422, "The closing time must be in the future and after the opening time.")
    return start, due


def _assign_draft(db, item, req, user):
    if not set(req.batch_ids) <= set(_mine(db, user)):
        raise HTTPException(403, "Choose only your assigned learning groups.")
    item.batch_ids = sorted(set(req.batch_ids))
    item.starts_at, item.due_at = _dates(item, req)


def _exclusive(db, item, user):
    if item.batch_ids is None or not set(item.batch_ids) <= set(_mine(db, user)):
        raise HTTPException(409, "This assessment is shared with other groups. Duplicate it to make changes.")


def _used(db, kind, key):
    column = TestAttempt.test_id if kind == "test" else CodingSubmission.problem_id
    return db.scalar(select(column).where(column == key).limit(1)) is not None


def _questions(db, item):
    return [dict(id=q.id, **{k: getattr(q, k) for k in QuestionIn.model_fields})
            for q in db.scalars(select(PracticeQuestion).where(PracticeQuestion.test_id == item.id)
                                .order_by(PracticeQuestion.question_number))]


def _content(db, kind, item):
    if kind == "test":
        return {"questions": _questions(db, item)}
    return {"statement": item.statement, "constraints": item.constraints, "io_mode": item.io_mode,
            "time_limit_ms": item.time_limit_ms, "memory_limit_mb": item.memory_limit_mb,
            "supported_languages": ["python"] if item.io_mode == "function" else item.supported_languages or list(STDIO_TEMPLATES),
            "starter_codes": item.starter_codes or {"python": item.starter_code},
            "cases": [{k: getattr(case, k) for k in CaseIn.model_fields} for case in item.test_cases]}


@router.get("/trainer/assessments/{kind}/{item_id}/content")
def content(kind: str, item_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    item = _item(db, kind, item_id, current_user)
    return {**_content(db, kind, item), "used": _used(db, kind, item_id)}


class Metadata(BaseModel):
    title: str = Field(min_length=3, max_length=255)
    trainer_notes: Optional[str] = Field(default=None, max_length=4000)


@router.patch("/trainer/assessments/{kind}/{item_id}")
def edit_metadata(kind: str, item_id: str, req: Metadata, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    item = _item(db, kind, item_id, current_user)
    _exclusive(db, item, current_user)
    if len(req.title.strip()) < 3:
        raise HTTPException(422, "Add a title with at least three characters.")
    item.title = req.title.strip()
    if kind == "problem" and "trainer_notes" in req.model_fields_set:
        item.trainer_notes = req.trainer_notes
    record_audit(db, current_user, "assessment.edited", kind, item_id)
    db.commit()
    return _row(kind, item, {})


@router.put("/trainer/assessments/{kind}/{item_id}")
def edit(kind: str, item_id: str, req: ProblemIn | TestIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    item = _item(db, kind, item_id, current_user)
    db.execute(update(type(item)).where(type(item).id == item.id).values(id=item.id))
    db.refresh(item)
    _exclusive(db, item, current_user)
    if (kind == "problem") != isinstance(req, ProblemIn):
        raise HTTPException(422, "Assessment type does not match.")
    if _used(db, kind, item.id) or item.status != "draft":
        raise HTTPException(409, "Only unused drafts can change their grading content. Duplicate this assessment.")
    _assign_draft(db, item, req, current_user)
    if kind == "test":
        db.execute(delete(PracticeQuestion).where(PracticeQuestion.test_id == item.id))
    else:
        db.execute(delete(TestCase).where(TestCase.problem_id == item.id))
    _set_content(db, item, req)
    record_audit(db, current_user, "assessment.edited", kind, item_id)
    db.commit()
    return _row(kind, item, {})


@router.post("/trainer/assessments/{kind}/{item_id}/duplicate", status_code=201)
def duplicate(kind: str, item_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    src = _item(db, kind, item_id, current_user)
    item = _copy(db, kind, src, current_user.college_id)
    item.source_id = src.source_id
    item.title = f"{src.title[:248]} (copy)"
    if kind == "test":
        item.single_attempt = src.single_attempt
    record_audit(db, current_user, "assessment.created", kind, item.id, {"duplicate_of": item_id})
    db.commit()
    return _row(kind, item, {})


@router.post("/trainer/assessments/{kind}/{item_id}/archive")
def archive(kind: str, item_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    item = _item(db, kind, item_id, current_user)
    _exclusive(db, item, current_user)
    if kind == "test" and (db.scalar(select(DriveRound.id).where(DriveRound.test_id == item.id)) or
                           db.scalar(select(TestAttempt.id).where(TestAttempt.test_id == item.id,
                                     TestAttempt.status == "in_progress", TestAttempt.ends_at > datetime.datetime.utcnow()))):
        raise HTTPException(409, "A drive or an active attempt is using this assessment.")
    item.status = "archived"
    record_audit(db, current_user, "assessment.archived", kind, item.id)
    db.commit()
    return _row(kind, item, {})


@router.get("/trainer/assessments")
def list_assessments(current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    mine = _mine(db, current_user)
    names = group_names(db, Batch.id.in_(mine))
    probs = db.scalars(trainer_items(CodingProblem, current_user).order_by(CodingProblem.title)).all()
    tests = db.scalars(trainer_items(PracticeTest, current_user).order_by(PracticeTest.title)).all()
    roster = batch_students().with_only_columns(Student.id, Student.batch_id, Student.college_id).where(
        Student.batch_id.in_(mine)).subquery()
    counts = Counter()
    for group, college, count in db.execute(select(roster.c.batch_id, roster.c.college_id, func.count()).group_by(
            roster.c.batch_id, roster.c.college_id)):
        counts[group] += count
        if college == current_user.college_id:
            counts[None] += count

    def rows(kind, items, model, parent, outcome):
        # One grouped query per assessment type. A student can have several successful attempts.
        completed = Counter()
        for key, group, college, count in db.execute(
            select(parent, roster.c.batch_id, roster.c.college_id, func.count(func.distinct(model.student_id)))
            .join(roster, roster.c.id == model.student_id)
            .where(parent.in_([i.id for i in items]), model.status == outcome)
            .group_by(parent, roster.c.batch_id, roster.c.college_id)
        ):
            completed[key, group] += count
            if college == current_user.college_id:
                completed[key, None] += count
        result = []
        for item in items:
            groups = [None] if item.batch_ids is None else set(mine).intersection(item.batch_ids)
            row = _row(kind, item, names)
            if item.batch_ids is not None:
                row.update(batch_ids=sorted(groups), batches=[names.get(g, g) for g in sorted(groups)])
            row.update(eligible=sum(counts[g] for g in groups), done=sum(completed[item.id, g] for g in groups),
                       shared=item.batch_ids is None or not set(item.batch_ids) <= set(mine))
            result.append(row)
        return result

    return {"batches": [{"id": b, "name": names.get(b, b)} for b in mine],
            "problems": rows("problem", probs, CodingSubmission, CodingSubmission.problem_id, "Accepted"),
            "tests": rows("test", tests, TestAttempt, TestAttempt.test_id, "submitted")}


@router.post("/trainer/assessments/problems", status_code=status.HTTP_201_CREATED)
def create_problem(req: ProblemIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    p = _new_problem(db, current_user.college_id, req, get_user_name(db, current_user.sub, "Trainer"), "draft")
    _assign_draft(db, p, req, current_user)
    record_audit(db, current_user, "assessment.created", "coding_problem", p.id, {"cases": len(req.cases)})
    db.commit()
    return _row("problem", p, {})


@router.post("/trainer/assessments/tests", status_code=status.HTTP_201_CREATED)
def create_test(req: TestIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    t = _new_test(db, current_user.college_id, req, "draft")
    _assign_draft(db, t, req, current_user)
    record_audit(db, current_user, "assessment.created", "practice_test", t.id, {"questions": len(req.questions)})
    db.commit()
    return _row("test", t, {})


@router.put("/trainer/assessments/{kind}/{item_id}/assignment")
def assignment(kind: str, item_id: str, req: Assignment, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    item = _item(db, kind, item_id, current_user)
    _exclusive(db, item, current_user)
    if item.status != "draft" or _used(db, kind, item_id):
        raise HTTPException(409, "Only unused drafts can be reassigned here.")
    _assign_draft(db, item, req, current_user)
    record_audit(db, current_user, "assessment.assigned", kind, item.id)
    db.commit()
    return _row(kind, item, {})


@router.put("/trainer/assessments/problem/{item_id}/notes")
def set_notes(item_id: str, req: NotesIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    """Trainer notes travel down to 24 with the problem (L13)."""
    p = _item(db, "problem", item_id, current_user)
    p.trainer_notes = (req.trainer_notes or "").strip() or None
    p.trainer_author = get_user_name(db, current_user.sub, p.trainer_author)
    db.commit()
    return _row("problem", p, {})


@router.post("/trainer/assessments/{kind}/{item_id}/publish")
def publish(kind: str, item_id: str, req: PublishIn, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    item = _item(db, kind, item_id, current_user)
    model = type(item)
    db.execute(update(model).where(model.id == item.id).values(id=model.id))
    db.refresh(item)
    mine = set(_mine(db, current_user))
    chosen = set(req.batch_ids)
    if not chosen <= mine:
        raise HTTPException(status_code=403, detail="You can publish only to your own batches")
    starts_at, due_at = _dates(item, req)
    if req.replace_groups or (starts_at, due_at) != (item.starts_at, item.due_at):
        _exclusive(db, item, current_user)
    if item.status == "archived":
        raise HTTPException(409, "Duplicate an archived assessment to publish it again.")
    if kind == "test" and item.single_attempt and db.scalar(
        select(TestAttempt.id).where(TestAttempt.test_id == item.id).limit(1)
    ):
        if item.status != "published" or not chosen <= set(item.batch_ids or []) or (
            (starts_at, due_at) != (item.starts_at, item.due_at) or
            (req.replace_groups and chosen != set(item.batch_ids or []))
        ):
            raise HTTPException(409, "This assessment already has attempts. Create a new assessment to change availability.")
    if item.status == "published" and item.batch_ids is None:
        new_targets = set()                                    # already open to every batch
    else:
        current = set(item.batch_ids or []) if item.status == "published" else set()
        new_targets = chosen - current
        item.batch_ids = sorted(chosen if req.replace_groups else current | chosen)
    item.status = "published"
    item.published_at = item.published_at or datetime.datetime.utcnow()
    item.starts_at, item.due_at = starts_at, due_at
    students = db.scalars(batch_students().with_only_columns(Student.user_id)
                          .where(Student.batch_id.in_(new_targets))).all()
    link = f"/student/coding/{item.id}" if kind == "problem" else f"/student/tests/{item.id}"
    due = f" · due {item.due_at.strftime('%d %b %H:%M')}" if item.due_at else ""
    for uid in students:
        if uid:
            notify_user(db, uid, f"New {'coding problem' if kind == 'problem' else 'practice test'}: {item.title}", f"From your trainer{due}",
                        title_ta=f"புதிய {'கோடிங் கணக்கு' if kind == 'problem' else 'பயிற்சித் தேர்வு'}: {item.title}",
                        kind="assessment", link=link)
    record_audit(db, current_user, "assessment.published", kind, item.id, {"batches": sorted(chosen), "notified": len(students)})
    db.commit()
    names = group_names(db, Batch.id.in_(mine))
    return {**_row(kind, item, names), "notified": len(students)}


@router.post("/trainer/assessments/{kind}/{item_id}/unpublish")
def unpublish(kind: str, item_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    """Withdraw from my batches only; other trainers' batches keep it."""
    item = _item(db, kind, item_id, current_user)
    mine = set(_mine(db, current_user))
    current = set(item.batch_ids or []) if item.batch_ids is not None else set(
        db.execute(select(Batch.id).where(Batch.college_id == current_user.college_id)).scalars())
    left = sorted(current - mine)
    if item.status != "published":
        raise HTTPException(409, "This assessment is not published.")
    item.batch_ids = left or sorted(current & mine)
    if not left:
        item.status = "draft"
    record_audit(db, current_user, "assessment.unpublished", kind, item.id, {"batches_left": len(left)})
    db.commit()
    names = group_names(db, Batch.college_id == current_user.college_id)
    return _row(kind, item, names)


@router.delete("/trainer/assessments/{kind}/{item_id}")
def delete_item(kind: str, item_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    """Delete a coding problem or practice test of my college.

    409 while it is published to batches that are not mine, used by a mock drive, or a student is mid-attempt.
    Never used by a student: removed for good. Used: hidden from every list, kept for results and reports."""
    item = _item(db, kind, item_id, current_user)
    mine = set(_mine(db, current_user))
    if item.status == "published" and (item.batch_ids is None or not set(item.batch_ids) <= mine):
        raise HTTPException(status_code=409, detail="It is published to other trainers' batches; they must unpublish it first")
    if kind == "test":
        if db.execute(select(DriveRound.id).where(DriveRound.test_id == item.id)).first():
            raise HTTPException(status_code=409, detail="A mock drive uses this test; remove it from the drive first")
        attempts = db.execute(select(TestAttempt.status).where(TestAttempt.test_id == item.id)).scalars().all()
        if any(a != "submitted" for a in attempts):
            raise HTTPException(status_code=409, detail="A student is taking this test right now; try again after it is submitted")
        used = bool(attempts)
    else:
        used = bool(db.execute(select(CodingSubmission.id).where(CodingSubmission.problem_id == item.id)).first()
                    or db.execute(select(CodingHintUsage.id).where(CodingHintUsage.problem_id == item.id)).first())
    if used:
        item.status, item.batch_ids = DELETED, []
        mode = "hidden"
    else:
        child = TestCase if kind == "problem" else PracticeQuestion
        parent_col = TestCase.problem_id if kind == "problem" else PracticeQuestion.test_id
        for row in db.execute(select(child).where(parent_col == item.id)).scalars():
            db.delete(row)
        db.flush()
        db.delete(item)
        mode = "removed"
    record_audit(db, current_user, "assessment.deleted", kind, item_id, {"mode": mode, "title": item.title})
    db.commit()
    return {"success": True, "mode": mode}


class FeedbackIn(BaseModel):
    feedback: str = Field(max_length=2000)


@router.put("/trainer/assessments/problem/{problem_id}/feedback/{submission_id}")
def save_problem_feedback(problem_id: str, submission_id: str, req: FeedbackIn,
                          current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    item = _item(db, "problem", problem_id, current_user)
    roster = batch_students().with_only_columns(Student.id).where(Student.batch_id.in_(_mine(db, current_user)))
    if item.batch_ids is None:
        roster = roster.where(Student.college_id == item.college_id)
    else:
        roster = roster.where(Student.batch_id.in_(item.batch_ids))
    sub = db.scalar(select(CodingSubmission).where(CodingSubmission.id == submission_id,
                    CodingSubmission.problem_id == item.id, CodingSubmission.student_id.in_(roster)))
    if item.status != "published" or not sub:
        raise HTTPException(404, "Submission not found")
    sub.trainer_feedback = req.feedback.strip() or None
    record_audit(db, current_user, "assessment.feedback", "coding_submission", sub.id)
    db.commit()
    return {"feedback": sub.trainer_feedback}


@router.put("/trainer/assessments/test/{test_id}/feedback/{attempt_id}")
def save_test_feedback(test_id: str, attempt_id: str, req: FeedbackIn,
                       current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    test = _item(db, "test", test_id, current_user)
    roster = batch_students().with_only_columns(Student.id).where(Student.batch_id.in_(_mine(db, current_user)))
    if test.batch_ids is None:
        roster = roster.where(Student.college_id == test.college_id)
    else:
        roster = roster.where(Student.batch_id.in_(test.batch_ids))
    attempt = db.scalar(select(TestAttempt).where(
        TestAttempt.id == attempt_id, TestAttempt.test_id == test.id, TestAttempt.status == "submitted",
        TestAttempt.student_id.in_(roster),
    ))
    if test.status != "published" or not attempt:
        raise HTTPException(404, "Submitted attempt not found")
    attempt.trainer_feedback = req.feedback.strip() or None
    attempt.feedback_by = get_user_name(db, current_user.sub, "Trainer") if attempt.trainer_feedback else None
    record_audit(db, current_user, "assessment.feedback", "test_attempt", attempt.id, {"test_id": test.id})
    db.commit()
    return {"feedback": attempt.trainer_feedback}


@router.get("/trainer/assessments/{kind}/{item_id}/results")
def results(kind: str, item_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    """L13 results back: the trainer's students that the item reaches."""
    item = _item(db, kind, item_id, current_user)
    mine = _mine(db, current_user)
    reach = mine if item.batch_ids is None else [b for b in mine if b in item.batch_ids]
    roster = batch_students().add_columns(User.name).where(Student.batch_id.in_(reach))
    if item.batch_ids is None:
        roster = roster.where(Student.college_id == item.college_id)
    rows = db.execute(roster.order_by(User.name, Student.id)).all()
    ids = [s.id for s, _ in rows]
    names = group_names(db, Batch.id.in_(reach))
    out = []
    performance = []
    if kind == "problem":
        subs = db.execute(select(CodingSubmission).where(CodingSubmission.problem_id == item.id, CodingSubmission.student_id.in_(ids or ["_"]))
                          .order_by(CodingSubmission.created_at)).scalars().all()
        by = {}
        for s in subs:
            by.setdefault(s.student_id, []).append(s)
        for st, name in rows:
            mine_subs = by.get(st.id, [])
            best = max(mine_subs, key=lambda s: (s.status == "Accepted", s.tests_passed, s.created_at), default=None)
            out.append({"student_id": st.id, "name": name, "batch": names.get(st.batch_id, st.batch_name), "attempts": len(mine_subs),
                        "attempt_id": best.id if best else None, "feedback": best.trainer_feedback if best else None,
                        "submitted_at": best.created_at.isoformat() + "Z" if best else None,
                        "language": best.language if best else None, "runtime_ms": best.runtime_ms if best else None,
                        "memory_mb": best.memory_mb if best else None, "hints": best.hints_used if best else None,
                        "result": best.status if best else None, "score": f"{best.tests_passed}/{best.tests_total}" if best else None,
                        "done": bool(best and best.status == "Accepted")})
    else:
        atts = db.execute(select(TestAttempt).where(TestAttempt.test_id == item.id, TestAttempt.student_id.in_(ids or ["_"]),
                                                    TestAttempt.status == "submitted")).scalars().all()
        by = {}
        for a in atts:
            by.setdefault(a.student_id, []).append(a)
        # integrity signals for the trainer: tab switches and time added back for a lost connection (practice test)
        switches = dict(db.execute(select(ProctorEvent.attempt_id, func.count(ProctorEvent.id))
                                   .where(ProctorEvent.attempt_id.in_([a.id for a in atts] or ["_"]), ProctorEvent.event_type == "tab_switch")
                                   .group_by(ProctorEvent.attempt_id)).all())
        for st, name in rows:
            mine_atts = by.get(st.id, [])
            best = max(mine_atts, key=lambda a: (score_ratio(a), a.started_at), default=None)
            out.append({"student_id": st.id, "name": name, "batch": names.get(st.batch_id, st.batch_name), "attempts": len(mine_atts),
                        "result": f"{round(best.accuracy_pct or 0)}%" if best else None,
                        "score": f"{best.score * item.marks_per_question}/{best.total_questions * item.marks_per_question}" if best and best.score is not None else None,
                        "done": bool(best), "time_taken": best.time_taken_sec if best else None,
                        "submitted_at": best.submitted_at.isoformat() + "Z" if best and best.submitted_at else None,
                        "attempt_id": best.id if best else None, "feedback": best.trainer_feedback if best else None,
                        "tab_switches": switches.get(best.id, 0) if best else None,
                        "paused_min": round((best.paused_seconds or 0) / 60, 1) if best else None})
        graded = [r["attempt_id"] for r in out if r["done"]]
        answers = {key: {} for key in graded}
        for ans in db.scalars(select(AttemptAnswer).where(AttemptAnswer.attempt_id.in_(graded))):
            answers[ans.attempt_id][ans.question_number] = ans.selected_option
        for row in out:
            row["answers"] = answers.get(row["attempt_id"], {})
        for q in db.scalars(select(PracticeQuestion).where(PracticeQuestion.test_id == item.id)
                            .order_by(PracticeQuestion.question_number)):
            values = Counter(a.get(q.question_number) for a in answers.values())
            performance.append({"number": q.question_number, "title": q.question_text, "topic": q.topic,
                                "key": q.correct_option, "correct": values[q.correct_option], "skipped": values[None]})
    done = sum(1 for r in out if r["done"])
    return {"item": _row(kind, item, {}), "students": out, "performance": performance,
            "summary": {"students": len(out), "attempted": sum(1 for r in out if r["attempts"]), "done": done}}


# ------------------------------------------------------------------ L37: the IREP bank (platform tenant)

def _bank_rows() -> tuple:
    def masters(model):
        authored = select(AuditLog.id).where(AuditLog.entity_id == model.id,
                    AuditLog.action.in_(["assessment.created", "assessment.imported"])).exists()
        return select(model).where(model.college_id == PLATFORM_TENANT, model.status == "published",
                                   ~authored).order_by(model.title)
    return masters(CodingProblem), masters(PracticeTest)


@router.get("/trainer/bank")
def bank_for_trainer(current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    qp, qt = _bank_rows()
    imported = {s for s in db.execute(select(CodingProblem.source_id).where(CodingProblem.college_id == current_user.college_id,
                                                                             CodingProblem.status != DELETED)).scalars() if s}
    imported |= {s for s in db.execute(select(PracticeTest.source_id).where(PracticeTest.college_id == current_user.college_id,
                                                                             PracticeTest.status != DELETED)).scalars() if s}
    return {"problems": [{**_row("problem", p, {}), "imported": p.id in imported,
                          "statement": p.statement, "constraints": p.constraints,
                          "example_input": p.example_input, "example_output": p.example_output} for p in db.scalars(qp)],
            "tests": [{**_row("test", t, {}), "imported": t.id in imported,
                       "library": _questions(db, t)} for t in db.scalars(qt)]}


@router.post("/trainer/bank/{kind}/{bank_id}/import", status_code=status.HTTP_201_CREATED)
def import_from_bank(kind: str, bank_id: str, current_user: TokenPayload = Depends(TRAINER), db: Session = Depends(get_db)):
    model = KINDS.get(kind)
    masters = _bank_rows()[0 if kind == "problem" else 1]
    src = db.scalar(masters.where(model.id == bank_id)) if model else None
    if src is None:
        raise HTTPException(status_code=404, detail="Bank item not found")
    existing = db.execute(select(model).where(model.college_id == current_user.college_id, model.source_id == src.id,
                                              model.status != DELETED)).scalars().first()
    if existing:
        raise HTTPException(status_code=409, detail=f"Already imported as {existing.id}")
    item = _copy(db, kind, src, current_user.college_id)
    record_audit(db, current_user, "assessment.imported", kind, item.id, {"from": src.id})
    db.commit()
    return _row(kind, item, {})


@router.get("/admin/content/bank")
def bank_for_staff(current_user: TokenPayload = Depends(STAFF), db: Session = Depends(get_db)):
    qp, qt = _bank_rows()
    used = dict(db.execute(select(CodingProblem.source_id, func.count(CodingProblem.id)).where(CodingProblem.source_id.is_not(None))
                           .group_by(CodingProblem.source_id)).all())
    used.update(dict(db.execute(select(PracticeTest.source_id, func.count(PracticeTest.id)).where(PracticeTest.source_id.is_not(None))
                                .group_by(PracticeTest.source_id)).all()))
    return {"problems": [{**_row("problem", p, {}), "imports": used.get(p.id, 0)} for p in db.execute(qp).scalars()],
            "tests": [{**_row("test", t, {}), "imports": used.get(t.id, 0)} for t in db.execute(qt).scalars()]}


@router.post("/admin/content/bank/problems", status_code=status.HTTP_201_CREATED)
def bank_add_problem(req: ProblemIn, current_user: TokenPayload = Depends(STAFF), db: Session = Depends(get_db)):
    p = _new_problem(db, PLATFORM_TENANT, req, "IREP", "published")
    record_audit(db, current_user, "bank.problem_added", "coding_problem", p.id, {"cases": len(req.cases)})
    db.commit()
    return _row("problem", p, {})


@router.post("/admin/content/bank/tests", status_code=status.HTTP_201_CREATED)
def bank_add_test(req: TestIn, current_user: TokenPayload = Depends(STAFF), db: Session = Depends(get_db)):
    t = _new_test(db, PLATFORM_TENANT, req, "published")
    record_audit(db, current_user, "bank.test_added", "practice_test", t.id, {"questions": len(req.questions)})
    db.commit()
    return _row("test", t, {})


# ------------------------------------------------------------------ Screen 23 list (student)

@router.get("/student/tests")
def student_tests(current_user: TokenPayload = Depends(require_role(["student"])), db: Session = Depends(get_db)):
    return practice_overview(db, caller_student(db, current_user))
