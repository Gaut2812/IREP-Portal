# IREP Trainer Portal functional audit

> **Note (2026-12-27):** OpenVidu was removed from the portal on 2026-12-26. Live classes and interview rooms run on LiveKit (`docs/deploy/LIVEKIT.md`). OpenVidu results below are kept as the record of that day's testing.

19 December 2026 · Local audit · **Production sign-off withheld**

[Business logic report](IREP_TRAINER_BUSINESS_LOGIC_REPORT.md) · [Integration test report](IREP_TRAINER_INTEGRATION_TEST_REPORT.md) · [Bug fix report](IREP_TRAINER_BUG_FIX_REPORT.md)

## What the dashboard should show

The comparison uses a clean local seed on 19 December 2026 before tests added sessions, reviewed PRs or sent alerts. Arun Kumar signed in with the repository's demo account `arun.k@demo.edu`. The credentials come from the seed data. They have no production significance.

| Measure | Screenshot | Reconciled seed | Basis |
| --- | ---: | ---: | --- |
| Active learning groups | 6 | 6 | Active groups with an explicit assignment |
| Assigned students | 250 | 250 | Unique active student IDs, with roster sizes 48, 50, 50, 50, 50 and 2 |
| Colleges | 2 | 2 | Distinct affiliations of enrolled students |
| At-risk students | 66 | 68 | 72 unresolved flags, including 28 high-severity flags, grouped by student |
| Parents notified | 35 | 0 verified | 36 flags covering 35 students carried a historical marker. No attributable delivered alert was found for these cases. |

The screenshot might reflect an earlier snapshot. Zero verified deliveries says nothing about off-platform calls. The original marker could not establish which parent received a message. Existing open cases were preserved, including a legacy attendance flag for an unevaluated student. Their count measures the open caseload. A new rule evaluation can yield different results.

Readiness by group was 71, 79, 82, 76, 68 and unevaluated. The current day had four sessions with no eligible attendance marks at baseline. The queue had two pending PRs of four reviews, with zero pending lab, leave and certificate proof requests. The initial assessment list returned 20 problems and one test. The project listing started with one team and 248 selectable learners. The fix includes both additional program learners.

## How access and UI were checked

- The trainer tour submits an incorrect password and checks 401, signs in, verifies Arun's name, refreshes, opens each of the fourteen routes and waits for its application request. It checks English, console and HTTP errors, horizontal overflow and nested scrolling at 390 and 1,280 pixels. It checks denial at the admin page, logout and protected navigation. This is a Chromium viewport test. Physical devices and every control state remain untested.
- API tests reject an expired token, admin directory access by a trainer, a student reading trainer batches and an unrelated roster. Fixtures include six groups, one group, an empty group, no active assignment, a real zero, a missing evaluation, an open case and an unrelated student. Some privacy-sensitive profile data stays confined to local groups. The program roster is available across colleges.
- For substantive browser evidence, the trainer created syllabus content and scheduled a topic. Harbour saw the topic in My Courses while an unrelated learner could not. A separate project became visible in Harbour's Sprint Board without trainer planning controls. Other tests checked check-in, correction, leave approval, report release, assessment scores, interview feedback, lab stop and PR approval. Controlled API tests establish the persisted results and denial paths.
- Existing Student Portal functional and business reports informed integration checks. The former mismatch between a missing student score and a trainer zero is covered by the shared score regression.

The local authentication fallback and fake adapters are development facilities. Production access, network reliability, hardware and provider credentials require independent staging verification.

## Verification and production decision

**Hold production sign-off.** On 19 December 2026 the isolated FastAPI suite finished with **919 passed, 7 skipped, 0 failed** and seven warnings. Five live Keycloak cases, one ClamAV integration and a deployment-database billing concurrency case skipped. The focused follow-up passed 62 checks including the ten trainer regressions. Vitest passed 388 tests across 35 files. Standalone TypeScript checking exited 0 and the rebuilt Next.js production bundle generated all 81 static pages.

The expanded one-worker Chrome run passed **92 of 92** including the trainer and student tours. No unexpected console, HTTP or layout failures were recorded in the authenticated trainer tour. The post-action dashboard returned six groups, 250 students, two colleges, five sessions, 100% of eligible marks, one pending PR, 68 students with 72 open flags and one verified parent recipient. Earlier checks with quiet hours enabled passed 78 with one conditional skip. A separate student run passed 105 of 106 and exposed an intermittent blank syllabus. After the Courses fix, the rebuilt app passed all five focused checks covering the three administration flows, trainer tour and strengthened syllabus test. Full browser selections were not repeated after this last change. See `student-audit-adminfinal.log`. These runs overlap and should not be added together. Local evidence is in `apps/api/var/trainer-audit-release.xml`, `trainer-release-web.json`, `student-audit-trainerrelease.log`, `trainer-audit-unit.log` and `trainer-release-build.log`.

OpenVidu's configured local room service on port 9080 disconnected during the connectivity check. Browser link and failure tests used controlled responses. Live audio, video and recording, real Judge0 isolation, remote compute and GPU metering, live GitHub delivery, actual SMS/email, deployment identity and provider storage are **BLOCKED** or unverified. The local tests used adapters and local storage. No paid services were invoked. The lab service uses configurable student minutes with a 1,200-minute monthly fallback. No independently verified two-hour GPU allowance or reset period was found. Confirm those policies and the activity-to-readiness mapping before enabling or promising those outcomes.

## Module evidence and release status

PASS requires the stated local behavior to be verified. PARTIAL means a flow has evidence and still has gaps. FAIL marks a confirmed unresolved defect. BLOCKED marks an unavailable dependency. NOT TESTED means no execution evidence. A blocked provider does not erase the evidence from a local flow. Severity describes impact before the fix or the risk of relying on an unverified capability.

| Module | Expected behavior and tests | Actual result, cause and change | Remaining scope |
| --- | --- | --- | --- |
| 01 Dashboard · PARTIAL | Count assigned learners once, match queues and show today. Check KPI links, profile, schedule, quick actions and reload. | High. Nearest-day fallback, cached scores and alert booleans distorted totals. Actual day, latest snapshots and delivered recipients now drive cards. PR queue links and status corrected. | Live room media BLOCKED. Bell tests cover shared controls. Exhaustive card and room permutations NOT TESTED. |
| 02 My Learning Groups · PARTIAL | Show only current groups, program, roster, metrics and permitted profiles. Exercise notes and roster requests. | High. Inactive assignments and cached data diverged. Shared active roster and register now drive lists. Other trainer denied. Admin retains roster control. | Legacy groups can lack a program. Cross-college private profiles stay restricted. No consolidated performance history for every activity was verified. |
| 03 Courses · PARTIAL | Edit assigned syllabus, schedule a topic and publish recordings only to members. | High dependency. Harbour saw the topic, an unrelated student did not. Protected recording publication and playback authorization passed. Fixed ambiguous selectors and a blank syllabus after reselecting the current group. | Actual upload, provider processing and video playback BLOCKED. Exhaustive material edit and deletion matrix NOT TESTED. |
| 04 Schedule · PARTIAL | Schedule without college approval, reject conflicts and restrict join time. | High dependency. Browser and API covered scheduling, conflict denial, calendar and provider failure. Dashboard now honors the same join window. | OpenVidu media BLOCKED. Cross-zone rescheduling and external notification receipt NOT TESTED. |
| 05 Attendance · PARTIAL | Use valid sessions and enrollees, preserve corrections and calculate eligible attendance. | High. Inconsistent status filters and no unique key could corrupt registers. Unified calculations, scoped writes, reason checks, audit history and migration 0052. Check-in and override passed in Chrome. | Real presence events BLOCKED. PostgreSQL contention and a standalone attendance export NOT TESTED. |
| 06 Approvals · PARTIAL | Authorize leave, lab access and certificate proof, apply decisions once and show status. | High. Same-college assumptions omitted assigned students. Shared scope and serialized decisions now protect queues. Leave and certificate outcomes verified across roles. | External provisioning and concurrent deployment-level decisions unverified. No independent extension queue identified. |
| 07 Assessments · PARTIAL | Publish scoped problems and tests, hide answers, grade once and show results. | High dependency. Test score 1/2 matched both sides. Fixed a regression expectation which credited a wrong answer. Draft import, publication, attempt reuse and denial passed. | Judge0 execution BLOCKED. Negative marking, re-evaluation, full editing and automatic skill conversion unverified. |
| 08 Mock Interviews · PARTIAL | Restrict invitations, bookings and rooms, return evaluation and feedback. | High dependency. Private access, calendar, scoring and student history tested. No change to the existing interview rubric. | Camera, microphone and provider media BLOCKED. Automatic readiness conversion and all reschedules unverified. |
| 09 Projects · PARTIAL | Select enrollees, restrict tasks to members, review evidence, update progress. | High. College filters excluded two learners. Active assignment plus explicit team membership now authorize access. Cross-college submission, duplicate denial, feedback, completion and revocation tested. | Generic team completion has no approved individual verification mapping. Past-deadline policy unconfirmed. |
| 10 Code Reviews · PARTIAL | Match pending queue, show diff, record real feedback, request changes or approve once. | High. UI inserted sample feedback and scores. Removed default project percentage, enforced range and feedback, locked repeat decisions and reused scope. Verified approval and signed merge contract. | Live GitHub delivery BLOCKED. Automated verdicts alone confer no manual review. |
| 11 At-Risk Students · PARTIAL | Apply configured rules to evidence and deliver consented alerts once. | High. Cached zeroes, initials and booleans were unreliable. Now uses register, snapshots, student IDs and linked delivery. Consent rechecked for deferred delivery. History identifies requests. | Legacy cases require review. Cross-college parent contact is restricted. SMS delivery BLOCKED. |
| 12 Lab Board · PARTIAL | Control entitlement, session, usage, shutdown, submission and grading. | High dependency. Browser SQL and trainer stop worked. Local tests cover access, quota denial, expiry, submission and feedback. Approval scoping aligned. | Real CPU/GPU, cleanup and GPU-specific quota enforcement BLOCKED. Full assignment to running hardware NOT TESTED. |
| 13 Reports · PARTIAL | Use the full authorized roster, selected month and real measurements. Release only approved reports. | High. Tenant filter omitted two students and current aggregates leaked later activity into earlier months. Added period cutoff, missing-value handling and consent checks. Parent release verified. | Historical skills lack full version history. No evidence of a complete weekly, per-activity or bulk export suite. |
| 14 Messages · PARTIAL | Deliver group discussion to members, deduplicate retries and persist replies and unread state. | Medium. Local group, reply and read transitions verified. Trainer group access follows enrollment. Parent contact and alerts now use delivery evidence. | Long network partition recovery, all attachment access paths and external delivery unverified. |

## Implementation and migration record

Paths below are relative to the repository. The same fixes serve several modules.

- Under `apps/api/services/` the roster, score, session and project logic changed in `training_scope.py`, `readiness.py`, `trainer_dashboard.py`, `live_sessions.py` and `sprint_board.py`. Decisions and delivery changed in `leave.py`, `at_risk.py`, `notifications.py` and `parent_overview.py`.
- Under `apps/api/routers/` changes are in `trainer.py`, `trainer_batches.py`, `attendance.py`, `projects.py`, `leave_approvals.py`, `certificates.py` and `monthly_cards.py`. Regenerated `apps/api/openapi.json` and `packages/api-client/src/schema.d.ts`.
- Under `apps/web/src/app/trainer/` the changed pages are `page.tsx`, `batches/page.tsx`, `courses/page.tsx`, `students/[studentId]/page.tsx`, `reviews/page.tsx` and `at-risk/page.tsx`. English and Tamil locale keys in `apps/web/src/locales/` remain in sync. Trainer UI stays English.
- Under `apps/api/tests/` see `test_trainer_audit.py`, `test_student_audit.py`, `test_screen_13_trainer_dashboard.py`, `test_screen_21_16_20_49.py`, `test_screen_22_assessments.py` and `test_screen_42_17_14.py`.
- Under `apps/web/e2e/` see the specs named `trainer-audit`, `trainer-syllabus`, `phase2-sprint-board`, `screen31-trainer-reviews`, `screen32-33-portfolio` and `screen42-17-14-events-at-risk`.

`apps/api/models/schema.py` and `apps/api/alembic/versions/0052_attendance_register.py` add the unique index `uq_attendance_student_session` over student and session. The clean 2,900-row SQLite copy passed upgrade, downgrade and upgrade. A duplicate insert hit the index. A second copy with 2,901 rows at revision 0051 refused the upgrade and retained every row. Resolve any conflicting marks with the register owner before rollout. Downgrade drops only the index. Production databases and seed files were untouched.
