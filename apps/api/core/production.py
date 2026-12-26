"""Start-up checks for ENVIRONMENT=production (architecture rule 10: production refuses fakes).

`problems(settings)` returns every misconfiguration at once so an operator can fix them in one
pass; main.py refuses to start when the list is not empty.

Pilot exception: ALLOW_DEMO_ADAPTERS may name features that are not part of the pilot and keep
their demo adapter (judge0 for the Coding Lab, labs for Virtual Labs, study_buddy for the AI
Study Buddy, live_classes for the in-portal classroom until Teams is consented). Everything that real users rely on (sign-in, email, Teams, the database) stays strict.
"""
import datetime
from typing import List

# Class times are stored as naive college-local time (India), so every app process must run on it.
COLLEGE_TZ = "Asia/Kolkata"
COLLEGE_UTC_OFFSET = datetime.timedelta(hours=5, minutes=30)


def local_utc_offset() -> datetime.timedelta:
    return datetime.datetime.now().astimezone().utcoffset()

DEMO_FEATURES = {"judge0", "labs", "study_buddy", "live_classes"}
DEFAULT_JWT_SECRET = "irep_super_secret_jwt_key_2026_antigravity"


def allowed_demo(settings) -> set:
    return {x.strip().lower() for x in (settings.ALLOW_DEMO_ADAPTERS or "").split(",") if x.strip()}


def problems(settings) -> List[str]:
    out: List[str] = []
    demo = allowed_demo(settings)
    unknown = demo - DEMO_FEATURES
    if unknown:
        out.append(f"ALLOW_DEMO_ADAPTERS has unknown names: {', '.join(sorted(unknown))} (allowed: judge0, labs, study_buddy, live_classes).")

    # identity and secrets
    if settings.AUTH_PROVIDER.lower() != "keycloak":
        out.append("AUTH_PROVIDER must be keycloak.")
    if settings.JWT_SECRET_KEY == DEFAULT_JWT_SECRET or len(settings.JWT_SECRET_KEY) < 32:
        out.append("JWT_SECRET_KEY must be a new random value of at least 32 characters (openssl rand -hex 32).")
    if not settings.PUBLIC_BASE_URL.startswith("https://"):
        out.append("PUBLIC_BASE_URL must be the https address of the portal.")
    if not settings.KEYCLOAK_URL.startswith("https://"):
        out.append("KEYCLOAK_URL must be the https address of Keycloak as browsers see it.")
    if not settings.DATABASE_URL.startswith(("postgresql", "postgres")):
        out.append("DATABASE_URL must point to PostgreSQL.")

    # engines outside the pilot may stay on their demo adapter when named in ALLOW_DEMO_ADAPTERS
    if "judge0" not in demo and (settings.JUDGE0_ADAPTER != "judge0" or not settings.JUDGE0_URL or not settings.JUDGE0_AUTH_TOKEN):
        out.append("JUDGE0_ADAPTER must be judge0 with JUDGE0_URL and JUDGE0_AUTH_TOKEN (or add judge0 to ALLOW_DEMO_ADAPTERS).")
    if "labs" not in demo and (settings.LAB_ADAPTER.lower() != "jupyterhub" or not settings.JUPYTERHUB_URL or not settings.JUPYTERHUB_API_TOKEN):
        out.append("LAB_ADAPTER must be jupyterhub with JUPYTERHUB_URL and JUPYTERHUB_API_TOKEN (or add labs to ALLOW_DEMO_ADAPTERS).")
    if "labs" not in demo and settings.FORGE_ADAPTER.lower() != "forgejo":
        out.append("FORGE_ADAPTER must be forgejo when the real labs are on (or add labs to ALLOW_DEMO_ADAPTERS).")
    if "study_buddy" not in demo and settings.STUDY_BUDDY_ADAPTER.lower() != "anthropic":
        out.append("STUDY_BUDDY_ADAPTER must be anthropic (or add study_buddy to ALLOW_DEMO_ADAPTERS).")

    # recording (plan v1.2 PR 6): only on LiveKit, with the bucket and the D4 template (trainer and screen only)
    if settings.LIVE_RECORDING_ENABLED:
        if settings.LIVE_CLASS_ADAPTER.lower() != "livekit":
            out.append("LIVE_RECORDING_ENABLED needs LIVE_CLASS_ADAPTER=livekit.")
        missing = [n for n in ("RECORDING_S3_ENDPOINT", "RECORDING_S3_BUCKET", "RECORDING_S3_ACCESS_KEY",
                               "RECORDING_S3_SECRET_KEY", "RECORDING_TEMPLATE_URL") if not getattr(settings, n)]
        if missing:
            out.append("LIVE_RECORDING_ENABLED needs " + ", ".join(missing) + ".")
        if settings.RECORDING_S3_ENDPOINT and not settings.RECORDING_S3_ENDPOINT.startswith("https://"):
            out.append("RECORDING_S3_ENDPOINT must be https:// (playback links go to students' browsers).")
        if settings.RECORDING_TEMPLATE_URL and not settings.RECORDING_TEMPLATE_URL.startswith("https://"):
            out.append("RECORDING_TEMPLATE_URL must be https://.")

    # the API runs 2 processes: classroom, chat and board messages must reach sockets on both (plan v1.2 PR 3)
    if settings.REALTIME_ADAPTER.lower() != "valkey" or not settings.REALTIME_URL:
        out.append("REALTIME_ADAPTER must be valkey with REALTIME_URL (redis://:<VALKEY_PASSWORD>@valkey:6379/2).")

    if settings.GITHUB_WEBHOOK_SECRET in ("", "dev_github_webhook_secret"):
        out.append("GITHUB_WEBHOOK_SECRET must be a new random value (openssl rand -hex 32).")

    # live classes
    live = settings.LIVE_CLASS_ADAPTER.lower()
    if live not in ("teams", "bbb", "livekit", "openvidu") and "live_classes" not in demo:
        out.append("LIVE_CLASS_ADAPTER must be teams, livekit, openvidu (or bbb). Until one is set up, add live_classes to "
                   "ALLOW_DEMO_ADAPTERS to keep the in-portal classroom without video.")
    if live == "openvidu":
        if settings.OPENVIDU_MEET_API_KEY in ("", "meet-api-key") or len(settings.OPENVIDU_MEET_API_KEY) < 24:
            out.append("LIVE_CLASS_ADAPTER=openvidu needs the deployment's real OPENVIDU_MEET_API_KEY (24+ characters; docs/deploy/OPENVIDU.md).")
        if not (settings.OPENVIDU_MEET_PUBLIC_URL or settings.OPENVIDU_MEET_API_URL).startswith("https://"):
            out.append("OPENVIDU_MEET_PUBLIC_URL must be an https:// address in production (browsers block camera and mic otherwise).")
    if live == "bbb" and settings.BBB_SECRET in ("", "bbb_demo_secret_2026"):
        out.append("LIVE_CLASS_ADAPTER=bbb needs the real BBB_URL and BBB_SECRET.")
    if live == "livekit":
        if settings.LIVEKIT_API_KEY in ("", "devkey") or len(settings.LIVEKIT_API_SECRET) < 32 or "not_for_production" in settings.LIVEKIT_API_SECRET:
            out.append("LIVE_CLASS_ADAPTER=livekit needs a real LIVEKIT_API_KEY and a LIVEKIT_API_SECRET of 32+ characters (docs/deploy/LIVEKIT.md).")
        if not settings.LIVEKIT_WS_URL.startswith("wss://"):
            out.append("LIVEKIT_WS_URL must be a wss:// address in production (browsers block camera and mic otherwise).")
    if live == "teams" and not (settings.GRAPH_TENANT_ID and settings.GRAPH_CLIENT_ID and settings.GRAPH_CLIENT_SECRET):
        out.append("LIVE_CLASS_ADAPTER=teams needs GRAPH_TENANT_ID, GRAPH_CLIENT_ID and GRAPH_CLIENT_SECRET (docs/deploy/TEAMS_SETUP.md).")

    # email (always) and SMS (only when switched on)
    if settings.NOTIFY_ADAPTER.lower() != "live":
        out.append("NOTIFY_ADAPTER must be live, so email (and SMS when on) is really sent.")
    if not (settings.SMTP_HOST and settings.SMTP_FROM):
        out.append("SMTP_HOST and SMTP_FROM are required: parent sign-in codes and notices go by email.")
    sms = settings.SMS_PROVIDER.lower()
    if sms not in ("off", "fast2sms", "msg91"):
        out.append("SMS_PROVIDER must be off, fast2sms or msg91.")
    if sms == "fast2sms" and not settings.FAST2SMS_API_KEY:
        out.append("SMS_PROVIDER=fast2sms needs FAST2SMS_API_KEY (Fast2SMS dashboard > Dev API).")
    if sms == "msg91" and not (settings.MSG91_AUTH_KEY and settings.MSG91_TEMPLATE_ID and settings.MSG91_OTP_TEMPLATE_ID):
        out.append("SMS_PROVIDER=msg91 needs MSG91_AUTH_KEY, MSG91_TEMPLATE_ID and MSG91_OTP_TEMPLATE_ID (DLT-approved templates).")
    if settings.PARENT_OTP_CHANNEL.lower() not in ("email", "sms"):
        out.append("PARENT_OTP_CHANNEL must be email or sms.")
    if settings.PARENT_OTP_CHANNEL.lower() == "sms" and sms not in ("fast2sms", "msg91"):
        out.append("PARENT_OTP_CHANNEL=sms needs SMS_PROVIDER=fast2sms or msg91.")

    if settings.AV_ADAPTER.lower() != "clamd":
        out.append("AV_ADAPTER must be clamd: every upload is virus-scanned by ClamAV before it is saved.")

    # files and background work
    if settings.STORAGE_ADAPTER.lower() != "local":
        out.append("STORAGE_ADAPTER must be local for now (the S3 adapter is an interface only, see services/storage.py).")
    if settings.OUTBOX_RUNNER != "celery":
        out.append("OUTBOX_RUNNER must be celery (the worker container drains the outbox).")
    if local_utc_offset() != COLLEGE_UTC_OFFSET:
        out.append(f"The server clock must be on college time: set TZ={COLLEGE_TZ} for api, worker, beat and migrate, "
                   "and keep tzdata in the image (class times are stored as local time).")
    return out
