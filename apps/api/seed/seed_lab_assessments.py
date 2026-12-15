"""Labs v1.6 seed (screens 29 and 50): three trainer-set lab assessments for Priya's batch.

1. Deploy and expose a web app: Docker & K8s, open now, 4 tasks, 50 points, 60 min, 3 self-checks.
2. Users, groups and permissions: Linux, opens tomorrow, 5 tasks.
3. Shell scripting basics: Linux, closed last week, Priya graded 42 / 50 with trainer feedback.

Fixed ids, dates relative to today. Every run removes attempts, self-checks, submissions and
views created since (tests, demos) and restores this state.
"""
import datetime

from sqlalchemy import delete, select

from models.schema import (
    LabAssessment, LabAssessmentAttempt, LabAssessmentBatch, LabAssessmentTask, LabSelfCheck,
    LabSession, LabSessionEvent, LabSubmission, LabTaskResult, LabView, Student, UsageLedger,
)

PRIYA = "std_priya_01"
ARUN = "trn_arun_01"

DEPLOY_BRIEF = """You have a fresh Docker & Kubernetes lab with a **kind** cluster.

Deploy the `web` app, scale it, and make it reachable. Use `kubectl` in the terminal or the YAML tab.
You may check your work up to 3 times before you submit."""

USERS_BRIEF = """Set up a small team on a Linux server: a user, a group, and a shared folder
with the right permissions. Use `sudo` where you need it."""

SHELL_BRIEF = """Write `~/backup.sh`, a script that copies `~/projects` into a dated folder under `~/backups`."""

# id, ordinal, text, points, check_type, params, script, fail_message
TASKS = {
    "la_demo_deploy": [
        ("lat_deploy_1", 1, "Create a Deployment named `web` that runs the image `nginx:1.27`.", 10,
         "k8s_deployment_image", {"deployment": "web", "image": "nginx:1.27", "namespace": "default"}, None,
         "No Deployment `web` with image nginx:1.27 was found in the default namespace."),
        ("lat_deploy_2", 2, "Scale `web` to **3** replicas.", 10,
         "k8s_deployment_replicas", {"deployment": "web", "replicas": "3", "namespace": "default"}, None,
         "`web` does not have 3 ready replicas."),
        ("lat_deploy_3", 3, "Expose `web` as a **NodePort** Service on node port **30080**.", 15,
         "k8s_service_port", {"service": "web", "type": "NodePort", "node_port": "30080", "namespace": "default"}, None,
         "No NodePort Service `web` on port 30080."),
        ("lat_deploy_4", 4, "Add a **readiness probe** to the `web` container.", 15,
         "k8s_probe_present", {"deployment": "web", "probe": "readiness", "namespace": "default"}, None,
         "The `web` container has no readiness probe."),
    ],
    "la_demo_users": [
        ("lat_users_1", 1, "Create the user `devuser`.", 10, "user_exists", {"user": "devuser"}, None, "User `devuser` does not exist."),
        ("lat_users_2", 2, "Create the group `developers`.", 10, "script", {}, "getent group developers", "Group `developers` does not exist."),
        ("lat_users_3", 3, "Add `devuser` to `developers`.", 10, "user_in_group", {"user": "devuser", "group": "developers"}, None,
         "`devuser` is not in `developers`."),
        ("lat_users_4", 4, "Create `/srv/app` owned by group `developers`.", 10, "file_exists", {"path": "/srv/app", "type": "dir"}, None,
         "`/srv/app` does not exist."),
        ("lat_users_5", 5, "Give `/srv/app` permissions `2770`.", 10, "file_permissions", {"path": "/srv/app", "mode": "2770"}, None,
         "`/srv/app` does not have mode 2770."),
    ],
    "la_demo_shell": [
        ("lat_shell_1", 1, "Create `~/backup.sh`.", 10, "file_exists", {"path": "~/backup.sh"}, None, "`~/backup.sh` was not found."),
        ("lat_shell_2", 2, "Make it executable.", 10, "file_permissions", {"path": "~/backup.sh", "mode": "755"}, None,
         "`~/backup.sh` is not executable."),
        ("lat_shell_3", 3, "Start it with a bash shebang.", 10, "file_contains", {"path": "~/backup.sh", "text": "#!/bin/bash"}, None,
         "The first line is not `#!/bin/bash`."),
        ("lat_shell_4", 4, "Running it creates a dated copy of `~/projects`.", 12, "script", {},
         "bash ~/backup.sh && ls ~/backups | grep -E '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'", "No dated folder appeared in `~/backups`."),
        ("lat_shell_5", 5, "The script creates `~/backups` itself when it is missing.", 8, "script", {},
         "rm -rf ~/backups && bash ~/backup.sh && test -d ~/backups", "`~/backups` was not created by the script."),
    ],
}


def _assessment(db, college_id, aid, **fields) -> LabAssessment:
    a = db.get(LabAssessment, aid)
    if a is None:
        a = LabAssessment(id=aid, college_id=college_id)
        db.add(a)
    for k, v in fields.items():
        setattr(a, k, v)
    return a


def seed_lab_assessments(db, college_id: str = "col_demo_001") -> None:
    priya = db.get(Student, PRIYA)
    if priya is None or not priya.batch_id:
        return
    ids = list(TASKS)

    # 1. remove everything tests and demos created on these assessments, and every lab view
    attempts = db.execute(select(LabAssessmentAttempt.id).where(LabAssessmentAttempt.college_id == college_id)).scalars().all()
    if attempts:
        subs = db.execute(select(LabSubmission.id).where(LabSubmission.attempt_id.in_(attempts))).scalars().all()
        checks = db.execute(select(LabSelfCheck.id).where(LabSelfCheck.attempt_id.in_(attempts))).scalars().all()
        if subs:
            db.execute(delete(LabTaskResult).where(LabTaskResult.submission_id.in_(subs)))
        if checks:
            db.execute(delete(LabTaskResult).where(LabTaskResult.self_check_id.in_(checks)))
        db.execute(delete(LabSubmission).where(LabSubmission.attempt_id.in_(attempts)))
        db.execute(delete(LabSelfCheck).where(LabSelfCheck.attempt_id.in_(attempts)))
        db.execute(delete(LabAssessmentAttempt).where(LabAssessmentAttempt.id.in_(attempts)))
    db.execute(delete(LabView).where(LabView.college_id == college_id))
    graded_sessions = db.execute(select(LabSession.id).where(LabSession.college_id == college_id, LabSession.mode != "practice")).scalars().all()
    if graded_sessions:
        db.execute(delete(UsageLedger).where(UsageLedger.ref_id.in_(graded_sessions)))
        db.execute(delete(LabSessionEvent).where(LabSessionEvent.session_id.in_(graded_sessions)))   # FKs off here: no cascade
        db.execute(delete(LabSession).where(LabSession.id.in_(graded_sessions)))
    # assessments trainers created in tests or demos (not the three seeded ones)
    extra = db.execute(select(LabAssessment.id).where(LabAssessment.college_id == college_id, LabAssessment.id.not_in(ids))).scalars().all()
    if extra:
        db.execute(delete(LabAssessmentTask).where(LabAssessmentTask.assessment_id.in_(extra)))
        db.execute(delete(LabAssessmentBatch).where(LabAssessmentBatch.assessment_id.in_(extra)))
        db.execute(delete(LabAssessment).where(LabAssessment.id.in_(extra)))
    db.flush()

    # 2. the three assessments, relative to today
    now = datetime.datetime.now().replace(second=0, microsecond=0)
    today = now.replace(hour=0, minute=0)
    _assessment(db, college_id, "la_demo_deploy", title="Deploy and expose a web app", kind="docker_k8s", created_by=ARUN,
                brief_md=DEPLOY_BRIEF, setup_script="kind create cluster --name lab --wait 60s",
                opens_at=today + datetime.timedelta(hours=8), closes_at=today + datetime.timedelta(days=1, hours=17),
                time_limit_min=60, self_checks_allowed=3, status="open", version=1, last_test_run_ok=True)
    _assessment(db, college_id, "la_demo_users", title="Users, groups and permissions", kind="linux", created_by=ARUN,
                brief_md=USERS_BRIEF, setup_script=None,
                opens_at=today + datetime.timedelta(days=1, hours=10), closes_at=today + datetime.timedelta(days=1, hours=17),
                time_limit_min=45, self_checks_allowed=2, status="scheduled", version=1, last_test_run_ok=True)
    _assessment(db, college_id, "la_demo_shell", title="Shell scripting basics", kind="linux", created_by=ARUN,
                brief_md=SHELL_BRIEF, setup_script="mkdir -p ~/projects && echo demo > ~/projects/readme.txt",
                opens_at=today - datetime.timedelta(days=8, hours=-10), closes_at=today - datetime.timedelta(days=8, hours=-17),
                time_limit_min=60, self_checks_allowed=3, status="closed", version=1, last_test_run_ok=True)
    db.flush()
    if now < today + datetime.timedelta(hours=8):          # early morning re-seed: keep "open now" true
        db.get(LabAssessment, "la_demo_deploy").opens_at = now - datetime.timedelta(minutes=5)

    for aid, rows in TASKS.items():
        keep = [r[0] for r in rows]
        db.execute(delete(LabAssessmentTask).where(LabAssessmentTask.assessment_id == aid, LabAssessmentTask.id.not_in(keep)))
        for (tid, ordinal, text, pts, ctype, params, script, fail) in rows:
            t = db.get(LabAssessmentTask, tid)
            if t is None:
                t = LabAssessmentTask(id=tid, college_id=college_id, assessment_id=aid)
                db.add(t)
            t.ordinal, t.text_md, t.points, t.check_type = ordinal, text, pts, ctype
            t.check_params, t.check_script, t.timeout_sec, t.fail_message = params, script, 10, fail
        bid = f"lab_{aid}_{priya.batch_id}"[:64]
        db.execute(delete(LabAssessmentBatch).where(LabAssessmentBatch.assessment_id == aid, LabAssessmentBatch.id != bid))
        if db.get(LabAssessmentBatch, bid) is None:
            db.add(LabAssessmentBatch(id=bid, college_id=college_id, assessment_id=aid, batch_id=priya.batch_id))
    db.flush()

    # 3. Priya's graded attempt on "Shell scripting basics": 42 / 50, one task failed
    shell = db.get(LabAssessment, "la_demo_shell")
    started = shell.opens_at + datetime.timedelta(hours=1)
    db.add(LabAssessmentAttempt(id="lat_att_shell_priya", college_id=college_id, assessment_id="la_demo_shell", student_id=PRIYA,
                                started_at=started, deadline_at=started + datetime.timedelta(minutes=60), self_checks_used=2,
                                state="graded"))
    db.flush()
    db.add(LabSubmission(id="lat_sub_shell_priya", college_id=college_id, attempt_id="lat_att_shell_priya",
                         submitted_at=started + datetime.timedelta(minutes=47), auto=False, score=42, total_points=50,
                         feedback="Good work. Task 5: the script must create ~/backups itself; it only worked because the folder was already there."))
    db.flush()
    for (tid, _o, _t, pts, _c, _p, _s, fail) in TASKS["la_demo_shell"]:
        passed = tid != "lat_shell_5"
        db.add(LabTaskResult(id=f"ltr_{tid}_priya", college_id=college_id, submission_id="lat_sub_shell_priya", task_id=tid,
                             status="pass" if passed else "fail", message=None if passed else fail, points=pts if passed else 0))
    db.flush()
