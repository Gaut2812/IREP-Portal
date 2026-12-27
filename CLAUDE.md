# IREP Portal

Multi-tenant training portal (students, trainers, parents, colleges, IREP admin), 49 screens.
Plans: `IREP Portal — Master Plan.pdf` (stages, stack, sprints) and `IREP Portal — 26 + 9 Screen Map, Links and Visual Flows.docx`.
Link source of truth: `docs/INTERCONNECT.md`.

## Layout

- `apps/api`: FastAPI and SQLAlchemy 2.
  - `routers/`: endpoints
  - `services/`: rules and adapters
  - `models/schema.py`: models
  - `alembic/`: migrations
  - `seed/`: demo data
  - `tests/`: pytest
- `apps/web`: Next.js 16 App Router, `src/locales/{en,ta}.json`, Playwright in `e2e/`.
  - Read `apps/web/AGENTS.md` first: this Next.js differs from older versions.
- `apps/workers`: Celery app (Valkey broker) that drains the outbox. It imports `apps/api`.
- `docs/INTERCONNECT.md`: links L01–L39, per-screen links, notification and audit events.
- `scripts/link_gate.py`: CI gate. Every `active` link needs a passing test tagged with its ID.

## Commands (Windows dev; the API venv is at `apps/api/venv`)

```bash
# API
cd apps/api
venv/Scripts/python -m alembic upgrade head        # schema (production: migrations only)
venv/Scripts/python seed/run_seed.py               # idempotent; re-anchors demo dates to today
venv/Scripts/python -m uvicorn main:app --port 8000
venv/Scripts/python -m pytest tests -q             # full suite
venv/Scripts/python loadtest/load_api.py --users 50 --seconds 60   # API load test (local or staging only)
venv/Scripts/python loadtest/lab_storm.py --students 300 --window 300   # lab launch storm (local or staging only)
venv/Scripts/python loadtest/broadcast_fanout.py --target 50000 --workers 4   # announcement fan-out (rolled back)
LINK_REPORT=links.json venv/Scripts/python -m pytest tests -q && python ../../scripts/link_gate.py --pytest links.json

# Migrations
venv/Scripts/python -m alembic revision --autogenerate -m "what changed"   # then read and trim it
venv/Scripts/python -m alembic check               # models and migrations must agree

# Workers
venv/Scripts/python -m pytest ../workers/tests -q
cd ../workers && ../api/venv/Scripts/python -m irep_workers.run_outbox --loop   # no broker needed

# Keycloak (dev): realm "irep" on :8081, then demo users from the DB
docker compose -f ../../infra/keycloak/docker-compose.yml up -d
venv/Scripts/python seed/sync_keycloak.py
KEYCLOAK_IT=1 venv/Scripts/python -m pytest tests/test_keycloak_live.py -q
AUTH_PROVIDER=keycloak venv/Scripts/python -m uvicorn main:app --port 8000

# Production (pilot, one VM): docs/deploy/DEPLOY.md; run from infra/prod with a filled-in .env
docker compose build && docker compose up -d
docker compose run --rm api python ops/configure_keycloak.py      # realm -> real domain + SMTP
docker compose run --rm api python ops/bootstrap_admin.py --email you@x.in   # first IREP staff
docker compose run --rm api python ops/teams_check.py              # Graph token, calendar, meetings

# Web
cd apps/web
pnpm install --frozen-lockfile   # apps/web/pnpm-lock.yaml is the lockfile CI uses
pnpm exec tsc --noEmit
pnpm test:unit                   # vitest (labs contract, mocks, presets)
pnpm run labs:types              # after editing contracts/labs.openapi.yaml
pnpm build
node scripts/labs-bundle-check.mjs   # after build: lab route budget, no mock code in production
pnpm exec playwright test        # starts API and web unless already running; re-seed first
# if `next dev` already holds :3000, test the production build elsewhere: pnpm exec next start -p 3100, then
# PLAYWRIGHT_TEST_BASE_URL=http://localhost:3100 pnpm exec playwright test
pnpm exec playwright test -c playwright.keycloak.config.ts   # Keycloak sign-in; stop other APIs on :8000 first
pnpm exec playwright test -c playwright.labs.config.ts      # labs visual pass on mocks (:3101); then open docs/labs/reference/compare.html
pnpm exec playwright test -c playwright.labs-api.config.ts  # v1.5 lab screens on the real API (:3104, mocks off; L40–L43); re-seed first
```

Demo logins: `priya.r@demo.edu`, `arun.k@demo.edu`, `admin@demo.edu`, `staff@irep.demo` (IREP staff), `super@irep.demo` (super admin) (password `password123`). Parents sign in with mobile 9876543210 or 9876543214 plus the OTP that development returns.

## Architecture rules (do not break)

1. **Tenancy.** Every table has `college_id` (`TenantModel`).
   - Every query filters by the `college_id` from the verified token.
   - Resolve the caller's profile with `core/tenant.py`. Never trust ids from the client without checking the tenant.
   - A row from another tenant, or a child not linked to the caller, returns 404, not 403.
2. **Ids.** `students.id` is not `users.id`. Student-owned rows (`student_id`) take `students.id`. Resolve it from `current_user.sub`.
3. **Outbox for every state change.**
   - Side effects (SMS, email, push, fan-out, Graph calls) are written as outbox events with `services/outbox.emit()` in the same transaction as the change.
   - They are delivered after commit by the dispatcher: the API thread in development, `apps/workers` in production.
   - Never call an external gateway inside a request transaction.
   - Handlers must be idempotent.
   - One exception: the parent sign-in OTP is sent directly (`routers/auth.py`), because an outbox payload would store the OTP in plain text.
4. **Audit.** Every approval, release, removal and sensitive read calls `services/audit.record_audit()` in the same transaction. It also emits an `audit.<action>` outbox event.
5. **Notifications.** Use `services/notifications.notify_user()`.
   - In-app rows are immediate. SMS and email are queued through the outbox.
   - Respect quiet hours and the user's language.
6. **Release rules** (`docs/INTERCONNECT.md` §5.1). Monthly cards, Cyber Range access, leave and external certificates change state only after trainer approval.
7. **Messaging.** Who may message whom is decided only in `services/chat_policy.can_message`. There is no student-to-student private chat.
8. **Visibility** (§5.4). The college sees aggregates only: never trainer notes or chats.
9. **i18n.** Every user-facing string goes in both `en.json` and `ta.json` (`tests/test_locale_parity.py` enforces matching keys). API payloads carry `_ta` variants where the UI shows server text.
   - **Exception (client decision):** the Linux, Docker & K8s, AI Notebook and Cloud lab screens (workspace, lab assessments, Lab board 50) are English only (AI Notebook and Cloud added 2026-12-14). Their text lives in `apps/web/src/components/labs/copy.ts`, not in `locales/`, and their API errors have no `message_ta`. Plans: `docs/labs/LABS_FRONTEND_PLAN.md`, `docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md`.
10. **External engines sit behind adapters.** The fake adapter is the default; production refuses fakes (`ENVIRONMENT=production`).
    - Judge0 and labs are untrusted code: never on the database host.
    - Live classes run on **LiveKit** (`docs/plans/LIVEKIT_BUILD_PLAN_v1.2.md`, decided 2026-12-22): LiveKit Cloud free plan for the demo, self-hosted for real classes. One platform-wide `LIVE_CLASS_ADAPTER` (no per-college switch). The Teams adapter (Graph calendar events) stays but is not developed further. OpenVidu was removed 2026-12-26 (`0067_remove_openvidu`); interview rooms run on LiveKit too.
11. **Schema.**
    - Change `models/schema.py` and add an Alembic revision in the same PR. `alembic check` must pass on SQLite and PostgreSQL.
    - `core/db_init.ensure_schema` is a development convenience only.
    - SQLite batch migrations run with FK enforcement off and a `foreign_key_check` before commit (`alembic/env.py`); name every new FK constraint (batch mode needs names).
12. **Seeds** are deterministic and idempotent.
    - No `uuid4()` or `random` without a fixed seed in generated ids.
    - Dates are relative to today.
    - A re-run restores demo state.

13. **Identity.** `AUTH_PROVIDER=local` (dev default) or `keycloak` (required in production).
    - In Keycloak mode the API verifies RS256 tokens (`core/keycloak.py`). It maps realm role, `irep_user_id` and `college_id` claims to `TokenPayload`.
    - Only admins can edit `irep_user_id` and `college_id` (realm user profile), so users cannot change tenant.
    - Parents keep the API's mobile-number OTP, delivered by email (default) or SMS via Fast2SMS/MSG91 (`PARENT_OTP_CHANNEL`). In Keycloak mode a local token is accepted only for the parent role, and `/auth/login` returns 410.
    - Never commit a realm export with users or secrets. `infra/keycloak/realm-irep.json` is a dev realm template.

## Definition of done (per screen or PR)

- The screen's links from `docs/INTERCONNECT.md` §4 are wired. When both ends exist, the link is `active` and has a tagged test:
  - pytest: `@pytest.mark.link("Lxx")`
  - Playwright: `{ tag: "@Lxx" }`
- Notification and audit events from §5.3 are written through the outbox.
- API tests cover:
  - the happy path
  - a wrong-role guard (403)
  - a cross-college check (404)
  - Tamil output where the screen shows server text
- A Playwright spec covers the happy path, the Tamil toggle and the role guard.
- `pytest`, `tsc --noEmit`, `pnpm build`, Playwright, `alembic check` and the link gate are all green.
- README screen table and `openapi.json` are updated when routes change.

## Needs a person's review

Changes to auth, messaging policy, Microsoft Graph, labs, Judge0, migrations that drop data, or `infra/`. Never commit secrets (`.env`, realm exports, Judge0 config).

## Current state (keep this short and true)

- Built: 01, 02, 03, 04, 05, 06, 07, 09, 10, 43, 08, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 44, 45, 46, 47, 48, 49 (IREP staff: `staff@irep.demo`, role `irep_admin`, web role `admin`).
- Done in S1: outbox, workers, migrations baseline, link gate, Keycloak (realm, roles, tenancy claims, web PKCE sign-in).
- Consent gate: parent-facing overview (15) needs a granted `parent_data_processing` consent (`services/consent.py`); seed grants it for demo pairs. Files go through `services/storage.py` (local dir in dev).
- Roles and permissions: `docs/PERMISSIONS.md` is the matrix. `super_admin` is above `irep_admin` (passes every staff check; `SUPER` guards staff accounts, MoU terms, feature switches, deletion approvals, support sessions; every super-admin request is audited as `super_admin.request`). No self-registration; staff roles must use Keycloak two-factor (`ops/configure_keycloak.py`). Student import creates/links parents only with `parent_consent=yes` + `parent_consent_ref`. `placement_officer` uses the college UI (sign-in card "College"). Deactivation takes effect on the next request and WebSocket (`core/active_users.py`, cached in Valkey via `USER_STATE_CACHE_URL`). IREP staff read student or parent records only inside an active support session (`services/support_access.py`).
- `packages/api-client`: generated types; after any route or model change run `cd packages/api-client && npm run generate` (CI fails if stale). Web imports them type-only: `import type { RequestBody } from "@irep/api-client"`.
- Readiness v1 (L34): `services/readiness.run_nightly` (Celery beat 01:30 IST, or `POST /admin/jobs/readiness`) recomputes attendance from `session_attendance` (Excused left out), snapshots once a day with a monthly delta, then runs the at-risk rules. Parent calls (L31) in quiet hours wait in the outbox (`at_risk.parent_call`).
- Pilot deployment (`infra/prod`, `docs/deploy/`): Caddy + Compose on one VM, nightly `backup.sh` (pg_dump of both DBs + uploads, 7 days, `BACKUP_REMOTE`). `ENVIRONMENT=production` runs `core/production.problems()` at start-up; `ALLOW_DEMO_ADAPTERS` (judge0, labs, study_buddy, live_classes) keeps named features on demo adapters. `NOTIFY_ADAPTER=live` sends via `services/gateways.py` (SMTP; SMS only when `SMS_PROVIDER=fast2sms` (default choice) or `msg91`, else SMS falls back to email).
- Public demo server: `infra/demo` (README there). `ENVIRONMENT=demo`: local sign-in with the demo accounts, demo adapters, no email or SMS, parent codes on screen, and no anonymous demo profile (`demo` is not in `DEMO_AUTH_ENVIRONMENTS`). Caddy gate: basic auth for pages plus a secret cookie for API calls. Never real data.
- Parent OTP stays in the API in Keycloak mode (Keycloak 26 has no email/SMS OTP): `PARENT_OTP_CHANNEL=email` (default) or `sms`. Files: always `services/storage.get_storage()` (keys, not paths); `S3Storage` is a stub.
- Specs: `docs/screens/NN-*.md` before building a screen.
- Labs frontend v1.5 (re-planned 2026-12-12; replaces v1.6's frontend choices: MSW mocks, JupyterHub terminal path for the pilot, 240 min/week practice limit, lab assessment scores feed L34). Contract `apps/web/contracts/labs.openapi.yaml` + `labs.ws.md`, mounted at `/api/v1/labs` (three v1.5 paths clash with existing routes). Code in `apps/web/src/features/labs` (README there): zod-parsed client, MSW mocks with `NEXT_PUBLIC_USE_MOCKS=true` (presets via dev panel or `?mock=`); the `@irep/labs-mock-layer` alias in `next.config.ts` keeps mock code out of other builds. Step 1 (M0) done; lab text still goes in `components/labs/copy.ts`. UI steps 3–14 and the visual pass are done on mocks; the API serves the contract's S1/S5 reads, the practice session lifecycle, terminals (fake agent socket at `/api/v1/labs/fake-agent/terminal`) home-folder files (60 s signed download links) and lab assessments (start, self-check, submit, auto-submit via `irep.labs.auto_submit`), the fake machine's users, services and Kubernetes cluster (M5: cluster, YAML, logs), the trainer's results, overrides, retries and resolutions (L41) and lab scores in readiness (L34), the session events socket and the Lab board on the real API (`services/labs_board.py`: live view and read-only spectate, builder with test runs and publish, extra-time/multi-node requests in `lab_requests`, usage; L40–L43 active) (`routers/labs_v15.py`, `services/labs_portal.py`; agent calls via outbox `labs.*`); the rest is planned slice by slice in `docs/labs/LABS_UI_IMPLEMENTATION_PLAN.md` §6.
- Real-world labs (`docs/labs/REAL_WORLD_LABS_SPEC.md` v1.7; its section 0.1 maps names to this repo and wins over the rest; build order P0-P5 in 0.3): P0 API slice done: project tracks (`lab_tracks*`, migration `0048_lab_tracks`, YAML in `seed/tracks/`), `GET/POST /api/v1/labs/tracks...` (`services/lab_tracks.py`), forge adapter `FORGE_ADAPTER=fake|forgejo` (production refuses fake unless `labs` is in `ALLOW_DEMO_ADAPTERS`), enrolment via outbox `forge.fork_template`. Links L45-L49 planned. Owner decisions: the OCI A1 is the pilot server for real students (D11, production config + Keycloak tuned to 0.75 GB, D9); Docker & K8s = one shared k3s per host with a namespace per student (D10); AI Notebook on CPU (D6). OCI code in `infra/oci-free` (OpenTofu, not applied; compose override with memory limits; spike scripts); preliminary `docs/labs/arm64-check.md`: all arm64 except Alpine ClamAV, so OCI uses `clamav/clamav-debian`.
- AI Notebook and Cloud Lab (`docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md`): steps N1–N5, C1 and C2 done on mocks (contract kinds `ai_notebook`, `cloud`, kernel/dataset/cloud/notebook-view paths, S1 cards, S2 steps; `.ipynb` model, Jupyter `KernelClient`, Pyodide mock kernel in a Blob-URL worker; notebook editor in `components/notebook`, D6 sanitiser `notebook/sanitize.ts`; Datasets/Variables panels, out-of-memory card, RAM bar, "Open in JupyterLab" link endpoint, `notebook-*` presets; "Build a spam filter" assessment with fresh-kernel `nb_*` checks in `mocks/machine/notebook-checks.ts`, `TaskResult.metric`); steps C1–C2 done on mocks (AWS emulator `mocks/machine/cloud.ts`, `aws` and `terraform` subsets, `aws_*` checks; Console, Credentials and Cost tabs in `components/workspace/CloudTabs.tsx`, Reset cloud, HCL); the API does not serve them yet (slice A1).
- Student workspaces (production files written, not installed on a server; needs review): served at `/api/v1/virtual-labs` with `WORKSPACES_ENABLED` (`routers/virtual_labs.py`), at `/api/v1/dev/labs` in development. Guide: `docs/deploy/LABS.md`. DSA problems, projects and submissions: `routers/dev_lab_coding.py`, `services/lab_coding.py`, migration `0063_lab_coding`. Remediation evidence and tests: `docs/virtual-lab-remediation`. Parts: `infra/workspaces` (manager, gateway, egress proxy, images `:2`), API `routers/dev_workspaces.py`, web `features/labs/projects`. Linux, Networking, DevOps and Cloud labs are QEMU/KVM machines per student (`infra/workspaces/vm`, build with `--profile vm`); approved hosts per environment in `catalogue.py`. Environments per program or batch: `services/lab_environments.py`. Real cloud access (AWS only, off without `LAB_CLOUD_*`): `services/lab_cloud.py`. Starters: `seed/lab_starters`. Each lab type has its own screen (`projects/domain/`, chosen by `kind.ts`, common header in `RemoteWorkspace.tsx`), connected through the bridge (`infra/workspaces/bridge`, mounted read-only, one-use WebSocket ticket). Start with `scripts/start-irep.ps1`; test with `infra/workspaces/checks.py`, `domain_checks.py` and `bridge_tests.py`, and `e2e/virtual-lab-domains.spec.ts`. Reports: `docs/VIRTUAL_LAB_DOMAIN_SPECIFIC_IMPLEMENTATION.md`, `docs/VIRTUAL_LAB_FUNCTIONALITY_REPORT.md`.
- Labs v1.6 (Linux, Docker & K8s, backend side): `docs/labs/LABS_FRONTEND_PLAN.md`, screen spec `docs/screens/29-50-virtual-labs-and-lab-board.md`. M0 done: tables (`0040_lab_assessments`), `services/lab_agent.py` + fake agent (`LAB_ADAPTER=fake`; production refuses it), dev presets `/dev/labs/preset` (dev/test only), seed, theme tokens `action` and `term-*`. Links L40–L43 `planned`.
- UI: `docs/UI_STANDARDS.md` (tokens in `globals.css` `@theme`, kit in `components/ui`, Inter + Noto Sans Tamil).
- Trainer portal design (2026-12-21): the Fernly template (`components/ui/fernly-project-dashboard.tsx`, preview `/dev/fernly` in dev only). `AppShell` hands trainer pages (not lab workspaces) to `components/trainer/TrainerShell.tsx`; `trainer-theme.css` re-points the `@theme` tokens under `.irep-trainer` (green accent, 20px cards, Plus Jakarta Sans), so other roles keep the standard look. Dashboard blocks are in `components/trainer/fernly.tsx`; new trainer text goes in `components/trainer/copy.ts` (English only; Tamil is only for the parent portal). Page kit (`Page`, `SectionHead`, `Kpi`, `Pill`, `Empty`, `BTN*`, `FIELD`) is at the end of `fernly.tsx`; trainer pages import `components/trainer/workspaceStyles.ts` (not `components/workspaceStyles`, which is blue); `NotificationTray.tsx` is the trainer bell; `/trainer/schedule` is a month calendar. Time zone: chosen on `/trainer/settings`, saved in the browser (`components/trainer/timezone.ts`); the API still stores college-local naive times, so convert with `toCollegeNaive`/`fromCollege` before sending or showing. Appearance (light/dark, four accents) lives on `/trainer/settings` only, saved in the browser only (`components/trainer/appearance*.ts`, boot script in the root layout); in trainer code use `bg-surface` and status tokens, not `bg-white` or palette colours. CI runs `python scripts/ui_codemod.py --check src` in `apps/web`: no hex classes, nothing below 12px, no bold/black.
- S15: 37 trainer mock interviews (`/trainer/interviews`, L16), 38 mock drives (`/college/drives`; a `drive` event on 42 creates its `MockDrive`, L29; publishing turns interview rounds into slots on 37, L17), 39 placement readiness (`/college/readiness`, L34/L35). S16: billing on 47 (`/admin/billing` SUPER, `/college/billing`; `services/billing.py`, paise, GST `BILLING_GST_PCT`) and DPDP (`Student.date_of_birth`, unknown = minor; optional purposes for a minor need a parent grant with an OTP sign-in in the last 15 min (`auth_time` claim) or a paper form; `/parent/consent`, `/student/privacy`, `/me/data-requests`; demo minor Vinoth S, parent mobile 9876543216).
- Study Buddy (25): `STUDY_BUDDY_ADAPTER=fake` (dev) or `anthropic` (Claude; production requires it; install `anthropic` on that server, it is not in requirements.txt yet). Redacts emails and phones; trainers see counts only (L21).
- Labs track (docs/labs/README.md): browser labs (PGlite, Pyodide) with signed beacons; server labs via `LAB_ADAPTER=jupyterhub` (outbox `lab.start`/`lab.stop`, production refuses others); trainer lab board `/trainer/labs`. `infra/labs` (JupyterHub + DockerSpawner, profiles incl. Sysbox-only docker-k8s) and `infra/cyber-range` (own node; portal uses `CYBER_RANGE_HUB_URL` only) are written but not deployed: need review and dedicated nodes. Metering: cAdvisor via `LAB_METER_URL` (`services/lab_metering.py`); exercise checkers keep answers server-side; class spectate links (`/trainer/sessions/{id}/spectate`). Quotas (L36) come from the active MoU via `services/quotas.py`; `tests/test_lab_isolation.py` guards the infra hardening.
- Live classes on LiveKit (open source, `docs/deploy/LIVEKIT.md`): `LIVE_CLASS_ADAPTER=livekit` draws audio/video in `/live/[id]` (`services/livekit.py`, `components/live/LiveKitStage.tsx`); tokens minted by the API, attendance from signed webhooks (`/webhooks/livekit`, 60 s clock leeway) plus a presence sync from `ListParticipants` every 20 s for lost webhooks (`LIVEKIT_PRESENCE_SYNC`, beat `irep.live.presence_sync`), end/mute/remove/share grants via outbox. Dev server: `docker compose -f infra/livekit/docker-compose.yml up -d`; real-media e2e is opt-in (`LIVEKIT_E2E=1`). Pinned: server v1.14.1, egress v1.15.0, `livekit-client` 2.26.x. Build order and open defects (B1-B12): `docs/plans/LIVEKIT_BUILD_PLAN_v1.2.md` (PR 0-2: per-connection presence, shared-program members, `finalize_due` sweep every 60 s, `TZ=Asia/Kolkata`; removal holds until "Let back in", 10-minute join tokens, one `livekit.mute_all` event, `outbox.kick()` for trainer actions, REC off unless recording; one raise-hand from `/hand`, spotlight on the main view, phone bottom sheet, 360p student video). PR 4 and 5A done too: demo on LiveKit Cloud (`docs/deploy/LIVEKIT_DEMO.md`, `ops/livekit_check.py`, webhook past the demo gate, `LAB_MAX_RUNNING`/`LAB_MAX_RUNNING_DOCKER` host lab caps). PR 3: `REALTIME_ADAPTER=valkey` (`services/realtime.ValkeyHub`, required in production; workers publish via `publish_sync`), classroom sync in `components/live/liveSync.ts`, `loadtest/live_class.py`. PR 5B written, not deployed: media server for real classes in `infra/livekit/prod/` (Caddy layer-4 on 443 for `live.`/`turn.`, Valkey on 127.0.0.1, egress behind the `recording` profile; `render-config.sh` + `check.sh`; `ops/livekit_check.py --turn-domain`, run by `golive_check.py` for livekit). PR 6: recording backend (`services/recording.py`, Egress via outbox `livekit.egress_start`/`egress_stop`, `egress_*` webhooks, `S3Storage` for recordings only via `get_recording_storage()`, 15-minute signed links, sweeps, migration `0052_live_recording`; off unless `LIVE_RECORDING_ENABLED`, needs `RECORDING_TEMPLATE_URL` for the D4 layout). PR 7: recorder template `/egress/live` (`@livekit/egress-sdk`, trainer tracks only via `components/live/recordingLayout.ts`; set `RECORDING_TEMPLATE_URL` to it), Record/confirm/timer/Stop and student REC banner and lobby notice from `GET /live/{id}` `recording`, screen 08 `recording_state` (processing, failed). A person must watch a test MP4 before release.
- Live classes: `LIVE_CLASS_ADAPTER=teams` (`services/teams.py`, Graph mocked in tests) creates calendar events, opens "Join in Teams" and imports attendance (email, then "IREP-<register no> Name", else trainer confirms). Not yet exercised against a real tenant: the M365 admin steps are in `docs/deploy/TEAMS_SETUP.md`; `ops/teams_check.py` proves them. Teams recordings are not imported (links stay in Teams).
