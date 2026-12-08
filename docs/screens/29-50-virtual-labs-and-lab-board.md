# Screens 29 and 50 · Virtual labs (Linux, Docker & K8s) and the Lab board

**Plan:** `docs/labs/LABS_FRONTEND_PLAN.md` (v1.6). That plan is the full specification; this page is the screen summary the build follows.
**Status:** M0 (foundation) done. M1–M10 to build.
**Routes:** `/student/labs` (29, extended), `/student/labs/sessions/[id]`, `/student/labs/assessments/[id]` and `/result` (new), `/trainer/labs` (50, extended) with `?tab=live|assessments|requests|usage|exercises`, `/trainer/labs/assessments/new`, `/[id]/edit`, `/[id]/results` (new). `/lab/[sessionId]` stays for SQL, Python, other server labs and external sandboxes.

## Decisions

- **English only** on these lab screens (client decision). Text lives in `apps/web/src/components/labs/copy.ts`, outside `locales/`; lab content is wrapped in `lang="en"`. Lab API errors carry `{code, message}` without `message_ta`. Exception recorded in CLAUDE.md rule 9.
- **Fake lab-agent** (`LAB_ADAPTER=fake`, `services/lab_agent_fake`) answers for the lab machine in development and tests. Routes and tables are real. Production refuses the fake (`services/lab_agent.get_lab_agent`).
- **Lab-agent** is the runtime for these two labs (§11 of the plan; not built yet, needs review). JupyterHub stays for Full-Stack and AI Notebook.
- **Quota:** the monthly MoU quota (L36) applies to practice only. Assessment minutes go to the ledger as `lab_minutes_assessment`, are never counted against the quota and are not billed.

## Links

| Link | Direction | What moves | Status |
| --- | --- | --- | --- |
| L40 | 50 → 29 | Published lab assessment reaches the batch | planned (active in M6) |
| L41 | 29 ↔ 50 | Submission and results up; feedback, score change, retry, resolution down | planned (active in M6) |
| L42 | 29 ↔ 50 | Live status up; message, extend, stop, read-only view down | planned (active in M7) |
| L43 | 29 → 47, 50 | Practice and assessment minutes, failed launches | planned (active in M9) |
| L08 | 29 ↔ 43 | Cyber Range access, plus extra lab time and multi-node requests | active (extension in M9) |
| L36 | 47 → 29 | Monthly lab-hour quota (practice only) | active |

## Rules (plan §6.11)

1. No idle stop and no idle auto-submit in an assessment; only the deadline or Submit ends it.
2. `deadline_at = min(started_at + time_limit, closes_at)`, set by the server; the intro shows the real minutes.
3. Short outage (≤ 3 min) adds the lost minutes; a lost lab makes the attempt `interrupted` (no grade) until the trainer gives a retry or grades from the last self-check.
4. Assessments are never blocked by, or counted against, the practice quota.
5. Trainer +15 min moves `deadline_at` (assessment) or `expires_at` (practice); audited and notified.
6. A trainer view is always visible to the student. Without asking: during an assessment or the batch's class time (`SessionItem`). Otherwise the trainer asks and the student allows or declines (60 s). Views are listed on `/student/privacy`. Legal review before go-live.

## Data (migration `0040_lab_assessments`)

`lab_sessions` + `mode`, `attempt_id`, `idempotency_key`, `extended_min`. New: `lab_assessments`, `lab_assessment_batches`, `lab_assessment_tasks`, `lab_assessment_attempts`, `lab_self_checks`, `lab_submissions`, `lab_task_results`, `lab_views`. Check params, scripts and setup scripts are never in student responses.

## Seed (`seed/seed_lab_assessments.py`)

For Priya's batch (trainer Arun Kumar): "Deploy and expose a web app" (Docker & K8s, open now, 4 tasks, 50 points, 60 min, 3 checks), "Users, groups and permissions" (Linux, opens tomorrow), "Shell scripting basics" (Linux, closed, Priya graded 42 / 50 with feedback). Every run restores this state.

## Development presets

`POST /api/v1/dev/labs/preset {preset, student_id?}` and `GET /api/v1/dev/labs/presets`, mounted only when `ENVIRONMENT` is development, local or test, and never in the API schema. A student sets their own; a trainer or admin sets one for a student of their college. The list is in plan §5.4.

## Tests

- `apps/api/tests/test_lab_agent_fake.py` (M0): home persistence, clean assessment home, paths that leave home are refused, idempotent start, reset keeps home, `host_lost`, production never gets the fake, presets (own, other student 404, other college 404, unknown 422), dev routes absent from the schema, seed.
- Later milestones: every route with happy path, 403 and 404; Playwright `apps/web/e2e/labs-*.spec.ts` with axe and link tags.
