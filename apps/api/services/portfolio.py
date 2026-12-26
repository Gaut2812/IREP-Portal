"""Student-owned evidence, live board assignments and a restricted public projection."""
import datetime
import json
import uuid

from fastapi import HTTPException
from sqlalchemy import select, update

from core.security import TokenPayload
from models.schema import (
    Badge, College, PortfolioImage, PortfolioProfile, ProgramBatch, SprintTask, Student,
    StudentBadge, StudentProject, StudentSkill, Team, TeamMember, TrainingProgram, User,
)
from services import consent
from services.dashboard_details import solved_count
from services.readiness import latest_snapshot
from services.sprint_board import team_for_user, team_members, visible_sprint


def student_viewer(st):
    return TokenPayload(sub=st.user_id, role="student", college_id=st.college_id)


def lock_student(db, student):
    db.execute(update(Student).where(Student.id == student.id).values(id=Student.id, updated_at=Student.updated_at))


def profile_for(db, st):
    return db.scalar(select(PortfolioProfile).filter_by(student_id=st.id, college_id=st.college_id))


def owned(st):
    return select(StudentProject).filter_by(student_id=st.id, college_id=st.college_id)


def assignments(db, st):
    """The original Team.project_id can refer to just one member's portfolio.
    Other members get a stable, independent identity without writing during a GET.
    """
    viewer = student_viewer(st)
    teams = db.scalars(select(Team).join(TeamMember, TeamMember.team_id == Team.id)
                       .where(TeamMember.student_id == st.id, TeamMember.college_id == Team.college_id))
    for team in teams:
        try:
            team_for_user(db, team.id, viewer)
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            continue
        yield team


def project_pairs(db, st):
    entries = {p.id: p for p in db.scalars(owned(st).order_by(StudentProject.created_at, StudentProject.id))}
    linked = {p.source_team_id: p for p in entries.values() if p.source_team_id}
    team_map = {}
    for team in assignments(db, st):
        row = entries.get(team.project_id) or linked.get(team.id)
        if row is None:
            key = uuid.uuid5(uuid.NAMESPACE_URL, f"irep:team:{team.id}:student:{st.id}").hex
            row = StudentProject(
                id=f"proj_{key}", student_id=st.id, college_id=st.college_id, source_team_id=team.id,
                title=team.project_title[:128], description=team.description or "", category="capstone",
                team_name=team.name[:64], team_size=1, tech_stack=json.dumps([v.strip() for v in (team.tech_stack or "").split(",") if v.strip()]), github_url="", status="in_progress",
                is_featured=False, trainer_verified=False, trainer_name="", score_percent=0)
            entries[row.id] = row
        team_map[row.id] = team
    # Preserve an approved historical report after membership ends, without live team data.
    return [(p, team_map.get(p.id)) for p in entries.values()
            if not p.source_team_id or p.id in team_map or p.trainer_verified]


def project_for(db, st, project_id, *, write=False):
    if write:
        lock_student(db, st)
    for p, team in project_pairs(db, st):
        if p.id != project_id:
            continue
        if write:
            if p.source_team_id and not team:
                raise HTTPException(409, "This assignment is archived")
            if team:
                p.source_team_id = team.id
                db.add(p)
                db.flush()
        return p, team
    raise HTTPException(404, "Project not found")


def log_entry(p, action, actor, **values):
    entry = {"id": uuid.uuid4().hex, "action": action, "actor": actor,
             "at": datetime.datetime.now(datetime.timezone.utc).isoformat(), **values}
    p.review_log = [*(p.review_log or []), entry]


def history(p):
    rows = list(p.review_log or [])
    if p.trainer_verified and (not rows or rows[-1]["action"] != "approved"):
        rows.append({"action": "approved", "actor": p.trainer_name, "score": p.score_percent,
                     "feedback": p.trainer_feedback, "at": None})
    return rows


def code_review(p, pr, score=None, *, waiting=False, merged=False):
    """Only publish a repository-backed decision for the reviewed version, once."""
    details = dict(p.portfolio_details or {})
    if waiting:
        details["_merge"] = {"id": pr.id, "score": score}
        p.portfolio_details = details
        return
    if merged:
        decision = details.get("_merge") or {}
        if decision.get("id") != pr.id:
            return
        score = decision["score"]
    details.pop("_merge", None)
    p.portfolio_details = details
    p.review_log = history(p)
    p.review_state = "approved"
    p.trainer_verified = True
    p.trainer_name = pr.reviewed_by or ""
    p.trainer_feedback = pr.review_feedback
    p.score_percent = score or 0
    log_entry(p, "approved", p.trainer_name, score=score, feedback=p.trainer_feedback, review=pr.id)


def invalidate(p):
    if "_merge" in (p.portfolio_details or {}):
        p.portfolio_details = {k: v for k, v in p.portfolio_details.items() if k != "_merge"}
    if p.trainer_verified or p.review_state in ("pending", "changes"):
        p.review_log = history(p)
        log_entry(p, "revised", "Student")
    p.trainer_verified = False
    p.review_state = None
    p.trainer_name, p.trainer_feedback, p.score_percent = "", None, 0


def task_evidence(db, team, st):
    if not team:
        return []
    rows = db.scalars(select(SprintTask).filter_by(team_id=team.id, college_id=team.college_id)
                      .order_by(SprintTask.created_at, SprintTask.id))
    return [{"title": task.title, "done": task.column_name == "done",
             "submissions": [s for s in task.work_submissions or [] if s.get("student_id") == st.id]}
            for task in rows if task.assignee_student_id == st.id]


def technology_stack(p):
    try:
        stack = json.loads(p.tech_stack or "[]")
    except ValueError:
        stack = [s.strip() for s in p.tech_stack.split(",") if s.strip()]
    return stack if isinstance(stack, list) else []


def project_data(db, st, p, team, images):
    details = p.portfolio_details or {}
    members = [m["name"] for m in team_members(db, team)] if team else details.get("members", [])
    tasks = task_evidence(db, team, st)
    sprint = visible_sprint(db, team) if team else None
    repo = p.github_url
    if not repo and team and team.repo_full_name:
        repo = f"https://github.com/{team.repo_full_name}"
    state = "approved" if p.trainer_verified else p.review_state or "draft"
    status = p.status
    if team and team.project_id != p.id:
        status = "completed" if p.trainer_verified or (not team.project_type and sprint and sprint.status == "closed") else "in_progress"
    events = history(p)
    return {
        "id": p.id, "title": team.project_title if team and team.project_id != p.id else p.title,
        "category": p.category, "tagline": p.tagline, "description": p.description or (team.description if team else ""),
        "parent_summary": p.parent_summary, "role_description": p.role_description, "tech_stack": technology_stack(p),
        "team_id": team.id if team else None, "assigned": bool(team or p.source_team_id),
        "team_size": len(members) if team else p.team_size, "team_name": team.name if team else p.team_name,
        "members": members, "github_url": repo, "live_demo_url": p.live_demo_url, "status": status,
        "problem": details.get("problem") or (team.goals if team else None),
        "solution": details.get("solution"), "architecture": details.get("architecture"),
        "documentation_url": details.get("documentation_url"), "is_featured": p.is_featured,
        "trainer_verified": p.trainer_verified, "trainer_name": p.trainer_name,
        "trainer_feedback": p.trainer_feedback, "score_percent": events[-1].get("score") if p.trainer_verified else None,
        "review_state": state, "history": events, "tasks": tasks,
        "thumbnail": next((img.id for img in images if img.kind == "thumbnail"), None),
        "screenshots": [img.id for img in images if img.kind == "screenshot"],
    }


def images_for(db, ids):
    by_project = {}
    for image in db.scalars(select(PortfolioImage).where(PortfolioImage.project_id.in_(ids))
                            .order_by(PortfolioImage.created_at, PortfolioImage.id)):
        by_project.setdefault(image.project_id, []).append(image)
    return by_project


def current_grant(db, student):
    if not consent.allowed(db, student, "public_portfolio"):
        return None
    row = consent.latest(db, student.id, "public_portfolio")
    return row.id if row and row.status == "granted" and row.college_id == student.college_id else None


def sharing(db, st):
    profile = profile_for(db, st)
    grant = current_grant(db, st)
    return {"allowed": bool(grant), "token": profile.share_token if profile and grant and profile.share_consent_id == grant else None,
            "projects": profile.shared_projects or [] if profile else []}


def portfolio(db, st):
    from services import credentials
    pairs = project_pairs(db, st)
    images = images_for(db, [p.id for p, _ in pairs])
    projects = [project_data(db, st, p, team, images.get(p.id, [])) for p, team in pairs]
    profile = profile_for(db, st)
    user, college = db.get(User, st.user_id), db.get(College, st.college_id)
    program = db.scalar(select(TrainingProgram.name).join(ProgramBatch).where(ProgramBatch.batch_id == st.batch_id))
    certificates = credentials.earned(db, st)
    skill_records = list(db.scalars(select(StudentSkill).filter_by(college_id=st.college_id, student_id=st.id)))
    reported = [s.skill_name for s in skill_records if not (s.verified_by or "").strip()]
    skills = [{"id": s.id, "skill_name": s.skill_name, "level": s.level, "category": s.category,
               "verified_by": s.verified_by, "problems_solved": s.problems_solved}
              for s in skill_records if (s.verified_by or "").strip()]
    badges = [{"name": b.name_en, "earned_on": earned} for b, earned in db.execute(
        select(Badge, StudentBadge.earned_on).join(StudentBadge, StudentBadge.badge_id == Badge.id)
        .where(StudentBadge.student_id == st.id, StudentBadge.college_id == st.college_id,
               Badge.college_id == st.college_id)
        .order_by(StudentBadge.earned_on.desc(), Badge.id))]
    marks = [p["score_percent"] for p in projects if p["score_percent"] is not None]
    snapshot = latest_snapshot(db, st)
    return {
        "student": {"id": st.id, "name": user.name, "roll_no": st.register_no, "branch": st.branch,
                    "semester": st.semester, "college": college.name if college else None, "program": program or st.track,
                    "bio": profile.bio if profile else None, "github": profile.github if profile else None,
                    "linkedin": profile.linkedin if profile else None, "skills": (profile.skills or []) if profile and profile.skills is not None else reported,
                    "readiness_score": snapshot.score if snapshot else None, "readiness_band": snapshot.band if snapshot else None},
        "stats": {"total_projects": len(projects), "verified_projects": sum(p["trainer_verified"] for p in projects),
                  "featured_projects": sum(p["is_featured"] for p in projects), "verified_skills_count": len(skills),
                  "skill_badges": len(badges), "problems_solved": solved_count(db, st),
                  "avg_project_score": round(sum(marks) / len(marks), 1) if marks else None},
        "projects": projects, "verified_skills": skills, "badges": badges,
        "certifications": [{"id": c.id, "status": c.status, **credentials.summary(c)} for c in certificates],
        "sharing": sharing(db, st),
    }


def public_owner(db, token):
    profile = db.scalar(select(PortfolioProfile).filter_by(share_token=token))
    if profile and profile.share_consent_id:
        st = db.scalar(select(Student).join(User, User.id == Student.user_id).where(
            Student.id == profile.student_id, Student.college_id == profile.college_id,
            User.college_id == profile.college_id, User.is_active.is_(True), User.role == "student"))
        if st and current_grant(db, st) == profile.share_consent_id:
            return st, profile.shared_projects or []
    raise HTTPException(404, "This portfolio is unavailable")


def public_view(data, selected):
    # Explicit allowlist. Never expose student IDs, grades, submissions, team identities or private proofs.
    def pick(record, fields):
        return {k: record[k] for k in fields.split()}

    return {
        "student": pick(data["student"], "name bio github linkedin skills program"),
        "projects": [pick(p, "title category description tech_stack github_url live_demo_url status trainer_verified thumbnail team_size assigned")
                     for p in data["projects"] if p["id"] in selected],
        "verified_skills": [pick(s, "skill_name level") for s in data["verified_skills"]],
        "badges": data["badges"],
        "certifications": [pick(c, "title issuer issued_on expires_on expired verification") for c in data["certifications"]],
    }
