# Virtual Lab feature status (simulation reference)

> These notes describe the earlier browser simulation. Live projects now use a separate local Docker provider by default. See the [current setup](IREP_VIRTUAL_LAB_SETUP.md), [workspace contracts and security](IREP_WORKSPACE_SECURITY.md) and [current completion table](IREP_VIRTUAL_LAB_TEST_REPORT.md). To reproduce the simulation walkthrough, select GPU demo on the lab dashboard.

The management demo combines browser-backed editing, existing portal reads and a temporary assignment exchange. "Implemented with simulation" means the controls work against examples or transient state. It does not certify real execution, allocation, grading or billing.

| Feature | Classification | Scope |
| --- | --- | --- |
| Authentication, guard and role navigation | Existing backend integrated | Existing sign-in and session. Student, trainer and IREP admin routes. |
| Programs, current batch, assigned groups, team board | Existing backend integrated | Portal dashboard, team, training programs and trainer batch APIs. No department filter. |
| Existing catalogs, browser labs, approval flow and lab board | Existing backend integrated | Preserved both legacy and feature-flag paths. Provider restrictions remain. |
| Dashboard, search, project filters, sorting and views | Implemented and functional | Recently opened cards, list/grid, archive filter, pagination, status, storage and assignment tabs. |
| Creation, import and lifecycle | Implemented and functional | Six steps, filtered technologies, current enrollment, starter or blank files, imports, trainer templates, rename, duplicate, backup, restore and confirmed deletion. |
| Program-specific availability | Implemented and functional | Enabled labs with an empty mapping apply to all programs. Admin may restrict a type to one program. Six reusable environments. |
| AI, ML, deep learning and data science | Implemented and functional | Notebook, Python starter code, datasets, tables and chart views. |
| Generative AI | Implemented with simulation | Notebook or editor, prompt, demo model and temperature controls with canned response. |
| Python, Java, C and C++ | Implemented and functional | Monaco source editing, language starters, file tree and input. |
| Web and full stack | Implemented and functional | Multiple files, client and server starter, split editor and sandboxed static HTML/CSS preview, refresh, expansion and three device widths. |
| JavaScript app, React rendering, Node server and live URLs | Infrastructure pending | Source can be edited. JS and server processes are disabled. |
| SQL | Implemented with simulation | Query tabs, basic formatting, selection, schema, types, views, four example tables, results, session history, errors and CSV. Filters and joins are not evaluated. |
| Data analytics | Implemented and functional | CSV table, numeric column selection, line/bar chart and bounded dashboard preview. |
| DSA and coding | Implemented with simulation | Pair-sum exercise, language choice, custom input, sample cases and illustrative verdict. |
| DevOps | Implemented with simulation | Configuration files, command line, fictional infrastructure status. |
| Notebook editing | Implemented and functional | Code and Markdown, keyboard shortcuts, cell movement, drag and drop, collapse, copy/cut/paste, duplicate, delete, undo/redo and nbformat 4 import/export. Active cell uses Monaco. |
| Notebook rendering | Implemented and functional | GFM tables, headings, emphasis, lists, math, inline images and safe saved output types via existing portal components. |
| Cell and group execution | Implemented with simulation | Run one, above, below or all, interrupt, restart, clear output, counts, timings, training progress, example accuracy, loss, errors and logs. |
| IDE and panels | Implemented and functional | Tabs, find/replace, breadcrumbs, changes indicator, theme, keyboard controls, sidebar collapse, resizable panels where supported, fullscreen and local save. |
| Terminal, diagnostic and runtime views | Implemented with simulation | Command allowlist, input/output history, editor diagnostics where supported, activity logs, sample packages and variables. |
| Files and folders | Implemented and functional | Nested paths, rename/move, duplicate, upload including directory picker, file drop, progress, download, search and deletion. Folder export is JSON. |
| Preview and storage | Implemented and functional | CSV, JSON, text, supported raster images, source and notebooks. IndexedDB per account/project. Binary ZIP, Excel and model files can be stored and downloaded. |
| Spreadsheet viewer, ZIP extraction, interactive debugger and extension marketplace | Not implemented | Binary assets remain opaque. Debug console shows session events. |
| Runtime management | Implemented with simulation | CPU/GPU presets, connect, disconnect, stop, restart, cancel queue, states, metrics, session duration and warnings. |
| Quota | Implemented with simulation | Default 120 GPU minutes daily, CPU budget, resets by day, week, month or course, idle timeout, local exception rules, countdown and saved extra-time request. |
| Real scheduling, metering, additional time approval and billing | Infrastructure pending | No shared scheduler, live utilization, billing or enforcement. |
| Trainer creation, publication and review | Implemented with simulation | Single-process local exchange validates authorized batch ownership and current roster. Starter files, due date, criteria, progress, metrics, versioned review, marks, feedback and revision requests. |
| Student submission and history | Implemented and functional | Local frozen snapshots, description, outcomes, supporting files and screenshots. Trainer assignment copies use the transient exchange. |
| Demo assignment and review notifications | Implemented with simulation | In-lab summary and feedback appear on reload. No notifications are sent to real users. |
| Production assignment delivery and durable submission sharing | Backend integration pending | No persistent exchange, notification bell integration for new briefs, offline conflict resolution or cross-device synchronization. |
| Real readiness | Existing backend integrated | Existing official scoring path remains in place. New demo submissions have no path into this score. |
| Official evaluation of new projects | Backend integration pending | Requires authenticated evidence and mapping to existing approved evaluations. |
| Admin catalog and policy editor | Implemented and functional | Local lab definitions, workspace, enabling, technologies, mapping, machine sizes, seat limits, storage, quota periods and GPU exceptions. |
| Sessions, queue and reports | Implemented with simulation | Fictional metrics, local stop/cancel controls, usage by student, batch, program, day and month, CSV export. |
| Audited management and real global configuration | Backend integration pending | No production administrative mutations. |
| Adapter and integration contracts | Implemented and functional | Typed runtime and event union, future service interfaces and disabled remote adapter. |
| Remote compute, object storage, kernels, model training and deployments | Infrastructure pending | See the [server integration guide](IREP_VIRTUAL_LAB_SERVER_INTEGRATION.md). |

## Practical limits

Use the same browser profile for local files. Browser storage may be evicted. The demo uses a single API process for sharing with the trainer. It does not synchronize concurrent edits, enforce a global seat count or keep a runtime alive after exit. Admin monitoring and the example report use fictional records that are independent of the active project. The lab switcher and quota controls are presentation features, never access-control boundaries. The [test report](IREP_VIRTUAL_LAB_TEST_REPORT.md) distinguishes exercised workflows from unverified cases.
