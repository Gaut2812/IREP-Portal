# Virtual Labs WebSocket contract (v1 draft)

Companion to `labs.openapi.yaml`. Plan v1.5 sections 4.3–4.5 plus the contract fixes agreed on 2026-12-12.
Every message is parsed with zod on the client (`src/features/labs/api/schemas.ts`); unknown or malformed
messages are dropped and reported as a `notice`, never thrown.

## 1. Session event channel

`{wsBase}/lab-sessions/{sessionId}/events`, where `wsBase` is the labs API base with `http` swapped for `ws`.
Auth: the first text frame is `{"t":"hello","ticket":"…"}`, using a ticket from the session (never in the URL).
Server to client only, JSON text frames:

```ts
| { t: 'state'; session: LabSession }
| { t: 'progress'; stage: 'checking_access'|'queued'|'starting'|'preparing'
      |'mounting_datasets'|'starting_kernel'|'starting_cloud'|'applying_setup'|'ready'; detail?: string }
| { t: 'timer'; expiresAt: string }
| { t: 'resources'; cpuPct: number; memMb: number; diskMb: number;
    kernelMemMb?: number; cloudResourceCount?: number; cloudChanged?: boolean }
| { t: 'trainer_message'; from: string; text: string }
| { t: 'deadline_extended'; deadlineAt: string; addedMin: number; by: 'trainer'|'outage'; trainerName?: string }
| { t: 'attempt_interrupted'; reason: 'host_lost' }
| { t: 'spectate_started'; trainerName: string; linkId: string; startedAt: string }
| { t: 'spectate_ended'; linkId: string }
| { t: 'view_request'; requestId: string; trainerName: string; note?: string; expiresAt: string }
| { t: 'broadcast'; from: string; text?: string; addMinutes?: number }
| { t: 'auto_submit_warning'; secondsLeft: number }            // assessment: at 300 and 60
| { t: 'submitted'; result: SubmissionResult; auto: boolean }  // assessment
| { t: 'notice'; level: 'info'|'warn'|'error'; message: string }
| { t: 'idle_warning'; idleMin: number; stopsAt: string }       // practice: at 15 min idle; keepalive or input clears it
| { t: 'kernel_died'; kernelId: string; reason: 'oom'|'crash' }  // AI Notebook
```

AI Notebook and Cloud (2026-12-14, `docs/labs/AI_NOTEBOOK_AND_CLOUD_LABS_PLAN.md` §4): the four new `progress`
stages; `resources.kernelMemMb` (AI Notebook: the RAM bar turns amber at 80 % and red at 95 %);
`resources.cloudResourceCount` (Cloud: the Console tab badge) and `cloudChanged` (a terminal command changed the
cloud, so the Console tab refreshes at once); `kernel_died` for the out-of-memory card. A running notebook cell
counts as activity for the idle stop.

Design pass (2026-12-12): `idle_warning` for the "Still there?" dialog.

Changes from v1.5: `deadline_extended.trainerName` (for "Arun Kumar added 15 minutes"),
`spectate_started.startedAt` (shown in the student's banner), `view_request.expiresAt` (the 60 s window).

Fallback: when the socket is down, poll `GET /lab-sessions/{id}` every 5 s.

## 2. Terminal: agent path (`adapter: 'agent'`, later)

1. `POST /lab-sessions/{id}/terminals` returns a `TerminalGrant`. Always use its `wsUrl`.
2. First text frame `{"t":"hello","ticket":"…","cols":120,"rows":32}`.
3. Terminal data is binary frames. Control is JSON text:
   - client: `{"t":"resize","cols","rows"}`, `{"t":"ping","ts"}`, `{"t":"ack","bytes"}` every 64 KB received
   - server: `{"t":"ready","readOnly":bool}`, `{"t":"pong","ts"}`, `{"t":"notice",…}`, `{"t":"exit","code","reason"}`
4. Ping every 20 s for the latency badge. Reconnect with a fresh ticket, jittered backoff 0.5 s → 10 s,
   give up after 2 min and show Reconnect.

## 3. Terminal: Jupyter path (`adapter: 'jupyterhub'`, pilot)

Terminado protocol, JSON text arrays:
- client `["stdin", data]`, `["set_size", rows, cols]`
- server `["stdout", data]`, `["setup", {}]`, `["disconnect", code]`

Socket `wss://<portal-domain>/user/<name>/terminals/websocket/<terminalName>` (from `wsUrl`).
Latency: `GET /user/<name>/api/status` every 20 s. Reattach by terminal name on reconnect.

## 4. Spectate (trainer, read-only)

`POST /lab-sessions/{id}/spectate-links` returns a `SpectateLink` with `readOnly: true`.

Rules the client enforces (risk 3):
- The trainer view uses `SpectateTransport`, which has **no send path**: no `stdin`, no binary frames,
  no `resize` that changes the student's terminal. A unit test asserts nothing but the hello frame is sent.
- Agent path: the server's `ready` frame must carry `readOnly: true`; otherwise the client closes the socket
  and shows "Live view unavailable".
- Jupyter path: the server-side terminal runs `tmux attach -r -t main`; the first `setup` must be followed by
  output within 10 s, else the client closes and shows "Live view unavailable".
- A `503 SPECTATE_READONLY_UNAVAILABLE` from the POST shows the same message. The client never falls back to
  a normal terminal.

## 5. Notebook kernel (AI Notebook)

1. `POST /lab-sessions/{id}/kernels` returns a `KernelGrant`. Always use its `wsUrl`; reattach after a reload by
   sending the `kernelId` back.
2. Messages are the **Jupyter messaging protocol 5.3**, one JSON text frame per message, each with `channel`
   (`shell`, `iopub`, `stdin`, `control`), `header`, `parent_header`, `metadata` and `content`. The client sends
   `execute_request`, `complete_request`, `inspect_request` and `kernel_info_request` on `shell`; it reads
   `status`, `stream`, `display_data`, `execute_result`, `error` and `execute_input` on `iopub`, and the replies on
   `shell`. `input_request` (Python's `input()`) is answered with an empty string and a notice in v1.
3. **Agent path:** the first text frame is `{"t":"hello","ticket":"…"}`; the server answers `{"t":"ready"}`, then
   Jupyter messages follow. **Jupyter path:** the Jupyter Server kernel channel
   `wss://<portal-domain>/user/<name>/api/kernels/<kernelId>/channels` (from `wsUrl`), no hello.
4. Restart and interrupt are REST calls (`…/kernels/{kernelId}/restart`, `…/interrupt`) so they work while the socket
   is down. Reconnect as for terminals; cells that were running keep running on the lab.
5. Output safety (decision D6): the client shows `text/plain`, `image/png`, `image/jpeg`, `image/svg+xml`
   (sanitised) and `text/html` (sanitised: tables and simple tags). It never runs `application/javascript` or
   widget output.
6. The trainer's read-only notebook view does not use a kernel: it polls `GET /trainer/lab-sessions/{id}/notebook`
   every 5 s.
