"""Transactional outbox (Master Plan architecture rule: outbox for every state change).

Write side:  ``emit(db, ...)`` adds an OutboxEvent to the caller's session. It
commits (or rolls back) together with the state change, so a side effect can
never fire for a change that did not happen, and never be lost for one that did.

Read side:   ``dispatch_pending(...)`` runs the registered handler for each due
event in its own transaction. A handler that raises is retried with
exponential backoff; after OUTBOX_MAX_ATTEMPTS the event is parked as
``failed`` for an operator. Events with no handler are marked ``done``
(they are recorded for audit/replay; subscribers can be added later).

Handlers must be idempotent: a crash between the side effect and the commit
re-runs the event.

Who drains it: the API's background thread in development (OUTBOX_RUNNER=thread),
the Celery worker in apps/workers in pilot and production (OUTBOX_RUNNER=celery).
"""
import datetime
import logging
import threading
import uuid
from typing import Callable, Dict, Optional

from sqlalchemy import select
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import OutboxEvent

log = logging.getLogger("irep.outbox")

Handler = Callable[[Session, OutboxEvent], None]
_HANDLERS: Dict[str, Handler] = {}


def handler(event_type: str):
    """Register the handler for one event type (exact match)."""
    def deco(fn: Handler) -> Handler:
        if event_type in _HANDLERS and _HANDLERS[event_type] is not fn:
            raise ValueError(f"outbox handler for {event_type!r} registered twice")
        _HANDLERS[event_type] = fn
        return fn
    return deco


def emit(
    db: Session,
    event_type: str,
    payload: Optional[dict] = None,
    *,
    college_id: str,
    entity_type: Optional[str] = None,
    entity_id: Optional[str] = None,
    delay_seconds: float = 0,
) -> OutboxEvent:
    """Queue an event in the caller's transaction. Does not commit."""
    now = datetime.datetime.utcnow()
    ev = OutboxEvent(
        id=f"obx_{uuid.uuid4().hex[:24]}",
        college_id=college_id,
        event_type=event_type,
        entity_type=entity_type,
        entity_id=entity_id,
        payload=payload or {},
        status="pending",
        attempts=0,
        available_at=now + datetime.timedelta(seconds=delay_seconds),
    )
    db.add(ev)
    return ev


def _backoff(attempts: int) -> datetime.timedelta:
    return datetime.timedelta(seconds=min(2 ** attempts * 5, 3600))


def _load_handlers() -> None:
    # import modules that register handlers so a bare worker process sees them
    import services.notifications  # noqa: F401
    import services.teams  # noqa: F401
    import services.livekit  # noqa: F401  (livekit.end_room, livekit.moderate)
    import services.recording  # noqa: F401  (livekit.egress_start, livekit.egress_stop, recording.delete_file)
    import services.at_risk  # noqa: F401  (at_risk.parent_call held over quiet hours)
    import services.lab_orchestrator  # noqa: F401  (lab.start, lab.stop)
    import services.labs_portal  # noqa: F401  (labs.start, labs.stop, labs.reset, labs.notify_ready)
    import services.lab_tracks  # noqa: F401  (forge.fork_template)
    import services.broadcasts  # noqa: F401  (broadcast.chunk)
    import routers.admin_colleges  # noqa: F401  (identity.invite_user)
    import routers.audit_consent  # noqa: F401  (data_request.build_export)
    import routers.super_admin  # noqa: F401  (identity.set_enabled)
    import services.file_cleanup  # noqa: F401  (storage.delete)
    import services.invitations  # noqa: F401  (invite.send)
    import services.openvidu  # noqa: F401  (openvidu.end_meeting)
    import routers.profile  # noqa: F401  (identity.change_email)


def _due(event_id: Optional[str] = None):
    q = select(OutboxEvent.id).where(OutboxEvent.status == "pending", OutboxEvent.available_at <= datetime.datetime.utcnow())
    return q.where(OutboxEvent.id == event_id) if event_id else q


def _run_event(session_factory: Callable[[], Session], event_id: str) -> Optional[str]:
    """Run one pending event in its own transaction: "done", "retry", "failed", or None if it was not pending."""
    with session_factory() as db:
        stmt = select(OutboxEvent).where(OutboxEvent.id == event_id, OutboxEvent.status == "pending")
        if db.get_bind().dialect.name == "postgresql":
            stmt = stmt.with_for_update(skip_locked=True)   # several workers never take the same event
        ev = db.execute(stmt).scalar_one_or_none()
        if ev is None:
            return None
        fn = _HANDLERS.get(ev.event_type)
        try:
            if fn is not None:
                fn(db, ev)
            ev.status, ev.processed_at, ev.last_error = "done", datetime.datetime.utcnow(), None
            ev.attempts += 1
            db.commit()
            return "done"
        except Exception as exc:  # noqa: BLE001 - any handler error is retried
            db.rollback()
            ev = db.get(OutboxEvent, event_id)
            ev.attempts += 1
            ev.last_error = f"{type(exc).__name__}: {exc}"[:2000]
            if ev.attempts >= settings.OUTBOX_MAX_ATTEMPTS:
                ev.status = "failed"
                log.error("outbox event %s (%s) failed permanently: %s", ev.id, ev.event_type, ev.last_error)
            else:
                ev.available_at = datetime.datetime.utcnow() + _backoff(ev.attempts)
                log.warning("outbox event %s (%s) will retry: %s", ev.id, ev.event_type, ev.last_error)
            outcome = ev.status if ev.status == "failed" else "retry"
            db.commit()
            return outcome


def dispatch_pending(session_factory: Callable[[], Session], limit: int = 100) -> dict:
    """Process up to ``limit`` due events. Returns counts by outcome."""
    _load_handlers()
    counts = {"done": 0, "retry": 0, "failed": 0}
    with session_factory() as db:
        ids = list(db.execute(_due().order_by(OutboxEvent.available_at, OutboxEvent.id).limit(limit)).scalars())
    for event_id in ids:
        outcome = _run_event(session_factory, event_id)
        if outcome:
            counts[outcome] += 1
    return counts


def dispatch_one(session_factory: Callable[[], Session], event_id: str) -> Optional[str]:
    """Run one event now if it is due (see kick). The poll stays the safety net, so a lost kick only waits."""
    _load_handlers()
    with session_factory() as db:
        if db.execute(_due(event_id)).first() is None:
            return None
    return _run_event(session_factory, event_id)


_celery = None


def _send_celery_task(name: str, args: list) -> None:
    global _celery
    if _celery is None:
        from celery import Celery
        _celery = Celery("irep-api", broker=settings.CELERY_BROKER_URL)
        _celery.conf.broker_connection_timeout = 1
    _celery.send_task(name, args=args, retry=False)


def kick(event_id: str) -> None:
    """Call after commit, for events a person is waiting on (mute, remove, end): the worker runs this one event now
    instead of at the next poll. Never raises; the event is in the table either way (rule 3 holds)."""
    try:
        if settings.OUTBOX_RUNNER == "celery":
            _send_celery_task("irep.outbox.dispatch_one", [event_id])
        else:
            _wake.set()                                   # development: the API's dispatcher thread runs now
    except Exception:  # noqa: BLE001 - the poll delivers it anyway
        log.warning("outbox kick for %s failed; the poll will deliver it", event_id, exc_info=True)


# ---- development runner: a daemon thread inside the API process ----
_stop = threading.Event()
_wake = threading.Event()
_thread: Optional[threading.Thread] = None


_ticks: Dict[str, Callable] = {}


def on_tick(name: str, fn: Callable) -> None:
    """Register a periodic sweep (fn(session_factory)) for the development dispatcher loop. In production the
    same sweeps run as Celery beat tasks (apps/workers)."""
    _ticks[name] = fn


def run_ticks(session_factory: Callable[[], Session]) -> None:
    for name, fn in list(_ticks.items()):
        try:
            fn(session_factory)
        except Exception:  # noqa: BLE001 - one broken sweep never stops the others
            log.exception("tick %s failed", name)


def start_background_dispatcher(session_factory: Callable[[], Session]) -> None:
    global _thread
    if _thread and _thread.is_alive():
        return
    _stop.clear()

    def loop():
        while True:
            _wake.wait(settings.OUTBOX_POLL_SECONDS)     # a kick wakes it early
            _wake.clear()
            if _stop.is_set():
                break
            try:
                dispatch_pending(session_factory)
            except Exception:  # noqa: BLE001 - keep the loop alive; the next tick retries
                log.exception("outbox dispatcher tick failed")
            run_ticks(session_factory)

    _thread = threading.Thread(target=loop, name="outbox-dispatcher", daemon=True)
    _thread.start()


def stop_background_dispatcher() -> None:
    _stop.set()
    _wake.set()
