# Student Requests & Approvals

20 December 2026

[Trainer queue](verification/trainer-requests/queue-requests.png) · [Review drawer](verification/trainer-requests/drawer.png)

## Trainer and student experience

The existing `/trainer/approvals` route now opens the pending queue. The four cards and tabs cover all requests, pending, approved and rejected. The compatibility API continues to accept `denied` and `decided`. Counts come from the signed-in trainer’s authorized records. Search, group, type, status and inclusive local submission dates filter the table. The browser paginates ten rows at a time. It shows recent decisions, a request history action and separate messages for empty, filtered and failed loads.

The drawer shows the request ID, student initials and name, group, training program when available, timestamps, request details, previous requests and trainer remarks. Rejection requires a reason. Both actions require confirmation. The API rechecks permissions and serializes decisions. Notification links open the specific request, and decisions refresh the pending badge and unread count. The sidebar and queue refresh on focus and approximately every 30 seconds.

Students use **My Requests** at `/student/requests` to send eligible requests and read their history. Lab requests and evidence uploads continue through Virtual Labs and Certificates. The same student and trainer APIs enforce access across these entry points.

## Category rules

| Category | Implemented effect |
| --- | --- |
| Leave | The student selects a real, non-cancelled session in their group. The leave covers that day. Existing parent date ranges can include future classes. Only eligible absences become Excused. Present and manual marks are retained. |
| Virtual lab access | Both Cyber Range decision paths use the existing approval record. College, approval requirement, semester, track and the configured monthly quota are checked. The launch path retains runtime and allocation controls. Approval provisions nothing. |
| Certificate | Trainers open protected evidence. Approval requires an audit record for the current submission. A stale drawer cannot decide a replacement proof. Rejected students can see the reason and resubmit. Earned certificates follow existing Portfolio and parent sharing permissions. |
| Project extension | Only a dated, assigned, trainer-editable task in an active sprint can change. The project deadline remains the upper bound where configured. The board receives an update. The original and proposed deadlines are retained. |
| Assessment extension | An open, dated practice test must be assigned to groups the reviewer manages. The learner must have no attempt. Single-attempt tests freeze after the first attempt by any learner. Approval creates a personal deadline used by listing, starting, pausing, submission and result timing. The group deadline stays unchanged. |
| Mock interview | The assigned interviewer handles booked, future, standalone interviews. Rechecks use the existing conflict rules. Approval updates the slot, interview, reminders and notifications together. Drive rounds remain in the drive workflow. |

## Data and policy boundaries

- Existing leave, lab and certificate records are reused. Alembic revision `0061_student_requests` adds a session reference, a separate student reason for labs and a shared table for individual schedule changes. That table records the original time, proposed time, assignee, target, reason, status, trainer, remarks and decision time. Current learning-group access is rechecked. Approval and the module update share a transaction.
- Certificate references and review events retain submission identity. Protected proof replacement and deletion follow existing file-retention rules. Historic lab reasons overwritten by earlier versions cannot be reconstructed. General document uploads outside certificate verification have no existing storage policy.
- The repository exposes lab minutes and cloud credits. A separate numeric GPU allowance was not found. No paid resources were provisioned. Extra time and multi-node allocation requests remain on the existing Lab Board.
- Broader permissions would need policy decisions, including whole-project or group extensions, reopening closed or attempted assessments, repeat overrides of the same deadline, drive rescheduling, extra evidence retention and any separate GPU budget. No such permissions or budgets were introduced.
- Filtering and pagination use the authorized queue returned to the browser. Large production cohorts may require server-side filtering and pagination. PostgreSQL concurrency, external email or SMS delivery, hardware allocation and other browser engines were outside this run.

## Verification and rollout

The 87 focused backend tests passed. They include demo student and trainer checks for all six categories, access by a different trainer or student, approval and rejection, notifications, pending counts, history, stale dates and evidence, quota exhaustion, scheduling clashes and a two-client SQLite race with exactly one successful decision and audit event.

All 13 combined Chromium scenarios passed. They include the parent leave flow, student submission, rejection feedback, a mobile drawer, sidebar synchronization, certificate preview, rejection and resubmission, consent checks, all three schedule changes, Cyber Range approval and both code review workflows. A separate two-test run also verified the caught-up state and history button with an otherwise empty queue.

TypeScript checking and the Next.js production build passed. The full API run had 947 passes, 7 skips and 2 failures in `test_screen_13_trainer_dashboard.py`. Both reproduce the previously recorded missing `low_attendance` flag for Karthik. His demo profile has a stored percentage but the attendance register has no eligible percentage. The parent-call test depends on that flag. Attendance rules and fixtures were left intact. The focused run covers the final review and approval changes.

The migration and Alembic schema check passed on a disposable seeded SQLite copy. Run `alembic upgrade head` from `apps/api` as part of deployment before serving these routes. The shared database and running service were left untouched.
