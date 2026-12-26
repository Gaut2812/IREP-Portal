import logging
import re
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from core.config import settings
import core.active_users  # noqa: F401  (clears the "still active?" cache when an account changes)
from routers import auth, student, trainer, college, parent, live, notifications, admin_jobs, media, projects, interviews, discussions, messages_hub, admin_colleges, audit_consent, college_structure, college_settings, trainer_batches, schedule, attendance, leave_approvals, content_library, events, monthly_cards, support, assessments, labs, study_buddy, certificates, usage, college_messages, surveys, super_admin, drives, placement_readiness, billing, profile, syllabus

class _RedactSecrets(logging.Filter):
    """Access logs never show bearer tokens or link signatures (WebSockets pass ?token=, media links ?sig=)."""
    _q = re.compile(r"((?:token|sig|signature|code|otp)=)[^&\s\"]+", re.I)

    def filter(self, record: logging.LogRecord) -> bool:
        if isinstance(record.msg, str):
            record.msg = self._q.sub(r"\1[redacted]", record.msg)
        if isinstance(record.args, tuple):
            record.args = tuple(self._q.sub(r"\1[redacted]", arg) if isinstance(arg, str) else arg
                                for arg in record.args)
        return True


for logger_name in ("uvicorn.access", "uvicorn.error", "uvicorn.asgi"):
    logging.getLogger(logger_name).addFilter(_RedactSecrets())


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Production refuses fakes and unsafe defaults (core/production.py; pilot: ALLOW_DEMO_ADAPTERS)
    if settings.ENVIRONMENT.lower() == "production":
        from core.production import allowed_demo, problems
        found = problems(settings)
        if found:
            raise RuntimeError("Production configuration is not safe to start:\n- " + "\n- ".join(found))
        if allowed_demo(settings):
            import logging
            logging.getLogger("irep").warning("Demo adapters kept for features outside the pilot: %s", ", ".join(sorted(allowed_demo(settings))))
    # Development: keep the local SQLite schema in sync with the models.
    if settings.ENVIRONMENT.lower() != "production":
        from core.database import engine
        from core.db_init import ensure_schema
        ensure_schema(engine)
    from services.realtime import register_event_loop
    register_event_loop()
    # Outbox: drain in-process unless a Celery worker (apps/workers) owns it
    from services import outbox
    if settings.OUTBOX_RUNNER == "thread":
        from core.database import SessionLocal
        outbox.start_background_dispatcher(SessionLocal)
    yield
    outbox.stop_background_dispatcher()
    from services.realtime import hub
    await hub.close()

app = FastAPI(
    title=settings.PROJECT_NAME,
    version=settings.VERSION,
    description="Industry-Ready Engineer Program (IREP) Full-Stack Training Portal API",
    lifespan=lifespan
)

# CORS middleware for Next.js frontend
app.add_middleware(
    CORSMiddleware,
    allow_origins=(
        [settings.PUBLIC_BASE_URL] if settings.ENVIRONMENT.lower() == "production"
        else [settings.IREP_PORTAL_ORIGIN] if settings.IREP_PORTAL_ORIGIN
        else ["*"]
    ),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-IREP-Reason"],       # the web app tells "sign in again with 2FA" from "signed out"
)

# Register routers under /api/v1
from routers import code_reviews, portfolio, student_onboarding, recruitment, trainer_courses, training_administration
app.include_router(training_administration.router, prefix=settings.API_V1_PREFIX)
app.include_router(trainer_courses.router, prefix=settings.API_V1_PREFIX)
app.include_router(recruitment.router, prefix=settings.API_V1_PREFIX)
app.include_router(student_onboarding.router, prefix=settings.API_V1_PREFIX)
app.include_router(auth.router, prefix=settings.API_V1_PREFIX)
app.include_router(portfolio.router, prefix=settings.API_V1_PREFIX)
app.include_router(student.router, prefix=settings.API_V1_PREFIX)
app.include_router(code_reviews.router, prefix=settings.API_V1_PREFIX)
app.include_router(trainer.router, prefix=settings.API_V1_PREFIX)
app.include_router(college.router, prefix=settings.API_V1_PREFIX)
app.include_router(parent.router, prefix=settings.API_V1_PREFIX)
app.include_router(live.router, prefix=settings.API_V1_PREFIX)
app.include_router(notifications.router, prefix=settings.API_V1_PREFIX)
app.include_router(admin_jobs.router, prefix=settings.API_V1_PREFIX)
app.include_router(media.router)
app.include_router(projects.router, prefix=settings.API_V1_PREFIX)
app.include_router(interviews.router, prefix=settings.API_V1_PREFIX)
app.include_router(syllabus.router, prefix=settings.API_V1_PREFIX)
app.include_router(discussions.router, prefix=settings.API_V1_PREFIX)
app.include_router(messages_hub.router, prefix=settings.API_V1_PREFIX)
app.include_router(admin_colleges.router, prefix=settings.API_V1_PREFIX)
app.include_router(audit_consent.router, prefix=settings.API_V1_PREFIX)
app.include_router(college_structure.router, prefix=settings.API_V1_PREFIX)
app.include_router(college_settings.router, prefix=settings.API_V1_PREFIX)
app.include_router(trainer_batches.router, prefix=settings.API_V1_PREFIX)
app.include_router(schedule.router, prefix=settings.API_V1_PREFIX)
app.include_router(attendance.router, prefix=settings.API_V1_PREFIX)
app.include_router(leave_approvals.router, prefix=settings.API_V1_PREFIX)
app.include_router(content_library.router, prefix=settings.API_V1_PREFIX)
app.include_router(events.router, prefix=settings.API_V1_PREFIX)
app.include_router(monthly_cards.router, prefix=settings.API_V1_PREFIX)
app.include_router(support.router, prefix=settings.API_V1_PREFIX)
app.include_router(assessments.router, prefix=settings.API_V1_PREFIX)
app.include_router(labs.router, prefix=settings.API_V1_PREFIX)
# Labs v1.5 contract (Linux, Docker & K8s) at /api/v1/labs, with the contract's error shape
from routers import labs_v15  # noqa: E402
from services.labs_portal import LabsError  # noqa: E402
app.include_router(labs_v15.router, prefix=settings.API_V1_PREFIX)
from routers import labs_tracks  # noqa: E402
app.include_router(labs_tracks.router, prefix=settings.API_V1_PREFIX)
app.add_exception_handler(LabsError, labs_v15.labs_error_handler)
app.include_router(study_buddy.router, prefix=settings.API_V1_PREFIX)
app.include_router(certificates.router, prefix=settings.API_V1_PREFIX)
app.include_router(usage.router, prefix=settings.API_V1_PREFIX)
app.include_router(college_messages.router, prefix=settings.API_V1_PREFIX)
app.include_router(surveys.router, prefix=settings.API_V1_PREFIX)
app.include_router(super_admin.router, prefix=settings.API_V1_PREFIX)
app.include_router(drives.router, prefix=settings.API_V1_PREFIX)
app.include_router(placement_readiness.router, prefix=settings.API_V1_PREFIX)
app.include_router(billing.router, prefix=settings.API_V1_PREFIX)
app.include_router(profile.router, prefix=settings.API_V1_PREFIX)

# Fake lab-agent presets (labs plan v1.6 §5.4): development and test only, never in the API schema
from core.security import DEMO_AUTH_ENVIRONMENTS  # noqa: E402
from services import workspace_provider  # noqa: E402

# Virtual Labs with real workspaces: always in development, elsewhere only when WORKSPACES_ENABLED says so
if workspace_provider.enabled():
    from fastapi.responses import JSONResponse
    from routers import virtual_labs  # noqa: E402

    @app.middleware("http")
    async def block_lab_origins(request, call_next):
        """Pages that a student's program serves must never call the portal's API with the visitor's browser."""
        for header in ("origin", "referer"):
            try:
                blocked = workspace_provider.is_lab_address(request.headers.get(header, ""))
            except ValueError:
                return JSONResponse({"detail": "Invalid origin"}, status_code=403)
            if blocked:
                return JSONResponse({"detail": "Workspace origin blocked"}, status_code=403)
        return await call_next(request)

    app.include_router(virtual_labs.router, prefix=settings.API_V1_PREFIX + "/virtual-labs")

if (settings.ENVIRONMENT or "").strip().lower() in DEMO_AUTH_ENVIRONMENTS:
    from routers import dev_labs  # noqa: E402
    app.include_router(dev_labs.router, prefix=settings.API_V1_PREFIX, include_in_schema=False)


def _super_admin_claimed(token: str) -> bool:
    """Cheap pre-check on the unverified claims; the token is verified before anything is written."""
    from jose import jwt
    try:
        claims = jwt.get_unverified_claims(token)
    except Exception:
        return False
    return claims.get("role") == "super_admin" or "super_admin" in ((claims.get("realm_access") or {}).get("roles") or [])


def _audit_super_request(token: str, method: str, path: str, status_code: int, ip) -> None:
    from fastapi import HTTPException
    from core.database import SessionLocal
    from core.security import _payload_from_token, normalize_role
    from services.audit import record_audit
    try:
        payload = _payload_from_token(token)
    except HTTPException:
        return
    if payload is None or normalize_role(payload.role) != "super_admin":
        return
    db = SessionLocal()
    try:
        record_audit(db, payload, "super_admin.request", "http", path[:64],
                     {"method": method, "path": path, "status": status_code}, ip_address=ip)
        db.commit()
    finally:
        db.close()


@app.middleware("http")
async def audit_every_super_admin_request(request, call_next):
    """docs/PERMISSIONS.md: everything the super admin does goes to the audit log, reads included,
    with the outcome (status code). Specific events (staff.invited, mou.created, ...) are written too."""
    response = await call_next(request)
    auth = request.headers.get("authorization") or ""
    if auth[:7].lower() == "bearer " and _super_admin_claimed(auth[7:]):
        from starlette.concurrency import run_in_threadpool
        await run_in_threadpool(_audit_super_request, auth[7:], request.method, request.url.path, response.status_code,
                                request.client.host if request.client else None)
    return response

@app.get("/")
def root():
    return {
        "portal": "IREP Training Portal API",
        "version": settings.VERSION,
        "docs": "/docs",
        "tenant": settings.DEFAULT_COLLEGE_NAME
    }

@app.get("/health")
def health_check():
    return {"status": "healthy", "database": "connected"}

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
