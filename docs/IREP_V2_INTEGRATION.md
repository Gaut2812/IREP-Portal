# IREP V2 integration verification

This handoff describes the current implementation on `feature/irep-v2-full-integration`. The [implementation checklist](../IMPLEMENTATION_STATUS.md) and [screen traceability](IREP_V2_SCREEN_TRACEABILITY.md) track all 63 IDs. The integration remains in local preview.

## Local setup

1. Use the existing Python virtual environment or create one inside `apps/api` and install `requirements.txt`. From the repository root, install frontend dependencies with `pnpm install --frozen-lockfile` when needed.
2. In a PowerShell session in `apps/api`, select a fresh SQLite database in a new working directory. The API preview recognises the filename `irep_v2_phase1.db`.

   ```powershell
   $fixtureDir = Join-Path ([System.IO.Path]::GetTempPath()) ('irep-v2-' + [guid]::NewGuid().ToString('N'))
   New-Item -ItemType Directory -Path $fixtureDir | Out-Null
   $env:DATABASE_URL = 'sqlite:///' + ((Join-Path $fixtureDir 'irep_v2_phase1.db') -replace '\\','/')
   $env:ENVIRONMENT = 'development'
   $env:AUTH_PROVIDER = 'local'
   $env:IREP_V2_PREVIEW = '1'
   $env:NOTIFY_ADAPTER = 'fake'
   $env:LIVE_CLASS_ADAPTER = 'fake'
   python -m alembic upgrade head
   python -m seed.seed_v2_preview
   python -m uvicorn main:app --host 127.0.0.1 --port 8001
   ```

3. In another PowerShell session in `apps/web`, start a development server.

   ```powershell
   $env:IREP_V2_PREVIEW = '1'
   $env:NEXT_PUBLIC_IREP_V2_API_URL = 'http://127.0.0.1:8001/api/v1'
   pnpm dev
   ```

4. Open `http://localhost:3000/v2-preview`. The seed creates the fictional admin, trainer and two student accounts listed in the login UI. The repository's `seed.seed_v2_college_viewers` and `seed.seed_v2_parents` modules add fictional viewer accounts. Employer registration is available through Screen 51. Enable candidate visibility through admin affiliation verification and student opt-in. Verify a fictional employer through Screen 71.
5. The targeted browser tests use a disposable preview with the four starter accounts, two seeded V2 college viewers, and a verified `smoke-employer@example.invalid`. Give these fixture accounts the same test password. Set `IREP_V2_E2E_PORTAL` to the preview page URL, `IREP_V2_E2E_API` to the API base including `/api/v1`, and `IREP_V2_E2E_PASSWORD` in the test shell. Run `pnpm exec playwright test -c playwright.v2.config.ts` from `apps/web`. Optionally set `IREP_V2_E2E_CHROMIUM` to an installed Chromium executable. The tests create allocations and notifications and exercise the fixture student's sharing and revocation.

## API and data changes

FastAPI exposes the preview OpenAPI schema at `http://127.0.0.1:8001/openapi.json`. The following routes use `/api/v1/v2` and require a valid bearer token.

| Endpoint | Contract |
| --- | --- |
| GET /employer/candidates/{candidate_id} | Returns the opaque candidate reference, shared skills, program and college name. The employer must be verified. A missing or no-longer-shared profile returns 404. |
| GET /employer/shortlist | Returns the current eligible projection and employer-private notes. Supports `offset` and `limit` up to 50. |
| PUT /employer/shortlist/{candidate_id} | Adds a candidate or saves notes up to 500 characters. Omitted notes preserve prior notes. An explicit empty string clears them. |
| DELETE /employer/shortlist/{candidate_id} | Idempotently removes the current employer's reference. |
| GET /notifications | Lists the recipient's in-app messages and unread count. Accepts `before`, `unread_only`, `limit` and `lang`. Tamil content is limited to Parent viewers. |
| GET /notifications/preferences | Reads the recipient's preferences. |
| PUT /notifications/preferences | Uses the shared preferences payload for channels, quiet hours and language. |
| POST /notifications/{notification_id}/read | Marks a recipient-owned notification as read. Other recipients receive 404. |
| POST /admin/batches/{batch_id}/enrollments | Adds optional `waitlist_if_full`. A full batch returns `waitlisted` when requested and eligible. Moving an active enrollment still requires explicit `transfer`. |
| GET /admin/batches/{batch_id} | Adds up to 100 queued students and 100 recent transfers scoped to the selected batch. |
| GET /student/onboarding | Adds the student's current waitlist entry when eligible. |

Alembic revision `0051_v2_employer_shortlist` follows `0050_v2_parent_links`. It adds a table keyed by employer account and opaque candidate reference. Existing profiles, requests, enrollment records and consent history are preserved by this migration. The downgrade drops the new shortlist table, including its rows. Export or back it up before any downgrade that must retain shortlists.

Revision `0052_v2_enrollment_waitlist` adds waitlist and transfer history tables. Each student can have one queued batch at a time. A subsequent successful allocation clears the queue. An administrator places a queued student explicitly when a seat becomes available. The migration leaves existing current enrollments in place. Transfer history starts with moves recorded after the migration.

SQLite development startup can create these tables before Alembic records their revisions. Upgrading with Alembic validates the existing tables and indexes before recording the revisions. The running API continues to serve the preview on its existing port after this reconciliation.

## Security evidence

- The V2 actor rechecks the active database account and rejects a bearer token whose role no longer matches the account. The browser shell checks the selected screen against the current role. Server-side route scope remains authoritative.
- Shortlist reads join current consent and verified affiliation. The focused tests exercise two employer accounts, ownership, idempotent add/remove, revoked consent, renewed consent and employer suspension. Candidate detail exposes the same approved fields as discovery.
- The notification HTTP smoke exercised request-triggered delivery to one college, tenant isolation against a second college, recipient-only read, preferences, and the restriction on V2 viewers accessing the legacy notification endpoint.
- Provider isolation, comprehensive session revocation, PostgreSQL locking, load targets and the full security verification matrix remain open. Sign-out currently clears in-memory browser state.

## Automated verification

Verified locally with Python 3.11.0, Node.js 26.13.0, Next.js 16.4.6 and Playwright 1.65.0.

| Check | Result |
| --- | --- |
| `python -m alembic upgrade head` | Fresh SQLite migration passed. The populated preview upgrade from 0051 to 0052 preserved checked user, affiliation, recruitment request and shortlist counts, with no SQLite foreign-key violations. |
| `python -m pytest tests -q --tb=no` | 769 passed, 7 skipped, 9 warnings on a fresh seeded SQLite database. Local authentication and test adapters were used. |
| `python -m pytest tests/test_v2_foundation.py tests/test_migrations_populated.py -q` | 25 passed, including adoption of matching development tables, rejection of mismatched tables and row preservation. |
| `playwright test -c playwright.v2.config.ts` | 3 passed in installed Chromium against the local Next.js app, FastAPI and migrated SQLite. Covers waitlisting and transfer, notification routing and access, and shortlist consent. |
| TypeScript and V2 ESLint | Passed for V2 and its browser tests. |
| `next build` | Passed. V2 remains available through its development preview gate. |
| Repository-wide frontend ESLint | 182 errors and 37 warnings across the frontend source. The V2 scope passed lint. |

The 63-screen browser matrix, full legacy browser suite, screenshot comparisons, actual provider checks, PostgreSQL concurrency, security and performance gates remain open.

Preview screenshots use the isolated test database at 1280 × 900. [Student allocation](verification/v2-student-allocation.png), [Notifications](verification/v2-notifications.png), [Employer shortlist](verification/v2-shortlist.png).

## Release dependencies

Supply `docs/ui-reference/` for screenshots and responsive visual comparisons. A production identity and disclosure policy, approved readiness and parent release rules, real provider configuration, and an isolated PostgreSQL fixture are required for the corresponding acceptance gates. Rehearse backup, restore, migration reconciliation and rollback on staging data before cutover. Earlier databases on the superseded legacy Alembic chain require a reviewed data migration.
