# IREP Virtual Labs: Linux and Docker & Kubernetes (plan v1.6)

**Scope:** Linux Sandbox and Docker & Kubernetes labs. Practice workspace, trainer-set lab assessments, and the trainer Lab board. Built as thin vertical slices: real API routes and tables, with a **fake lab-agent** standing in for the lab machine.
**Audience:** Claude Code (build instructions) and the IREP developers.
**Date:** 6 December 2026. Replaces v1.0–v1.5 (kept outside the repo).
**Design reference:** canvas "IREP Virtual Labs UI" (https://claude.ai/artifact/SsxRfzuqytZdRVHmgd9PcS). The look follows `docs/UI_STANDARDS.md`, not the canvas hex values.

## What changed in v1.6

v1.6 fits v1.5 to this repo.

1. **Mocks live in the API.** `LAB_ADAPTER=fake` serves real routes and real tables. Only the lab machine is fake: a Python mock shell and mock cluster inside the API, speaking the lab-agent protocol. MSW, `contracts/labs.openapi.yaml`, `openapi-typescript` and the browser `MockTransport` are dropped.
2. **The lab-agent is the runtime** for Linux and Docker & Kubernetes. The JupyterHub path (old §4.5) is removed for these two labs. JupyterHub stays for Full-Stack and AI Notebook. The checker service is part of the agent.
3. **Labs are English only.** Lab text is English constants outside `locales/`, so the locale parity test does not apply. This is recorded as an exception to CLAUDE.md rule 9.
4. **Repo paths.** Pages, API paths, folders, `fetchApi`, the generated api-client, theme tokens, pytest and Playwright all follow the repo.
5. **Decisions taken** (§1.3): the monthly MoU quota stays (no weekly cap). Assessment minutes use their own ledger kind; they are never counted against the quota and never billed. Fake lab state is kept in memory.
6. **§6.11 fixes:** assessment minutes use a separate ledger kind; "Who viewed my labs" lives on `/student/privacy`; class time comes from `SessionItem`.

---

## 0. How to use this file (Claude Code)

1. Read the whole file, CLAUDE.md, `docs/UI_STANDARDS.md`, `docs/labs/README.md` and `apps/web/AGENTS.md` first.
2. Build milestone by milestone (§10). Each milestone is a vertical slice: model + migration (if any), routes, pytest, api-client regeneration, page, Playwright. Commit after each milestone once its checks are green.
3. Follow CLAUDE.md where this plan is silent: tenancy, `students.id`, outbox, audit, notifications, release rules.
4. If something is unclear, pick the simplest option that keeps the contract in §4, and leave a `# TODO(plan):` or `// TODO(plan):` comment.
5. The real lab-agent, its infra and the production check are **not** built in this plan (§11). They need a person's review (CLAUDE.md).

---

## 1. Goals, non-goals and decisions

### 1.1 Goals
- **Practice:** feels like a real tool, like a cloud shell: file explorer, up to 4 terminals, editor tabs, resource meter, timer, save to computer. Nothing to "complete".
- **Assessments:** trainer-written tasks with automatic checks on the lab's state, a server-side timer with auto-submit, limited self-checks and a clear result.
- **Trainer Lab board:** live sessions, read-only view (visible to the student), message, extend, stop, retry. Build, test, publish and review assessments.
- Every unhappy path can be reproduced in development (presets, §5.4).
- WCAG 2.2 AA, responsive, works on slow connections. Lab errors never break the portal.

### 1.2 Non-goals
- Real lab-agent, lab hosts, Sysbox, `infra/` changes, `core/production.py` changes (§11).
- AI Notebook, Cyber Range, Cloud Sandbox, Full-Stack, SQL and Python playgrounds: these keep their current cards and `/lab/[sessionId]` page.
- Step-by-step exercises or hints for students in these two labs.
- Tamil inside lab screens.
- Keystroke logging, session recording or behavioural analytics of any kind. **Never add these.** (DPDP: no behavioural monitoring of minors.)

### 1.3 Decisions

| # | Decision | Why |
|---|---|---|
| D1 | **English only** for lab screens and lab server text | Client request. Keeps the locale parity test green by keeping lab text out of `locales/` |
| D2 | **Mocks = API fake adapter** (`LAB_ADAPTER=fake`) | Same pattern as Teams, LiveKit and Study Buddy. Real routes, so pytest, the link gate and Playwright work as they do today. Checks never trust the browser |
| D3 | **Lab-agent** for Linux and Docker & K8s | Embedded terminal, files, cluster view and checks need one controlled service. The fake agent speaks the same protocol, so the switch needs no UI change |
| D4 | **Monthly MoU quota** (`lab_hours_per_student × 60`, L36) is the only practice limit. No weekly cap | One quota rule, already billed and shown on 47. A weekly cap would be a second rule with no MoU basis |
| D5 | Assessment minutes are recorded as ledger kind **`lab_minutes_assessment`**. They are not counted against the quota and **not billed** | Trainer-set course work should not use up a student's practice time or create overage charges. Still visible in usage (L43) |
| D6 | Fake lab state is **in memory** in the API process. Assessments, attempts, views and so on are **real tables** | Development only (production refuses fakes). After an API restart, open fake sessions report `host_lost`, which exercises that path |
| D7 | The Lab board stays at **`/trainer/labs`** as new screen **50**, separate from screen 22 | `/trainer/assessments` is already screen 22. The nav item "Lab board" already points here |
| D8 | Viewing a student's lab is **always visible to the student**. Allowed without asking only during an assessment or the batch's class time; otherwise the trainer asks first | Privacy by design. Needs legal review before go-live (§6.11 rule 6) |
| D9 | Lab assessment scores feed readiness (L34). Practice never does | Recommended in v1.5 §13.6; confirm with the client |

---

## 2. Tech stack (web)

Already in the repo: Next.js 16, React 19, Tailwind 4 tokens, `@monaco-editor/react`, `recharts`, `lucide-react`, Playwright. Data is fetched with `fetchApi` and `useState`/`useEffect`, as on other pages.

New dependencies (lab routes only, all lazy-loaded):

| Need | Package | Notes |
|---|---|---|
| Terminal | `@xterm/xterm` 6.x, `@xterm/addon-fit`, `@xterm/addon-webgl`, `@xterm/addon-web-links`, `@xterm/addon-search`, `@xterm/addon-unicode11` | `next/dynamic` with `ssr: false`. WebGL falls back to DOM. No `addon-attach` |
| YAML | `monaco-yaml` | Kubernetes schema bundled locally, no CDN |
| Cluster graph | `@xyflow/react` | Docker & K8s only |
| WS validation | `zod` | Parse every WebSocket message |
| Markdown | `react-markdown` + `remark-gfm` | Assessment briefs. No raw HTML |
| Accessibility | `@axe-core/playwright` (dev) | In lab e2e specs |
| Mono font | JetBrains Mono via `next/font` | Terminal and editor |

Not used: react-query, zustand, MSW, vitest, `openapi-typescript`. Keep workspace state in a React context under `components/labs/workspace`. Add zustand only if that context becomes hard to follow.

---

## 3. Routes and folders

### 3.1 Web pages

| Role | Page | Screen |
|---|---|---|
| Student | `/student/labs` (extend) | 29: "Assigned by your trainer" + "Practise anytime" + existing cards |
| Student | `/student/labs/sessions/[id]` (new) | Launch progress → practice workspace (Linux, Docker & K8s) |
| Student | `/student/labs/assessments/[id]` (new) | Intro → launch → assessment workspace |
| Student | `/student/labs/assessments/[id]/result` (new) | Result |
| Student | `/student/privacy` (extend) | "Who viewed my labs" list |
| Trainer | `/trainer/labs?tab=live\|assessments\|requests\|usage\|exercises` (extend) | 50 Lab board. `exercises` keeps today's SQL/Python progress table |
| Trainer | `/trainer/labs/assessments/new`, `/[id]/edit`, `/[id]/results` (new) | Builder, results |
| Any | `/lab/[sessionId]` (unchanged) | SQL, Python, server labs other than these two, external |

`/student/labs` sends Linux and Docker & K8s launches to `/student/labs/sessions/[id]`, and every other lab to `/lab/[id]` as today.

### 3.2 Folders

```
apps/api/
  routers/labs_practice.py        # student practice sessions, terminals, files, cluster (§4.2)
  routers/lab_assessments.py      # student + trainer lab assessments (§4.3, §4.4)
  routers/lab_board.py            # trainer live, view, message, extend, broadcast, usage (§4.4)
  routers/lab_agent_fake.py       # fake agent WebSockets (§4.6), mounted only when LAB_ADAPTER=fake
  services/lab_agent.py           # LabAgent interface + AgentClient (real, later) + get_lab_agent()
  services/lab_agent_fake/        # shell.py, fs.py, cluster.py, checks.py, presets.py
  services/lab_assessments.py     # deadline, self-check, submit, auto-submit, interrupt, resolve
  services/lab_views.py           # spectate rules, ask-to-view, audit
  seed/seed_lab_assessments.py
  tests/test_labs_practice.py, test_lab_assessments.py, test_lab_board.py, test_lab_agent_fake.py
apps/web/src/
  app/student/labs/sessions/[id]/page.tsx
  app/student/labs/assessments/[id]/page.tsx, [id]/result/page.tsx
  app/trainer/labs/assessments/new/page.tsx, [id]/edit/page.tsx, [id]/results/page.tsx
  components/labs/
    copy.ts                       # all English lab strings (D1)
    catalogue/  workspace/  assessment/  trainer/  common/
    transport/  AgentTransport.ts, events.ts (session event socket), schemas.ts (zod)
apps/web/e2e/labs-*.spec.ts
docs/screens/29-50-virtual-labs-and-lab-board.md
```

---

## 4. Contract

**Base:** `NEXT_PUBLIC_API_URL` (`/api/v1`), called through `fetchApi` (Keycloak or local token, refresh handled). Types come from `packages/api-client` (`npm run generate` after every route change). Responses are camelCase only where the web already expects it. **Follow the snake_case of the existing lab routes** (`lab_id`, `minutes_left`); the TypeScript below is a guide to the shapes.

**Errors:** `HTTPException(status, detail={"code", "message"})`, the structured form `fetchApi` already reads (no `message_ta`, D1). Codes: `not_entitled`, `quota_exhausted`, `labs_unavailable`, `lab_running` (one lab at a time), `rate_limited`, `assessment_not_open`, `assessment_closed`, `already_submitted`, `self_checks_exhausted`, `file_too_large`, `home_quota_full`, `transfer_off_in_assessment`, `view_request_needed`, `conflict`.

**Rules on every route:** tenant from the token; resolve the student with `core/tenant.py`; another college's row or another student's session → **404**; wrong role → **403**; `students.id` everywhere.

### 4.1 Core shapes

```ts
type LabKind = 'linux' | 'docker_k8s';              // VirtualLabItem.profile 'linux' | 'docker-k8s'
type SessionMode = 'practice' | 'assessment' | 'preview';   // preview = trainer test run
type SessionStatus = 'queued'|'starting'|'running'|'stopped'|'expired'|'failed';  // extends LabSession.status
type StopReason = 'user'|'idle'|'expired'|'trainer'|'time_up'|'submitted'|'host_lost'|'spawn_error'|'reset';

interface LabSessionOut {
  id: string; lab_id: string; kind: LabKind; mode: SessionMode; assessment_id?: string; attempt_id?: string;
  status: SessionStatus; stop_reason?: StopReason; provider: 'fake'|'agent';
  queue_position?: number; queue_eta_sec?: number;
  started_at: string; expires_at: string; idle_limit_min: number | null;   // null in assessment mode
  can_extend: boolean;                    // practice: once, +30 min; never in assessment
  resources?: { cpu_pct: number; mem_mb: number; mem_limit_mb: number; disk_mb: number; disk_limit_mb: number };
  terminals: { id: string; name: string }[];
  viewer?: { trainer_name: string; since: string };       // set while a trainer views (rule 6)
}

interface PracticeEnv {                    // extra fields on the existing /student/labs card for these two labs
  kind: LabKind; home_used_mb: number; home_limit_mb: number; last_used_at?: string; active_session_id?: string;
}

type AttemptState = 'upcoming'|'open'|'in_progress'|'interrupted'|'submitted'|'graded'|'missed';

interface LabAssessmentForStudent {        // never contains check params, scripts or setup
  id: string; title: string; kind: LabKind; set_by: string; brief_md: string;
  opens_at: string; closes_at: string; time_limit_min: number;
  minutes_if_started_now: number;          // min(limit, closes_at - now), rule 2
  total_points: number; self_checks_allowed: number; self_checks_used: number;
  tasks: { id: string; ordinal: number; text_md: string; points: number; last_status?: TaskStatus; last_message?: string }[];
  state: AttemptState; session_id?: string; deadline_at?: string;
}
type TaskStatus = 'pass'|'fail'|'error'|'not_checked';
interface SubmissionOut { id: string; submitted_at: string; auto: boolean; score: number; total_points: number;
  tasks: { task_id: string; status: TaskStatus; message?: string; points: number }[]; feedback?: string; overridden_by?: string }

type CheckType = 'script'|'user_exists'|'user_in_group'|'file_exists'|'file_contains'|'file_permissions'
  |'service_running'|'service_enabled'|'port_listening'|'http_ok'|'docker_image_exists'|'docker_container_running'
  |'k8s_deployment_replicas'|'k8s_deployment_image'|'k8s_service_port'|'k8s_probe_present';
interface LabAssessmentDef {               // trainer only
  id?: string; title: string; kind: LabKind; batch_ids: string[]; brief_md: string; setup_script?: string;
  opens_at: string; closes_at: string; time_limit_min: number; self_checks_allowed: number;   // 0–5
  tasks: { id?: string; ordinal: number; text_md: string; points: number;
           check: { type: CheckType; params: Record<string,string>; script?: string; timeout_sec?: number }; fail_message: string }[];
  status: 'draft'|'scheduled'|'open'|'closed'; last_test_run_ok?: boolean;
}
```

### 4.2 Student: practice sessions, terminals, files, cluster

| Method and path | Notes |
|---|---|
| GET `/student/labs` | **Existing.** Add `practice` (PracticeEnv) to Linux and Docker & K8s cards, `assigned_count_open`, and `usage.lab_minutes_used/quota` (practice only, D4) |
| POST `/student/labs/{lab_id}/launch` | **Existing.** Add `Idempotency-Key` (same key → same session) and `mode='practice'`. `409 lab_running` carries `{session_id}` for "Go to it / Stop it and launch this one" |
| GET `/student/lab-sessions/{id}` | **Existing.** Returns `LabSessionOut` |
| POST `/student/lab-sessions/{id}/stop` | **Existing** |
| POST `/student/lab-sessions/{id}/extend` | `{minutes:30}`. Practice only, once. `409` otherwise |
| POST `/student/lab-sessions/{id}/reset` | Practice only. Wipes the machine, keeps home |
| POST `/student/lab-sessions/{id}/terminals` | `{name?}` → `{id, ws_url, ticket, expires_in:60}`. At most 4 |
| DELETE `/student/lab-sessions/{id}/terminals/{tid}` | 204 |
| GET `/student/lab-sessions/{id}/tree?path=` | `{entries:[{name, type, size_bytes, mtime}]}`. Home only |
| GET / PUT `/student/lab-sessions/{id}/files?path=` | Text up to 1 MB |
| POST `/student/lab-sessions/{id}/upload?path=` | Multipart: files with relative paths (file or folder upload). `{saved, skipped:[{path, reason}]}`. 413 `file_too_large`, 507 `home_quota_full` |
| GET `/student/lab-sessions/{id}/download?path=` | A file → attachment. A folder or no path → zip |
| GET `/student/lab-sessions/{id}/changes?since=` | `{files:[{path, size_bytes, mtime, sha256}]}` for the linked folder |
| GET `/student/labs/{lab_id}/home/download` | Zip of the saved home folder when no lab runs |
| GET `/student/lab-sessions/{id}/cluster?namespace=` | Docker & K8s: nodes, pods, deployments, replica sets, services, ingresses, events |
| POST `/student/lab-sessions/{id}/yaml/validate` | `{yaml}` → `{ok, errors:[{line, message}]}` |
| GET `/student/lab-sessions/{id}/logs?pod=&container=&tail=` | `{lines}` |
| POST `/student/lab-views/{view_id}/answer` | `{allow: bool}` for Ask to view (rule 6) |

Every file and transfer route returns **403 `transfer_off_in_assessment`** for assessment sessions, except the in-lab tree and editor reads and writes the workspace needs. Uploads and downloads write an audit row (names and sizes only).

### 4.3 Student: lab assessments

| Method and path | Notes |
|---|---|
| GET `/student/lab-assessments` | `LabAssessmentForStudent[]`, open first |
| GET `/student/lab-assessments/{id}` | One |
| POST `/student/lab-assessments/{id}/start` | `Idempotency-Key`. Stops running practice first only when the body says `{stop_practice:true}` (otherwise `409 lab_running`). Never blocked by quota (D5). Sets `deadline_at` (rule 2) |
| POST `/student/lab-assessments/{id}/self-check` | `{tasks, self_checks_used}`. `429 self_checks_exhausted` |
| POST `/student/lab-assessments/{id}/submit` | `SubmissionOut`. Stops the lab |
| GET `/student/lab-assessments/{id}/result` | `SubmissionOut` |

### 4.4 Trainer: Lab board (screen 50)

| Method and path | Notes |
|---|---|
| GET `/trainer/batches` | **Existing**, reused as is (`{batches:[{id, name, short_name, …}]}`) |
| GET `/trainer/labs?batch_id=` | **Existing**, extended: `mode`, `assessment_title`, `tasks_passed/total` (last self-check), `state`, `idle_min`, `left_min`, `viewer` |
| POST `/trainer/lab-sessions/{id}/stop` | **Existing** (note, audit, notify) |
| POST `/trainer/lab-sessions/{id}/view` | `{ws_url, ticket, view_id}` during assessment or class time; else `409 view_request_needed` |
| POST `/trainer/lab-sessions/{id}/view-requests` | `{note?}` → `{view_id, status:'pending'}`. Expires after 60 s |
| DELETE `/trainer/lab-views/{view_id}` | Ends the view |
| POST `/trainer/lab-sessions/{id}/message` | `{text}` |
| POST `/trainer/lab-sessions/{id}/extend` | `{minutes, reason?}`. Practice: moves `expires_at`. Assessment: moves `deadline_at` (rule 5) |
| POST `/trainer/batches/{id}/lab-broadcast` | `{text?, add_minutes?, assessment_id?}` |
| GET / POST `/trainer/lab-assessments`, GET / PUT `/trainer/lab-assessments/{id}` | `LabAssessmentDef`. PUT → `409` once open |
| POST `/trainer/lab-assessments/{id}/duplicate` | New draft |
| POST `/trainer/lab-assessments/{id}/test-run` | Starts a `preview` session with setup applied |
| POST `/trainer/lab-assessments/{id}/test-run/checks` | `{tasks}` |
| POST `/trainer/lab-assessments/{id}/publish` | Needs ≥ 1 task. Warns without a passing test run; `{force:true}` overrides |
| GET `/trainer/lab-assessments/{id}/results` | `{by_student, by_task:[{task_id, pass_rate}]}`; `?format=csv` |
| PATCH `/trainer/lab-submissions/{id}` | `{score?, feedback?, reason}` (an override needs a reason) |
| POST `/trainer/lab-assessments/{id}/retry` | `{student_id}` |
| POST `/trainer/lab-attempts/{id}/resolve` | `{action:'retry'\|'grade_last_check', note?}` for interrupted attempts |
| GET `/trainer/lab-check-templates` | `[{type, label, params:[{name, label, example}]}]` |
| GET `/trainer/approvals/labs` | **Existing** (screen 43 queue, L08). The Requests tab reads it |
| GET `/trainer/labs/usage?batch_id=` | Minutes by student and lab, practice and assessment separately, sessions per day, failed launches |
| GET `/trainer/labs/exercises` | **Existing** SQL/Python progress |

### 4.5 Session event socket

`/ws/lab-sessions/{id}?token=`, the **repo pattern**: `websocket_user(token)`, 4401/4404 close codes, `hub` channel `lab:{id}`. The student sees their own session. A trainer sees only sessions of their batches. Server → client, validated with zod:

```ts
| { t:'state'; session: LabSessionOut }
| { t:'progress'; stage:'checking_access'|'queued'|'starting'|'preparing'|'ready'; detail?: string }
| { t:'timer'; expires_at: string }
| { t:'resources'; cpu_pct: number; mem_mb: number; disk_mb: number }
| { t:'trainer_message'; from: string; text: string }
| { t:'broadcast'; from: string; text?: string; add_minutes?: number }
| { t:'deadline_extended'; deadline_at: string; added_min: number; by: 'trainer'|'outage'; trainer_name?: string }
| { t:'attempt_interrupted'; reason: 'host_lost' }
| { t:'view_started'; trainer_name: string; view_id: string }
| { t:'view_ended'; view_id: string }
| { t:'view_request'; view_id: string; trainer_name: string; note?: string }
| { t:'auto_submit_warning'; seconds_left: number }
| { t:'submitted'; result: SubmissionOut; auto: boolean }
| { t:'notice'; level:'info'|'warn'|'error'; message: string }
```

Fallback: poll `GET /student/lab-sessions/{id}` every 5 s. Events are published after commit (from the outbox dispatcher for state changes), never inside the request transaction.

### 4.6 Terminal protocol (lab-agent; the fake agent implements it)

1. `POST …/terminals` → `{id, ws_url, ticket, expires_in:60}`. **Always use `ws_url` from the response. Never hard-code a host.**
2. The first **text** frame is `{"t":"hello","ticket":"…","cols":120,"rows":32}`. **The ticket is never in the URL.** Tickets are HS256 with a key derived from the API secret (like `beacon_token()`), scoped to one session and terminal, single use, 60 s. Read-only tickets (`ro:true`) are used for views.
3. Terminal data is sent as **binary** frames. Control messages are **text** JSON: the client sends `resize`, `ping {ts}` and `ack {bytes}` (every 64 KB); the server sends `ready`, `pong`, `notice` and `exit {code, reason}`.
4. Ping every 20 s for the latency badge. Reconnect with a fresh ticket and jittered backoff from 0.5 s to 10 s. After 2 min, give up and show a Reconnect button. The server replays recent output on reattach.

The fake agent serves these sockets from the API at `/lab-agent-fake/terminals/{tid}` (mounted only when `LAB_ADAPTER=fake`). The real agent will serve them from its own host (§11).

---

## 5. Fake lab-agent (development and tests)

### 5.1 Switch
`services/lab_agent.get_lab_agent()` returns `FakeLabAgent` when `LAB_ADAPTER=fake` (the default) and `AgentClient` when `LAB_ADAPTER=agent` (§11). Pages never check which one is in use: they read `provider` only to show a small "Demo lab" badge.

### 5.2 Mock machine (server side, per session, in memory, D6)
- **Filesystem:** `~/projects/`, `practice.sh`, `notes.md`, `.bashrc`. Edits made in the editor show in `cat`, and `touch` shows in the explorer. Practice home is kept per student and lab across sessions (in memory). Assessment sessions start clean plus the setup script.
- **Shell:** prompt `<first name lowercase>@irep-linux:~$` or `…@irep-k8s:~$`. History, Ctrl+C, Ctrl+L, Tab completion from a fixed list. Unknown commands print `bash: <cmd>: command not found`.
- **Linux:** `ls cd pwd cat echo mkdir touch rm chmod chown whoami id useradd usermod -aG groupadd sudo systemctl status|start|enable uname -a df -h free -m ps aux`, `cat /etc/os-release`, plus `git init|add|commit` (no network).
- **Docker & K8s (kind):** `docker ps|images|run|build|logs|stop`, `kubectl get|describe|apply -f|create deployment|scale|expose|logs|delete`, `helm list`, `kind get clusters`. These change a mock cluster that the Cluster tab, Logs tab and checks read.
- **Checks:** every `CheckType` evaluates the mock state (for example, `k8s_service_port` passes after `kubectl expose … --type=NodePort` with node port 30080). `script` checks run a small allow-listed interpreter (`test -f`, `grep -q`, `id -nG`, `systemctl is-active`) over the mock state, and **never** a real shell.
- Latency 30–80 ms. API restart → open fake sessions become `failed/host_lost`.

### 5.3 Seeds (deterministic, dates relative to today)
`seed/seed_lab_assessments.py` adds three assessments for Priya's batch:
1. **Deploy and expose a web app** (Docker & K8s, open now, 4 tasks, 50 points, 60 min, 3 self-checks).
2. **Users, groups and permissions** (Linux, opens tomorrow, 5 tasks).
3. **Shell scripting basics** (Linux, graded 42/50 with trainer feedback).

It also enables the Linux (Sem 2+) and Docker & K8s (Sem 5+) catalogue items for the demo batches.

### 5.4 Presets
`POST /dev/labs/preset {preset, student_id?}` is mounted only when `ENVIRONMENT` is in `DEMO_AUTH_ENVIRONMENTS` (`core/security.py`), so it never exists in production or on the demo server. It sets the fake agent's behaviour for the next launch or the current session. The web dev panel (same environments only) and Playwright call it.

`happy` · `queue` · `queue-timeout` · `spawn-fail` · `quota-exhausted` · `not-entitled` · `labs-unavailable` · `slow-network` · `terminal-drop` · `expiring` · `idle-warning` · `host-lost` · `trainer-message` · `trainer-stop` · `assessment-not-open` · `assessment-late-start` · `assessment-5-min-left` · `assessment-time-up` · `self-checks-exhausted` · `already-submitted` · `practice-already-running` · `practice-outside-lab-hours` · `practice-while-assessment-open` · `upload-too-large` · `home-quota-full` · `upload-name-clash` · `transfer-off-in-assessment` · `host-lost-in-assessment` · `outage-short-in-assessment` · `trainer-extend-assessment` · `trainer-viewing` · `trainer-view-request`.

`browser-no-folder-link` is a browser condition, so Playwright covers it by deleting `window.showDirectoryPicker` in an init script, not with a server preset.

---

## 6. Screens

All screens are English (`components/labs/copy.ts`), wrapped in `lang="en"`, keyboard-usable, responsive, and have loading skeleton, empty, error-with-retry and offline states. Use AppShell and `components/ui`. The language toggle stays in the header (it changes the rest of the shell).

### 6.1 Virtual Labs (`/student/labs`, screen 29)
- Usage line: "This month: lab time {used} of {quota} min" (practice minutes only, D4/D5).
- **Assigned by your trainer** (only when there are any): cards with environment pill, state pill (Open now: success; Upcoming: neutral; Graded {s}/{t}: violet; Interrupted: warning; Missed: danger) and "Set by … · N tasks · N points · N min once you start", plus the window. Actions: **Start assessment** (action) · **Continue** · **Not open yet** (disabled) · **View result**. Open cards sort first, with a count badge.
- **Practise anytime:** "Your own lab, any time. No trainer, no assessment, no tasks." Linux and Docker & K8s cards show home folder use or last used, **Launch** or **Resume**, and ⋯ → **Download my files**. The other labs' cards are unchanged.
- Banners: labs unavailable; quota used up ("Ask your trainer for more time", which links to the L08 request). Assessments stay startable when the quota is used up.

### 6.1a Practise anytime: rules

| Rule | Behaviour |
|---|---|
| When | Any time. Blocked only by maintenance (banner) or by college lab hours if set ("Available 6 AM – 11 PM") |
| Who | Entitlement from `lock_reason()`: Linux Sem 2+, Docker & K8s Sem 5+ (`min_semester`, `allowed_tracks`). No approval |
| What | Linux: Ubuntu, sudo, systemd. Docker & K8s: Docker engine, **kind**, kubectl, helm. No tasks, checks or scores |
| Limits | Monthly MoU quota (D4). `session_minutes` (120), extend +30 once, idle stop after `IDLE_LIMIT_MIN` (30), warning 5 min before |
| Files | Home kept between practice sessions (Linux 2 GB; Docker & K8s keeps home, resets images, containers and cluster) |
| One lab at a time | Already enforced by `launch()`. "You already have a lab running" → **Go to it** / **Stop it and launch this one** |
| Practice vs assessment | Separate machines and files. Start assessment while practising → "Your practice lab will stop. Your home folder is saved." → **Stop practice and start** |
| Trainer view | Practice shows as **Practice** on the Lab board. Viewing follows rule 6. Never graded |
| Privacy | No keystroke logs, recordings or command history uploads |

### 6.2 Launch progress
A stepper (**Checking access → Queued → Starting lab → Preparing → Ready**) driven by `progress` events. Shows queue position and ETA, "Notify me when ready" after 90 s, Cancel at every stage, a friendly failure text per reason, and Try again. Every start sends an `Idempotency-Key`.

### 6.3 Practice workspace (`/student/labs/sessions/[id]`)
- The sidebar starts collapsed (the existing `irep_sidebar_collapsed` rail).
- **Status bar:** back to Virtual Labs, lab name, Running pill, "Practice · no set exercises", end time and time left, idle rule, CPU/RAM/disk meter, **Extend +30 min**, **Reset machine** (confirm), **Stop** (danger), "Demo lab" badge when `provider='fake'`.
- **File explorer** (240 px): tree, new file, upload, open, rename or delete (confirm), Download all (.zip), and the note "Saved on the lab server".
- **Tabs:** Terminal 1–4 (+), editor tabs (Monaco; Ctrl+S saves; a dot marks unsaved). Docker & K8s also gets **YAML**, **Cluster** and **Logs**.
- **Terminal footer:** connection dot and latency, OS, size, keyboard tips.
- **Overlays:** trainer message banner; viewer banner (rule 6); idle warning dialog; ended overlay (reason, **Download files (.zip)** first, Start again).

### 6.3a Save to my computer

| # | Feature | How | Browsers |
|---|---|---|---|
| 1 | Download file | Explorer ⋯ / editor ⋯ → `GET …/download?path=` | All |
| 2 | Download folder / all (.zip) | Folder ⋯, explorer footer, catalogue ⋯ (`/student/labs/{lab_id}/home/download` with no lab running) | All |
| 3 | Upload files or a folder | Toolbar or drag and drop; `<input multiple>` and `webkitdirectory`; one batch per upload with progress; name clash dialog (Replace / Keep both / Skip) | All |
| 4 | Link a folder on my computer | `showDirectoryPicker({mode:'readwrite'})`, shown only when supported and not in an iframe. **Save to computer** writes files from `/changes`; **Load from computer** uploads new or changed files. The handle is kept in IndexedDB; a badge shows the number of changed files | Chrome / Edge desktop |
| 5 | Keep work on GitHub | Help card with `git init/add/commit/push` | All |

Limits: 10 MB per file, 100 MB and 2,000 files per batch, within the home quota. No symlinks out of home, no device files, names sanitised, uploads only under `~/`. Downloads come only from the student's own home. **All transfer is off during assessments** (tooltip "File transfer is off during assessments"); trainers download submitted files from Results. Transfers run in the background with a toast and Cancel. Only names and sizes are audited, never contents.

### 6.4 Assessment workspace (`/student/labs/assessments/[id]`)
- **Intro:** brief, tasks, time limit, the real time available ("Closes at 5:00 PM — you will have 18 minutes, not 60"; rule 2), and self-checks allowed. **Start** shows "(short time)" under 10 minutes.
- **Status bar:** Assessment pill (violet), title, environment, **countdown** (warning under 10 min, danger under 5; `aria-live` at 10/5/1 min), "Work saves automatically", **Submit for grading** (action; the confirm dialog lists unchecked tasks). No Extend, no Reset.
- **Brief pane** (400 px): set by, batch, points, brief (markdown), task list with the last self-check status (✓ pass, ✕ fail with the trainer's message, — not checked; never colour alone), and **Check my work** ("Checks left: 2 of 3").
- **Tools pane (dark):** terminals, files (no transfer), and YAML / Cluster / Logs for Docker & K8s.
- Banners at 5 and 1 minutes left. At zero the server submits and shows the "Time is up — submitted" overlay with a link to the result. Interrupted overlay (rule 3).
- Copy and paste are allowed. Scripts never reach the browser, and the timer is server-side.

### 6.5 Result
Score, each task's pass/fail with its message, submitted time (auto or manual), trainer feedback, and a "Practise in a free lab" link.

### 6.6 Cluster tab
React Flow graph: Deployment → ReplicaSet → Pods, Service → Pods (by selector), Ingress → Service. Each pod phase shows a colour, an icon and text. Namespace filter. Refreshes every 3 s and pauses when hidden. **Table view** is the accessible alternative and the default in data saver. Clicking a node opens a side panel with summary, read-only YAML and events.

### 6.7 YAML tab
Monaco with `monaco-yaml` and the bundled Kubernetes schema. Templates: Deployment, Service, ConfigMap, Pod, Ingress. **Validate** shows markers in the editor. **Apply** saves the file and pastes `kubectl apply -f <file>` into the active terminal; the student presses Enter.

### 6.8 Lab board (`/trainer/labs`, screen 50)
Title "Lab board", batch selector (from `/trainer/batches`), and tabs **Live · N | Assessments | Access requests (badge) | Usage | Exercises**.

- **Live:** filter chips (All · In assessment · Practice · Idle 15+ min); **+15 min for all** and **Message all**. Table columns: Student, Lab, Doing (Assessment + "2 / 4 tasks", Practice, Submitted 50/50, Interrupted, Lab server lost), Idle (warning over 15), Left, Actions (View / Result / Give retry / Grade from last check).
- **View panel:** name, assessment and time left, "View only" badge, read-only terminal, message box, **+15 min**, **Stop lab** (with optional note). Footer: "Live view only. Nothing is recorded. The student sees that you are viewing." Outside class or assessment time it shows **Ask to view** until the student allows.
- **Assessments:** table (title · tasks · points · time, environment, window, submitted x / batch size, average, status, Edit / Results / Duplicate).
- **Builder:** left column has title, environment, opens, closes, time limit, checks before submit (0–5), brief (markdown), setup script. Right column has the tasks with points, check type (template or custom script, pass = exit 0), parameters or script, fail message, reorder and delete. Actions: **Test it in a lab**, **Run all checks**, **Save draft**, **Publish to batch**. Editing is locked once open (the page says why); use Duplicate instead.
- **Results:** by student (score, time, auto/manual, task chips, feedback, override with reason, download submitted files) and by task (pass-rate bars). CSV export.
- **Access requests:** the existing screen 43 lab queue (`/trainer/approvals/labs`), now also with extra lab time and multi-node requests (L08).
- **Usage:** minutes by student and lab, practice and assessment shown separately, sessions per day, failed launches. Recharts chart with a table alternative.
- **Exercises:** today's SQL/Python progress table.

### 6.9 Admin
Out of scope for v1.6. Admin usage and quotas already exist on 47 (`/admin/usage`, MoU terms). Hosts, releases and the kill-switch need their own spec once the real agent exists.

### 6.10 Notifications
All go through `notify_user()` (in-app now; SMS and email through the outbox; quiet hours respected). Text is English (D1). Types: `lab_ready`, `lab_expiring`, `lab_stopped_idle`, `lab_stopped_by_trainer`, `lab_assessment_assigned`, `lab_assessment_opens_soon`, `lab_assessment_closing_soon`, `lab_assessment_graded`, `lab_assessment_interrupted` (trainer), `lab_deadline_extended`, `lab_view_started`, `lab_view_request`, `lab_request_decided`, `labs_maintenance`.

### 6.11 Flow rules

1. **Idle during an assessment:** no idle stop and no idle auto-submit. Only the deadline or Submit ends an attempt. `cull()` skips `mode='assessment'`. The hard stop is the deadline plus 5 minutes. Trainers still see idle minutes.
2. **Late starters:** `deadline_at = min(started_at + time_limit, closes_at)`, set by the server at Start and never computed on the client. The intro shows the real minutes. Not started by `closes_at` → `missed`; the trainer can give a retry with a new window.
3. **Lab lost:**
   - **Short outage** (container still there, unreachable for 3 minutes or less): the outage time, rounded up, is added to `deadline_at`, with `deadline_extended {by:'outage'}`. The student sees "Connection restored — 2 minutes added".
   - **Lost** (container gone, `host_lost`, or unreachable for more than 3 minutes): the attempt becomes `interrupted`, the clock stops and nothing is graded. The student sees "This won't count against you. Your trainer has been told." The trainer gets a notification and an Interrupted row with **Give retry** (fresh full time, may pass `closes_at`) or **Grade from last check** (only if a self-check exists).
   - Both trainer actions write an audit entry and notify the student.
4. **Quota:** assessment minutes are ledger kind `lab_minutes_assessment` (D5). They are not counted by `usage()` for the quota, not billed by `services/billing.py`, and assessments are never blocked by the quota. They appear separately in the 47 and Lab board usage.
5. **Trainer +15 min:** in an assessment it moves `deadline_at` (even past `closes_at`); in practice it moves `expires_at`. Each one writes an audit entry (`lab.extend`: trainer, student, minutes, reason), notifies the student, and sends `deadline_extended {by:'trainer'}`. The student sees "Arun Kumar added 15 minutes. New end time 4:12 PM."
6. **Viewing (spectate):**
   - The student always sees a persistent banner while a trainer is viewing: an eye icon, "Arun Kumar (trainer) is viewing your terminal" and the start time.
   - No request is needed during an assessment or during the batch's class time (a `SessionItem` for the batch, now within its start/end time). Otherwise the trainer must **Ask to view**; the student answers **Allow / Not now**, and no answer within 60 s means no.
   - Only trainers of the student's batches can view, and only read-only. Nothing is recorded; only the view itself is audited (`lab.view`: who, whom, start, end, mode). Views are listed on **`/student/privacy`** under "Who viewed my labs".
   - **Privacy review before go-live:** the DPDP notice and guardian consent text must cover live viewing for minors. Until then, ship as described: assessment and class time, or with the student's acceptance.

---

## 7. Terminal component

`<LabTerminal sessionId terminalId readOnly? />`
- xterm: JetBrains Mono first, 14 px (user setting 12–18), scrollback 5000, cursor blink.
- Addons: fit (ResizeObserver, 100 ms debounce → `resize`), webgl (DOM fallback on context loss, off in data saver), web-links, search (Ctrl+Shift+F), unicode11.
- Ctrl+Shift+C / Ctrl+Shift+V and right-click to copy and paste; Ctrl+C sends an interrupt. Screen-reader mode setting. **Ctrl+Shift+Esc** moves focus out (no keyboard trap).
- Read-only mode for views. Mobile key bar under 768 px (Tab, Ctrl, Esc, arrows, `|`, `~`, `/`).
- Dispose everything on unmount. **Never log terminal data** (console, analytics, error reporting).

---

## 8. UX rules

### 8.1 Theme (tokens only; `scripts/ui_codemod.py --check` must pass)

| Use | Token |
|---|---|
| Page, cards, lines, text | `canvas`, `surface`, `surface-2`, `line`, `ink`, `ink-soft`, `muted` |
| Sidebar | existing `side-gradient` |
| Links, selected tabs | `brand`, `brand-soft` |
| **Launch, Start assessment, Submit, Publish** | new **`action`** `#0D7F6E` / `action-hover` `#0A6B5D` (white text 4.9:1). The current `teal` `#2BB3A0` fails AA with white text, so it is not used for these buttons |
| Stop, badges | `danger` |
| Pills | `brand-soft/brand` (semester), `success-soft/success` (open/ready), `warning-soft/warning`, `violet-soft/violet` (assessment), `danger-soft/danger`, `surface-2/muted` (neutral) |
| Terminal | new tokens `term-bg` `#1E2235`, `term-chrome` `#171B2B`, `term-line` `#2A3047`, `term-text` `#E2E8F0`, `term-prompt` `#34D399`, `term-path` `#93C5FD` |
| Fonts | Inter (existing), JetBrains Mono (new, `next/font`) |

Add the new tokens to `@theme` in `globals.css`, and add their values to `HEX` (and the terminal ones to `DARK_OK`) in `apps/web/scripts/ui_codemod.py`. Weights: `font-normal/medium/semibold` only; nothing below 12 px.

### 8.2 Rules for every screen
1. Skeleton, empty, error with retry, and offline states on every data view.
2. Unhappy paths are first-class (every preset in §5.4 has a designed state).
3. An error boundary on lab routes, with "Back to Virtual Labs".
4. WCAG 2.2 AA: visible focus, targets ≥ 24 px, colour never the only signal, `aria-live` for timers and check results, dialogs trap focus and close with Esc, axe in e2e.
5. Responsive: split on desktop, stacked on tablet; on phones one pane with `Brief | Terminal | Files` tabs. "Best on a laptop" note for Docker & K8s.
6. Low bandwidth: lazy-load Monaco, React Flow and xterm. A data saver toggle turns off cluster refresh and WebGL and makes the meter refresh every 15 s.
7. Performance: `/student/labs` JS < 200 KB gzipped beyond shared chunks (since 2026-12-15 measured without Next's own router, which the first count included: the check now holds lab routes to 120 KB); first terminal visible < 2 s on the fake agent.
8. Security: tickets in memory only, never in URLs or storage; markdown sanitised; no secrets in `NEXT_PUBLIC_*`; **check params, scripts and setup scripts are never in student responses** (pytest asserts this).
9. Privacy: no keystroke analytics, recording tools or third-party trackers on lab pages.

---

## 9. Testing

**pytest** (`apps/api/tests`). For every route: the happy path, a wrong role (403), and another college or another student (404). Plus:
- deadline maths (rule 2), outage extension and interruption (rule 3), quota exclusion and no billing for `lab_minutes_assessment` (rule 4), extension audit and notification (rule 5), view rules: class time, assessment, ask, 60 s expiry, audit (rule 6);
- `cull()` skips assessments; idempotent start; one lab at a time; `stop_practice` path;
- student payloads never contain `check`, `script`, `params` or `setup_script`;
- transfer refused in assessments; upload limits; path traversal and symlinks refused;
- fake shell parser, mock cluster and every check type;
- terminal ticket: single use, expiry, wrong session, read-only ticket cannot write;
- tagged `@pytest.mark.link("L40" … "L43")` (§13).

**Playwright** (`apps/web/e2e/labs-*.spec.ts`, seeded API, presets via `/dev/labs/preset`, tags `@L40`–`@L43`, axe):
1. Practice: Virtual Labs → Launch Linux → queue → workspace → create file in editor → `cat` shows it → download zip → Stop.
2. Docker & K8s: apply YAML → Cluster tab shows the Deployment.
3. Assessment: Start → self-check 2 pass / 2 fail → fix → self-check → Submit → Result 50/50.
4. `assessment-time-up` auto-submits and shows the overlay.
5. Trainer: build → Test it in a lab → Run all checks → Publish → the student sees it as Upcoming/Open.
6. Trainer live: View → student sees the viewer banner → message → +15 updates the student timer → Stop with note → ended overlay.
7. Every preset renders its designed state.
8. Keyboard-only run of both workspaces; axe reports no serious violations.
9. Mobile (390 × 844) workspaces usable.
10. Practise anytime: second launch → "already running"; Start assessment while practising → confirm → the assessment lab has none of the practice files.
11. Save to my computer: file and folder download; folder upload by drag and drop; name clash; quota full; linked folder writes only changed files (Chromium); Link option hidden when `showDirectoryPicker` is deleted; transfer controls disabled in an assessment.
12. Rules 1–6: idle in an assessment does not stop it; late start shows the shortened time; short outage adds minutes; `host-lost-in-assessment` → Interrupted → Give retry; quota used up still allows an assessment; trainer viewing banner; outside class time Ask to view → student declines.
13. Role guard: a student opening `/trainer/labs` and a trainer opening `/student/labs/sessions/x` are both redirected.

**Gates:** `pytest`, `alembic check` (SQLite and PostgreSQL), `tsc --noEmit`, `pnpm build`, `ui_codemod.py --check`, Playwright, link gate, a fresh api-client (`npm run generate`).

---

## 10. Milestones

Every milestone: routes + pytest + api-client + page + Playwright, all gates green, one commit.

| # | Milestone | Acceptance |
|---|---|---|
| M0 | Foundation | Screen spec `docs/screens/29-50-virtual-labs-and-lab-board.md`; INTERCONNECT rows L40–L43 (`planned`) and screen 50; schema + Alembic revision (§11.4); `services/lab_agent.py` interface + `FakeLabAgent` skeleton; `/dev/labs/preset`; seeds; theme tokens and codemod lists; `components/labs/copy.ts`; new web deps; CLAUDE.md rule 9 exception |
| M1 | Virtual Labs page | §6.1 with assigned and practice sections, all card states and banners |
| M2 | Launch progress | §6.2; idempotent start; cancel; event socket; failure presets |
| M3 | Terminal and fake shell | §4.6 tickets and sockets; Python mock shell and filesystem; `AgentTransport`; `LabTerminal`; reconnect; mobile key bar; read-only |
| M4 | Practice workspace | §6.3 and §6.3a: explorer, editor, extend, reset, stop, idle dialog, ended overlay, all five save options |
| M5 | Docker & K8s tools | Mock cluster; §6.6 Cluster, §6.7 YAML, Logs |
| M6 | Assessment workspace + result | §6.4, §6.5, rules 1–4; self-check, submit, auto-submit (outbox job), interrupted; L40 and L41 `active` |
| M7 | Lab board: Live | §6.8 Live, view panel, rules 3, 5 and 6, message, +15, stop, retry, broadcast, `/student/privacy` list; L42 `active` |
| M8 | Lab board: Assessments | Builder, templates, test run, publish, results, override, CSV, submitted files |
| M9 | Requests, Usage, Notifications | Requests tab on the existing queue (L08 extended), Usage (L43 `active`), §6.10 notifications |
| M10 | Hardening | §8 verified; full e2e; axe; performance budget; `docs/labs/README.md` updated; README screen table and `openapi.json` |

Prompt per milestone:
> "Implement milestone M<n> from docs/labs/LABS_FRONTEND_PLAN.md (v1.6). Follow sections <list>, CLAUDE.md and docs/UI_STANDARDS.md. Use the fake lab-agent only. Stop when the acceptance criteria and all gates pass; summarise what was built and any TODO(plan) items."

---

## 11. Later phase: the real lab-agent (not built now; needs a person's review)

### 11.1 Agent
- A small service on each lab host, reachable **only** from the portal API (WireGuard + mTLS) for control, and from students' browsers only for the terminal sockets, at `wss://labs.<domain>/…` with the hello-frame ticket.
- Spawns one Sysbox container per session (no `--privileged`), on the `internal: true` lab network, with images only from the registry cache. Persistent home volume per student and lab; assessment sessions start clean.
- Serves the terminal protocol (§4.6) through tmux (`tmux attach -r` for views), the file calls (§4.2), the cluster and logs reads, and checks: the script goes over stdin to `docker exec -i … timeout <t> bash -s` and is never written into the container. Rate-limited, audited, and refuses containers that are not lab sessions.
- Start and stop stay outbox events (`lab.start`, `lab.stop`), idempotent.

### 11.2 Portal changes then
- `LAB_ADAPTER` becomes per lab kind. Linux and Docker & K8s use `agent` (`LAB_AGENT_URL`, mTLS certs). Full-Stack and AI Notebook keep `jupyterhub`.
- `core/production.problems()` accepts that combination and still refuses `fake`.
- Extend `tests/test_lab_isolation.py` to the agent's compose and config: no egress, Sysbox only, no Docker socket for students, portal-only control port.
- The Docker & K8s image moves to kind inside Sysbox (already in `infra/labs/images/docker-k8s`). k3s stays an S16 question.

### 11.3 Data model (built in M0 so the stubs are real)
All tables are `TenantModel` (`college_id`) and every FK constraint has a name. Ids are strings like the rest of the schema.

- `lab_sessions` (existing) gains `mode` (`practice|assessment|preview`), `attempt_id`, `idempotency_key`, `extended_min`. `provider` takes `fake|agent`. `status` and `stop_reason` take the values in §4.1.
- `lab_assessments` (id, title, kind, created_by → trainers.id, brief_md, setup_script, opens_at, closes_at, time_limit_min, self_checks_allowed, status, version, last_test_run_ok)
- `lab_assessment_batches` (assessment_id, batch_id)
- `lab_assessment_tasks` (id, assessment_id, ordinal, text_md, points, check_type, check_params JSON, check_script, timeout_sec, fail_message)
- `lab_assessment_attempts` (id, assessment_id, **student_id → students.id**, session_id, started_at, deadline_at, extended_min, outage_min, self_checks_used, state, interrupted_at, resolution `retry|grade_last_check`, retry_granted_by)
- `lab_self_checks` (id, attempt_id, checked_at)
- `lab_submissions` (id, attempt_id, submitted_at, auto, score, total_points, feedback, overridden_by, override_reason, files_key → `services/storage`)
- `lab_task_results` (id, self_check_id or submission_id, task_id, status, message, points)
- `lab_views` (id, session_id, trainer_id, student_id, mode `class|assessment|requested`, requested_at, accepted_at, started_at, ended_at)
- `usage_ledger` gains rows with kind `lab_minutes_assessment` (no schema change).

### 11.4 Side effects
All of these use `record_audit()` and `notify_user()` in the same transaction, with outbox events: publish, start, submit, auto-submit, interrupt, resolve, retry, override, extend, stop by trainer, view start, view request, view end, and file transfer (names and sizes). The auto-submit runs as a scheduled job (Celery beat in production, the dispatcher loop in development) that finds attempts past `deadline_at`.

---

## 12. Definition of done

- M0–M10 accepted; every preset renders its designed state.
- CLAUDE.md definition of done, with the D1 exception: no Tamil in lab screens or lab server text (recorded in CLAUDE.md rule 9).
- No student exercises or hints in these two labs; assessments come only from trainers; practice is always available on its own (§6.1a).
- No keystroke logging; no hard-coded hosts; no tickets in URLs or storage; no check data in student responses.
- The contract (§4) is frozen as **labs v1** once M10 is done. Later changes bump it.

---

## 13. Interconnect (adds to `docs/INTERCONNECT.md`)

### 13.1 New screen
| ID | Screen | Role | Purpose |
|---|---|---|---|
| 50 | Lab board (`/trainer/labs`) | Trainer | Live lab sessions, lab assessments (build, test, publish, results), lab access requests (the 43 queue), lab usage, SQL/Python exercise progress |

### 13.2 New links (`planned` in M0; `active` when their tagged tests pass)
| ID | From | To | Direction | What moves | Trigger | Active in |
|---|---|---|---|---|---|---|
| L40 | 50 Lab board | 29 Virtual labs | One way | A published lab assessment appears under "Assigned by your trainer" | Trainer publishes; opens on schedule | M6 |
| L41 | 29 Virtual labs | 50 Lab board | Both | Up: submission, task results, auto-submit, interruption. Down: feedback, score change, retry, resolution | Submit, time up, lab lost; trainer saves | M6 |
| L42 | 29 Virtual labs | 50 Lab board | Both | Up: live status (mode, tasks passed, idle, time left). Down: message, extend, stop with note, read-only view (visible to the student) | Session events; trainer action | M7 |
| L43 | 29 Virtual labs | 47 Usage and billing, 50 Lab board | One way | Practice minutes (quota, billed) and assessment minutes (`lab_minutes_assessment`, not billed); failed launches | Every session end | M9 |

### 13.3 Existing links extended
| ID | Change |
|---|---|
| L08 | 29 ↔ 43 also carries extra lab time and multi-node lab requests. The Lab board Requests tab reads the same queue |
| L34 | Readiness adds lab assessment scores (weighted like practice tests). Practice never feeds it (D9) |
| L35 | The college sees lab assessment averages and lab hours as aggregates only |
| L36, L38, L39 | Unchanged |

### 13.4 Who sees what
| Data | Student | Parent | Trainer | College | IREP staff |
|---|---|---|---|---|---|
| Lab assessment score | Own, with task details | Own child, one line ("2 of 3 lab assessments passed"), after consent | Own batches, full detail | Averages by batch or branch | Inside a support session only |
| Practice activity | Own | No | Own batches: live status and minutes | Total hours | Inside a support session only |
| Lab files | Own | No | Submitted assessment files, own batches | No | No |
| Lab views of me | Own list on `/student/privacy` | No | Own views | No | Audit (48) |

### 13.5 Release rules (adds to INTERCONNECT §5.1)
- A lab assessment reaches students only after the trainer publishes it and its open time arrives (L40).
- A score change, retry or interruption resolution takes effect only after the trainer saves it, with an audit entry and a notification (L41).
- Extra lab time and multi-node labs start only after approval in 43 (L08).

### 13.6 Still to confirm with the client
1. Screen 50 as a separate screen (D7).
2. Lab assessment scores feed readiness (D9).
3. Parents see one line and colleges see averages (§13.4).
4. Assessment minutes are not billed (D5).
5. Live viewing wording in the DPDP notice and guardian consent (rule 6), after legal review.
