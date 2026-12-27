# Student business logic review

> **Note (2026-12-27):** OpenVidu was removed from the portal on 2026-12-26. Live classes and interview rooms run on LiveKit (`docs/deploy/LIVEKIT.md`). OpenVidu results below are kept as the record of that day's testing.

19 December 2026 · Local IREP Portal · [Functional results](IREP_STUDENT_FUNCTIONAL_AUDIT.md) · [Integration evidence](IREP_STUDENT_INTEGRATION_TEST_REPORT.md)

## Ownership and scope

| Decision | Authority and implementation | Evidence and remaining boundary |
| --- | --- | --- |
| Allocate training | IREP staff link TrainingProgram → ProgramBatch → Batch, assign active trainers and allocate Student.batch_id. College affiliation stays on Student. | The native training fixture exercises cross-college enrolment and denial outside the assigned cohort. Department membership alone never establishes program participation. The legacy Priya demo has an existing group but no ProgramBatch link. The portal leaves its program empty. Harbour has Fictional Engineering Foundations and a trainer. No backfill was performed. |
| Publish learning | Assigned trainers publish assessments, syllabus topics and recordings. Students receive eligible content through the existing training scope. | Course progress uses lesson completion. Viewing a recording contributes to viewing history only. The native fixture tests draft, processing, unpublished, published and unrelated learner paths. |
| Assess work | The server grades practice answers. The coding provider supplies verdicts. Only a trainer decision and the applicable evidence can verify work. | Editor run, failed submission, self-declared deployment, team status and trainer approval have separate meanings. No new completion rule was introduced. |
| Monitor progress | College staff see their authorized cohort's limited results. Parents need both a child link and applicable consent for progress. | The parent portfolio now applies the consent check before reading projects. The parent overview can still surface the consent prompt. Historical monthly reports retain the facts stored when released. |
| Share recruitment data | Active adult, active college, current voluntary sharing and verified employer are required. | Employer output is restricted to candidate ID, college, program, skills, optional readiness, shortlist and request metadata. Private learning details remain in the student's endpoint. Revocation invalidates candidate access. A new grant rotates the ID. |

## Measures and calculations

**Attendance.** The portal counts Present divided by Present + Absent + Partial. Excused is excluded. The student dashboard, parent overview and overall live-session summary now use the same register. With 53 present out of 58 marked, the result is 91.38%. A zero denominator displays no result. The existing dashboard target is 85%. It is independent of the live attendance rule. For OpenVidu, signed participant events supply time in class. Intervals are combined within the meeting window and the existing rule requires 75% of scheduled minutes. A portal join click and a recording view do not satisfy this rule. Trainer overrides take precedence. Nightly scoring retains its existing rounded integer attendance input.

**Coding and practice.** Problems solved is the count of distinct problem IDs with an Accepted submission. The 30-day increase uses first acceptance time. Repeat accepted work stays in history. Current and longest streaks use UTC dates of coding submissions, completed lessons and submitted tests. An incomplete current day allows yesterday's run to continue. The chart shows the most recent 84 days. The best streak uses available history. Priya's legacy totals include historical activity without corresponding coding rows. Those imported figures are preserved in historical reports. The current portal counts evidenced work.

**Readiness.** The existing engine in `apps/api/services/readiness.py` reads the college configuration. Its default weights are DSA 25%, aptitude 15%, cloud 10%, track 20%, future skills 10%, communication 15% and attendance 5%. The default boundaries are 75 for Placement Ready and 60 for Nearly Ready. Configured weights and boundaries take precedence. A snapshot stores the score, band, component breakdown, version and date. The 30-day change uses the last snapshot at or before the comparison date, falling back to the oldest earlier snapshot. A same-day run updates that day's record. Without an assessment the dashboard displays no score. An employer can only receive a score with explicit permission, complete evidence and a matching configuration version.

The cross-role test changes an existing SkillScore, recomputes register attendance and invokes the approved refresh path in a rollback-only session. This proves distribution of a changed snapshot. It does not demonstrate that a coding verdict, a new practice result or an interview rubric changes SkillScore automatically. The course and lab evidence paths have separate tests. Advice shown on skill tiles is insufficient to define a new conversion formula.

## Unresolved policy and operational questions

- Confirm the mapping, timing and rounding for coding, practice and interview evidence before claiming automatic readiness improvement. Confirm how imported legacy achievements should be reconciled with event history.
- Confirm whether a verified merge covers a whole team, individual contributors or only a linked project owner. No broad verification was inferred from Done or a feedback comment.
- External credential proof follows trainer approval. A nonempty issuer credential is checked per learner and issuer. No-ID documents cannot be reliably deduplicated by title. A course completion threshold and issuer authority for automatic program awards were not identified.
- The local labs exercise session and entitlement rules. A 120-minute session duration is not proof of a two-hour GPU allowance for a particular allocation period. The provider, GPU entitlement, reset period and enforced usage meter need joint validation.
- Confirm the desired behavior for students in several active project teams. The parent card presents the most recently created active sprint among linked teams. No personal feedback is inferred from a team build.
- Registration numbers are an alternative local login identifier. Deployment must preserve unique resolution of those identifiers. Development demo fallback must stay disabled in production. Verify the actual identity provider and token/session revocation policy in staging.

No change was made to the approved scoring weights, eligibility thresholds, program membership, seed records, live provider choice or database schema.
