# Student Portal integration and regression record

> **Note (2026-12-27):** OpenVidu was removed from the portal on 2026-12-26. Live classes and interview rooms run on LiveKit (`docs/deploy/LIVEKIT.md`). OpenVidu results below are kept as the record of that day's testing.

19 December 2026 · Isolated local demo data · **Production release on hold**

[Functional coverage](IREP_STUDENT_FUNCTIONAL_AUDIT.md) · [Scoring rules](IREP_STUDENT_BUSINESS_LOGIC_REPORT.md) · [Root causes and changed files](IREP_STUDENT_BUG_FIX_REPORT.md)

## Execution evidence

The cross-portal regression ran on the existing Next.js production build and a dedicated FastAPI test server using separate copies of a migrated SQLite demo database. Priya signed in through the form. Harbour supplied a cross-college case with no evaluation. Staff, parent, employer and trainer cases used separate identities. Test login limits were raised only inside the local browser harness. Rate-limit behavior was checked separately by the API suite.

- FastAPI and database suite after the trainer integration fixes completed with 919 passed, seven skipped and seven warnings. The skips cover live Keycloak, real ClamAV and database-specific billing contention. All ten cases in `apps/api/tests/test_student_audit.py` passed.
- Vitest passed 388 tests across 35 files. Standalone TypeScript checking exited 0. Next.js generated 81 static pages.
- The earlier student browser pass had 103 successes and three failures involving a rate-limited parent login and ambiguous portfolio and syllabus selectors. Those flows passed in the expanded 92-case trainer and student run. The subsequent dedicated run passed 105 of 106 and reproduced a blank syllabus on reselecting the active group. The trainer Courses handler now preserves the loaded syllabus. A focused 5/5 browser rerun on the rebuilt app passed the strengthened syllabus regression, trainer tour and three administration checks. The entire student selection was not repeated after this final UI correction.
- The browser and API totals overlap by workflow. Browser failures intentionally simulated for error-state tests are separate from unexpected tour errors. Test adapter results are evidence of the portal's handling of responses only.

## Integration outcomes

| Module | Expected business result | Observed behavior and remaining limit |
| --- | --- | --- |
| Dashboard · PARTIAL | Same student and score in all authorized views | Recomputed DSA input matched in student, trainer, admin, college, parent and shared employer reads. Missing evidence stays empty. Activity mapping remains open. |
| My Courses · PARTIAL | Trainer content reaches assigned students | Harbour saw the topic and trainer. An unrelated account did not. Recording publication and restricted access passed with controlled media. |
| Coding Lab · PARTIAL | Evaluate submissions and count each solved problem once | Wrong answer added nothing. Duplicate acceptance counted once. Draft persistence and file permissions exercised. Real judge isolation is BLOCKED. |
| Practice Tests · PARTIAL | Grade once on the server | Resume used the same attempt. Duplicate answers retained the original grade. Both roles saw 1/2. Automatic skill conversion is unconfirmed. |
| Virtual Labs · PARTIAL | Enforce access, meter use and return feedback | Local entitlement and expiry tests passed. Browser SQL ran and trainer stopped a lab. Physical allocation and GPU-specific usage remain BLOCKED. |
| Sprint Board · PARTIAL | Restrict team access and verify evidence separately from task progress | Cross-college project reached the assigned learner. Review feedback persisted. A signed merge verified the linked portfolio project. Team-wide verification policy remains open. |
| Mock Interviews · PARTIAL | Return a private evaluation | The student saw the booked interview evaluation. Hardware and real video are BLOCKED. |
| AI Study Buddy · PARTIAL | Respect ownership, usage limits and safety controls | Local chat, feedback and refusal cases passed. Real model behavior was not exercised. |
| My Data and Consent · PARTIAL | Withdraw access and retain the decision | Parent portfolio denial and employer withdrawal passed. No production erasure or export was performed. |
| Certificates · PARTIAL | Expose earned documents to authorized users | Repeat credential rejected with 409. Approval, downloads and parent visibility were tested. Automatic program award policy remains open. |
| Portfolio · PARTIAL | Suitably restrict project edits and verification | Cross-student mutation denied. Edited evidence lost verification. Parent sprint metrics followed actual progress. External preview unverified. |
| Live Sessions · PARTIAL | Use real presence evidence in attendance | Join alone counted zero. Two intervals totaling 45 of 60 minutes met the threshold. Real OpenVidu media is BLOCKED. |
| Discussions · PASS | Deliver messages to members once | The student read one unread message, replied and the trainer saw two messages. Retry, moderation and membership tests passed. |
| Recruitment Profile · PARTIAL | Deliver only authorized candidate data | Shared score matched and revocation returned 404. Private learning history stayed private. Resume exchange unverified. |

## Test environment and repeatability

Use a disposable migrated and seeded database for `python -m pytest tests` from `apps/api`. For browser runs use a separate copy, the existing Playwright setup and the test-only `tests.playwright_app:app` with local adapters and no autonomous outbox delivery. Point the built frontend and Playwright at that same local API. The student browser selection was `native-employer native-training phase2-certificates phase2-dashboard-courses phase2-discussions phase2-interview-calendar phase2-sprint-board s16-dpdp screen07-openvidu screen08-live-sessions screen12-student-dashboard screen15-parent-view screen23-practice-test screen24-coding screen25b-study-buddy-chats screen26-27-28-certificates screen29-virtual-labs screen30-sprint-board screen32-33-portfolio screen34-discussions screen36-mock-interviews student-audit.spec.ts student-profile trainer-syllabus --workers=1 --timeout=60000`. The trainer [integration report](IREP_TRAINER_INTEGRATION_TEST_REPORT.md) records the overlapping provider and authorization checks.

The student changes required no database migration. The later trainer regression included migration 0052 for register uniqueness. Provider-backed execution, deployment concurrency, historical evidence reconciliation and automatic scoring decisions remain release gates.
