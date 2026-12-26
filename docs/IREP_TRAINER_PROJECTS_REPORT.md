# Trainer Projects and Sprint Management

20 December 2026

The workspace runs at `/trainer/projects`. Each team opens at `/trainer/projects/[teamId]`. Both pages use the portal’s existing role guard, sidebar and top navigation.

[Desktop screenshot](verification/trainer-projects/desktop.png) · [Mobile screenshot](verification/trainer-projects/mobile.png)

## What changed

- The project list supports a grid, list, status tabs, team or title search, and filters for group, domain and status. A single matching project expands to show individual progress and review links. Existing records without dates or domains show an explicit fallback.
- The four-step editor saves a trainer-owned draft or assigns a project. Drafts reserve no seats and send no notifications. Assignment validates the current learning group, members, lead, roles, dates and initial task ownership. The existing one-team-per-student rule still applies. The roster includes active learners in assigned groups across supported college boundaries.
- The first sprint opens on assignment. The trainer starts subsequent sprints from the project actions menu. Unfinished tasks carry forward. Sprint progress uses completed story points in the current sprint. Overall project progress uses completed tasks across all sprints.
- Overview, Team Members, Sprint Board, Submissions and Evaluation share the same project data. Both roles use the same Kanban component and API. The board retains live updates, valid moves, signed merge checks, stand-ups and review history. Priority and deadline can be set on creation or edited on open tasks.
- Pending Project Reviews counts pending individual portfolio submissions and teams ready for final approval. The review queue lists task reviews separately. Trainer access to evidence is checked against current assignments.
- Students submit task evidence on the board, then use **Portfolio evidence** for individual verification. Trainers can request corrections or approve each contribution using the existing 0–100 project score, written feedback and optional next steps. A student’s approved version is verified in their own portfolio. The existing unique student and team key prevents duplicate records. Existing public sharing and recruitment consent checks remain in place.
- **Approve completed project** is separate from task approval. It requires the final sprint, completed work and an approved contribution for every member with assigned work. Every member must have at least one assigned task. Previously closed legacy boards retain their completed status.
- Individual approval invokes the existing readiness refresh. The score is published only when configured evidence is available. The current formula uses skill scores, graded lab results and attendance, with no separate project weight. Approval can leave the numeric score unchanged.

## Verification

| Check | Result |
| --- | --- |
| Fresh SQLite migration and Alembic schema check | Passed |
| Seeded copy downgraded from 0059 to 0058, then upgraded to 0059 and checked | Passed |
| Initial full backend suite | 931 passed, 7 skipped, 4 failed |
| API contract and attendance retest | Passed after regenerating OpenAPI and using the local fake live-class adapter |
| Final targeted API and regression run | 89 passed, including project, portfolio, permissions, readiness, recruitment and shared-board checks |
| TypeScript `tsc --noEmit` and Next.js production build | Passed |
| Chromium project and portfolio workflows | 8 passed |
| Chromium Sprint Board, code review, student and parent portfolio regressions | 12 passed |

The new API test verifies two separate scores, 92 and 76, a correction and resubmission history, independent sprint and project percentages, review permissions, readiness consistency, and final closure. Playwright used the seeded Arun, Priya, Coast and Harbour accounts on disposable databases. It exercised draft resumption, group selection, cross-college assignment, task synchronization, revision, individual evaluation, final approval, portfolio uniqueness, uploads and consent withdrawal. The browser runs used a separate API port to leave the existing local service untouched.

## Remaining issues and rollout

Two checks in `apps/api/tests/test_screen_13_trainer_dashboard.py` still fail on an independently seeded database. The flag test expects `low_attendance` and the parent-call test expects the same flag to exist. The demo student has a stored attendance value of 71%, while the attendance register returns no eligible percentage for that student. The rule engine therefore produces no low-attendance flag. Attendance rules and fixtures were left unchanged. The entire suite was not rerun after the targeted fixes.

Migration `0059_project_workspace` adds project and sprint metadata, task priority and private draft storage. Existing tasks default to medium priority. No shared database was migrated or reseeded. Apply `alembic upgrade head` from `apps/api` during deployment. Verification used SQLite and Chromium. PostgreSQL, other browser engines and live provider services were outside this run.
