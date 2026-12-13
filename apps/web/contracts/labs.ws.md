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
| { t: 'progress'; stage: 'checking_access'|'queued'|'starting'|'preparing'|'ready'; detail?: string }
| { t: 'timer'; expiresAt: string }
| { t: 'resources'; cpuPct: number; memMb: number; diskMb: number }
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
```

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
