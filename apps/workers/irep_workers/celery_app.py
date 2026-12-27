"""Celery application: broker is Valkey (Redis protocol), beat drains the outbox.

Run (pilot / production, with OUTBOX_RUNNER=celery on the API):
    celery -A irep_workers.celery_app worker --beat --loglevel=info

Teams meeting creation and attendance pull run via irep.teams.queue_due_work. Later:
broadcast fan-out in chunks of 500 (S14) and backups. Nightly readiness (S7) runs at 01:30 IST.
"""
import irep_workers  # noqa: F401  (puts apps/api on sys.path)

from celery import Celery
from celery.schedules import crontab

from core.config import settings

app = Celery("irep", broker=settings.CELERY_BROKER_URL)
app.conf.update(
    task_acks_late=True,               # a crashed worker's task is redelivered
    worker_prefetch_multiplier=1,
    task_default_queue="irep",
    timezone="Asia/Kolkata",
    enable_utc=True,
    beat_schedule={
        "drain-outbox": {"task": "irep.outbox.dispatch", "schedule": settings.OUTBOX_POLL_SECONDS},
        "teams-due-work": {"task": "irep.teams.queue_due_work", "schedule": 900.0},
        "readiness-nightly": {"task": "irep.readiness.nightly", "schedule": crontab(hour=1, minute=30)},
        "labs-meter": {"task": "irep.labs.meter", "schedule": 300.0},
        "labs-cloud-sweep": {"task": "irep.labs.cloud_sweep", "schedule": 300.0},
        "labs-auto-submit": {"task": "irep.labs.auto_submit", "schedule": 60.0},
        "live-finalize-due": {"task": "irep.live.finalize_due", "schedule": 60.0},
        "live-presence-sync": {"task": "irep.live.presence_sync", "schedule": float(settings.LIVEKIT_PRESENCE_SYNC_SECONDS)},
        "recording-sweep-stuck": {"task": "irep.recording.sweep_stuck", "schedule": 300.0},
        "recording-expire": {"task": "irep.recording.expire", "schedule": crontab(hour=2, minute=15)},
    },
)


@app.task(name="irep.outbox.dispatch", ignore_result=True)
def dispatch_outbox(limit: int = 500) -> dict:
    from core.database import SessionLocal
    from services.outbox import dispatch_pending

    return dispatch_pending(SessionLocal, limit=limit)


@app.task(name="irep.outbox.dispatch_one", ignore_result=True)
def dispatch_outbox_one(event_id: str):
    """One event a person is waiting on (mute, remove, end), sent by services.outbox.kick right after commit.
    Not pending or not due: nothing happens, and the regular poll stays the safety net."""
    from core.database import SessionLocal
    from services.outbox import dispatch_one

    return dispatch_one(SessionLocal, event_id)


@app.task(name="irep.teams.queue_due_work", ignore_result=True)
def teams_queue_due_work() -> dict:
    """Every 15 min: create Teams events for upcoming sessions, pull attendance for ended ones."""
    if settings.LIVE_CLASS_ADAPTER.lower() != "teams":
        return {"skipped": True}
    from core.database import SessionLocal
    from services.teams import queue_due_work

    with SessionLocal() as db:
        out = queue_due_work(db)
        db.commit()
        return out


@app.task(name="irep.readiness.nightly", ignore_result=True)
def readiness_nightly() -> dict:
    """01:30 IST: readiness v1 for every college (attendance, score, delta, at-risk flags)."""
    from sqlalchemy import select

    from core.database import SessionLocal
    from core.security import PLATFORM_TENANT
    from models.schema import College
    from services.readiness import run_nightly

    out = {}
    with SessionLocal() as db:
        ids = [c for c in db.execute(select(College.id)).scalars() if c != PLATFORM_TENANT]
    for college_id in ids:
        with SessionLocal() as db:
            out[college_id] = run_nightly(db, college_id)
            db.commit()
    return out


@app.task(name="irep.labs.meter", ignore_result=True)
def labs_meter() -> dict:
    """Every 5 min: cAdvisor sample for server labs (CPU, memory, activity). Off when LAB_METER_URL is empty."""
    from core.database import SessionLocal
    from services.lab_metering import meter

    with SessionLocal() as db:
        out = meter(db)
        db.commit()
        return out


@app.task(name="irep.labs.auto_submit", ignore_result=True)
def labs_auto_submit() -> dict:
    """Every minute: lab assessment attempts past their deadline are submitted (plan v1.6 §11.4), and every live
    v1.5 lab gets its idle stop, max age and lost-machine check without waiting for a read."""
    from core.database import SessionLocal
    from services.labs_portal import auto_submit_due, settle_live

    with SessionLocal() as db:
        n = auto_submit_due(db)
        stopped = settle_live(db)
        db.commit()
        return {"due": n, "stopped": stopped}


@app.task(name="irep.live.presence_sync", ignore_result=True)
def live_presence_sync() -> int:
    """Every LIVEKIT_PRESENCE_SYNC_SECONDS: ask LiveKit who is in each live class and fill in joins and leaves no
    webhook brought (services/livekit.sync_presence). Off unless LIVE_CLASS_ADAPTER=livekit and LIVEKIT_PRESENCE_SYNC."""
    from core.database import SessionLocal
    from services.livekit import sync_presence
    from services.realtime import publish_sync

    changed = sync_presence(SessionLocal)
    for sid in changed:
        publish_sync(f"live:{sid}", {"type": "participants", "session_id": sid})
    return len(changed)


@app.task(name="irep.live.finalize_due", ignore_result=True)
def live_finalize_due() -> dict:
    """Every minute: LiveKit classes nobody ended get their attendance (empty after the scheduled end), or are
    closed 30 minutes past it (services/live_class.finalize_due)."""
    import datetime
    from core.database import SessionLocal
    from services.live_class import finalize_due

    with SessionLocal() as db:
        out = finalize_due(db, datetime.datetime.now())
        db.commit()
        return {"finalized": out["finalized"], "rooms_closed": out["rooms_closed"]}


@app.task(name="irep.recording.sweep_stuck", ignore_result=True)
def recording_sweep_stuck() -> dict:
    """Every 5 minutes: recordings stuck in starting or processing are checked against LiveKit's ListEgress."""
    import datetime
    from core.database import SessionLocal
    from services.recording import sweep_stuck

    with SessionLocal() as db:
        out = sweep_stuck(db, datetime.datetime.now())
        db.commit()
        return out


@app.task(name="irep.recording.expire", ignore_result=True)
def recording_expire() -> dict:
    """Every night: recordings past RECORDING_RETENTION_DAYS lose their file (deleted through the outbox)."""
    import datetime
    from core.database import SessionLocal
    from services.recording import expire_old

    with SessionLocal() as db:
        out = expire_old(db, datetime.date.today())
        db.commit()
        return out


@app.task(name="irep.labs.cloud_sweep", ignore_result=True)
def labs_cloud_sweep() -> dict:
    """Every 5 min: end expired company cloud access and remove what the student created."""
    from core.database import SessionLocal
    from services.lab_cloud import sweep

    return sweep(SessionLocal)
