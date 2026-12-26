# Student Portal defect and retest record

19 December 2026 · [Results](IREP_STUDENT_INTEGRATION_TEST_REPORT.md) · [Assessment](IREP_STUDENT_FUNCTIONAL_AUDIT.md)

The local backup branch `backup/student-portal-pre-audit-20261219` points to `8d0eae9`. It captured existing portal changes before this audit. The working branch and existing staged changes were preserved. No migration, production data write, seed change or provider switch was made. The optional avatar parameter was reflected in OpenAPI and the generated TypeScript client. Severity reflects user impact and exposure.

| ID and severity | Reproduction and cause | Fix and verification |
| --- | --- | --- |
| S01 Critical | A second student in Priya's college could update her project by ID. Writes checked tenant alone. Several legacy routes substituted a demo identity. | Require the student role and resolve the account's own Student. Restrict project reads and writes by tenant and student. The other account gets 404 for both update and delete. Wrong role gets 403. Expired and non-demo anonymous calls get 401. See `test_profile_ownership_and_role`. |
| S02 High | Withdraw parent data processing and request the linked child's portfolio. The endpoint still returned data because it checked the family link only. | Enforce the current decision before reading records. Withdrawing in the test transaction yields 403. A role link alone cannot expose the portfolio. |
| S03 High | Create a personal project or edit approved evidence. Demo defaults could award a trainer name, feedback, marks and verification without a decision. | New submissions are unverified, with no trainer attribution or displayed mark. Material edits clear verification. Verified-only averages and labels separate the two states. Input rejects blank required text and unsafe links. The regression creates, changes, inspects and deletes a record. Historical badges require review, since the database cannot infer provenance retrospectively. |
| S04 High | An unassessed learner inherited another college, credentials or readiness. Parent cards used fixed names, progress and feedback. | Read actual identity, program, earned certificates, snapshot and linked sprint totals. Missing assessments remain empty. A task move changes the parent point total in a rollback test. Historical monthly records are unchanged. |
| S05 High | The dashboard showed 92% against 53/58 and could show activity counters unsupported by submissions. The header, details and related views read different sources. | Share the register counts with scoring, parent and live views. Show 91.38% and no percentage for zero marks. Derive distinct accepted problems, first solves and UTC activity from rows. Repeat acceptance counts once. The scoring engine still rounds its own integer input. |
| S06 High | Repeating an upload with the same issuer and credential created a second pending certificate with HTTP 201. | Serialize student proof writes and check learner, normalized issuer and exact nonblank credential ID on creation and resubmission. Reject repeats with 409. Approval, earned-only visibility and PDF download are covered together. Legacy rows and proofs without issuer IDs were left intact. |
| S07 Medium | Employer discovery filtered track as program, and the student's recruitment screen contained only sharing details. | Use the linked program for search and display with the existing legacy track fallback. Show the student a private summary sourced from their records. Assert the employer field allowlist and denial after withdrawal. No private history was added to employer responses. |
| S08 High | Local draft and linked-file keys used problem and language alone. A shared-browser account could pick up the previous account's draft or file link. A rapid typing run saved a partial line. | Namespace both keys by authenticated account. Unattributed old local keys are left in browser storage and are not reassigned. Synchronize controlled editor state with keystrokes. Regression checks cover reload, reset, another account's draft and linked saves. Browser storage still requires a trusted browser profile. |
| S09 Low | The avatar repeatedly requested a missing image. Chrome recorded 16 HTTP 404 responses on the initial tour. An in-flight photo could also be reused across identities. | An optional request returns 204 when no image was set. Keep 404 for ordinary direct requests. Scope pending requests to the current account and fall back to initials. Retest both response modes and the browser console. |
| S10 Medium | Local calendar midnight differed from UTC for the activity heatmap. A lab fixture starts 26 hours earlier, sometimes two dates back. A billing assertion compared UTC invoice dates with local today. | Use UTC practice dates throughout and compare the lab label against persisted dates. Align the billing test with the service's UTC issue date. Billing behavior, lab usage and seed times are unchanged. |
| S11 Low | An exact label lookup timed out despite the accessible Learning group combobox being present. | Select by accessible role and name. The same test still requires the trainer to schedule a topic and the intended learner to see it. |

## Files changed in this audit

Paths below are relative to the repository root. Pre-existing administration, trainer and migration changes are outside this list.

- Under `apps/api/routers/` — `student.py`, `parent.py`, `certificates.py`, `profile.py`, `recruitment.py`.
- Under `apps/api/services/` — `dashboard.py`, `dashboard_details.py`, `readiness.py`, `live_sessions.py`, `parent_overview.py`, `recruitment.py`.
- Contracts — `apps/api/openapi.json` and `packages/api-client/src/schema.d.ts`.
- Under `apps/web/src/app/` — `student/page.tsx`, `student/portfolio/page.tsx`, `student/coding/[problemId]/page.tsx`, `student/live/page.tsx`, `parent/page.tsx`, `parent/portfolio/page.tsx`.
- Under `apps/web/src/` — `components/RecruitmentWorkspace.tsx` and `lib/useProfilePhoto.ts`.
- Under `apps/api/tests/` — `test_student_audit.py`, `test_billing.py`, `test_screen24_coding.py`, `test_screen24_execution.py`, `test_screen_12_dashboard.py`, `test_screen_15_parent_view.py`, `test_screen_22_assessments.py`, `test_screen_26_27_28_certificates.py`, `test_screen_29_virtual_labs.py`, `test_student_profile.py`.
- Under `apps/web/e2e/` — `student-audit.spec.ts`, `screen12-student-dashboard.spec.ts`, `screen15-parent-view.spec.ts`, `screen24-coding.spec.ts`, `screen29-virtual-labs.spec.ts`, `trainer-syllabus.spec.ts`.
- Four `docs/IREP_STUDENT_*.md` reports.

## Residual risk

Production-grade concurrency on PostgreSQL, real cloud resources, delivery systems and model behavior remain unverified. Review the [business rules and unresolved decisions](IREP_STUDENT_BUSINESS_LOGIC_REPORT.md) before claiming automatic achievement, credential eligibility or end-to-end readiness changes.


## Cross-portal retest

All ten student audit regressions passed in the final 919-pass API run. Seven infrastructure tests skipped. The 92-case trainer and student browser suite passed, including parent certificate download, portfolio progress and cross-college syllabus visibility. The [integration report](IREP_STUDENT_INTEGRATION_TEST_REPORT.md) records the dedicated student run. The later attendance migration belongs to the trainer work. Live provider evidence remains incomplete.
