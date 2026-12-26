"""Screen 12: student dashboard payload assembled from rows."""
import datetime
from typing import Optional

from sqlalchemy import select, func
from sqlalchemy.orm import Session

from core.security import TokenPayload
from models.schema import (
    Student, SkillScore, ReadinessSnapshot, SessionItem, SprintTask, StudentProject,
    Event, Badge, StudentBadge, Certificate, SessionAttendance, PullRequest, Team, TeamMember, Batch, ProgramBatch, TrainingProgram,
)
from services.readiness import ATTENDANCE_TARGET, attendance_counts, latest_snapshot, get_config, COMPONENT_LABELS
from services.dashboard_details import practice_streaks, solved_count, solved_recently
from services.interviews import next_interview
from services.cohort_naming import group_label
from services.training_scope import active_batch_trainers, student_batch_content
from core.security import PLATFORM_TENANT

DAY_TA = {"Mon": "திங்", "Tue": "செவ்", "Wed": "புத", "Thu": "வியா", "Fri": "வெள்", "Sat": "சனி", "Sun": "ஞாயி"}


def _greeting(name: str, lang: str, now: Optional[datetime.datetime] = None) -> str:
    now = now or datetime.datetime.now()
    first = (name or "").split(" ")[0]
    hour = now.hour
    if lang == "ta":
        word = "காலை வணக்கம்" if hour < 12 else ("மதிய வணக்கம்" if hour < 17 else "மாலை வணக்கம்")
        return f"{word}, {first} 👋"
    word = "Good morning" if hour < 12 else ("Good afternoon" if hour < 17 else "Good evening")
    return f"{word}, {first} 👋"


def _week_sessions(db: Session, student: Student):
    """Sessions of the student's batch for the current ISO week (Mon–Sat); if the
    week is empty, the most recent week that has sessions. Classes run Mon–Sat: on a Sunday the
    week that matters is the one starting tomorrow (the seed schedules it the same way)."""
    today = datetime.date.today()
    monday = today - datetime.timedelta(days=today.weekday())
    if today.weekday() == 6:
        monday += datetime.timedelta(days=7)
    q = select(SessionItem).where(student_batch_content(SessionItem, student))
    rows = db.execute(q.order_by(SessionItem.scheduled_start)).scalars().all()
    if not rows:
        return [], monday
    in_week = [r for r in rows if monday <= r.scheduled_start.date() <= monday + datetime.timedelta(days=6)]
    if in_week:
        return in_week, monday
    last = rows[-1].scheduled_start.date()
    monday = last - datetime.timedelta(days=last.weekday())
    return [r for r in rows if monday <= r.scheduled_start.date() <= monday + datetime.timedelta(days=6)], monday


def _duration_label(minutes: int, lang: str) -> str:
    hrs = minutes / 60
    if hrs >= 1 and float(hrs).is_integer():
        n = int(hrs)
        if lang == "ta":
            return f"{n} மணி"
        return f"{n} hr" if n == 1 else f"{n} hrs"
    return f"{minutes} {'நிமி' if lang == 'ta' else 'min'}"


def build_student_dashboard(db: Session, student: Student, current_user: TokenPayload, lang: str = "en") -> dict:
    college_id = student.college_id
    snap = latest_snapshot(db, student)
    cfg = get_config(db, college_id)

    # previous month comparison for problems solved: use the snapshot delta semantic for score,
    # and 30-day accepted submissions for problems
    skills = db.execute(
        select(SkillScore).filter_by(student_id=student.id, college_id=college_id).order_by(SkillScore.sort_order)
    ).scalars().all()

    sessions, monday = _week_sessions(db, student)
    from services.live_sessions import session_status
    attendance_by_session = {a.session_id: a for a in db.execute(select(SessionAttendance).where(
        SessionAttendance.student_id == student.id, SessionAttendance.session_id.in_([s.id for s in sessions] or ["_"]))).scalars()}
    week_no = sessions[0].week_no if sessions and sessions[0].week_no else None

    # Current project: my sprint-board team (title, size and progress all come from the team)
    # Progress and "my open tasks" come from my team's active sprint, the same numbers the board shows
    # (before, every task in the college was counted and "mine" was matched by initials).
    from services.sprint_board import active_sprint
    team = db.execute(
        select(Team).join(TeamMember, TeamMember.team_id == Team.id)
        .where(TeamMember.student_id == student.id, Team.college_id == college_id)
    ).scalars().first()
    sprint = active_sprint(db, team) if team else None
    tasks = db.execute(
        select(SprintTask).where(SprintTask.college_id == college_id, SprintTask.team_id == team.id,
                                 SprintTask.sprint_id == (sprint.id if sprint else None))
    ).scalars().all() if team else []
    total_pts = sum(t.story_points for t in tasks)
    done_pts = sum(t.story_points for t in tasks if t.column_name == "done")
    open_mine = len([t for t in tasks if t.column_name != "done" and t.assignee_student_id == student.id])
    pending_prs = db.execute(
        select(func.count(PullRequest.id)).where(PullRequest.college_id == college_id, PullRequest.author_id == student.id,
                                                 PullRequest.status == "pending",
                                                 PullRequest.task_id.in_([t.id for t in tasks] or ["_"]))
    ).scalar_one()
    team_size = db.execute(select(func.count(TeamMember.id)).filter_by(team_id=team.id)).scalar_one() if team else 0
    portfolio = db.execute(select(StudentProject).filter_by(id=team.project_id, college_id=college_id)).scalar_one_or_none()         if team and team.project_id else None

    # Upcoming: personal events + batch events + college-wide, from today, next 5
    now = datetime.datetime.now()
    ev_q = select(Event).where(
        Event.college_id == college_id, Event.status == "published",
        Event.starts_at >= now - datetime.timedelta(hours=12),
        (Event.student_id == student.id) | (Event.student_id.is_(None)),
        (Event.batch_id == student.batch_id) | (Event.batch_id.is_(None)),
        Event.audience.in_(["students", "all"]),
    ).order_by(Event.starts_at).limit(5)
    events = db.execute(ev_q).scalars().all()

    badges = db.execute(
        select(Badge, StudentBadge.earned_on)
        .join(StudentBadge, StudentBadge.badge_id == Badge.id)
        .where(StudentBadge.student_id == student.id, StudentBadge.college_id == college_id)
        .order_by(StudentBadge.earned_on.desc())
    ).all()

    from core.tenant import get_user_name
    display_name = get_user_name(db, student.user_id, "Student")
    attended, total_sessions = attendance_counts(db, student)
    current, best = practice_streaks(db, student)

    def ev_date(e: Event) -> str:
        d = e.starts_at
        if d.date() - datetime.date.today() <= datetime.timedelta(days=6) and d.date() >= datetime.date.today():
            day = d.strftime("%a")
            label = DAY_TA.get(day, day) if lang == "ta" else day
            return f"{label} {d.strftime('%I:%M %p').lstrip('0')}" if d.hour not in (0, 9, 10) else label
        return d.strftime("%b %d")

    batch = db.get(Batch, student.batch_id) if student.batch_id else None
    program = db.scalar(select(TrainingProgram.name).join(ProgramBatch)
                        .where(ProgramBatch.batch_id == student.batch_id)) if batch else None
    trainers = []
    if batch and batch.is_active and (
        batch.college_id == student.college_id or
        (batch.college_id == PLATFORM_TENANT and db.get(ProgramBatch, batch.id))
    ):
        trainers = [account.name for _, account in db.execute(active_batch_trainers(batch))]
    return {
        "student": {
            "id": student.id,
            "name": display_name,
            "greeting": _greeting(display_name, lang),
            "semester": student.semester,
            "branch": student.branch,
            "batch": group_label(batch) if batch else None, "program": program,
            "trainers": trainers,
            "track": student.track,
            "week_label": f"Week {week_no}" if week_no else "",
            "readiness_score": snap.score if snap else None,
            "readiness_band": snap.band if snap else None,
            "readiness_delta": snap.delta if snap else None,
            "has_snapshot": snap is not None,
            "snapshot_date": snap.snapshot_date.isoformat() if snap else None,
            "problems_solved": solved_count(db, student),
            "problems_delta": solved_recently(db, student),          # distinct problems accepted in the last 30 days
            "attendance_pct": round(100 * attended / total_sessions, 2) if total_sessions else None,
            "attendance_target": ATTENDANCE_TARGET,
            "sessions_attended": attended,
            "sessions_total": total_sessions,
            "streak_days": current,
            "streak_best": best,
        },
        "skill_progress": [
            {"key": s.skill_key, "skill": (s.label_ta if lang == "ta" and s.label_ta else s.label_en), "percentage": s.percentage, "color": s.color}
            for s in skills
        ],
        "this_week": [
            {
                "id": s.id,
                "day": (DAY_TA.get(s.scheduled_start.strftime("%a"), s.scheduled_start.strftime("%a")) if lang == "ta" else s.scheduled_start.strftime("%a")),
                "topic": s.title,
                "duration": _duration_label(s.duration_min, lang),
                "type": s.session_type,
                "status": session_status(s, attendance_by_session.get(s.id), datetime.datetime.now()),   # from the clock, not the stored value
                "is_lab": s.duration_min >= 120 or s.session_type != "Live",
            }
            for s in sessions
        ],
        "current_project": {
            "id": team.id,
            "title": team.project_title,
            "team_name": team.name,
            "team_size": team_size,
            "category": portfolio.category if portfolio else None,      # fullstack, machine_learning, iot, cloud
            "sprint": {"number": sprint.number, "total": sprint.total_sprints} if sprint else None,
            "progress_pct": int(round(done_pts * 100 / total_pts)) if total_pts else 0,
            "open_tasks": open_mine,
            "pending_prs": pending_prs,
        } if team else None,
        "next_interview": next_interview(db, student, datetime.datetime.now()),
        "upcoming_events": [
            {"id": e.id, "title": (e.title_ta if lang == "ta" and e.title_ta else e.title_en), "kind": e.kind, "date": ev_date(e), "starts_at": e.starts_at.isoformat()}
            for e in events
        ],
        "badges": [
            {"id": b.id, "name": (b.name_ta if lang == "ta" and b.name_ta else b.name_en),
             "description": (b.description_ta if lang == "ta" and b.description_ta else b.description_en),
             "icon": b.icon, "earned_on": earned.isoformat() if earned else None}
            for b, earned in badges
        ],
        "config": {"ready_min": cfg.band_ready_min, "nearly_min": cfg.band_nearly_min},
    }


def build_why_score(db: Session, student: Student, lang: str = "en") -> dict:
    snap = latest_snapshot(db, student)
    cfg = get_config(db, student.college_id)
    rows = (snap.breakdown if snap and snap.breakdown else [])
    return {
        "score": snap.score if snap else None,
        "band": snap.band if snap else None,
        "snapshot_date": snap.snapshot_date.isoformat() if snap else None,
        "thresholds": {"ready_min": cfg.band_ready_min, "nearly_min": cfg.band_nearly_min},
        "components": [
            {
                "key": r["key"],
                "label": (r.get("label_ta") if lang == "ta" and r.get("label_ta") else r.get("label_en", r["key"])),
                "value": r["value"],
                "weight": r["weight"],
                "contribution": r["contribution"],
            }
            for r in rows
        ],
        "history": [
            {"date": h.snapshot_date.isoformat(), "score": h.score}
            for h in reversed(db.execute(
                select(ReadinessSnapshot).filter_by(student_id=student.id, college_id=student.college_id)
                .order_by(ReadinessSnapshot.snapshot_date.desc(), ReadinessSnapshot.created_at.desc()).limit(12)
            ).scalars().all())
        ],
    }
