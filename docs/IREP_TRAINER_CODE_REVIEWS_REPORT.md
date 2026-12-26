# Trainer Code Reviews

20 December 2026

[Review queue](verification/trainer-reviews/queue.png) · [Review workspace](verification/trainer-reviews/workspace.png)

## Workflow

At `/trainer/reviews`, trainers see counts for their authorized records, a pending-first table, tabs, search by learner and title, and filters for group, project, team, status and date. The URL preserves filters and pagination when returning from a review. A help button opens the workflow guide.

The dedicated page at `/trainer/reviews/[prId]` includes the author, team, project, branches, timestamp, points where recorded, status, revision selector and Sprint Board link. The file viewer includes additions and removals, collapsible navigation, syntax highlighting, unified and split views, line numbers, full screen, copying and comments tied to a revision, file, side and line. A partial imported diff can supply only the available lines.

Trainers can save a private draft, post an inline comment, send general feedback, suggest improvements, request changes or approve. Comment-only feedback keeps review open. Revision requests require a description. The API rejects stale revision writes, invalid comment locations and repeated decisions. History retains earlier file versions, feedback, ratings, comments and timestamps. The student page at `/student/projects/reviews/[prId]` checks authorship and team access.

Students can explicitly submit source files from an eligible assigned task in progress. IREP stores the source, generates a text diff and notifies authorized trainers. The service accepts up to ten text files of 50,000 characters each. A correction returns to the same review as a new revision. Approving a local submission completes its task. Repository-linked pull requests also require a verified merge. Ordinary Coding Lab submissions stay in their existing workflow.

## Evaluation and repository boundaries

- The existing 1–5 ratings cover correctness, quality, efficiency, error handling, testing, documentation and modularity. An optional trainer percentage is recorded with approval. Code review contributes no extra readiness weight. The project evaluation and Portfolio verification remain separate decisions.
- The checks panel shows recorded unit tests, complexity, lint, security, maintainability and named check runs when present. Missing results remain unavailable or marked Not Run. Only the known demonstration fixtures use their simulated check summaries. Passing checks never trigger approval.
- The existing signed webhook handles linked pull request updates, branch details, head changes, completed check runs and merge events. The tests replay a signed update and check run and reject a merge for an older head. The portal does not initiate GitHub merges.
- There was no configured authenticated GitHub file or commit retrieval client. Live private-repository access, fetching missing patches and full commit history, and synchronizing GitHub comment threads remain unverified or unavailable. Comments entered here stay in IREP. A new GitHub head without a stored diff blocks approval. The portal runs no external analyzer during local code submission.

## Verification

The combined run covered 87 focused API checks and 13 Chromium tests across reviews, requests and their related modules. The two review browser scenarios used the demo trainer and student. They exercised search and return navigation, the demo checks, diff modes and full screen, feedback validation, draft privacy, inline comments, correction, individual evaluation and completion on the Sprint Board. API tests also cover authorization, notification records, audit history, pagination, filter combinations, duplicate decisions, old revisions and unchanged readiness and portfolio values.

TypeScript checking and the Next.js production build passed. The full API run had 947 passes, 7 skips and 2 failures in `test_screen_13_trainer_dashboard.py`. Both reproduce the previously recorded missing `low_attendance` flag for Karthik. His demo profile has a stored percentage but the attendance register has no eligible percentage. The parent-call test depends on that flag. Attendance rules and fixtures were left intact. The focused run covers the final review and approval changes.

## Rollout

Apply Alembic revision `0060_code_reviews` after `0059_project_workspace`. Existing files and comments begin at revision 1. The migration adds review history, drafts, source, check results and head metadata. Both this migration and the subsequent approvals migration were tested on copies of the seeded SQLite database. No shared database was changed or reseeded. The generated OpenAPI contract and TypeScript declarations were refreshed.
