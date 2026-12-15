# Native integration status (master-based)
Base: 961f738dbf33c5452e70d3fbb2f708ba0510bf87. Existing UI components, original database and normal routes are authoritative. No V2 preview imports or environment flags.
## Included in this change
- Student application submission, duplicate handling, staff verification, matching same-college batch allocation, native Student/User records and existing invitation flow.
- Staff application screen, original login registration link, one additive migration.
- Non-destructive check/repair for the four canonical seeded trainer profiles. Existing passwords and assignments are retained.
- Isolated regression test; run on a disposable test database. No tests executed by this commit author.
## Local startup
Use the original apps/api/venv and .env. Confirm local database first; do not use a production URL. Back up the database. Do not delete, stamp, or reset it.
The original `python -m seed.repair_demo_profiles` command is read-only by default. Add `--repair` only after reviewing its output; it creates missing known demo trainer profiles and never resets passwords. If the original database is empty, use the original seed/run_seed.py only on the empty local demo database. The full legacy seed refresh deliberately resets some demo activity, OTP history and billing state and must not run on a populated database you need to preserve.
Use `python -m alembic upgrade head`, `python -m uvicorn main:app --reload --port 8000`, and `pnpm dev --port 3000`. If the database uses the older, incompatible migration chain or lacks a trustworthy Alembic revision, stop; a reviewed copy-based migration is required.
## Outstanding integration gates (not completed)
- Native cross-college program cohorts and membership-scoped authorization across every learning route, then IREP-only trainer and batch management and removal of college training mutations. Existing tenant boundaries are intentionally preserved.
- Production employer identity verification, SSO, privacy policy, evidence quality and full end-to-end recruitment tests; native local implementation included.
- Student correction/status and privacy retention, verified real email delivery, and approved policy for readiness when evidence is missing. Existing dashboard schema uses integer readiness fields; new application records start with zero/no evaluation.
- Native trainer-owned course publishing now has a batch-scoped text lesson implementation; assessment publishing, projects, messaging and other workflows must be checked against the target 63-screen inventory. Existing functionality is retained, not automatically verified.
- Extend original seed fixture coverage with employer and recruitment records after implementing those features. No fabricated readiness or grades.
- Real provider integration, migration rehearsal, frontend typecheck/build, API contract regeneration, full original tests and browser tests for all roles/screens. Do not report completion until passed.
- Local uncommitted Codex changes are unavailable to the GitHub connector; this branch is built directly from master and must not overwrite them.

## Native recruitment increment
- Original login and AppShell now include employer, native company applications, manual staff verification and invitations, student opt-in, optional evidence-gated readiness sharing, shortlist, college routing and response tracking. Existing college/trainer authority is not yet migrated. Employer access to legacy API and WebSockets is denied. Employer SSO configuration, real company verification and production consent policy remain release gates. Under-18 self-registration and recruitment sharing are blocked pending authorized guardian onboarding. Demo employer `recruiter@demo.edu` / `password123` is available after fresh local seed or the explicit `python -m seed.seed_recruitment` command. Optional `--example-consent` only adds fictional sample sharing for the known original demo student if no existing profile exists. These code paths and the new migration have not been executed in the author's environment.

## Trainer-owned course increment
- Existing Course, Lesson, LessonProgress and SkillScore tables are reused. Trainer drafts are linked to an assigned active native batch and owning trainer. Students use the unchanged original My Courses and course reader, and published trainer lessons are immutable. A missing skill row can now be created when completing a lesson. Original library courses remain visible, with their original design and media. Trainer video upload, cross-college course sharing and complete UI/browser validation are still pending.

## Employer usability increment
- Segment-aware sidebar selection (request and requests are distinct). Candidate detail highlights Talent discovery.
- Employer dashboard counts from the eligible database scope; API search and pagination, duplicate guard, status tracking, representative editing without changing verified company identity/email.
- Optional synthetic recruitment seed for exact original demo identities; run only on fictional data. Existing consent is never overwritten. No schema changes. Added API regression assertions; execution remains required.

## College monitoring scope
College sidebar now retains Overview, Placement Readiness and Recruitment Requests only. Removed training management, certificates, events, mock drives, timetable, moderation, direct messaging, parent surveys, MoU reports, billing and settings from the college workspace. Old page files and data are retained, but direct college routes redirect to Overview. The authenticated college/placement-officer API scope is restricted to readiness reads and recruitment decisions plus existing own-account notifications and support; legacy college WebSocket access is denied. Overview retains enrolled students, readiness bands and branch aggregates, and no longer offers report generation or unrelated operational cards. No migration or reseed is required. Original readiness calculation and same-college batch model are unchanged. Legacy tests expecting college management access must be updated for the revised policy; new regression tests added, not executed here. IREP-only cross-college batch administration and full suite validation remain open.

## Employer notifications
Restored the original notification bell and shared notification centre for employer accounts, with unread counts refreshed every 30 seconds while visible and on window focus. Recruitment creation, college decisions, student responses, withdrawal and verification create in-app notifications in the existing transaction. Notification API access is limited to personal endpoints; no additional data tables or external delivery providers required. The explicit local demo seed adds a single idempotent welcome notification. Tests added; runtime execution remains pending.

## Cross-role continuation: schedule and messaging
Trainer schedule changes now apply directly to original SessionItem records and notify assigned active students; clashes and past/started session edits are rejected. Existing pending college approvals are not automatically applied. Trainer Messages now creates assigned-batch groups, receives group WebSocket updates with polling fallback, and displays unread group counts. Old college chat category is removed from the trainer list. Batch-specific group access rechecks current membership. No schema changes. Same-college training scope remains until broader authorization migration. Actual browser, provider and full test execution pending.

## IREP training administration continuation
Added staff-only Training management for creating departments, native batches and trainer profiles with existing invitations, and assigning active trainers with a single-primary guard. Student applications can use newly created matching batches. Existing trainer-college direct messaging is blocked. This deliberately retains same-college membership: cross-college training requires separate authorization and migration across all learning services. No new tables, no database reset. Regression test added for native administration, scheduling and group messaging, not executed here. Full feature audit, historical pending requests, assignment transfers/removal, remaining role-specific consolidation, provider testing and all-screen acceptance remain pending.
