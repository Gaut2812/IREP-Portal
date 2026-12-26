# IREP Virtual Lab runtime repair

Windows local development, 22 December 2026. The integrated portal uses [Next.js](http://localhost:3018) and [FastAPI](http://localhost:8018/health) with the existing `apps/api/venv`, `apps/api/.env` and `apps/api/irep.db`. No application fork, new environment, production deployment or database migration was needed.

## Start and stop

From the checkout root in Windows PowerShell on this machine, run

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\start-irep.ps1
```

The default policy reported Restricted. This command scopes RemoteSigned to that process. In a shell already allowing local scripts, use `.\scripts\start-irep.ps1`. Open **http://localhost:3018** with the same browser profile each time. Use the real login form and the live tools setting. Project catalogue data is origin-specific. Older browser drafts on other ports require export and import if needed.

```powershell
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\check-irep.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\stop-irep.ps1
```

Save work and stop any active workspace in IREP before stopping the portal. The stop script checks the registered PID, creation time, executable and checkout before ending its process tree. Only containers started by this workflow are eligible for stop, by Compose labels and recorded ID. The already running manager, gateway and older Docker portal are left alone. Startup checks for conflicts and builds only absent CPU tags. See [setup](IREP_VIRTUAL_LAB_SETUP.md) for overrides.

## Before and after

| Check | Before | After |
| --- | --- | --- |
| Browser and API | Port 3000 belonged to Docker's `irep-web` created November 24. Its login bundle referenced localhost:8000. The API container was stopped. No listener on 3001, 3002, 3018, 8000, 8001 or 8018. | One managed Next.js instance at localhost:3018 calls localhost:8018/api/v1. Both listen on IPv4 loopback. Browser login and dashboard requests succeeded. |
| Existing student in the checkout | FastAPI TestClient login and dashboard both returned 200. GET /api/v1/dev/labs/workspaces returned 503 with “Local workspaces are disabled” before any manager request. | Same API route returns authenticated discovery. Without bearer it still returns 401. Exact portal CORS preflight passed. |
| Manager | Docker 29.9.3 and 127.0.0.1:19841/health responded. No POST in 300 recent log lines. No IREP_WORKSPACE_KEY in the launching environment or API .env. | An authenticated overview succeeded. Real portal requests generated POST 200 entries. Workspace operations ran under the existing account and role controls. |
| Gateway | 127.0.0.1:19842/health succeeded. Frame policy allowed localhost:3018 only. | The portal uses this exact origin. Real IDE, kernel, terminal and preview traffic crossed the gateway. Direct unauthenticated frame access was rejected. |
| Docker images | All five required `irep-project-<profile>:1` tags were installed. | Manager returned python, notebook, web, java and cpp. No image rebuild. Standard CPU reported 1 vCPU and 2 GiB. No GPU, torch or tensorflow profile was advertised. |
| Wizard | Discovery was read once into React state. Errors became null and an undefined membership check triggered the missing-image warning. | Discovery refreshes on open and Step 4. Only a valid report can mark an image missing. Loading, retry, refresh, installed images, busy state, daily quota, authorization and service errors are explicit. |

The older frontend explains a reproducible dashboard fetch failure on port 3000. The closed browser session's exact URL and the environment of earlier processes cannot be recovered from the current listeners. The observed 503 in the current checkout independently reproduces the runtime defect.

## Request path and credentials

`ProjectHome` loads student context. The wizard calls `discover()` through the existing `fetchApi` client and its access token. This path uses direct fetch, with no React Query cache. The development router checks the bearer, active account, student role and tenant. The local Docker provider posts an authenticated overview to 127.0.0.1:19841. Health only pings Docker. The authenticated action reads the image tags, seat, CPU presets and remaining quota. The browser validates those values before enabling a live IDE. Launch still enforces ownership, runtime, image, quota and capacity in the manager. No failure path substitutes simulated output.

The previous provider read only the API process environment. A PowerShell value in another terminal did not configure it. FastAPI now uses a secret-typed setting for both the provider and assignment authentication policy. The existing manager key was reused with explicit approval and saved under Windows CurrentUser DPAPI in `%LOCALAPPDATA%\IREP-Portal\workspace.dpapi`, outside the checkout. The launcher passes it privately to the API and manager, clears it before starting Node, and restores the caller's environment. Local process records and logs live alongside the encrypted file. Existing .env files remain intact. The API and gateway use the same launcher origin and the API URL is set before Next starts. Always use the launcher for the encrypted configuration.

## Evidence

| Functional check | Result |
| --- | --- |
| Student login and regression pages | Existing student signed in through the UI. Dashboard, My Courses, Live Sessions and Coding Lab rendered. Existing trainer and admin API logins loaded dashboard data in Chrome. |
| [Runtime step](verification/virtual-lab/runtime-wizard.png) | Real discovery enabled CPU Standard. A separate intercepted network failure showed unknown availability, blocked Next, then recovered through Retry against the live API. |
| [Python](verification/virtual-lab/runtime-code.png) and [preview](verification/virtual-lab/runtime-preview.png) | OpenVSCode terminal wrote main.py, ran Python and produced `IREP Python Lab Working`. The saved proof.txt contained the exact output. Port 3000 inside the private runtime served an embedded page. |
| Persistence and isolation | After Stop and Retry, proof.txt retained its output. Switching to JupyterLab exposed the same file. A second student could not read it. GPU request returned 409. |
| [Notebook](verification/virtual-lab/runtime-notebook.png) | Real ipykernel ran NumPy and returned `[0 1 2 3 4 5 6 7 8 9]`. A small scikit-learn test scored 1.0. A saved notebook snapshot was submitted, reviewed and approved by the existing trainer. |
| [Web Development](verification/virtual-lab/runtime-web.png) | OpenVSCode terminal wrote HTML, CSS and JavaScript and ran Vite. Preview showed the JavaScript-updated heading “IREP Web Lab Working” with computed teal CSS. |
| Exercise containers | Python, JavaScript, C, C++ and Java each printed 42. A second SQL run read the previously saved row. |
| Restart | Repeated start reused the same listeners, including during an occupied session. Stop removed only managed listeners. Restart and check passed with new listener PIDs and an unchanged encrypted key file. Student runtime discovery was exercised again after restart. |

## Test runs

- All five Chrome Playwright tests passed together in 2.8 minutes after the restart. During test development the workbench trust prompt appeared at different times and keystrokes were occasionally lost. The final test pastes each command into xterm and validates the actual saved output or the rendered preview.
- All 398 Vitest tests passed across 37 files. Final TypeScript and focused ESLint checks passed.
- On a disposable backup of the working data, 35 tests passed and one student dashboard test expected at least five sessions this week where the account had one. The dashboard endpoint returned 200. The broader lab regression selection on a backup passed 75 tests. On a separate new temporary fixture with the repository's current seed, all 86 selected API cases passed including that dashboard test. These selections overlap. No test fixtures were run against the working database.
- The initial automatic review blocked local manager key retrieval. After explicit authorization, the scoped import succeeded and authenticated the existing manager. No secret value is included in the repository or screenshots.

## Files changed for this repair

- API settings, origin configuration and authentication policy in `apps/api/core/config.py`, `apps/api/main.py` and `apps/api/routers/dev_labs.py`.
- Provider diagnostics and tests in `apps/api/services/workspace_provider.py` and `apps/api/tests/test_dev_workspaces.py`.
- Student UI in `apps/web/src/features/labs/projects/` covering `Create.tsx`, `ProjectHome.tsx`, `services.ts`, `workspaces.ts` and `workspaces.test.ts`. Session expiry feedback in `apps/web/src/app/login/page.tsx`.
- Browser verification in `apps/web/e2e/docker-workspaces.spec.ts`. The local test flag avoids passing any manager key to Playwright or deleting test volumes.
- `scripts/start-irep.ps1`, `scripts/check-irep.ps1`, `scripts/stop-irep.ps1` and shared `scripts/irep-local.ps1`.
- `docs/IREP_VIRTUAL_LAB_SETUP.md`, this report and the five linked PNGs under `docs/verification/virtual-lab/`.

The manager, gateway, manifests, authentication provider, database schema, demo accounts and existing settings files needed no changes.

## Reproduce browser checks

Run against the managed development portal with the seat free and Chrome installed. This signs in using the repository's existing demo accounts, creates test projects, consumes local quota and leaves their Docker volumes intact. The trainer exchange is temporary and the browser test uses a fresh browser context. Traces are off to protect credentials.

```powershell
Set-Location apps/web
$env:IREP_LOCAL_CHECK = "1"
$env:PLAYWRIGHT_API_URL = "http://localhost:8018/api/v1"
$env:PLAYWRIGHT_TEST_BASE_URL = "http://localhost:3018"
$env:PLAYWRIGHT_CHROMIUM_EXECUTABLE = "C:/Program Files/Google/Chrome/Application/chrome.exe"
node node_modules/@playwright/test/cli.js test docker-workspaces --trace off
```

## Limits

- One concurrent seat. The admin and trainer workflows remain development-only here. No GPU or optional AI builds were attempted.
- Windows restart was tested at process level. A Windows reboot, cold Docker Desktop startup, missing-image builds and replacement of pre-existing Docker containers were not exercised. The launcher intentionally refuses to overwrite a mismatched manager or gateway.
- Chrome reported optional OpenVSCode VSDA asset 404s and no default chat agent. Revoking a route on stop or tool switch can cause cancelled requests and rejected WebSocket reconnects. This did not prevent the actual terminal or kernel runs.
- No production deployment, full repository-wide regression run, other browsers or multi-user load testing. Preserve browser storage and export important projects separately.
