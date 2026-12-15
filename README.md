# IREP Training Portal

**Industry-Ready Engineer Program (IREP) · B.Tech Semesters 2 to 7**

A multi-tenant training portal for students, trainers, colleges and parents. The web app is Next.js 16 (App Router), the API is FastAPI with SQLAlchemy 2 (SQLite in development, PostgreSQL in production), and every screen is available in English and Tamil.

## Project structure

```
apps/
├── api/                  FastAPI backend
│   ├── alembic/          Database migrations (0001_baseline, then one revision per change)
│   ├── core/             Settings, database, JWT security, tenant helpers
│   ├── models/           SQLAlchemy models (every table carries college_id)
│   ├── routers/          API endpoints
│   ├── services/         Business logic and external-engine adapters
│   ├── seed/             Deterministic demo seed (612-student cohort)
│   └── tests/            pytest suite
└── web/                  Next.js frontend
    ├── src/app/          Pages for all 14 mockup screens
    ├── src/components/   AppShell, RoleGuard, NotificationBell
    ├── src/lib/          API client, AuthContext, LanguageContext
    ├── src/locales/      en.json and ta.json
    └── e2e/              Playwright specs (one per screen)
```

## Quick start

### 1. API

```bash
cd apps/api
python -m venv venv && venv\Scripts\pip install -r requirements.txt
copy .env.example .env
venv\Scripts\python -m alembic upgrade head
venv\Scripts\python seed\run_seed.py
venv\Scripts\python -m uvicorn main:app --port 8000
```

The API runs at `http://localhost:8000`; interactive docs are at `/docs`. `openapi.json` in `apps/api` is the committed copy of the schema.

Re-running `seed\run_seed.py` is safe. It re-anchors the demo calendar to today and restores demo state (messages, reports, lockouts and OTP history created by tests or demos).

### 2. Web

```bash
cd apps/web
pnpm install
pnpm dev
```

The web app runs at `http://localhost:3000`. Set `NEXT_PUBLIC_API_URL` if the API is not on `http://localhost:8000/api/v1`.

## Demo accounts

| Role | Sign in | Lands on |
| --- | --- | --- |
| Student | `priya.r@demo.edu` / `password123` | `/student` |
| Trainer | `arun.k@demo.edu` / `password123` | `/trainer` |
| College admin | `admin@demo.edu` / `password123` | `/college` |
| IREP staff | `staff@irep.demo` / `password123` (link "IREP staff sign-in") | `/admin/colleges` |
| Super admin | `super@irep.demo` / `password123` (same "IREP staff sign-in") | `/admin/super` |
| Parent | Mobile `9876543210` (Ramesh K) or `9876543214` (Lakshmi S), then the OTP; `9876543216` (Selvi S, parent of the minor Vinoth S, `vinoth.s@demo.edu`) for the DPDP consent flow | `/parent` |

In development the API returns the OTP in its response and the sign-in card shows it as "Demo OTP". In production it is sent only by SMS. The **View as** switcher in the top bar signs in as each demo role.

Sign-in rules:
- Five wrong passwords lock an account for 15 minutes.
- Each phone can request at most 5 OTPs per 10 minutes, and each OTP allows 5 tries.

## Screens

| # | Screen | Route |
| --- | --- | --- |
| 01 | Sign-in | `/login` |
| 02 | College settings (users and roles, branding, data requests) | `/college/settings` |
| 03 | Branches and batches (college admin; CSV student import) | `/college/structure` |
| 04 | Trainer batches (roster, private notes, roster requests) | `/trainer/batches`, `/trainer/students/{id}` |
| 05 | Schedule (trainer; propose new, reschedule, cancel, substitute) | `/trainer/schedule` |
| 06 | Timetable (college; approve with clash warnings, rooms) | `/college/timetable` |
| 07 | Live classroom | `/live/{sessionId}` |
| 08 | Live sessions & recordings | `/student/live` |
| 09 | Attendance (trainer; overrides, check-in code) and student check-in | `/trainer/attendance`, `/student/checkin` |
| 10 | Attendance (parent; month view, leave requests) | `/parent/attendance` |
| 11 | My courses (student; lessons feed the skill bars) | `/student/courses`, `/student/courses/[courseId]` |
| 12 | Student dashboard | `/student` |
| 13 | Trainer dashboard | `/trainer` |
| 14 | At-risk students (trainer; parent calls) | `/trainer/at-risk` |
| 15 | Parent view (mobile first) | `/parent` |
| 16 | Progress reports (parent; released monthly cards) | `/parent/reports` |
| 17 | Events (parent; RSVP) | `/parent/events` |
| 19 | College dashboard | `/college` |
| 20 | MoU reports (college; aggregates and MoU terms) | `/college/reports` |
| 21 | Monthly reports (trainer; approve and release cards) | `/trainer/reports` |
| 22 | Assessments (trainer; publish problems and tests to batches, results, IREP bank) | `/trainer/assessments` |
| 23 | Practice tests (published to my batch) | `/student/tests`, `/student/tests/{id}` |
| 24 | Coding lab (terminal runs on Judge0: docs/deploy/JUDGE0.md) | `/student/coding` (opens your next problem), `/student/coding/{problemId}` |
| 25 | AI Study Buddy (student; hints, daily cap, Tamil) | `/student/buddy` |
| 26 | Certificates (student; external proofs to the trainer) | `/student/certificates` |
| 27 | Certificates (parent; verified only) | `/parent/certificates` |
| 28 | Certifications (college; counts only) | `/college/certifications` |
| 29 | Virtual labs | `/student/labs` |
| 30 | Sprint board | `/student/projects/{teamId}/board` |
| 31 | Code reviews (trainer; approve or request changes) | `/trainer/reviews` |
| 34 | Discussion groups | `/student/discussions` |
| 35 | Trainer message hub | `/trainer/messages` (parents: `/parent/messages`) |
| 36 | Mock interviews | `/student/interviews` |
| 44 | Notification centre (every role; delivery preferences) | `/notifications` |
| 43 | Approvals (trainer; leave and Cyber Range access) | `/trainer/approvals` |
| 34+ | Moderation words (college; block or flag) | `/college/moderation` |
| 37 | Mock interviews (trainer: slots, rubric scoring, notes, recording) | `/trainer/interviews` |
| 38 | Mock drives (college: test and interview rounds, results, shortlist; a "drive" event on 42) | `/college/drives` |
| 39 | Placement readiness (college: branch, batch, student drill-down; aggregates and bands) | `/college/readiness` |
| 40 | Feedback survey (parent; set up by the college) | `/parent/surveys`, `/college/surveys` |
| 41 | College messages (trainer chats, announcements at scale) | `/college/messages` |
| 42 | Events (college; invitations, RSVP counts, placement posts) | `/college/events` |
| 45 | Colleges and MoU terms (IREP staff) | `/admin/colleges` |
| 46 | Content library and notification templates (IREP staff) | `/admin/content` |
| 47 | Usage and quotas (IREP staff; use against the MoU) | `/admin/usage` |
| 48 | Audit and consent (IREP staff) | `/admin/audit`, `/admin/audit/consent`, `/admin/audit/requests` |
| 49 | Support desk (report a problem from any screen; IREP staff reply) | `/support`, `/admin/support` |
| 50 | Lab board (trainer: live labs, lab assessments, results, requests, usage) | `/trainer/labs` |
| 47+ | Billing (S16: monthly invoices from the MoU, usage, credits, GST; super admin issues, colleges download) | `/admin/billing`, `/college/billing` |
| DPDP | Consent for minors (S16: notices in English and Tamil, a parent approves with a fresh OTP sign-in, self-service data requests) | `/parent/consent`, `/student/privacy` |
| Profile | Student profile settings: photo upload; email, college name and department change requests that a college admin approves on Settings (L44) | `/student/profile`, `/college/settings` |
| SA | Super admin: IREP staff accounts, logged support sessions ([permission matrix](docs/PERMISSIONS.md)) | `/admin/super` |

## Sign-in with Keycloak (optional in development)

The default (`AUTH_PROVIDER=local`) is the API's own sign-in described above. To use Keycloak, as the pilot and production do:

```bash
docker compose -f infra/keycloak/docker-compose.yml up -d     # realm "irep" on http://localhost:8081
appspienv\Scripts\python appspi\seed\sync_keycloak.py # demo users from the portal database
set AUTH_PROVIDER=keycloak                                    # then start the API as usual
```

Students, trainers and college admins then press **Sign in with IREP account** and sign in on the Keycloak page. Parents keep the mobile OTP. The Keycloak admin console is at http://localhost:8081/admin, with the dev-only login `admin` / `admin`.

## External engines

Each external service sits behind an adapter. The default is a local fake, so the portal runs with no extra infrastructure; set the variable in `.env` to use the real service.

| Variable | Fake (default) | Real |
| --- | --- | --- |
| `JUDGE0_ADAPTER` | in-process runner | `judge0` (`JUDGE0_URL`) |
| `LIVE_CLASS_ADAPTER` | in-portal classroom | `teams` (Microsoft Graph: `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, organizer per trainer in `trainers.teams_upn`); `bbb` is legacy |
| `LAB_ADAPTER` | simulated lab sessions | `docker` |
| `TRANSLATE_ADAPTER` | seeded Tamil pairs + glossary, cached | `libretranslate` (`TRANSLATE_URL`) |
| `REALTIME_ADAPTER` | in-process WebSocket hub | `valkey` |
| `NOTIFY_ADAPTER` | records SMS/email in memory | `live`: SMTP email (`SMTP_*`); SMS via MSG91 only when `SMS_PROVIDER=msg91` (off by default: SMS notices go by email) |
| `STORAGE_ADAPTER` | `local` (files under `STORAGE_DIR`) | `s3` is an interface slot in `services/storage.py`, not implemented yet |

`.env.example` lists every variable. With `ENVIRONMENT=production`, the development fallbacks are disabled: the `X-Demo-Role` header, the returned demo OTP and permissive CORS.

## Production (pilot)

One Ubuntu VM with Docker Compose: Caddy (automatic HTTPS), the web app, the API, a Celery worker and beat, Keycloak, PostgreSQL and Valkey. Follow [docs/deploy/DEPLOY.md](docs/deploy/DEPLOY.md); the files are in [infra/prod/](infra/prod/) (`.env.example` lists every secret, `backup.sh` takes the nightly backup). Your Microsoft 365 admin follows [docs/deploy/TEAMS_SETUP.md](docs/deploy/TEAMS_SETUP.md).

With `ENVIRONMENT=production` the API refuses to start on unsafe settings and lists them all (`core/production.py`). The pilot keeps the Coding Lab, Virtual Labs and Study Buddy on their demo adapters through `ALLOW_DEMO_ADAPTERS=judge0,labs,study_buddy`. Parents sign in with a code sent to their email (`PARENT_OTP_CHANNEL=email`); MSG91 SMS is a paid switch that is off by default.

## Tests

```bash
# API (pytest)
cd apps/api
venv\Scripts\python -m pytest tests -q

# Web (Playwright). Global setup re-seeds the database first.
cd apps/web
pnpm build
pnpm exec playwright test
```

Every screen has a `tests/test_screen_NN_*.py` file and an `e2e/screenNN-*.spec.ts` file. Each covers the happy path, the Tamil toggle, a wrong-role guard and a cross-college (tenant) check.
