"""Coding problems: who sees which, how a run is judged, and what a student may read of the result.

Hidden tests stay in this module: the lab manager gets their inputs but not the answers, and the browser gets a verdict
without input, answer or program output.
"""
import datetime
import uuid

from fastapi import HTTPException
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.orm import Session

from core.security import PLATFORM_TENANT
from models.schema import LabProblem, LabProblemAttempt, Student

LANGUAGES = ("Python", "Java", "C", "C++", "JavaScript")
ACCEPTED = "Accepted"


def visible(batch_ids):
    """Platform problems, and those of the given batches."""
    platform = and_(LabProblem.college_id == PLATFORM_TENANT, LabProblem.batch_id.is_(None))
    return or_(platform, LabProblem.batch_id.in_(batch_ids))


def find(db: Session, key: str, batch_ids, author: str | None = None) -> LabProblem:
    row = db.scalar(select(LabProblem).where(LabProblem.id == key, visible(batch_ids), LabProblem.status != "archived"))
    if not row or (author is None and row.status != "published") or (author and row.status == "draft" and row.author_id != author):
        raise HTTPException(404, "Problem not found")
    return row


def card(row: LabProblem, **more):
    return dict(id=row.id, title=row.title, difficulty=row.difficulty, topics=row.topics, languages=row.languages,
                batch=row.batch_id, status=row.status, **more)


def page(row: LabProblem):
    """What a student sees. The number of hidden tests is no secret, their content is."""
    return card(row, body=row.body, samples=row.samples, hidden=len(row.hidden), time_ms=row.time_ms, memory_mb=row.memory_mb)


def progress(db: Session, student: Student) -> dict:
    """problem id -> (attempts, accepted attempts), in one query."""
    rows = db.execute(select(LabProblemAttempt.problem_id, func.count(), func.sum(case((LabProblemAttempt.verdict == ACCEPTED, 1), else_=0)))
                      .where(LabProblemAttempt.student_id == student.id, LabProblemAttempt.college_id == student.college_id)
                      .group_by(LabProblemAttempt.problem_id))
    return {key: (n, int(ok or 0)) for key, n, ok in rows}


def same(got: str, expected: str) -> bool:
    """Equal lines, ignoring spaces at line ends and empty lines at the end."""
    def lines(text):
        return [line.rstrip() for line in text.replace("\r\n", "\n").rstrip().split("\n")]
    return lines(got) == lines(expected)


def verdict(run: dict, expected: str | None, memory_mb: int) -> str:
    if run["late"]:
        return "Time limit exceeded"
    if run["kb"] > memory_mb * 1024 or "OutOfMemoryError" in run["err"] or run["code"] in (137, -9):
        return "Memory limit exceeded"
    if run["full"]:
        return "Output limit exceeded"
    if run["code"]:
        return "Runtime error"
    return ACCEPTED if expected is None or same(run["out"], expected) else "Wrong answer"


def execute(runtime, actor, problem: LabProblem, language: str, source: str, inputs: list[str]) -> dict:
    if language not in problem.languages:
        raise HTTPException(422, "This problem does not accept " + language)
    return runtime.request("judge", **actor, language=language, source=source, inputs=inputs, time_ms=problem.time_ms, memory_mb=problem.memory_mb)


def shown(run: dict, test: dict | None, memory_mb: int, number: int) -> dict:
    """One open test: a sample, or the student's own input."""
    expected = test and test.get("expected")
    return dict(number=number, verdict=verdict(run, expected, memory_mb), input=test and test["stdin"][:2000], expected=expected and expected[:2000],
                output=run["out"][:8000], error=run["err"][-4000:], ms=run["ms"], kb=run["kb"], hidden=False)


def try_out(runtime, actor, problem, language, source, stdin=None) -> dict:
    """The samples, or one run with the student's own input. Nothing is stored."""
    tests = [dict(stdin=stdin, expected=None)] if stdin is not None else problem.samples
    done = execute(runtime, actor, problem, language, source, [t["stdin"] for t in tests])
    results = [shown(r, t, problem.memory_mb, i + 1) for i, (r, t) in enumerate(zip(done["runs"], tests))]
    if not done["built"]:
        return dict(verdict="Compilation error", message=done["message"], results=[], passed=0, total=len(tests))
    bad = next((r["verdict"] for r in results if r["verdict"] != ACCEPTED), None)
    return dict(verdict=bad or ("Finished" if stdin is not None else ACCEPTED), message=done["message"], results=results,
                passed=sum(r["verdict"] == ACCEPTED for r in results), total=len(tests))


def submit(db: Session, runtime, actor, student: Student, problem: LabProblem, language: str, source: str) -> LabProblemAttempt:
    tests = [*problem.samples, *problem.hidden]
    db.commit()  # No transaction stays open while the program runs.
    done = execute(runtime, actor, problem, language, source, [t["stdin"] for t in tests])
    results = []
    for i, (run, test) in enumerate(zip(done["runs"], tests)):
        if i < len(problem.samples):
            results.append(shown(run, test, problem.memory_mb, i + 1))
        else:  # Neither input nor output: the output could repeat the hidden input.
            results.append(dict(number=i + 1, verdict=verdict(run, test["expected"], problem.memory_mb), ms=run["ms"], kb=run["kb"], hidden=True))
    bad = next((r["verdict"] for r in results if r["verdict"] != ACCEPTED), None)
    row = LabProblemAttempt(
        id="lpa_" + uuid.uuid4().hex[:24], college_id=student.college_id, student_id=student.id, problem_id=problem.id, language=language,
        source=source, verdict="Compilation error" if not done["built"] else bad or ACCEPTED,
        passed=sum(r["verdict"] == ACCEPTED for r in results), total=len(tests),
        time_ms=max((r["ms"] for r in results), default=None), memory_kb=max((r["kb"] for r in results), default=None),
        results=results if done["built"] else [dict(number=0, verdict="Compilation error", error=done["message"], hidden=False)],
        created_at=datetime.datetime.utcnow())
    db.add(row)
    return row


def attempt(row: LabProblemAttempt, full=False):
    data = dict(id=row.id, problem=row.problem_id, language=row.language, verdict=row.verdict, passed=row.passed, total=row.total, ms=row.time_ms, kb=row.memory_kb,
                when=int(row.created_at.replace(tzinfo=datetime.timezone.utc).timestamp() * 1000))
    return dict(data, source=row.source, results=row.results) if full else data
