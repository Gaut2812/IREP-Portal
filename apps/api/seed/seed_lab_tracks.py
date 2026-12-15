"""Project tracks seed (docs/labs/REAL_WORLD_LABS_SPEC.md v1.6, F4; section 0.1 R1 and R11).

Loads seed/tracks/<slug>/track.yaml into one college as published tracks. Ids are fixed
(`trk_<college>_<slug>`, `..._m<n>`, `..._m<n>_t<k>`), so a re-run updates in place. A re-run also
removes demo enrolments and progress, restoring the demo state.
"""
from pathlib import Path

import yaml
from sqlalchemy import delete, select

from models.schema import LabMilestoneProgress, LabMilestoneTask, LabTrack, LabTrackEnrolment, LabTrackMilestone
from services.lab_agent import CHECK_TYPES

TRACKS_DIR = Path(__file__).parent / "tracks"
LAB_KINDS = {"linux", "docker_k8s", "ai_notebook", "cloud", "fullstack"}
# nb_* run once slice A1 serves the AI Notebook (spec 0.3, P3); the loader accepts them now.
KNOWN_CHECKS = set(CHECK_TYPES) | {"nb_variable", "nb_output_type", "nb_metric", "nb_runs_clean"}
LEVELS = {"beginner", "intermediate", "advanced"}


def load_track_files() -> list:
    """Every track.yaml, validated. Raises ValueError naming the file and the problem."""
    out = []
    for path in sorted(TRACKS_DIR.glob("*/track.yaml")):
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
        where = path.parent.name
        if data.get("slug") != where:
            raise ValueError(f"{where}: slug must match the folder name")
        if data.get("level") not in LEVELS:
            raise ValueError(f"{where}: level must be one of {sorted(LEVELS)}")
        for i, m in enumerate(data.get("milestones") or [], 1):
            if m.get("lab") not in LAB_KINDS:
                raise ValueError(f"{where} milestone {i}: unknown lab {m.get('lab')!r}")
            for k, t in enumerate(m.get("tasks") or [], 1):
                ctype = (t.get("check") or {}).get("type")
                if ctype not in KNOWN_CHECKS:
                    raise ValueError(f"{where} milestone {i} task {k}: unknown check type {ctype!r}")
                if ctype == "script" and not (t["check"].get("script") or "").strip():
                    raise ValueError(f"{where} milestone {i} task {k}: script check without a script")
        out.append(data)
    return out


def _upsert(db, model, row_id: str, **fields):
    row = db.get(model, row_id)
    if row is None:
        row = model(id=row_id, **fields)
        db.add(row)
    else:
        for k, v in fields.items():
            setattr(row, k, v)
    return row


def seed_lab_tracks(db, college_id: str = "col_demo_001") -> None:
    enrolments = db.execute(select(LabTrackEnrolment.id).where(LabTrackEnrolment.college_id == college_id)).scalars().all()
    if enrolments:
        db.execute(delete(LabMilestoneProgress).where(LabMilestoneProgress.enrolment_id.in_(enrolments)))
        db.execute(delete(LabTrackEnrolment).where(LabTrackEnrolment.id.in_(enrolments)))
    for data in load_track_files():
        tid = f"trk_{college_id}_{data['slug']}"
        seen_m, seen_t = set(), set()
        _upsert(db, LabTrack, tid, college_id=college_id, slug=data["slug"], title=data["title"], role=data["role"],
                level=data["level"], brief_md=data.get("brief", ""), est_hours=data.get("est_hours", 8),
                audience=data.get("audience") or [], min_semester=data.get("min_semester", 2),
                requires=data.get("requires") or [], status="published", source="seed")
        db.flush()                                   # no ORM relationships: parents first, then children
        for i, m in enumerate(data.get("milestones") or [], 1):
            mid = f"{tid}_m{i}"
            seen_m.add(mid)
            _upsert(db, LabTrackMilestone, mid, college_id=college_id, track_id=tid, ordinal=i, title=m["title"],
                    lab_kind=m["lab"], brief_md=m.get("brief", ""), setup_script=m.get("setup"),
                    starter_ref=m.get("starter"), est_minutes=m.get("est_minutes", 60))
            db.flush()
            for k, t in enumerate(m.get("tasks") or [], 1):
                check = t["check"]
                seen_t.add(f"{mid}_t{k}")
                _upsert(db, LabMilestoneTask, f"{mid}_t{k}", college_id=college_id, milestone_id=mid, ordinal=k,
                        text_md=t["text"], points=t.get("points", 10), check_type=check["type"],
                        check_params=check.get("params") or {}, check_script=check.get("script"),
                        timeout_sec=check.get("timeout_sec", 20), fail_message=t.get("fail", ""), hints=t.get("hints") or [])
        db.flush()
        mids = db.execute(select(LabTrackMilestone.id).where(LabTrackMilestone.track_id == tid)).scalars().all()
        if mids:
            db.execute(delete(LabMilestoneTask).where(LabMilestoneTask.milestone_id.in_(mids), LabMilestoneTask.id.not_in(seen_t)))
        db.execute(delete(LabTrackMilestone).where(LabTrackMilestone.track_id == tid, LabTrackMilestone.id.not_in(seen_m)))
        db.flush()
