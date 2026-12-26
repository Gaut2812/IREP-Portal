# Virtual Lab verification

## Live local CPU integration

Verified on Windows with Docker Desktop Linux containers, a disposable copy of the seed database and the existing production Next.js web build. The FastAPI server ran in development mode on port 8018. The portal used localhost port 3018. No PostgreSQL records, environment files, cloud resources or academic scores were changed.

| Feature | Completion | Evidence and limitations |
| --- | --- | --- |
| Student project wizard and embedded OpenVSCode | Locally working | Chrome opened the real workbench and native terminal. The generated project was explicitly trusted for this test. Python wrote and printed `Welcome to IREP Virtual Lab`. [Terminal screenshot](verification/virtual-lab/live-code.png) |
| Authenticated preview | Locally working | The integrated shell served a page on private port 3000. The preview frame rendered its heading inside the portal. [Preview screenshot](verification/virtual-lab/live-preview.png) |
| Persistent files and account isolation | Locally working | Stopped, reopened and inspected proof.txt, then switched the same project to JupyterLab and located the file. An unauthenticated direct request was refused. A second fictional student with the same project ID received no files. This is a one-seat test. |
| JupyterLab and kernel | Locally working | Created, ran, named and saved an actual notebook. NumPy printed 0 through 9. The decision tree fitted four examples and reported 1.0 training accuracy. [Notebook screenshot](verification/virtual-lab/live-notebook.png) |
| Assignment and review | Locally working | Trainer API published an assigned batch exercise. The student opened it in Chrome and submitted the saved notebook. The trainer account verified its output and approved the copy. Feedback was visible in the student submission history. API restart clears the temporary exchange. |
| Exercise execution | Locally working | Python, JavaScript, C, C++ and Java printed 42 in disposable containers. SQLite returned a saved row from a subsequent run. The first C run failed on a no-exec temporary directory. The exercise image now uses a small executable tmpfs with nodev and nosuid. |
| CPU runtime and limits | Locally working | Docker inspection reported UID/GID 1000, cpu.max 100000/100000 and memory.max 2147483648. Unavailable GPU request returned 409. Both Compose health checks passed. |
| Build, type and lab checks | Fully working | Production build, TypeScript, focused ESLint, bundle check, 396 unit/component checks and 113 focused API tests passed. Student and trainer pages measured 91.8 and 83.2 KB gzipped beyond shared chunks. |
| GPU allocation UI | Simulation only | Existing isolated demo selection with client-side policy and queues. |
| Production scheduling and storage | Infrastructure pending | Cloud provider disabled, no paid infrastructure, CUDA or multi-node service. |
| Broader runtime checks | Testing pending | Firefox, Safari, long-idle accounting, crash recovery, admin termination under load, WebSocket revocation timing, logout/login continuity, optional AI profiles, HMR across all frameworks and load testing. |
| Production coursework and quotas | Not implemented | Durable server project catalogue, persistent trainer evidence and notifications, device-level GPU accounting, production disk quotas, security certification and readiness credit. |

### Combined regression and authorization run

All **16 Chrome tests passed together in 2.7 minutes** after fixing the exercise mount, opening index.html before package.json in web starters, selecting the intended assignment in the legacy trainer test and refreshing the expired demo lab timestamps in the disposable Playwright database only. The checked-in seed was left unchanged. The suite contains three Docker tests, six explicit simulation cases and seven existing browser cases. The single-seat restriction remained enabled.

A separate opt-in Docker API test passed in 14.73 seconds. Two authenticated students each created their own project with the same ID. The second student could neither attach to nor terminate the first student's session. Both students retained distinct source files after a fresh sign-in. The test also rejected an unauthorized WebSocket upgrade, an invalid bootstrap origin and ticket replay. An administrator successfully terminated the first session. This does not certify full multi-tenant isolation.

The running test container had all capabilities dropped, no new privileges, a read-only root, an internal bridge, a 256-process limit, no published ports and one volume at /workspace. The web image separately ran npm and Vite 8.4.4 and compiled a React import without external networking. Vite warned that its runner config loader will be removed in Vite 9. Recheck the loader before upgrading. Direct smoke timings on this machine were 552 ms for C, 1,066 ms for C++, 2,665 ms for Java and 473 ms for the SQL read. These are single measurements including container startup.

With Compose running and the same private key, set `IREP_DOCKER_CHECK=1` and use `python -m pytest -q tests/test_docker_workspaces.py` in apps/api against a separate seeded development database. Leave the seat idle before this run. The test cleans up only its random test project volumes.

The workspace test requires Docker and the same IREP_WORKSPACE_KEY in the API and manager. Run the [setup](IREP_VIRTUAL_LAB_SETUP.md), then stop the interactive web and API processes so the isolated Playwright servers can bind. Run the reproduction commands below with a disposable current seed. Keep traces off for the live test because grants and cookies are sensitive. The upstream workbench logged optional VSDA resource 404s and no default chat agent. Shutdown can produce cancelled requests and rejected reconnection attempts after the manager revokes the route.

The full backend run in development mode reported **948 passed, 7 skipped, 3 failed and 1 teardown error**. The failing cases were the ended-class attendance rule, the trainer low-attendance flag and the dependent parent-call action. The attendance fixture encountered a foreign-key error when deleting a meeting at teardown. An earlier run using test mode additionally failed OTP checks that rely on development-only demo codes. No unrelated rules or fixtures were changed.

## Files changed for live tools

- `infra/workspaces/` contains Dockerfile, Services.Dockerfile, .dockerignore, images.yml, compose.yml, manager.py, store.py, practice.py and gateway.mjs.
- `apps/api/` contains updates to main.py, routers/dev_labs.py and routers/dev_lab_projects.py, plus routers/dev_workspaces.py, services/workspace_provider.py, tests/test_dev_workspaces.py, tests/test_docker_workspaces.py and the isolated fixture in tests/playwright_app.py.
- `apps/web/src/features/labs/projects/` contains workspaces.ts, RemoteWorkspace.tsx, remote.module.css, LiveManagement.tsx and changes in ProjectHome, Create, Studio, Editor, Submit, Assignments, Management, services and model.
- `apps/web/e2e/` contains docker-workspaces.spec.ts and the existing simulation spec now explicitly opts into demo mode.
- The setup, OpenVSCode, JupyterLab, workspace security and GPU plan guides accompany this report. Older simulation documents are marked separately. See the setup and integration guides for the runtime dependency list. The manager uses Docker SDK 7.1.0. The gateway uses Node built-ins. No new portal package installation is required.

## Earlier simulation baseline

21 December 2026 · Windows · Node 26.13 · Next.js 16.4.6 · local Chrome through Playwright · SQLite on the current Alembic chain through 0061.

### Baseline results

| Check | Result | Evidence and limits |
| --- | --- | --- |
| Production build | Passed | Browser assets prepared, optimized build compiled, type check passed, 85 static pages generated and dynamic student project route listed. |
| TypeScript | Passed | `tsc --noEmit --pretty false` in `apps/web`. |
| Web unit and component suite | 396 passed, 36 files | Includes eight new tests for quota charging, warnings, expiry, remote refusal, notebook starter compatibility and file validation. |
| Lab and related API regression set | 112 passed | Current seed copy. New assignment authorization test, Screen 29, v1.5 trainer, files, S1, assessments, board, sessions, terminals, M5, isolation, tracks, readiness evidence, project workspace and student dashboard. One Starlette test client deprecation warning. |
| Trainer dashboard API regression | 6 passed, 2 failed | Reproduced independently on a freshly seeded copy. Both failures rely on a missing `low_attendance` flag for the example student with readiness 52. The seed and attendance rules were left unchanged. |
| Existing browser regressions | 7 passed | `labs-track.spec.ts` and `screen29-virtual-labs.spec.ts` cover legacy catalog, browser SQL, trainer session stop, cyber approval, provider lockout and role guards. |
| New project browser flows | 5 passed | Student notebook and files, SQL and responsive preview, cross-account trainer workflow, imported notebook and cross-student denial, admin controls. |
| Workspace coverage | 1 additional Chrome test passed | Created projects for all 14 lab types, verified mode-specific controls, script persistence, frame sandbox attributes and editor DOM teardown. No page or console errors in that sweep. |
| Lab-specific ESLint | Passed | New project components, pages and browser spec, plus the modified legacy and v1.5 student and trainer surfaces. |
| Shared test helper ESLint | 3 errors | Existing explicit `any` annotations on lines 23, 40 and 42 of `e2e/helpers/auth.ts`. The new top-frame check avoids injecting login credentials into sandboxed previews. |
| Shared navigation ESLint | 3 errors, 1 warning | Existing `AppShell.tsx` effects on lines 59, 71 and 95 trigger `react-hooks/set-state-in-effect`. The existing image on line 51 triggers `@next/next/no-img-element`. The only addition here is an admin navigation link. |
| Bundle check | Passed | Both landing pages stay within the repository's 120 KB gzipped budget and the check detected no eagerly bundled heavy editors or prohibited MSW layer. |

The earlier simulation run passed all 13 cases together. The initial coverage sweep caught a test-helper script accessing localStorage in child frames. Login injection was restricted to the top frame. The iframe sandbox was kept intact.

## What the browser tests exercised

- Created a GPU notebook, observed queue position and countdown, simulated group execution, edited Markdown with Monaco, moved, duplicated and deleted cells, created a file, uploaded and downloaded CSV, reloaded the draft, renamed, duplicated and deleted a project.
- Imported a v4 notebook, verified rendered content, downloaded a project archive and confirmed that a second authenticated student in the same browser context could not open the first student's draft URL.
- Connected a simulated CPU, requested SQL output, checked the CSV action and opened an isolated static mobile preview. Checked document width at 1920, 1366, 820 and 390 pixels and student denial on the admin route.
- Signed in independently as trainer and student. Published to an authorized group, started the assignment, submitted, reviewed v1, requested changes, submitted v2, approved it and confirmed both feedback messages in student history. The API test separately checks another trainer's denial, duplicate submission denial, frozen first-version content and rejection of stale reviews.
- Saved a local machine configuration and a weekly policy, removed a fictional active session and cancelled a queue request.

## Performance

The baseline was the checkout's existing production build before edits. The final numbers are from `node scripts/labs-bundle-check.mjs` after rebuilding. Each value excludes shared chunks.

| Route | Before | After |
| --- | ---: | ---: |
| Student labs | 75.2 KB | 90.7 KB |
| Trainer labs | 83.1 KB | 83.2 KB |
| Existing lab session | 88.4 KB | 88.4 KB |
| Existing assessment | 69.9 KB | 69.9 KB |

These measurements exclude the dynamically loaded editor payload. Projects are indexed separately from content. The workspace loads one project and its local history, keeps bounded undo and execution history, debounces saves, mounts Monaco for one edited notebook cell at a time and cleans up runtime intervals, abort controllers, preview timers and image URLs. The project list is paged and CSV previews are bounded. A large project still loads as one IndexedDB record.

## Reproduction notes

Use the [current local setup](IREP_VIRTUAL_LAB_SETUP.md) and disposable data for all mutating tests. Do not run the pytest seed fixtures against a working database. The older local verification copy at revision 0050 lacked current columns. The reported API results use the fresh database. The isolated browser runner copies that seeded source before launching. No production server or database was used. For the 113-case API set, run the following from `apps/api` with `ENVIRONMENT=test` and `DATABASE_URL` pointing at a separate disposable copy of the current seed.

```powershell
.\.venv-v2\Scripts\python.exe -m pytest -q --tb=short tests/test_dev_workspaces.py tests/test_dev_lab_projects.py tests/test_screen_29_virtual_labs.py tests/test_labs_v15_trainer.py tests/test_labs_v15_files.py tests/test_labs_v15_s1.py tests/test_labs_v15_assessments.py tests/test_labs_v15_board.py tests/test_labs_v15_sessions.py tests/test_labs_v15_terminals.py tests/test_labs_v15_m5.py tests/test_lab_isolation.py tests/test_labs_track.py tests/test_lab_tracks.py tests/test_readiness_lab_evidence.py tests/test_project_workspace.py tests/test_screen_12_dashboard.py
```

For Node 26 set `NODE_OPTIONS=--no-experimental-webstorage` for Vitest so jsdom supplies localStorage. Without it the initial test process exposed undefined localStorage. The existing parent-role browser test requires `ENVIRONMENT=development` for a demo OTP. The isolated environment remains local.

```powershell
# From apps/web after building, with DATABASE_URL pointing to the fresh disposable seed
$env:NODE_OPTIONS = "--no-experimental-webstorage"
node node_modules/vitest/vitest.mjs run --maxWorkers=3
Remove-Item Env:NODE_OPTIONS
node node_modules/typescript/bin/tsc --noEmit --pretty false
node scripts/labs-bundle-check.mjs
$env:PLAYWRIGHT_ISOLATED_SERVERS = "1"
$env:ENVIRONMENT = "development"
$env:API_PYTHON = "../api/.venv-v2/Scripts/python.exe"
$env:PLAYWRIGHT_API_URL = "http://localhost:8018/api/v1"
$env:PLAYWRIGHT_TEST_BASE_URL = "http://localhost:3018"
$env:PLAYWRIGHT_CHROMIUM_EXECUTABLE = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:IREP_LAB_SCREENSHOTS = "0"
node node_modules/@playwright/test/cli.js test docker-workspaces virtual-lab-projects screen29-virtual-labs labs-track --trace off
```

## Screenshots

| Student | Trainer and admin |
| --- | --- |
| [Dashboard](verification/virtual-lab/dashboard.png) | [Assignment setup](verification/virtual-lab/trainer.png) |
| [Project wizard](verification/virtual-lab/create.png) | [Resubmission review](verification/virtual-lab/review.png) |
| [Notebook and GPU simulation](verification/virtual-lab/notebook.png) | [Admin policy](verification/virtual-lab/admin.png) |
| [IDE and mobile preview](verification/virtual-lab/ide.png) | [SQL workspace](verification/virtual-lab/sql.png) |

## Earlier simulation run only

The earlier simulation baseline did not include any live provider, GPU or server-side execution. Refer to the live results above for current coverage. Chrome width and lifecycle checks do not establish full cross-browser accessibility, sustained memory behavior, storage eviction recovery, simultaneous-tab conflict handling, real concurrency, hostile-file resilience or a formal security audit. The portal-wide browser and lint suites remain outside this verification. See the [feature matrix](IREP_VIRTUAL_LAB_FEATURE_STATUS.md) for boundaries.
