"""Revision-aware code review data shared by the portal and signed GitHub events."""
import datetime
import difflib
import re
import uuid

from fastapi import HTTPException
from sqlalchemy import select

from models.schema import (Batch, PullRequestComment, PullRequestFile, SprintTask, Student)
from services.cohort_naming import group_label
from services.notifications import notify_user
from services.training_scope import active_batch_trainers, review_scope
from core.security import TokenPayload


def origin(pr):
    if pr.college_id == "col_demo_001" and pr.id in {"pr_39", "pr_41", "pr_28", "pr_14"}:
        return "demo"
    return pr.origin or "legacy"


def stamp(value):
    return value.isoformat() + "Z" if value else None


def checks(pr):
    # The old boolean and summary had successful model defaults, even on untested records.
    # Only the four known fixtures have explicit simulated results in their summaries.
    results = dict(pr.check_results or {})
    if origin(pr) == "demo" and pr.revision == 1 and not pr.head_sha:
        summary = pr.automated_checks_summary or ""
        tests = re.search(r"(\d+)/(\d+) (?:automated )?tests passing", summary, re.I)
        if tests:
            passed, total = map(int, tests.groups())
            results.update(tests_run=total, tests_passed=passed, tests_failed=total-passed)
        elif failure := re.search(r"(\d+) tests? failing", summary):
            results["tests_failed"] = int(failure[1])
        if re.search(r"lint(?:: 0 errors| clean)", summary, re.I):
            results["lint_errors"] = 0
        if "Security: Clean" in summary:
            results["security_alerts"] = 0
        if results:
            results["all_passed"] = pr.automated_checks_passed
    return results


def summary(db, pr):
    student = db.get(Student, pr.author_id)
    batch = db.get(Batch, student.batch_id) if student and student.batch_id else None
    results = checks(pr)
    data = {key: getattr(pr, key) for key in (
        "id", "pr_number", "title", "project_id", "project_name", "team_name", "task_id",
        "author_id", "author_name", "author_initials", "status", "story_points", "revision",
        "source_branch", "target_branch", "diff_summary", "review_feedback", "reviewed_by", "head_sha")}
    return dict(data, origin=origin(pr), group=group_label(batch) if batch else None,
                batch_id=student.batch_id if student else None, created_at=stamp(pr.created_at),
                submitted_at=stamp(pr.submitted_at or pr.created_at), reviewed_at=stamp(pr.reviewed_at),
                automated_checks_passed=results.get("all_passed"),
                automated_checks_summary=(pr.automated_checks_summary if results and origin(pr) == "demo"
                                          and not pr.head_sha and pr.revision == 1 else None),
                **{key: getattr(pr, key) if pr.status != "pending" else None
                   for key in ("code_quality_score", "test_coverage_score", "modularity_score")})


def history(pr):
    if pr.review_log:
        return list(pr.review_log)
    events = [dict(action="submitted", revision=1, at=stamp(pr.created_at), actor=pr.author_name)]
    if pr.review_feedback:
        events.append(dict(action="approve" if pr.status == "approved" else "request_changes",
                           feedback=pr.review_feedback, revision=1, actor=pr.reviewed_by, at=stamp(pr.reviewed_at),
                           ratings={"quality": pr.code_quality_score, "testing": pr.test_coverage_score,
                                    "modularity": pr.modularity_score}))
    return events


def log(pr, action, actor, **details):
    pr.review_log = [*history(pr), dict(action=action, actor=actor, revision=pr.revision,
                                        at=stamp(datetime.datetime.utcnow()), **details)]


def files_for(db, pr, revision):
    return list(db.scalars(select(PullRequestFile).filter_by(
        college_id=pr.college_id, pr_id=pr.id, revision=revision).order_by(PullRequestFile.filename)))


def comment_row(comment):
    return dict(id=comment.id, pr_id=comment.pr_id, file_id=comment.file_id, revision=comment.revision,
                side=comment.side or "new", line_number=comment.line_number, author_name=comment.author_name,
                author_role=comment.author_role, comment_text=comment.comment_text, created_at=stamp(comment.created_at))


def detail(db, pr, revision=None, reviewer=None):
    version = revision or pr.revision
    if version < 1 or version > pr.revision:
        raise HTTPException(404, "Revision unavailable")
    files = files_for(db, pr, version)
    comments = db.scalars(select(PullRequestComment).filter_by(
        college_id=pr.college_id, pr_id=pr.id).order_by(PullRequestComment.created_at))
    task = db.get(SprintTask, pr.task_id) if pr.task_id else None
    return dict(pr=summary(db, pr), revision=version, history=history(pr),
                draft=(pr.drafts or {}).get(reviewer) if reviewer else None,
                task=({key: getattr(task, key) for key in ("id", "title", "column_name", "story_points",
                                                          "assignee_name", "team_id")} if task else None),
                files=[dict(id=f.id, filename=f.filename, change_type=f.change_type, additions=f.additions,
                            deletions=f.deletions, diff_content=f.diff_content, source_text=f.source_text) for f in files],
                comments=[comment_row(c) for c in comments], automated_checks=checks(pr))


def validate_line(file, line, side):
    old = new = None
    for row in file.diff_content.splitlines():
        hunk = re.match(r"^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@", row)
        if hunk:
            old, new = map(int, hunk.groups())
        elif old is not None and row[:1] in {" ", "+", "-"}:
            if side == "old" and row[0] != "+" and line == old:
                return
            if side == "new" and row[0] != "-" and line == new:
                return
            old += row[0] != "+"
            new += row[0] != "-"
    raise HTTPException(422, "Choose a line in this revision's diff")


def start_revision(pr, *, sha=None):
    pr.review_log = history(pr)
    pr.revision += 1
    pr.submitted_at = datetime.datetime.utcnow()
    pr.head_sha = sha
    pr.status = "pending"
    pr.review_feedback = pr.reviewed_at = pr.reviewed_by = None
    pr.modularity_score = pr.code_quality_score = pr.test_coverage_score = None
    pr.check_results, pr.drafts = {}, {}
    pr.automated_checks_summary = pr.diff_summary = ""
    pr.automated_checks_passed = False
    log(pr, "submitted", pr.author_name, head_sha=sha)


def save_files(db, pr, sources, previous):
    additions = deletions = 0
    for path in sorted(set(previous) | set(sources)):
        before = previous.get(path, "").splitlines()
        after = sources.get(path, "").splitlines()
        lines = list(difflib.unified_diff(before, after, lineterm=""))[2:]
        plus = sum(s.startswith("+") for s in lines)
        minus = sum(s.startswith("-") for s in lines)
        additions += plus
        deletions += minus
        db.add(PullRequestFile(id="file_"+uuid.uuid4().hex, college_id=pr.college_id,
                               pr_id=pr.id, filename=path, revision=pr.revision,
                               change_type="deleted" if path not in sources else "added" if path not in previous else "modified",
                               additions=plus, deletions=minus, diff_content="\n".join(lines),
                               source_text=sources.get(path)))
    if not additions and not deletions:
        raise HTTPException(422, "Submit a changed version of your code")
    pr.diff_summary = f"+{additions} -{deletions}"


def notify_trainers(db, pr):
    student = db.get(Student, pr.author_id)
    batch = db.get(Batch, student.batch_id) if student.batch_id else None
    recipients = set()
    for trainer, account in db.execute(active_batch_trainers(batch)) if batch else []:
        user = TokenPayload(sub=account.id, role="trainer", college_id=trainer.college_id)
        if review_scope(db, user, pr):
            recipients.add(account.id)
    for uid in recipients:
        notify_user(db, uid, "Code ready for review", pr.title, kind="learning", link=f"/trainer/reviews/{pr.id}")
    return len(recipients)
