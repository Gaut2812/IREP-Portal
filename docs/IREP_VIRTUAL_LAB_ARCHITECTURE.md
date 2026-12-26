# IREP Virtual Lab architecture (simulation reference)

> These notes describe the earlier browser simulation. Live projects now use a separate local Docker provider by default. See the [current setup](IREP_VIRTUAL_LAB_SETUP.md), [workspace contracts and security](IREP_WORKSPACE_SECURITY.md) and [current completion table](IREP_VIRTUAL_LAB_TEST_REPORT.md). To reproduce the simulation walkthrough, select GPU demo on the lab dashboard.

This is the project workflow inside the existing Next.js application. A student can edit real files, save browser drafts and submit a frozen copy for a demonstration review. **Compute, quota, grades and infrastructure reports are demonstrations.** There is no compute provider behind this workspace.

## Walkthrough

1. Sign in with the existing student demo account. Open **Virtual Labs** at `/student/labs`. The new project area sits above the existing practice catalog. Choose **Available labs** to explore, **Create Project** for the six-step wizard or **Import Project** for files, a notebook or a downloaded `.irep` archive.
2. Choose a program-compatible lab, environment, technology, optional machine and template. The program and learning group come from the signed-in student's current allocation. The portal exposes one current batch. A team project links to the student's existing sprint board.
3. The workspace at `/student/labs/projects/[id]` keeps the role guard and hides the portal navigation. Click a cell to edit. Shift+Enter advances, Ctrl+Enter runs and Escape returns to preview. Use the explorer to import data, the activity rail for tools and **File** to download backups. Use **Connect** for demo output. GPU requests pass through a short queue. Stop, disconnect or leave without losing saved files.
4. For a trainer walkthrough, open **Lab board → Practical lab assignments** at `/trainer/labs/assignments`. Choose an assigned group, add a brief, evaluation criteria, deadline and optional starter files. Publish. Use separate signed-in browser profiles for trainer and student, connected to the same single API process. For the seeded Arun and Priya accounts select the group with ID `bat_aids_s5_aids`. Visible names come from the current roster.
5. Refresh the student's Virtual Lab and select **Trainer assigned → Start Lab**. Submit the project with a description, outcomes and optional evidence. Refresh the trainer page, open **Review v1**, inspect the frozen files, and request changes. The student reopens the project and uses **Submit project** to read feedback and resubmit. Approve the second version. Review history remains separate from the working files. Unassigned submissions and examples stay local.
6. IREP staff open **Virtual Lab Management** at `/admin/labs`. Edit templates, resource limits or policies, inspect simulated sessions and export a demo report. Saved demo configuration applies to subsequent visits in the same browser profile. To show settings to a student, switch accounts in that profile. Browser profiles do not share local configuration.

## Component boundaries

| Layer | Responsibility |
| --- | --- |
| Routing | Existing App Router, AuthContext and RoleGuard. Both original lab variants remain controlled by `LABS_V15`. The additions have no dependency on the older MSW mock flag. |
| Catalog | `model.ts` maps 14 labs to six environment families. Shared defaults are available to every program until mapped to a specific program by name. New types use existing layouts. Program names are display values here and production mappings need stable identifiers. |
| Services | `services.ts` combines portal API reads with owner-scoped projects. `contracts.ts` specifies server interfaces. `storage.ts` handles transactions, bounded import/export and binary blobs. |
| Workspaces | `Studio` owns tab selection, project changes, history, autosave and runtime controls. `Explorer`, `Panels` and `DataView` serve all modes. `Book` uses the portal's nbformat parser, Markdown, math and sanitized output components. `Editor` shares the local Monaco loader and provides language-specific tools. |
| Runtime | `runtime.ts` defines states, the simulation and disabled remote adapter. `useRuntime` owns timers, cancellation and quota persistence. Only connected, running or idle allocation counts. The workspace closes the session on exit. |
| Collaboration | The existing development lab router includes a transient exchange. Current assignments and roster are checked through SQLAlchemy using `assigned_batches` and `batch_students`. Only explicit submissions share files. Readiness, official assessments, project approvals and notifications remain separate. |
| Administration | The portal's admin guard protects the management page. Settings use a shared device-local demo key. The displayed session and queue rows are examples independent of student tabs. Stopping one affects only that list. |

## Storage and safety

Projects use an IndexedDB database named `irep-lab-projects`. Compound keys start with the authenticated college and user ID, followed by the record type and project ID. Snapshots add their own ID. The index omits file content. Project and local snapshot updates commit together. Autosave waits 450 ms. A page-hide save is best effort. Wait for **Saved** and download backups before clearing storage.

The demo defaults to 100 MiB of working files per account, 250 entries per project, 20 MiB per file, 2 MiB per editable text file and 500 cells per notebook. Larger text files stay binary except oversize notebooks, which are rejected. History and backups may use additional space. Raw project files and snapshots reside on the same device. Local namespacing prevents ordinary account navigation across drafts. It provides no confidentiality against someone with developer tools or control of that browser profile.

The HTML/CSS preview uses an empty iframe sandbox, DOMPurify and an inline content policy. Scripts, forms, same-origin access and remote dependencies are disabled. SQL uses fictional rows. Terminal commands use an allowlist of sample responses. Uploaded programs, notebooks, archives and model weights are never executed by this project workflow. Use fictional data only. Server-side scanning and isolation remain necessary.

## Change inventory

Modified existing files

- `apps/api/routers/dev_labs.py`
- `apps/web/e2e/helpers/auth.ts` (test credentials stay in the top frame)
- `apps/web/src/components/AppShell.tsx`
- `apps/web/src/components/labs/LegacyVirtualLabs.tsx`
- `apps/web/src/components/labs/LegacyLabBoard.tsx`
- `apps/web/src/features/labs/components/student/VirtualLabsHome.tsx`
- `apps/web/src/features/labs/components/trainer/LabBoard.tsx`

Added files

- `apps/api/routers/dev_lab_projects.py` and `apps/api/tests/test_dev_lab_projects.py`
- `apps/web/src/app/student/labs/projects/[id]/page.tsx`, `apps/web/src/app/trainer/labs/assignments/page.tsx` and `apps/web/src/app/admin/labs/page.tsx`
- `apps/web/src/features/labs/projects/` contains `Assignments.tsx`, `Book.tsx`, `contracts.ts`, `Create.tsx`, `DataView.tsx`, `Editor.tsx`, `Explorer.tsx`, `Management.tsx`, `model.ts`, `Panels.tsx`, `ProjectHome.tsx`, `runtime.test.ts`, `runtime.ts`, `services.ts`, `storage.ts`, `studio.module.css`, `Studio.tsx`, `Submit.tsx` and `useRuntime.ts`.
- `apps/web/e2e/virtual-lab-projects.spec.ts`
- This file and [API contracts](IREP_VIRTUAL_LAB_API_CONTRACTS.md), [server integration](IREP_VIRTUAL_LAB_SERVER_INTEGRATION.md), [test report and screenshots](IREP_VIRTUAL_LAB_TEST_REPORT.md), [feature status](IREP_VIRTUAL_LAB_FEATURE_STATUS.md).

No new package dependencies. The portal already includes Monaco, DOMPurify, React Markdown, GFM, KaTeX, Lucide, Vitest and Playwright. Existing credentials, environment files, seed definitions, migrations and readiness formulas are unchanged.
