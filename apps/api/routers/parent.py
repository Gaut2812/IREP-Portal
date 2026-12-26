from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel
from typing import Optional, List
from sqlalchemy.orm import Session
from sqlalchemy import select, update
import json

from core.database import get_db
from core.security import get_current_user, TokenPayload, require_role
from core.tenant import get_child_for_parent, get_parent_children, get_user_name
from models.schema import ParentMonthlyRecord, Student, StudentProject, StudentSkill, ProjectDemoEvent, User, Certificate

BAND_TA = {"Placement Ready": "வேலைவாய்ப்புக்கு தயார்", "Nearly Ready": "கிட்டத்தட்ட தயார்", "Needs Support": "ஆதரவு தேவை"}

router = APIRouter(prefix="/parent", tags=["Parent Screens"])

class RSVPRequest(BaseModel):
    event_id: str
    status: str  # attending or declined (yes / no / maybe also accepted)
    guest_count: int = 1  # 0..10
    child_id: Optional[str] = None  # parents of two children say which one; default: the first linked child

# --- SCREEN 15: Parent View (PDF 10) ---
from services.parent_overview import build_parent_overview
from services.audit import record_audit


@router.get("/me/children")
def list_my_children(
    current_user: TokenPayload = Depends(require_role(["parent"])),
    db: Session = Depends(get_db),
):
    children = get_parent_children(current_user, db)
    return {
        "children": [
            {
                "id": c.id,
                "name": get_user_name(db, c.user_id, "Student"),
                "semester": c.semester,
                "branch": c.branch,
                "batch_name": c.batch_name,
            }
            for c in children
        ]
    }


@router.get("/overview")
def get_parent_overview(
    lang: str = "en",
    child_id: Optional[str] = None,
    current_user: TokenPayload = Depends(require_role(["parent"])),
    db: Session = Depends(get_db),
):
    """Screen 15 overview for one child (defaults to the first linked child)."""
    child = get_child_for_parent(current_user, db, child_id)
    child_name = get_user_name(db, child.user_id, "Student")
    return build_parent_overview(db, child, child_name, current_user, lang)


@router.get("/children/{child_id}/overview")
def get_child_overview(
    child_id: str,
    lang: str = "en",
    current_user: TokenPayload = Depends(require_role(["parent"])),
    db: Session = Depends(get_db),
):
    child = get_child_for_parent(current_user, db, child_id)
    child_name = get_user_name(db, child.user_id, "Student")
    return build_parent_overview(db, child, child_name, current_user, lang)


@router.post("/rsvp", include_in_schema=False)
def submit_rsvp_legacy(
    req: RSVPRequest,
    current_user: TokenPayload = Depends(require_role(["parent"])),
    db: Session = Depends(get_db),
):
    """Legacy Screen 15 RSVP. Stored per parent like every RSVP (it used to overwrite one shared row)."""
    _save_card_rsvp(db, current_user, req)
    db.commit()
    return {"success": True, "message": f"RSVP saved for {req.event_id}. Thank you!"}


CARD_STATUS = {"attending": "yes", "declined": "no", "yes": "yes", "no": "no", "maybe": "maybe"}


def _save_card_rsvp(db: Session, current_user: TokenPayload, req: "RSVPRequest"):
    from routers.events import save_parent_rsvp
    status = CARD_STATUS.get((req.status or "").strip().lower())
    if status is None:
        raise HTTPException(status_code=422, detail="status must be attending or declined")
    return save_parent_rsvp(db, current_user, req.event_id, status, req.guest_count, req.child_id)

# --- SCREEN 33: Parent Projects & Portfolio ---
@router.get("/portfolio")
def get_parent_portfolio(
    lang: str = "en",
    child_id: Optional[str] = None,
    current_user: TokenPayload = Depends(require_role(["parent"])),
    db: Session = Depends(get_db)
):
    college_id = current_user.college_id
    student = get_child_for_parent(current_user, db, child_id)
    from services.consent import is_granted
    from services.readiness import latest_snapshot
    from services.sprint_board import build_board
    from models.schema import College, Team, TeamMember, Sprint

    if not is_granted(db, student.id, "parent_data_processing"):
        raise HTTPException(status_code=403, detail="Consent is required to view this portfolio.")
    ward_name = get_user_name(db, student.user_id, "Student")
    ward_branch = "Sem " + str(student.semester) + " · " + student.branch

    # Query the child's projects inside this tenant
    projects = db.execute(
        select(StudentProject).filter_by(college_id=college_id, student_id=student.id).order_by(StudentProject.created_at.desc(), StudentProject.id)
    ).scalars().all()

    formatted_projects = []
    for p in projects:
        try:
            stack = json.loads(p.tech_stack) if p.tech_stack else []
        except Exception:
            stack = [s.strip() for s in p.tech_stack.split(",") if s.strip()]

        formatted_projects.append({
            "id": p.id,
            "title": p.title,
            "tagline": p.tagline,
            "category": p.category,
            "what_ward_built": p.parent_summary or p.description,
            "role_description": p.role_description,
            "team_size": p.team_size,
            "team_name": p.team_name,
            "tech_stack": stack,
            "live_demo_url": p.live_demo_url,
            "github_url": p.github_url,
            "status": p.status,
            "trainer_verified": p.trainer_verified,
            "score_percent": p.score_percent if p.trainer_verified else None,
            "trainer_feedback": p.trainer_feedback if p.trainer_verified else None,
            "is_featured": p.is_featured
        })

    # The next real event that takes RSVPs (a demo day first), with this parent's own answer; None when there is none
    from routers.events import next_demo_day_for_parent
    demo_day_info = next_demo_day_for_parent(db, current_user, student, lang)

    college = db.get(College, student.college_id)
    snapshot = latest_snapshot(db, student)
    band = snapshot.band if snapshot else None
    # Only the linked team's aggregate progress, using the board's calculation.
    team = db.scalar(select(Team).join(TeamMember).join(Sprint, Sprint.team_id == Team.id).where(
        TeamMember.student_id == student.id, Sprint.status == "active"
    ).order_by(Sprint.created_at.desc(), Sprint.id).limit(1))
    milestone = None
    if team:
        board = build_board(db, team, viewer_student_id=student.id)
        sprint, metrics = board["sprint"], board["metrics"]
        milestone = {
            "sprint_name": f"Sprint {sprint['number']} of {sprint['total']}",
            "active_project": team.project_title,
            "progress_percent": metrics["progress_pct"],
            "completed_points": metrics["points_done"],
            "total_points": metrics["points_total"],
            "status_text": sprint["status"].title(),
            "deadline": f"Week {sprint['ends_week']}",
            "build_status": board["build"]["status"].title() if board["build"] else None,
        }
    reviewed = next((p for p in projects if p.trainer_verified and p.trainer_feedback), None)
    skills = db.scalars(select(StudentSkill).filter_by(college_id=student.college_id, student_id=student.id))
    return {
        "ward": {
            "name": ward_name,
            "details": ward_branch,
            "college": college.name if college else None,
            "readiness_score": snapshot.score if snapshot else None,
            "readiness_band": band if lang == "en" else BAND_TA.get(band, band),
        },
        "milestone_progress": milestone,
        "featured_projects": formatted_projects,
        "mentor_evaluation": {
            "trainer_name": reviewed.trainer_name,
            "title": reviewed.title,
            "remark": reviewed.trainer_feedback,
        } if reviewed else None,
        "demo_day_invitation": demo_day_info,
        "practical_skills": [
            {"skill": skill.skill_name, "tamil_label": skill.skill_name,
             "description": skill.category, "level": skill.level}
            for skill in skills
        ],
    }


@router.post("/portfolio/rsvp")
def submit_portfolio_rsvp(
    req: RSVPRequest,
    current_user: TokenPayload = Depends(require_role(["parent"])),
    db: Session = Depends(get_db)
):
    rsvp = _save_card_rsvp(db, current_user, req)
    db.commit()
    card = {"yes": "attending", "no": "declined", "maybe": "maybe"}[rsvp.status]
    return {
        "success": True,
        "message": f"RSVP recorded as '{card}'",
        "rsvp_status": card,
        "guest_count": rsvp.guests
    }


