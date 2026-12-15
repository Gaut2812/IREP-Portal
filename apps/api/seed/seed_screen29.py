"""Screen 29 seed: lab entitlements/metering, Priya's demo usage, and the PDF 5
state (AI Notebook running for 38 minutes, Docker used yesterday, cloud credits
at 68%, Cyber Range not yet requested). Runs on every seed and restores that
demo state for Priya only."""
import datetime
import uuid

from sqlalchemy import select, delete

from models.schema import VirtualLabItem, LabSession, LabSessionEvent, LabApproval, LabView, LabRequest, Notification, UsageLedger

LAB_CONFIG = {
    "lab_linux": dict(runtime="server", profile="linux", min_semester=2, allowed_tracks=None, session_minutes=120, meter="lab_minutes", icon="terminal", image="ubuntu:24.04", network="none", default_file="~/practice.sh"),
    "lab_docker_k8s": dict(runtime="server", profile="docker-k8s", min_semester=5, allowed_tracks=None, session_minutes=120, meter="lab_minutes", icon="container", image="irep/docker-k8s:1", network="none", default_file="deploy.yaml"),
    "lab_cloud": dict(runtime="external", external_url="https://awsacademy.instructure.com/", min_semester=5, allowed_tracks=None, session_minutes=120, meter="cloud_credits", icon="cloud", image=None, network="none", default_file="main.tf"),
    "lab_ai_notebook": dict(runtime="server", profile="ai-cpu", min_semester=2, allowed_tracks=["AI & Data Science"], session_minutes=120, meter="lab_minutes", icon="cpu", image="jupyter/scipy-notebook", network="none", default_file="rag_notes_demo.ipynb"),
    "lab_cyber_range": dict(runtime="server", profile="cyber-range", min_semester=5, allowed_tracks=None, session_minutes=90, meter="lab_minutes", icon="shield", image="irep/cyber-range:1", network="isolated", default_file="targets.txt"),
    "lab_fullstack": dict(runtime="server", profile="fullstack", min_semester=3, allowed_tracks=None, session_minutes=120, meter="lab_minutes", icon="code", image="irep/fullstack:1", network="none", default_file="server.js"),
}
# Browser labs (labs track): run in the student's browser, metered by signed beacons
BROWSER_LABS = {
    "lab_sql_browser": dict(name="SQL Playground", category="Software Engineering", icon="database", runtime="browser", browser_kit="sql",
                            description="PostgreSQL in your browser (PGlite): create tables, insert rows and practise queries. Nothing to install.",
                            footer_text="Runs in your browser", eligibility_chip="Sem 2+", min_semester=2, session_minutes=90,
                            default_file="practice.sql"),
    "lab_python_browser": dict(name="Python Playground", category="Software Engineering", icon="code", runtime="browser", browser_kit="python",
                               description="Python 3 in your browser (Pyodide) for intro exercises, with NumPy available. Nothing to install.",
                               footer_text="Runs in your browser", eligibility_chip="Sem 1+", min_semester=1, session_minutes=90,
                               default_file="practice.py"),
}
PRIYA = "std_priya_01"
DEMO_SESSION = "ls_demo_priya_notebook"


def seed_screen29(db, college_id: str = "col_demo_001") -> None:
    for lab_id, cfg in BROWSER_LABS.items():
        lab = db.execute(select(VirtualLabItem).filter_by(id=lab_id)).scalar_one_or_none()
        if lab is None:
            lab = VirtualLabItem(id=lab_id, college_id=college_id)
            db.add(lab)
        for k, v in cfg.items():
            setattr(lab, k, v)
        lab.allowed_tracks, lab.meter, lab.requires_approval, lab.image, lab.network = None, "lab_minutes", False, None, "none"
        lab.status_chip, lab.tag_color, lab.is_active_session = "Ready", "green", False
    for lab_id, cfg in LAB_CONFIG.items():
        lab = db.execute(select(VirtualLabItem).filter_by(id=lab_id)).scalar_one_or_none()
        if lab:
            for k, v in cfg.items():
                setattr(lab, k, v)
            lab.is_active_session = False
    db.flush()

    now = datetime.datetime.now()
    period = now.strftime("%Y-%m")
    # restore Priya's demo state
    db.execute(delete(Notification).where(Notification.college_id == college_id, Notification.kind == "lab"))
    db.execute(delete(LabApproval).where(LabApproval.student_id == PRIYA, LabApproval.lab_id == "lab_cyber_range"))
    db.execute(delete(LabRequest).where(LabRequest.student_id == PRIYA))   # extra-time and multi-node requests (none seeded)
    # sessions launched by tests or demos are removed (with the usage they logged)
    extra = db.execute(select(LabSession.id).where(LabSession.student_id == PRIYA, LabSession.id.not_in([DEMO_SESSION, "ls_demo_priya_docker"]))).scalars().all()
    if extra:
        db.execute(delete(UsageLedger).where(UsageLedger.ref_id.in_(extra)))
        db.execute(delete(LabView).where(LabView.session_id.in_(extra)))   # labs v1.6: views reference sessions
        db.execute(delete(LabSessionEvent).where(LabSessionEvent.session_id.in_(extra)))   # the seed runs with FKs off: no cascade
        db.execute(delete(LabSession).where(LabSession.id.in_(extra)))
    # the demo session id is reused on every re-seed: drop the usage it logged in earlier runs
    db.execute(delete(UsageLedger).where(UsageLedger.ref_id == DEMO_SESSION))
    demo = db.execute(select(LabSession).filter_by(id=DEMO_SESSION)).scalar_one_or_none()
    started = now - datetime.timedelta(minutes=38)
    if not demo:
        demo = LabSession(id=DEMO_SESSION, college_id=college_id, lab_id="lab_ai_notebook", student_id=PRIYA, provider="fake",
                          container_ref=f"fake-{DEMO_SESSION}", workspace_file="rag_notes_demo.ipynb",
                          started_at=started, expires_at=started + datetime.timedelta(minutes=120), last_active_at=now)
        db.add(demo)
    demo.status, demo.started_at, demo.expires_at, demo.last_active_at = "running", started, started + datetime.timedelta(minutes=120), now
    demo.stopped_at = demo.stop_reason = None

    # "Last used: yesterday" for Docker, and the month's metered usage
    y = now - datetime.timedelta(days=1, hours=2)
    docker = db.execute(select(LabSession).filter_by(id="ls_demo_priya_docker")).scalar_one_or_none()
    if not docker:
        docker = LabSession(id="ls_demo_priya_docker", college_id=college_id, lab_id="lab_docker_k8s", student_id=PRIYA, provider="fake",
                            workspace_file="deploy.yaml")
        db.add(docker)
    # re-anchored on every seed so it always reads "yesterday"
    docker.status, docker.stop_reason = "stopped", "user"
    docker.started_at, docker.expires_at = y, y + datetime.timedelta(minutes=120)
    docker.last_active_at = docker.stopped_at = y + datetime.timedelta(minutes=55)
    db.execute(delete(UsageLedger).where(UsageLedger.student_id == PRIYA, UsageLedger.ref_type == "demo"))
    db.add(UsageLedger(id=f"ul_demo_{uuid.uuid4().hex[:10]}", college_id=college_id, student_id=PRIYA, kind="lab_minutes",
                       amount=640, period=period, ref_type="demo", ref_id="month_to_date"))
    db.add(UsageLedger(id=f"ul_demo_{uuid.uuid4().hex[:10]}", college_id=college_id, student_id=PRIYA, kind="cloud_credits",
                       amount=32, period=period, ref_type="demo", ref_id="month_to_date"))
    db.flush()
