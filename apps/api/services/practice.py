"""Read-only practice overview, restricted to the caller's published tests."""
import datetime
from collections import defaultdict

from sqlalchemy import func, select

from models.schema import ScheduleChange, Student, PracticeTest, TestAttempt, TopicScore
from services.assessments import student_items


HEARTBEAT_SEC = 15          # the test page checks in this often while it is online
PAUSE_SLACK_SEC = 2 * HEARTBEAT_SEC   # gaps shorter than two missed heartbeats are normal jitter, not a pause
MAX_PAUSE_SEC = 600         # a lost connection can add at most 10 minutes per attempt (stops abuse of "going offline")
MAX_TAB_SWITCHES = 3        # warnings before the test is submitted for the student


def deadline_overrides(db, student_id):
    rows = db.execute(select(ScheduleChange.target_id, ScheduleChange.original_at, ScheduleChange.requested_for)
                      .join(Student, Student.id == ScheduleChange.student_id)
                      .where(ScheduleChange.student_id == student_id, ScheduleChange.batch_id == Student.batch_id,
                             ScheduleChange.college_id == Student.college_id, ScheduleChange.kind == "assessment_extension",
                             ScheduleChange.status == "approved"))
    return {(target, old): new for target, old, new in rows}


def test_deadline(test: PracticeTest, db=None, student_id=None, overrides=None) -> datetime.datetime | None:
    if test.due_at is None:
        return None
    # The existing authoring form stores campus-local timestamps. Attempts use UTC.
    if overrides is None:
        overrides = deadline_overrides(db, student_id) if db is not None and student_id else {}
    due_at = overrides.get((test.id, test.due_at), test.due_at)
    return due_at.astimezone(datetime.timezone.utc).replace(tzinfo=None)


def pause_credit(attempt: TestAttempt, now: datetime.datetime, deadline: datetime.datetime | None) -> int:
    """Preview the same connection credit for the list and the resume transaction."""
    seen = attempt.last_seen_at
    if seen is None or seen >= attempt.ends_at:
        return 0
    gap = int((min(now, attempt.ends_at) - seen).total_seconds()) - PAUSE_SLACK_SEC
    credit = min(max(0, gap), MAX_PAUSE_SEC - (attempt.paused_seconds or 0))
    if deadline is not None:
        credit = min(credit, max(0, int((deadline - attempt.ends_at).total_seconds())))
    return max(0, credit)


def score_ratio(attempt):
    return attempt.score / attempt.total_questions if attempt.score is not None and attempt.total_questions > 0 else -1


def practice_overview(db, student):
    tests = student_items(db, PracticeTest, student)
    if not tests:
        return {"tests": [], "attempts": [], "topics": []}

    now = datetime.datetime.utcnow()
    overrides = deadline_overrides(db, student.id)
    by_test = {test.id: test for test in tests}
    attempts = db.scalars(select(TestAttempt).where(
        TestAttempt.student_id == student.id, TestAttempt.college_id == student.college_id,
        TestAttempt.test_id.in_(by_test.keys()),
    ).order_by(TestAttempt.started_at.desc(), TestAttempt.id.desc())).all()

    history, graded, rows = [], [], []
    grouped = defaultdict(list)
    for attempt in attempts:
        grouped[attempt.test_id].append(attempt)
        test = by_test[attempt.test_id]
        deadline = test_deadline(test, overrides=overrides)
        status = attempt.status
        if status == "in_progress":
            end = attempt.ends_at + datetime.timedelta(seconds=pause_credit(attempt, now, deadline))
            if now >= end or (deadline and now >= deadline):
                status = "expired"
        submitted = status == "submitted"
        percentage = None
        if submitted and score_ratio(attempt) >= 0:
            graded.append(attempt.id)
            percentage = round(100 * score_ratio(attempt), 1)
        history.append({
            "id": attempt.id, "test_id": test.id, "title": test.title, "status": status,
            "date": (attempt.submitted_at or attempt.started_at).isoformat() + "Z",
            "score": attempt.score * test.marks_per_question if submitted and attempt.score is not None else None,
            "total": attempt.total_questions * test.marks_per_question, "percentage": percentage,
            "feedback": attempt.trainer_feedback if submitted else None, "feedback_by": attempt.feedback_by if submitted else None,
        })

    resumable = {a["test_id"] for a in history if a["status"] == "in_progress"}
    for test in tests:
        previous = grouped[test.id]
        best = max((a for a in previous if a.status == "submitted" and score_ratio(a) >= 0),
                   key=score_ratio, default=None)
        deadline = test_deadline(test, overrides=overrides)
        if deadline and now >= deadline:
            action = "closed"
        elif test.id in resumable:
            action = "resume"
        elif previous and test.single_attempt:
            action = "limit"
        else:
            action = "retake" if previous else "start"
        rows.append({
            "id": test.id, "title": test.title, "category": test.category, "questions": test.total_questions,
            "duration_min": test.duration_min, "due_at": deadline.isoformat() + "Z" if deadline else None,
            "total_marks": test.total_questions * test.marks_per_question,
            "best_score": f"{best.score * test.marks_per_question}/{best.total_questions * test.marks_per_question}" if best else None,
            "best_pct": round(100 * score_ratio(best), 1) if best else None,
            "attempts": len(previous), "completed": any(a.status == "submitted" for a in previous),
            "single_attempt": test.single_attempt, "action": action,
        })

    # Weight each question equally, including unanswered questions in graded attempts.
    scores = db.execute(select(TopicScore.section_name, TopicScore.topic,
                               func.sum(TopicScore.score), func.sum(TopicScore.total)).where(
        TopicScore.attempt_id.in_(graded), TopicScore.college_id == student.college_id, TopicScore.total > 0,
    ).group_by(TopicScore.section_name, TopicScore.topic).order_by(TopicScore.section_name, TopicScore.topic))
    topics = [{"section": section, "topic": name, "score": score, "total": total,
               "percentage": round(100 * score / total, 1)} for section, name, score, total in scores]
    topics.sort(key=lambda t: t["score"] / t["total"])
    history.sort(key=lambda a: a["date"], reverse=True)
    return {"tests": rows, "attempts": history, "topics": topics}
