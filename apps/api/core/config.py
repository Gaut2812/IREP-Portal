import os
from typing import Optional
from pathlib import Path
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent

class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="allow")
    PROJECT_NAME: str = "IREP Training Portal API"
    VERSION: str = "1.0.0"
    API_V1_PREFIX: str = "/api/v1"
    
    # Base URLs
    IREP_WORKSPACE_KEY: SecretStr = SecretStr("")
    # Virtual Labs with real workspaces (docs/deploy/LABS.md). Development has them without the switch.
    WORKSPACES_ENABLED: bool = False
    WORKSPACE_MANAGER_URL: str = "http://127.0.0.1:19841"
    WORKSPACE_PUBLIC_ORIGIN: str = "http://localhost:19842"
    IREP_PORTAL_ORIGIN: str = ""
    PUBLIC_BASE_URL: str = os.getenv("PUBLIC_BASE_URL", "http://localhost:3000")
    
    # Security
    JWT_SECRET_KEY: str = os.getenv("JWT_SECRET_KEY", "irep_super_secret_jwt_key_2026_antigravity")
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7  # 7 days
    
    # Multi-tenancy
    DEFAULT_COLLEGE_ID: str = os.getenv("DEFAULT_COLLEGE_ID", "col_demo_001")
    DEFAULT_COLLEGE_NAME: str = "Demo Engineering College"
    
    # Database (absolute path to avoid cwd issues)
    DATABASE_URL: str = os.getenv("DATABASE_URL", f"sqlite+aiosqlite:///{BASE_DIR.as_posix()}/irep.db")
    
    # Environment
    ENVIRONMENT: str = os.getenv("ENVIRONMENT", "development")
    
    # Judge0 code execution service URL & adapter
    JUDGE0_URL: str = os.getenv("JUDGE0_URL", "http://localhost:2358")
    JUDGE0_ADAPTER: str = os.getenv("JUDGE0_ADAPTER", "fake")
    JUDGE0_AUTH_TOKEN: str = os.getenv("JUDGE0_AUTH_TOKEN", "")
    JUDGE0_AUTH_HEADER: str = os.getenv("JUDGE0_AUTH_HEADER", "X-Auth-Token")
    JUDGE0_MAX_CONCURRENT: int = int(os.getenv("JUDGE0_MAX_CONCURRENT", "8"))                # Judge0 calls at once per API process
    JUDGE0_QUEUE_WAIT_SECONDS: float = float(os.getenv("JUDGE0_QUEUE_WAIT_SECONDS", "5"))   # wait for a free slot, then 429
    JUDGE0_BATCH_SIZE: int = int(os.getenv("JUDGE0_BATCH_SIZE", "20"))                      # Judge0's MAX_SUBMISSION_BATCH_SIZE
    JUDGE0_POLL_SECONDS: float = float(os.getenv("JUDGE0_POLL_SECONDS", "0.25"))            # first wait between batch polls
    JUDGE0_SUITE_TIMEOUT_SECONDS: float = float(os.getenv("JUDGE0_SUITE_TIMEOUT_SECONDS", "60"))
    SUBMISSION_RATE_LIMIT_SECONDS: int = int(os.getenv("SUBMISSION_RATE_LIMIT_SECONDS", "5"))
    
    # BigBlueButton / Live class service
    BBB_URL: str = os.getenv("BBB_URL", "http://localhost:8080/bigbluebutton")
    BBB_SECRET: str = os.getenv("BBB_SECRET", "bbb_demo_secret_2026")
    LIVE_CLASS_ADAPTER: str = os.getenv("LIVE_CLASS_ADAPTER", "fake")
    # LiveKit (LIVE_CLASS_ADAPTER=livekit): open-source media server on its own node (infra/livekit).
    LIVEKIT_URL: str = os.getenv("LIVEKIT_URL", "http://localhost:7880")           # server API, as the API/workers reach it
    LIVEKIT_WS_URL: str = os.getenv("LIVEKIT_WS_URL", "ws://localhost:7880")        # as students' browsers reach it (wss:// in production)
    LIVEKIT_API_KEY: str = os.getenv("LIVEKIT_API_KEY", "devkey")                  # livekit-server --dev defaults
    LIVEKIT_API_SECRET: str = os.getenv("LIVEKIT_API_SECRET", "irep_dev_livekit_secret_not_for_production")
    # Presence sync: every LIVEKIT_PRESENCE_SYNC_SECONDS the API asks LiveKit who is in each live class and fills in
    # joins and leaves no webhook brought (a lost webhook; LiveKit Cloud with an API on a developer's computer).
    LIVEKIT_PRESENCE_SYNC: bool = os.getenv("LIVEKIT_PRESENCE_SYNC", "true").lower() in ("1", "true", "yes")
    LIVEKIT_PRESENCE_SYNC_SECONDS: int = int(os.getenv("LIVEKIT_PRESENCE_SYNC_SECONDS", "20"))
    # Live-class recording (plan v1.2 PR 6; decisions D4-D6): off unless a person turns it on. The recorder
    # (LiveKit Egress on the media VM) uploads to an S3-compatible bucket with keys from its own config; the API
    # only signs 15-minute playback links. Other files (certificates, reports) stay on STORAGE_ADAPTER.
    LIVE_RECORDING_ENABLED: bool = os.getenv("LIVE_RECORDING_ENABLED", "false").lower() == "true"
    RECORDING_TEMPLATE_URL: str = os.getenv("RECORDING_TEMPLATE_URL", "")   # D4 layout: trainer + screen only (PR 7)
    RECORDING_RETENTION_DAYS: int = int(os.getenv("RECORDING_RETENTION_DAYS", "180"))
    RECORDING_S3_ENDPOINT: str = os.getenv("RECORDING_S3_ENDPOINT", "")       # e.g. http://localhost:9000 (MinIO)
    RECORDING_S3_BUCKET: str = os.getenv("RECORDING_S3_BUCKET", "")
    RECORDING_S3_REGION: str = os.getenv("RECORDING_S3_REGION", "us-east-1")
    RECORDING_S3_ACCESS_KEY: str = os.getenv("RECORDING_S3_ACCESS_KEY", "")
    RECORDING_S3_SECRET_KEY: str = os.getenv("RECORDING_S3_SECRET_KEY", "")
    # Microsoft Teams via Graph (LIVE_CLASS_ADAPTER=teams): app-only client credentials.
    # The tenant admin must grant Calendars.ReadWrite, OnlineMeetings.Read.All and
    # OnlineMeetingArtifact.Read.All and set an application access policy (Master Plan).
    GRAPH_TENANT_ID: str = os.getenv("GRAPH_TENANT_ID", "")
    GRAPH_CLIENT_ID: str = os.getenv("GRAPH_CLIENT_ID", "")
    GRAPH_CLIENT_SECRET: str = os.getenv("GRAPH_CLIENT_SECRET", "")
    GRAPH_BASE_URL: str = os.getenv("GRAPH_BASE_URL", "https://graph.microsoft.com/v1.0")
    GRAPH_LOGIN_URL: str = os.getenv("GRAPH_LOGIN_URL", "https://login.microsoftonline.com")
    TEAMS_DEFAULT_ORGANIZER: str = os.getenv("TEAMS_DEFAULT_ORGANIZER", "")   # used when a trainer has no teams_upn
    TEAMS_REPORT_DELAY_SECONDS: int = int(os.getenv("TEAMS_REPORT_DELAY_SECONDS", "600"))
    FORGE_ADAPTER: str = os.getenv("FORGE_ADAPTER", "fake")       # fake (dev, demo) or forgejo (real labs): project track repos
    LAB_ADAPTER: str = os.getenv("LAB_ADAPTER", "fake")           # fake (dev), docker (dev), jupyterhub (pilot, production)
    JUPYTERHUB_URL: str = os.getenv("JUPYTERHUB_URL", "http://localhost:8001")             # as the API reaches the hub
    JUPYTERHUB_PUBLIC_URL: str = os.getenv("JUPYTERHUB_PUBLIC_URL", "")                    # as students' browsers reach it
    JUPYTERHUB_API_TOKEN: str = os.getenv("JUPYTERHUB_API_TOKEN", "")                      # the hub's "irep-labs" service token
    # Cyber Range (S12): its own hub on its own isolated node (infra/cyber-range); never the shared lab hub
    CYBER_RANGE_HUB_URL: str = os.getenv("CYBER_RANGE_HUB_URL", "")
    CYBER_RANGE_PUBLIC_URL: str = os.getenv("CYBER_RANGE_PUBLIC_URL", "")
    CYBER_RANGE_API_TOKEN: str = os.getenv("CYBER_RANGE_API_TOKEN", "")
    LAB_APPROVAL_DAYS: int = int(os.getenv("LAB_APPROVAL_DAYS", "30"))                      # Cyber Range access lasts this long
    # Labs v1.5 contract (/api/v1/labs): the only practice limit, and a maintenance notice for the lab pages
    # Practice on a real company cloud account (services/lab_cloud.py). Everything is off while these are empty.
    LAB_CLOUD_AWS_ROLE_ARN: str = ""                      # the role students' temporary credentials come from
    LAB_CLOUD_AWS_ACCESS_KEY_ID: str = ""                 # a user that may only assume that role
    LAB_CLOUD_AWS_SECRET_ACCESS_KEY: SecretStr = SecretStr("")
    LAB_CLOUD_AWS_ENDPOINT: str = ""                      # tests only: an AWS emulator
    LAB_CLOUD_REGIONS: str = "ap-south-1"                 # approved regions, comma-separated
    LAB_CLOUD_MAX_HOURS: int = 4
    LAB_CLOUD_MONTHLY_LIMIT_INR: int = 0                  # approvals stop when this much is reserved; 0 = none allowed
    LAB_WEEKLY_PRACTICE_MIN: int = int(os.getenv("LAB_WEEKLY_PRACTICE_MIN", "240"))
    # Host capacity (demo on one OCI A1: 2 labs, 1 of them Docker & K8s). Live labs on the whole host; 0 = no limit.
    LAB_MAX_RUNNING: int = int(os.getenv("LAB_MAX_RUNNING", "0"))
    LAB_MAX_RUNNING_DOCKER: int = int(os.getenv("LAB_MAX_RUNNING_DOCKER", "0"))
    LABS_MAINTENANCE_UNTIL: str = os.getenv("LABS_MAINTENANCE_UNTIL", "")        # ISO time; empty or past = no notice
    LABS_MAINTENANCE_MESSAGE: str = os.getenv("LABS_MAINTENANCE_MESSAGE", "Labs are under maintenance.")
    LAB_METER_URL: str = os.getenv("LAB_METER_URL", "")                                    # cAdvisor on the lab node (S13); empty = off
    SPECTATE_ALLOWED_HOSTS: str = os.getenv("SPECTATE_ALLOWED_HOSTS", "")                   # extra hosts for class spectate links (comma-separated)
    TRANSLATE_ADAPTER: str = os.getenv("TRANSLATE_ADAPTER", "fake")

    # ---- Pilot deployment (docs/deploy/DEPLOY.md) ----
    # Demo adapters production may keep for features outside the pilot: any of judge0, labs, study_buddy
    ALLOW_DEMO_ADAPTERS: str = os.getenv("ALLOW_DEMO_ADAPTERS", "")
    # Outbound email and SMS. NOTIFY_ADAPTER=fake records deliveries only (dev); live sends them.
    NOTIFY_ADAPTER: str = os.getenv("NOTIFY_ADAPTER", "fake")
    SMTP_HOST: str = os.getenv("SMTP_HOST", "")
    SMTP_PORT: int = int(os.getenv("SMTP_PORT", "587"))
    SMTP_USER: str = os.getenv("SMTP_USER", "")
    SMTP_PASSWORD: str = os.getenv("SMTP_PASSWORD", "")
    SMTP_FROM: str = os.getenv("SMTP_FROM", "")                       # e.g. "IREP Portal <no-reply@your-domain>"
    SMTP_STARTTLS: bool = os.getenv("SMTP_STARTTLS", "true").lower() == "true"
    # SMS is a switch, off by default: notices meant for SMS go to email instead
    SMS_PROVIDER: str = os.getenv("SMS_PROVIDER", "off")              # off | fast2sms | msg91
    # Fast2SMS bulkV2 (https://www.fast2sms.com/dev/bulkV2): API key in the "authorization" header
    FAST2SMS_API_KEY: str = os.getenv("FAST2SMS_API_KEY", "")
    FAST2SMS_URL: str = os.getenv("FAST2SMS_URL", "https://www.fast2sms.com/dev/bulkV2")
    FAST2SMS_ROUTE: str = os.getenv("FAST2SMS_ROUTE", "q")            # q = Quick SMS (free text) for notices
    FAST2SMS_OTP_ROUTE: str = os.getenv("FAST2SMS_OTP_ROUTE", "q")    # q (code inside our text) | otp (Fast2SMS OTP route)
    MSG91_AUTH_KEY: str = os.getenv("MSG91_AUTH_KEY", "")
    MSG91_TEMPLATE_ID: str = os.getenv("MSG91_TEMPLATE_ID", "")       # DLT-approved flow for notices (var: message)
    MSG91_OTP_TEMPLATE_ID: str = os.getenv("MSG91_OTP_TEMPLATE_ID", "")   # DLT-approved flow for the OTP (var: otp)
    MSG91_URL: str = os.getenv("MSG91_URL", "https://control.msg91.com/api/v5/flow")
    PARENT_OTP_CHANNEL: str = os.getenv("PARENT_OTP_CHANNEL", "email")    # email | sms (needs SMS_PROVIDER=fast2sms or msg91)
    # Parent OTP abuse limits per client IP (generous: mobile carriers put many parents behind one IP)
    OTP_IP_REQUESTS_PER_WINDOW: int = int(os.getenv("OTP_IP_REQUESTS_PER_WINDOW", "60"))      # per 10 minutes
    # Every OTP request answers after at least this long, registered number or not (no timing oracle)
    OTP_RESPONSE_FLOOR_MS: int = int(os.getenv("OTP_RESPONSE_FLOOR_MS", "400"))
    # Failed password sign-ins per client IP per 10 minutes (local auth; Keycloak mode: Caddy + Keycloak lockout)
    LOGIN_IP_FAILS_PER_WINDOW: int = int(os.getenv("LOGIN_IP_FAILS_PER_WINDOW", "30"))
    OTP_IP_VERIFY_FAILS_PER_WINDOW: int = int(os.getenv("OTP_IP_VERIFY_FAILS_PER_WINDOW", "30"))  # per 10 minutes
    # Files: local disk now, S3-compatible later (services/storage.py)
    STORAGE_ADAPTER: str = os.getenv("STORAGE_ADAPTER", "local")
    # Demo recordings (screen 08) have no stored file: outside production the player gets one of these openly licensed
    # sample clips (Blender Foundation films, CC-BY; MDN flower, CC0). Empty turns it off.
    DEMO_RECORDING_URLS: str = os.getenv("DEMO_RECORDING_URLS", ",".join([
        "https://archive.org/download/ElephantsDream/ed_1024_512kb.mp4",
        "https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4",
        "https://test-videos.co.uk/vids/bigbuckbunny/mp4/h264/720/Big_Buck_Bunny_720_10s_5MB.mp4",
        "https://test-videos.co.uk/vids/jellyfish/mp4/h264/720/Jellyfish_720_10s_5MB.mp4",
        "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    ]))
    # Screen 25 AI Study Buddy. "fake" (dev, deterministic hints) or "anthropic" (Claude API; needs the
    # `anthropic` package and ANTHROPIC_API_KEY). Minors' data: no names or ids are sent; emails and phones are redacted.
    STUDY_BUDDY_ADAPTER: str = os.getenv("STUDY_BUDDY_ADAPTER", "fake")
    STUDY_BUDDY_MODEL: str = os.getenv("STUDY_BUDDY_MODEL", "claude-opus-5-5")
    # STUDY_BUDDY_ADAPTER=gemini: Google Gemini over REST (httpx, no extra package). Own key so the code reviewer's
    # GEMINI_API_KEY can differ; falls back to GEMINI_API_KEY when unset.
    STUDY_BUDDY_GEMINI_API_KEY: str = os.getenv("STUDY_BUDDY_GEMINI_API_KEY", "")
    STUDY_BUDDY_GEMINI_MODEL: str = os.getenv("STUDY_BUDDY_GEMINI_MODEL", "gemini-3.5-flash-lite")
    STUDY_BUDDY_GEMINI_TIMEOUT_SECONDS: float = float(os.getenv("STUDY_BUDDY_GEMINI_TIMEOUT_SECONDS", "30"))
    TRANSLATE_URL: str = os.getenv("TRANSLATE_URL", "http://localhost:5000")
    GITHUB_WEBHOOK_SECRET: str = os.getenv("GITHUB_WEBHOOK_SECRET", "dev_github_webhook_secret")
    
    # Identity. "local": the API's own JWT (dev default). "keycloak": staff and
    # students sign in through Keycloak; parents keep the API's OTP until the
    # Keycloak SMS OTP (MSG91) lands at pilot. Production requires "keycloak".
    AUTH_PROVIDER: str = os.getenv("AUTH_PROVIDER", "local")
    KEYCLOAK_URL: str = os.getenv("KEYCLOAK_URL", "http://localhost:8081")      # as the browser sees it (token issuer)
    KEYCLOAK_REALM: str = os.getenv("KEYCLOAK_REALM", "irep")
    KEYCLOAK_AUDIENCE: str = os.getenv("KEYCLOAK_AUDIENCE", "irep-api")
    # Optional in-network signing-keys URL (Docker: http://keycloak:8080/realms/irep/protocol/openid-connect/certs);
    # tokens are still checked against KEYCLOAK_ISSUER, the public URL.
    KEYCLOAK_JWKS_URL: str = os.getenv("KEYCLOAK_JWKS_URL", "")

    @property
    def KEYCLOAK_ISSUER(self) -> str:
        return f"{self.KEYCLOAK_URL.rstrip('/')}/realms/{self.KEYCLOAK_REALM}"

    # Outbox dispatch: "thread" drains it inside the API process (dev, no broker);
    # "celery" leaves it to apps/workers (pilot/production); "off" disables both.
    OUTBOX_RUNNER: str = os.getenv(
        "OUTBOX_RUNNER", "celery" if os.getenv("ENVIRONMENT", "development").lower() == "production" else "thread"
    )
    OUTBOX_POLL_SECONDS: float = float(os.getenv("OUTBOX_POLL_SECONDS", "2"))
    OUTBOX_MAX_ATTEMPTS: int = int(os.getenv("OUTBOX_MAX_ATTEMPTS", "5"))
    CELERY_BROKER_URL: str = os.getenv("CELERY_BROKER_URL", "redis://localhost:6379/0")  # Valkey speaks the Redis protocol
    # Cache for "is this account still active?" (core/active_users.py). Empty: ask the database.
    USER_STATE_CACHE_URL: str = os.getenv("USER_STATE_CACHE_URL", "")
    # WebSocket fan-out (services/realtime.py): inprocess (one API process) | valkey (production; pub/sub on REALTIME_URL)
    REALTIME_ADAPTER: str = os.getenv("REALTIME_ADAPTER", "inprocess")
    REALTIME_URL: str = os.getenv("REALTIME_URL", "")
    # Virus scan of every upload (services/antivirus.py): clamd in production, fake (EICAR only) in development
    AV_ADAPTER: str = os.getenv("AV_ADAPTER", "fake")
    BILLING_GST_PCT: float = float(os.getenv("BILLING_GST_PCT", "18"))     # S16 invoices
    AV_CLAMD_HOST: str = os.getenv("AV_CLAMD_HOST", "clamav")
    AV_CLAMD_PORT: int = int(os.getenv("AV_CLAMD_PORT", "3310"))

    # AI Reviewer
    GEMINI_API_KEY: Optional[str] = os.getenv("GEMINI_API_KEY", None)
    GEMINI_TIMEOUT_SECONDS: float = float(os.getenv("GEMINI_TIMEOUT_SECONDS", "5.0"))
    # Code reviewer model (gemini-1.5-flash and gemini-2.5-flash are closed to new keys)
    GEMINI_MODEL: str = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

settings = Settings()
