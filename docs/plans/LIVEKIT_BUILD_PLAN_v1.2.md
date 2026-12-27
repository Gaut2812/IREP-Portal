# IREP Live Classes on LiveKit: End-to-End Build Plan

**Version:** v1.2 · 22 Dec 2026 · **Owner:** Mohan Arumugam, AIDART Technologies
**Executor:** Claude Code, in the repo `Gaut2812/IREP-Portal`
**Based on:** commit `44ff071` (master, 15 Dec 2026). Pull the latest first; if a file below has changed, trust the code and update this plan.
**Save in the repo as:** `docs/plans/LIVEKIT_BUILD_PLAN_v1.2.md`

---

## 1. Summary

LiveKit is the chosen engine for live classes (screens 07 and 08). **Do not start from zero: about half is already in the repo.** Joining, camera, mic, screen share, signed attendance webhooks and trainer moderation work in development. This plan fixes the defects in that code, then adds what is missing: a production media server, recording, multi-process realtime, and load testing.

| Part | State | Work here |
|---|---|---|
| Join tokens, webhook, end class, moderation API | Built, 10 tests pass | Fix 6 defects (PR 1, PR 2) |
| Classroom UI (`LiveKitStage.tsx`) | Built | Small wiring fixes only (PR 4). No redesign |
| Dev media server (`infra/livekit`) | Built, on old v1.9 | Upgrade (PR 0) |
| Realtime updates with 2 API processes | Missing | Build (PR 3) |
| Production media server, TURN, HTTPS | Template only, not deployable | Demo uses LiveKit Cloud (PR 5A). Build for classes (PR 5B) |
| Recording and playback | Missing (S3 storage is a stub) | Build (PR 6, PR 7) |
| CI with real media, load test, go-live checks | Missing | Build (PR 8) |

**Two stages.** *Demo:* one or two people, video on LiveKit Cloud's free plan, portal and labs on the free Oracle (OCI) server, ₹0. *Class release:* real 60-student classes on a separate media server. Build the demo first; the same portal code is used for both.

**Demo done means:** a trainer and one or two students hold a class from different networks while a Linux and a Docker lab run on the same server.

**Class release done means:** a trainer and 60 students hold a one-hour class inside the portal, on campus Wi-Fi with UDP blocked, and attendance is correct at the end. Recording follows as the last step.

---

## 2. Decisions

Claude Code uses the default unless the owner changes it here.

| # | Decision | Default in this plan | Who confirms |
|---|---|---|---|
| D1 | Engine | LiveKit: Cloud free plan for the demo, self-hosted (Apache-2.0) for real classes. Teams and OpenVidu code stays in place but is not developed | Decided |
| D2 | Provider setting | One platform-wide setting. The old "P6 per-college switch" is **dropped**, because colleges have no role in the portal | Owner |
| D3a | Media server for the **demo** | **LiveKit Cloud, free Build plan.** Portal and labs stay on the OCI server, with one or two lab users at a time | Decided |
| D3b | Media server for **real classes** | Its own VM. Oracle Cloud preferred, for free outbound data (section 3) | Owner, before the class release |
| D4 | What a recording contains | **Trainer's voice, trainer's camera and the shared screen only.** No student face, voice, name or chat, because some students are minors | Owner, with a DPDP/legal check |
| D5 | When recording starts | Trainer presses Record and confirms. Never automatic. **Off in the demo** | Owner |
| D6 | How long recordings are kept | 180 days (`RECORDING_RETENTION_DAYS`) | Owner |
| D7 | Student camera and mic | Off when joining (already built) | Decided |
| D8 | Class size to design for | Demo: 3 people in one class. Class release: 60 students, 2 classes at once, 1 recorded at a time | Demo decided; class release: owner |

---

## 3. Hosting and cost

### 3.1 Demo: LiveKit Cloud, free

LiveKit runs the media server, so the OCI server carries no video, needs no extra ports and uses no extra memory.

| Free plan limit (per month) | One demo: 3 people, 30 minutes | Demos a month |
|---|---|---|
| 5,000 participant-minutes | 90 minutes | **About 55** |
| 50 GB data | About 0.8 GB (estimate) | About 65 |
| 100 people connected at once | 3 | - |

Rules:
- **The limit is hard.** When the minutes run out, joins fail until the next month. Check the usage page the day before a demo.
- Development and CI use the local Docker server, not Cloud, so testing does not use up the minutes.
- Demo accounts only. Video passes through LiveKit's servers, so no real students.
- No recording in the demo. Show a prepared sample video on screen 08.
- **Not for real classes.** One 60-student hour uses 3,660 minutes and about 46 GB.

**Labs on the OCI server (12 GB):** portal, sign-in, JupyterHub and system use about 5.6 GB. One Docker lab (3 GB) and one Linux lab (0.5 GB) leave about 2.9 GB. Run at most two labs at once, only one of them Docker.

The labs spec (D11) also describes the OCI server as the pilot for real students. This plan treats it as **demo only**. When real classes start, move to section 3.2.

### 3.2 Class release: separate media server

LiveKit's software is free, but a 60-student class needs its own VM, which the free allowance does not cover.

**The main running cost is data, not CPU.** Estimate: each student receives about 1.7 Mbps (shared screen, small trainer video, audio), which is about 0.77 GB per hour. A 60-student class uses **about 46 GB per class-hour**. PR 8 replaces this estimate with a measurement.

| Option | Data for one 60-student class-hour | Fits |
|---|---|---|
| **Oracle Cloud VM (recommended)** | ₹0: 10 TB a month is free, about 217 class-hours | Pilot, and production even if the portal moves to AWS |
| AWS Mumbai VM | About US$5 (about ₹460) at US$0.109 per GB, after 100 GB free a month | Only if everything must be on AWS |
| LiveKit Cloud free plan | One class uses about 3,660 of the 5,000 monthly minutes and 46 of the 50 GB | Demo only. The cap is hard: joins fail once it is used up |

**VM size to start with (estimate, confirm by load test):**

- Without recording: 4 vCPU / 8 GB.
- With one recording at a time: 8 vCPU / 16 GB. LiveKit recommends at least 4 CPU and 4 GB for each recorder.
- For two recordings at once: move the recorder to a second VM. Do not share.

---

## 4. Target architecture (class release)

In the demo, LiveKit Cloud takes the place of the whole media VM. There is no recorder or bucket. The browser and the API connect to the Cloud project address, and Cloud sends the signed webhooks to the portal.

```
 Student / trainer browser
   │  HTTPS: join, chat, polls, Q&A           │  WSS + WebRTC: audio, video, screen
   ▼                                          ▼
 PORTAL VM                                  MEDIA VM
 ┌───────────────────────────────┐          ┌──────────────────────────────────────┐
 │ Caddy → web, api (2 processes)│          │ Caddy with layer-4 module on 443     │
 │ worker + beat ── outbox ──────┼─ HTTPS ─▶│   live.<domain> → livekit :7880      │
 │ Valkey: queue + realtime      │          │   turn.<domain> → livekit :5349      │
 │ PostgreSQL                    │◀─ signed─│ livekit-server   Valkey (local)      │
 └───────────────────────────────┘  webhook │ egress (recorder) ───────┐           │
                                            └──────────────────────────┼───────────┘
 Screen 08 player ◀── short-lived signed link ── S3-compatible bucket ◀┘ MP4
```

Rules that do not change (`CLAUDE.md`): tokens are minted only by the API; attendance comes only from signed webhooks; every call to LiveKit goes through the outbox after commit; every trainer action is audited; every query is tenant-scoped.

---

## 5. Defects to fix first

Items marked **Proven** were reproduced on commit `44ff071` with a temporary test. Items marked **Read** come from reading the code.

| ID | Defect | Effect | Evidence | Fixed in |
|---|---|---|---|---|
| B1 | The webhook requires `User.college_id == session.college_id`. Shared-program classes belong to the platform tenant, while students keep their own college | **Everyone in a shared-program class is marked Absent.** Mute, remove and spotlight also return 404 for them | Proven: webhook returned `applied: false` | PR 1 |
| B2 | Join and leave events are paired per user, not per connection | A student whose network drops and reconnects is closed by the *old* connection's late "left" event. Stayed 60 minutes, recorded 20, **Absent** | Proven | PR 1 |
| B3 | `room_finished` before the scheduled end is ignored, and nothing checks again later | If the class ends early and the trainer does not press End, **attendance is never written** | Proven: no attendance row, `finalized = False` | PR 1 |
| B4 | A removed student can call join again and get a new token | "Remove" does not hold | Proven: rejoin returned 200 | PR 2 |
| B5 | `LiveMeeting.is_recording` defaults to `True` | The red REC badge shows on every class although nothing is recorded | Proven | PR 2 |
| B6 | Production containers set no timezone (so UTC), but class times are saved as local time | In production the join window would be about 5 h 30 min off | Read: no `TZ` in `infra/prod` or `api.Dockerfile` | PR 1 |
| B7 | `services/realtime.py` works inside one process; production runs 2. The Valkey version is described but not written | Chat, polls and hands reach only some users at once; the rest wait for the 5 s poll | Read | PR 3 |
| B8 | Two separate raise-hand buttons: LiveKit data messages and the `/hand` API | The trainer sees two different hand lists | Read | PR 4 |
| B9 | Spotlight shows a banner but never changes the main video | The feature does nothing on LiveKit | Read | PR 4 |
| B10 | Chat, polls, Q&A and attendance are `hidden lg:flex` | **Students on phones cannot use them** | Read | PR 4 |
| B11 | The production notes send TURN on 443 through Caddy, but the repo's Caddy image has no layer-4 module | TURN fails, so campuses that block UDP get no video | Read | PR 5B |
| B12 | `/media/...` loads the whole file into memory and does not support seeking | Not usable for one-hour videos | Read | PR 6 |

---

## 6. Rules for Claude Code

1. Read `CLAUDE.md`, `apps/web/AGENTS.md`, `docs/deploy/LIVEKIT.md` and this plan before each PR.
2. One PR at a time, in the order of section 8, on branch `feat/livekit-prN-<name>`. Stop after each PR and wait for review.
3. For each defect, write the failing test first, then the fix.
4. Do not redesign the classroom. Use the existing UI kit and tokens. The UI redesign is a separate plan.
5. New UI text goes in both `en.json` and `ta.json` (`test_locale_parity.py` enforces it).
6. Each schema change gets an Alembic revision that passes on SQLite and PostgreSQL. Current head: `0049_lab_view_one_pending`. Name every constraint.
7. Never commit secrets. Never put storage or API keys in an outbox payload or a log.
8. Never deploy, open firewall ports, create cloud resources or change DNS. Write the files and the runbook; a person runs them (section 9).
9. Do not guess LiveKit field names. Check docs.livekit.io and the installed SDK's types.
10. Reuse links L04, L06 and L36 for test tags. No new link IDs are needed.

**Checks before every PR is called done:**

```bash
cd apps/api
python -m alembic upgrade head && python -m alembic check
python -m pytest tests -q && python -m pytest ../workers/tests -q
cd ../web
pnpm exec tsc --noEmit && pnpm test:unit && python scripts/ui_codemod.py --check src && pnpm build
# when routes or models changed:
cd ../../packages/api-client && npm run generate
```

`IMPLEMENTATION_STATUS.md` lists older failures in the full suite. Record the failures on master in PR 0; no later PR may add one.

---

## 7. Build steps

### PR 0: Baseline and upgrade

**Tasks**
1. Copy this plan into `docs/plans/`. Run the full checks and save the list of existing failures in the PR description.
2. Pin the versions: `livekit/livekit-server:v1.14.1`, `livekit/egress:v1.15.0`, `livekit-client` 2.26.x. Confirm that both image tags exist and that they support the VM's CPU type (Arm or x86). Never use `latest`.
3. Read the server release notes from v1.10 to v1.14. Known change: v1.13.8 removed the old Prometheus setting.
4. Update `CLAUDE.md` rule 10 and "Current state", `docs/screens/07-08-...md` and `apps/api/.env.example`: LiveKit is the chosen engine, Teams is no longer the target, and the P6 per-college switch is dropped.

**Accept when**
- `docker compose -f infra/livekit/docker-compose.yml up -d` starts, and `screen07-livekit.spec.ts` passes against the new server (command in `docs/deploy/LIVEKIT.md`).

---

### PR 1: Correct attendance (B1, B2, B3, B6)

**Files:** `services/livekit.py`, `services/live_class.py`, `routers/live.py`, `models/schema.py`, `apps/workers/irep_workers/celery_app.py`, `infra/prod/docker-compose.yml`, migration `0050_live_attendance`

**Tasks**
1. **B1.** Add `class_member(db, session, user_id) -> User | None` in `services/live_class.py`. It returns the user only if they may attend this class, reusing `student_batch_content(SessionItem, student, allow_unassigned=True)` and `trainer_session_scope(trainer)`. Use it in the webhook, `moderate_participant` and `spotlight`, in place of the college comparison. A user outside the class still gets 404.
2. **B2.** Add `JoinEvent.participant_sid` (String(64), nullable). Save it from `participant.sid`. In `user_presence`, build intervals per `participant_sid` and let `covered_minutes` merge them. A user is "in the room" if any of their connections is open. Apply the same rule to the participant list in `build_state`. Rows without a sid behave as they do today.
3. **B2.** Check whether v1.14 sends `participant_connection_aborted`. If it does, treat it as "left" for that sid.
4. **B3.** Add `services/live_class.finalize_due(db, now)` for started, unfinalised LiveKit meetings:
   - past the scheduled end and nobody in the room: set `ended_at` to the last "left" time and finalise;
   - 30 minutes past the scheduled end and still occupied: queue `livekit.end_room` and finalise;
   - audit as `live.auto_finalize`. Running it twice changes nothing.

   Run it every 60 s from Celery beat (`irep.live.finalize_due`) and through `outbox.on_tick` in development.
5. **B6.** Set `TZ: Asia/Kolkata` for api, worker, beat and migrate in `infra/prod` and `infra/demo`. Add a start-up check to `core/production.py` that the UTC offset is +05:30. Confirm the image contains timezone data.
6. Move the webhook's database work off the event loop (`run_in_threadpool`).

**Tests**
- Shared-program student joins: presence counts, and finalise marks Present.
- Student from another batch: webhook ignored.
- Reconnect with out-of-order events (join A, join B, left A, left B): full minutes.
- Two devices at once: minutes are not doubled.
- Everyone leaves at minute 55, End not pressed: attendance exists after the sweep.
- A manual override survives the sweep.

---

### PR 2: Moderation that holds, honest REC badge (B4, B5)

**Files:** `routers/live.py`, `services/livekit.py`, `services/outbox.py`, `models/schema.py`, `LiveKitStage.tsx`, locales, migration `0051_live_moderation`

**Tasks**
1. **B4.** Add `LiveMeeting.removed_user_ids` (JSON list). `remove` adds the user, and join then returns 403 "The trainer removed you from this class". Add a `readmit` action and a "Let back in" button in the trainer's participant list.
2. **B4.** An old token still works after removal. If `participant_joined` arrives for a removed user, queue `remove` again. Also shorten the join token to 10 minutes: expiry affects only the first connection. Update the token test.
3. **B5.** Change the `is_recording` default to `False`, and set it to `False` on existing LiveKit rows. Only the recorder's status changes it (PR 6). The seeded demo class may keep its value.
4. **Speed.** Today a mute waits for the 2 s outbox poll. Add `outbox.kick(event_id)`, called after commit, which sends a Celery task for that one event (in development, wakes the thread). The poll stays as the safety net. The outbox rule still holds.
5. **Late mutes.** Drop a `mute` event older than 30 s, so a retry cannot mute someone much later.
6. **Mute all.** Replace one event per student with one `livekit.mute_all` event: a single `ListParticipants`, then mute the students' open mics.

**Tests**
- Removed student: join 403. Readmitted: 200. Old token used: removed again.
- New meeting: `is_recording` is false.
- 60 students: mute-all writes one event, and the trainer is never muted.
- A student calling any trainer action: 403.

---

### PR 3: Realtime across processes (B7)

**Files:** `services/realtime.py`, `core/config.py`, `core/production.py`, `infra/prod/docker-compose.yml`, `app/live/[sessionId]/page.tsx`

**Tasks**
1. Write `ValkeyHub` with the same `publish`, `subscribe` and `unsubscribe` methods, using Valkey pub/sub. Select it with `REALTIME_ADAPTER=valkey` and `REALTIME_URL`. It reconnects by itself, and a Valkey outage must not break an API request.
2. Let the worker publish too, so the classroom updates after a sweep or a recording event.
3. `core/production.py`: require `REALTIME_ADAPTER=valkey`.
4. Reduce load. Today every message makes every client refetch the full state, on top of a 5 s poll. In the classroom page:
   - group refetches (300–800 ms, random delay);
   - while the WebSocket is open, poll every 20 s; when it is closed, every 5 s;
   - reconnect the WebSocket with backoff.

**Accept when**
- With `--workers 2`, a chat message reaches clients on both processes in under 1 s.
- `loadtest/live_class.py` (new, same style as `load_api.py`) simulates 60 students with chat and a poll: p95 for `GET /live/{id}` under 500 ms, no errors.

---

### PR 4: Classroom wiring (B8, B9, B10)

No visual redesign.

**Tasks**
1. **B8.** Keep one raise-hand, using the `/hand` API (stored, ordered, survives a reload). Remove the LiveKit data-message version and its duplicate button. Tiles show hands from the class state. Update the e2e test.
2. **B9.** Pass the spotlight user to `LiveKitStage`. Main view order: screen share, then spotlight, then trainer.
3. **B10.** Below the `lg` width, show Chat, Poll, Q&A and Attendance as tabs in a bottom sheet with an unread dot. Same components, new container.
4. **Data use.** Students publish at most 360p. Screen share is 1080p at up to 15 fps, with text kept sharp. Hide the share button where the browser has no `getDisplayMedia` (most phones).
5. **Clear errors.** Separate messages for camera blocked, no device, room not reachable, removed by the trainer, and class ended.

**Tests (Playwright)**
- At 390 × 844: open chat, vote in a poll, see attendance.
- One hand button; the trainer sees it once.
- Spotlight changes the main video.

---

### PR 5A: Demo on LiveKit Cloud

**Files:** `ops/livekit_check.py`, `infra/prod/.env.example`, `infra/demo/.env.example`, `infra/demo/docker-compose.yml`, `infra/demo/Caddyfile`, `docs/deploy/LIVEKIT_DEMO.md`

**Settings** (a person fills in the real values in `.env`):

```bash
LIVE_CLASS_ADAPTER=livekit
LIVEKIT_URL=https://<project>.livekit.cloud
LIVEKIT_WS_URL=wss://<project>.livekit.cloud
LIVEKIT_API_KEY=<from the Cloud project>
LIVEKIT_API_SECRET=<from the Cloud project>
```

**Tasks**
1. Pass these settings through in both compose stacks. No provider-specific code: the portal must not know whether it talks to Cloud or our own server.
2. The demo stack's gate returns 401 for `/api/*` without its cookie. Exempt `/api/v1/webhooks/livekit`, which is protected by its own signature. Otherwise attendance never arrives.
3. Check that Cloud webhooks pass the existing signature check, using the same API key in the webhook setting.
4. `ops/livekit_check.py` (style of `teams_check.py`): address reachable, keys accepted (`ListRooms`), webhook address answers 401 to an unsigned call.
5. Run the API with one process (`--workers 1`), because PR 3 is not built yet.
6. Limit lab starts to two at once, one of them Docker.
7. `LIVEKIT_DEMO.md`: create the project, set the webhook, fill in `.env`, run the check, day-before checklist including remaining minutes, how to switch to another server.

**Accept when**
- The LiveKit tests still pass on the local Docker server.
- After a person sets it up: a laptop on Wi-Fi and a phone on mobile data see and hear each other for 30 minutes, mute and End work, and attendance is written, while one Docker lab and one Linux lab run.

---

### PR 5B: Class-release media server (B11) — infra, needs a person's review

**Files:** `infra/livekit/prod/` (`docker-compose.yml`, `livekit.yaml.tmpl`, `egress.yaml.tmpl`, `caddy/`, `.env.example`, `render-config.sh`, `check.sh`), `ops/livekit_check.py`, `ops/golive_check.py`, `docs/deploy/LIVEKIT.md`. Remove the old `livekit.prod.yaml`. Skip this PR until the class release is approved.

**Tasks**
1. Run LiveKit's own generator (`docker run --rm -it -v$PWD:/output livekit/generate`) in a scratch folder. Use its Caddy layer-4 and TURN layout as the reference. Commit templates only, never its keys.
2. Compose services: `livekit` (host network), `valkey` (127.0.0.1 only, password), `caddy` with the layer-4 module (`live.` and `turn.` names on 443, automatic certificates), and `egress` under a `recording` profile with CPU and memory limits. Log rotation and `restart: unless-stopped` for all.
3. `livekit.yaml`: `use_external_ip: true`, TURN on, webhook to `https://<portal>/api/v1/webhooks/livekit`, `max_participants: 120`, Prometheus metrics on a private address only.
4. The API and workers use `LIVEKIT_URL=https://live.<domain>`, so port 7880 is never public.
5. Firewall list for the runbook:

| Port | Open to | Purpose |
|---|---|---|
| 80/tcp, 443/tcp | Internet | Certificates, signalling, TURN over TLS |
| 7881/tcp | Internet | Media over TCP when UDP is blocked |
| 3478/udp | Internet | TURN over UDP |
| 50000–60000/udp | Internet | Media |
| 22/tcp | Office IP only | Administration |
| 7880, 6379, 5349, metrics | Closed | Internal only |

   On Oracle Cloud, open ports in **both** the VCN security list and the VM's own firewall (Ubuntu images block by default).
6. Extend `ops/livekit_check.py` from PR 5A: webhook secret matches, certificate valid for both names, server clock within 5 s. Call it from `golive_check.py` when LiveKit is the adapter.
7. Runbook: install, upgrade, rollback, rotate keys, "video does not connect" steps.

**Accept when**
- `docker compose config` is valid, the templates render with test values, and a script test proves no `CHANGE_ME` remains.
- After a person deploys: `check.sh` passes, and a call works with UDP blocked in the client firewall.

---

### PR 6: Recording backend

**Files:** `services/storage.py`, `services/recording.py` (new), `services/livekit.py`, `routers/live.py`, `routers/student.py`, `core/config.py`, `core/production.py`, `requirements.txt`, worker beat, migration `0052_live_recording`

**Tasks**
1. **Storage.** Implement `S3Storage` with boto3 for any S3-compatible bucket, plus `signed_url(key, expires)`. Add `get_recording_storage()` with its own settings (`RECORDING_S3_ENDPOINT`, `_BUCKET`, `_REGION`, `_ACCESS_KEY`, `_SECRET_KEY`). **Only live recordings use S3.** Certificates and reports stay on local disk, so `STORAGE_ADAPTER` does not change. Use MinIO in development.
2. **Schema (`Recording`).** Add `egress_id` (unique, nullable), `storage` (`local` or `s3`, default `local`), `started_at`, `error`, `expires_on`. Statuses: `starting`, `recording`, `processing`, `ready`, `failed`, `over_quota`, `expired`.
3. **API (trainer only, audited).** `POST /live/{id}/recording/start` and `/stop`. Start returns 409 if the class is not live, recording is off, one is already running, or the storage quota (L36) is full.
4. **Outbox.** `livekit.egress_start` calls `StartRoomCompositeEgress` with the custom template (PR 7), MP4, 720p, 15 fps, about 1 Mbps (about 0.5 GB per hour). The token needs `roomRecord`. Storage keys live in the recorder's config, never in the request. Before starting, call `ListEgress`, so a retry never starts a second recording.
5. **Webhooks.** Handle `egress_started`, `egress_updated` and `egress_ended`. **These events carry `egressInfo.roomName`, not `room.name`, and today's handler reads only `room.name`.** Large numbers arrive as strings, and duration is in nanoseconds.
   - Complete, or stopped by a limit: save size and duration, check the quota, set `ready`, notify the batch.
   - Failed or aborted: set `failed` with the reason and tell the trainer.
   - Over quota: set `over_quota` and delete the file through the outbox.
6. **Playback.** For `storage = s3`, `GET /student/recordings/{id}/url` returns a 15-minute signed bucket link (seeking works, and the API does not carry the video). Add the same for the trainer's own classes.
7. **Sweeps.** Every 5 minutes, check recordings stuck in `starting` or `processing` against `ListEgress`. Every night, delete files past `expires_on`.
8. **Settings.** `LIVE_RECORDING_ENABLED=false` by default. When it is on, `core/production.py` requires the S3 settings.

**Tests**
- Start, webhook, `ready`, student gets a signed link; a student from another batch gets 404.
- Double start: one recording. Repeated webhook: no change. Bad signature: 401.
- Over quota, failed recorder, stuck recording and expiry.
- No key appears in any outbox payload.

---

### PR 7: Recording UI and template

**Tasks**
1. **Template page** `app/egress/live/page.tsx`, using `@livekit/egress-sdk`. Shows the screen share large with the trainer's camera in a corner, or the trainer full-screen. Plays **only the trainer's audio**. Never shows student video, audio, names or chat. It reads the URL and token from the recorder's query, calls no portal API, is `noindex`, and shows nothing without a valid token. Exempt `/egress/*` and its static files from the demo gate.
2. **Trainer controls.** A Record button with a confirmation ("Your voice, camera and shared screen will be recorded"), then a timer and Stop. The state comes from the server.
3. **Notice to students.** Real REC badge, a banner when recording starts, and the same notice in the lobby for late joiners.
4. **Screen 08.** "Processing" and "Failed" states. Library and player stay as they are.
5. **`docs/INTERCONNECT.md`.** Add the notifications `live.recording_ready` (students) and `live.recording_failed` (trainer).

**Accept when**
- In a test class where a student speaks with the camera on, the MP4 contains no student voice, face or name. A person watches this file before release.

---

### PR 8: CI, load test and go-live

**Tasks**
1. **CI.** New job `livekit-media`: start the dev LiveKit container, run the LiveKit specs in Chromium with test devices. Make sure the container can reach the API on the runner for webhooks. Keep Playwright traces on failure.
2. **Media load test** `loadtest/livekit_room.md` with `lk load-test`, run from a different machine:

```bash
lk load-test --url wss://live.<domain> --api-key <key> --api-secret <secret> \
  --room load-1 --video-publishers 2 --audio-publishers 1 --subscribers 60 --duration 15m
# then two rooms at once, then two rooms with one recording
```

3. Record the results: CPU, memory, packet loss, GB sent. Replace the estimates in section 3.
4. **Monitoring.** Alerts for media VM down, CPU over 80% for 5 minutes, certificate under 14 days, failed outbox events of type `livekit.*`, failed recordings.
5. Update `docs/deploy/LIVEKIT.md`, `README.md` and `CLAUDE.md` with the true final state.

**Go-live targets (class release; the demo uses the PR 5A checks)**

| Check | Target |
|---|---|
| 60 students + trainer, 60 minutes | No disconnect caused by the server |
| Media VM CPU, 2 classes + 1 recording | Under 70% |
| Packet loss (load test) | Under 1% |
| Join click to first video | Under 5 s for 95% of joins |
| Mute click to muted | Under 3 s for 95% |
| Attendance against a manual list | 100% match for the test class |
| UDP blocked | Video still works |
| Android Chrome, iPhone Safari, Windows Chrome and Edge | Join, hear, see the shared screen, chat |

---

## 8. Order and dependencies

```
DEMO           PR 0 → PR 1 → PR 2 → PR 4 → PR 5A → (person sets up Cloud) → demo to colleges
CLASS RELEASE  PR 3 → PR 5B → (person deploys) → PR 8 → go live
RECORDING      PR 6 → PR 7 → repeat the PR 8 load test with recording
```

- **Demo:** 5 pull requests, ₹0 hosting. PR 5A is mostly settings.
- **Class release:** real classes with recording off.
- **Recording:** last, after the owner's DPDP check.
- **Later, not in this plan:** Whisper transcripts, AI summaries and chapters, breakout rooms, a second media server, using this engine for mock interviews (36/37).

**Rollback:** each meeting keeps the provider it was created with. To stop using LiveKit, set `LIVE_CLASS_ADAPTER` to another working provider and restart the API and workers; new classes then use it. Teams has not been tested against a real tenant yet, so until it is, keep a manually created Teams link per batch as the emergency backup.

---

## 9. What people must do

| # | Task | Needed before |
|---|---|---|
| H1 | Confirm D2; later D3b and D8, then D4 to D6 | Demo; class release; recording |
| H2 | Confirm where the API runs on public HTTPS. LiveKit's webhooks must reach it; the Vercel site alone is not enough | Demo |
| H3 | Create the media VM and DNS records for `live.` and `turn.` | PR 5B deploy |
| H4 | Generate the LiveKit key and secret (`openssl rand -hex 32`) and put them in both `.env` files | PR 5B deploy |
| H5 | Open the firewall ports listed in PR 5B | PR 5B deploy |
| H5a | Create a free LiveKit Cloud project. Put its URL, key and secret in the portal's `.env`. Set its webhook to `https://<API address>/api/v1/webhooks/livekit` | Demo |
| H6 | Create a private bucket with a key limited to it | PR 6 deploy |
| H7 | Review every PR; `infra/` and migrations need extra care | Each merge |
| H8 | Test on real campus Wi-Fi with one batch | Class release |
| H9 | Approve the recording notice and retention period (DPDP) | Turning recording on |

---

## 10. Prompts for Claude Code

**First session**

```text
Read CLAUDE.md, apps/web/AGENTS.md, docs/deploy/LIVEKIT.md and
docs/plans/LIVEKIT_BUILD_PLAN_v1.2.md completely.
We are building live classes on LiveKit. Much of it exists, so do not rewrite working code.
Do PR 0 only. Follow the rules in section 6.
First tell me which plan statements no longer match the current code.
Then implement, run every check in section 6, and stop with a summary: files changed,
test results, existing failures on master, and anything a person must do.
Do not deploy anything and do not commit secrets.
```

**Each later session** (change N)

```text
Read CLAUDE.md and docs/plans/LIVEKIT_BUILD_PLAN_v1.2.md. The previous PR in section 8 is merged.
Do PR N only, following section 6.
For every defect listed in this PR, write the failing test first, show it failing,
then fix it. Run all checks. Stop and report: files changed, tests added, results,
and any part of the "Accept when" list you could not verify here.
```

**Review session** (use a new session, before merging)

```text
Review the open PR N against docs/plans/LIVEKIT_BUILD_PLAN_v1.2.md. Do not change code.
Look for: missing tenant checks, LiveKit calls inside a request transaction,
secrets in payloads or logs, handlers that are not safe to repeat, missing audit entries,
and tests that would still pass if the fix were removed.
List findings by severity with file and line.
```

---

## 11. Sources

- LiveKit self-hosting: deployment https://docs.livekit.io/home/self-hosting/deployment/ · ports https://docs.livekit.io/realtime/self-hosting/ports-firewall/ · VM guide https://docs.livekit.io/transport/self-hosting/vm.md · recorder https://docs.livekit.io/transport/self-hosting/egress/
- Recording templates: https://docs.livekit.io/transport/media/ingress-egress/egress/custom-template/
- LiveKit Cloud free limits: https://docs.livekit.io/deploy/admin/quotas-and-limits/ · https://freetiertracker.com/s/livekit-cloud/
- Oracle free tier: https://infoq.com/news/2026/07/oracle-cloud-free-tier-limits/ · https://www.oracle.com/cloud/free/
- AWS data transfer: https://aws.amazon.com/ec2/pricing/on-demand/ (US$0.109/GB for Mumbai is from an AWS re:Post question; confirm before budgeting). Rupees at ₹92.50 per US dollar, as in the IREP GPU cost guide.

## 12. Version history

| Version | Date | Change |
|---|---|---|
| v1.0 | 22 Dec 2026 | First version, based on a review of commit `44ff071` |
| v1.1 | 22 Dec 2026 | Added a free demo stage on the existing OCI server for one or two users (3.1, PR 5A), moved the separate media server to the class release (PR 5B), new order in section 8 |
| v1.2 | 22 Dec 2026 | Demo video moved from the OCI server to LiveKit Cloud's free plan (D1, D3a, 3.1, PR 5A) |

## 13. Notes from PR 0 (22 Dec 2026)

Checked against the code on `feat/livekit-pr0-baseline` (from `44ff071`). Where this section and the text above differ, this section wins.

### 13.1 Plan statements that no longer match the code or other decisions

| # | Plan says | Code or decision says | Resolution |
|---|---|---|---|
| N1 | §6 rule 5: new UI text goes in `en.json` and `ta.json` | Owner decision 2026-12-21: only the parent portal is bilingual; the classroom is English only | New classroom text is English. Because `test_locale_parity.py` still needs the key in both files, the `ta.json` value is the English text until the owner decides otherwise. No new `_ta` API variants |
| N2 | PR 6: only recordings use S3, through `get_recording_storage()` | `docs/screens/07-08-...md` §7 says recordings go through `services/storage.get_storage()` | Follow the plan (separate recording storage); update the spec in PR 6 |
| N3 | PR 5B: Valkey local to the media VM | The screen spec says Valkey from the main stack | Follow the plan |
| N4 | PR 5B: `max_participants: 120` | `infra/livekit/livekit.prod.yaml` sets 300 and uses the TURN layout from v1.9 | The template is replaced in PR 5B; left as is in PR 0 |
| N5 | PR 1 task 3: check whether v1.14 sends `participant_connection_aborted` | It is sent since v1.9.1 and unchanged up to v1.14.1 | PR 1 handles it as "left" for that sid |
| N6 | B6 names the containers' timezone | Also `services/livekit._event_time` converts webhook timestamps with the process's local zone | The `TZ` fix in PR 1 covers both; add a test for it |
| N7 | PR 8: a CI job runs the LiveKit specs | No workflow mentions LiveKit today | Confirms PR 8 is needed |
| N8 | §6 rule 6: head `0049_lab_view_one_pending` | Matches | - |

### 13.2 Versions

- `livekit/livekit-server:v1.14.1` (16 Dec 2026) and `livekit/egress:v1.15.0` both exist for amd64 and arm64 (OCI A1 is arm64).
- `livekit-client` pinned to `~2.26.3` (the newest 2.26.x).

### 13.3 Server release notes v1.10 to v1.14.1 that touch this repo

- v1.13.8 removed top-level `prometheus_port` (use the `prometheus:` block); v1.13.6 refuses a partial Prometheus config. Our configs set none.
- v1.12.0 and v1.13.0: TURN no longer relays to private IPs by default and needs credentials with a TTL; v1.13.10 refuses TCP relays. Relevant to PR 5B.
- v1.14.0 (security release): `publish=` suffixes refused, track source must match its kind, webhook delivery times out after 10 s per attempt, hidden participants not counted. Our join token and SDK use are compatible; the 10 s timeout makes PR 1 task 6 (webhook off the event loop) more important.
- v1.13.6 removed `UpdateEgress` and expanded room details in webhooks. PR 6 must read field names from the installed SDK and protocol types.

### 13.4 Baseline failures (PR 0, Windows dev machine, working tree with the uncommitted trainer-portal work)

No later PR may add a failure to this list.

- **API, run with `LIVE_CLASS_ADAPTER=fake`:** 868 passed, 21 failed, 7 skipped. Failures: `test_billing::test_generate_issue_and_pay_with_the_right_money`, `test_foundation::test_cohort_matches_mockup_figures`, `test_labs_v15_board::test_two_view_requests_at_the_same_moment_share_one_row`, `test_openvidu::test_attendance_comes_from_signed_webhooks`, `test_phase4_college_parent::test_certificate_holders_guards`, `test_portfolio::test_get_student_portfolio_success`, `test_s16_dpdp::{test_staff_records_date_of_birth, test_self_service_requests}`, `test_screen24_coding::{test_run_sample_code_success, test_run_sample_code_empty_code}`, `test_screen24_execution::{test_zero_hidden_leak_in_rest_responses, test_real_execution_error_logged_on_server_only}` (local `.env` points at a Judge0 VM that was off), `test_screen_02_settings::test_scoped_student_access_requires_current_support_session`, `test_screen_12_dashboard::{test_dashboard_payload_from_rows, test_why_score_breakdown_sums_to_score}`, `test_screen_13_trainer_dashboard::test_dashboard_schedule_and_support_table`, `test_screen_15_parent_view::{test_overview_for_priya_matches_pdf_card, test_tamil_overview}`, `test_screen_19_college_overview::test_semester_filter`, `test_screen_30_sprint_board::test_students_cannot_skip_review_and_completed_tasks_are_locked`, `test_screen_37_38_39::test_drives_guard_role_and_college`.
- **The failing set changes between runs** (shared demo data and the date). With the local `.env` (`LIVE_CLASS_ADAPTER=openvidu`), `test_screen_09_attendance::test_class_ended_on_07_shows_75_percent_rule_on_09` also fails (503, no OpenVidu server). Run the suite with `LIVE_CLASS_ADAPTER=fake`.
- `tests/test_screen_07_livekit.py`: 10 passed.
- Workers: 3 passed.
- Web: `tsc --noEmit` passed; UI standards check passed; `pnpm build` passed; lab bundle check OK. Unit: 377 tests passed, but 2 files fail to load (`VirtualLabsHome.test.tsx`, `LabBoard.test.tsx`: `Plus_Jakarta_Sans is not a function`, from the uncommitted trainer theme's `next/font` import).
- Migrations: `alembic upgrade head` and `alembic check` pass on a fresh SQLite database. PostgreSQL not run here.
- Not verified here: Docker was not running, so the dev server on v1.14.1 and `screen07-livekit.spec.ts` (the PR 0 "Accept when") still need a run.

## 14. Notes from PR 5B (22 Dec 2026)

- Task 1: Docker was not running on the build machine, so `livekit/generate` was not run. The layout was taken
  from the generator's source instead (github.com/livekit/deploy: `generate/templates/caddy.go`, `docker.go`,
  `redis.go`, `production.go`, `production_egress.go`; `caddyl4/Dockerfile`) and LiveKit's `config-sample.yaml`.
- Caddy: built in this repo (`infra/livekit/prod/caddy/Dockerfile`, Caddy 2.11.4 + caddy-l4, as LiveKit's
  `livekit/caddyl4` does) so the version is pinned here; JSON config, so the YAML adapter plugin is not needed.
  caddy-l4 itself is not pinned to a commit yet: the reviewer should pin it.
- Metrics: `prometheus.port` (the old top-level `prometheus_port` was removed in v1.13.8). LiveKit has no
  documented bind address for it, so it stays closed in the firewall.
- Task 6 "webhook secret matches": the portal cannot read the media server's config. `render-config.sh` writes
  one pair into both `keys` and `webhook.api_key`; `ops/livekit_check.py` proves the server accepts that pair
  (ListRooms) and that the portal accepts a webhook signed with it.
- Not verified: no media VM, DNS or certificates exist; `caddy validate` on the rendered config runs in CI only
  (`LIVEKIT_CADDY_IT=1`); a call with UDP blocked needs a deployed server.

## 15. Notes from PR 6 (22 Dec 2026)

- Egress names were read from the generated protobuf code in `@livekit/protocol` 1.56.0 (apps/web) and LiveKit's
  Python server SDK: `/twirp/livekit.Egress/{StartRoomCompositeEgress,ListEgress,StopEgress}`, grant
  `roomRecord`, `EgressInfo.fileResults[].size` (bytes) and `.duration` (nanoseconds), statuses
  `EGRESS_STARTING` ... `EGRESS_LIMIT_REACHED`. LiveKit now marks StartRoomCompositeEgress as deprecated in
  favour of StartEgress; it still works, and moving is a follow-up with the PR 7 template.
- `video_bitrate` 900 and `audio_bitrate` 64 are kbps (about 0.43 GB an hour); confirm the file size in PR 8.
- Recorder bucket config: `storage.s3` {access_key, secret, region, endpoint, bucket} from the egress README;
  `force_path_style` is not documented there and is not set.
- Added `recordings.started_by` (not in the task list) so a failure can tell the trainer who pressed Record.
- Start refuses without `RECORDING_TEMPLATE_URL`: LiveKit's default layout would record students' faces (D4).
- Tests were written alongside the code in this PR, not before it.
- Not verified: no real recorder, bucket or MinIO; PostgreSQL `alembic check`.

## 16. PR 7 notes (recording UI and template)

- Template `apps/web/src/app/egress/live/page.tsx` with `@livekit/egress-sdk` 0.2.1 (pinned exact). Names checked
  in its `dist/index.d.ts` (`getLiveKitURL`, `getAccessToken`, `setRoom`, `startRecording`) and in
  `livekit-client` 2.26.3 types (`autoSubscribe`, `setSubscribed`, `Track.Source` values).
- D4 is enforced by subscription, not by hiding: the page connects with `autoSubscribe: false` and subscribes only
  to tracks of participants whose signed join-token metadata has `role: "trainer"`. Unit tests:
  `components/live/recordingLayout.test.ts`.
- `startRecording()` runs once a trainer track is on screen, or after 5 s with a dark screen.
- Class view: `GET /live/{id}` now has `recording` (`on` for everyone; `available` and `active` for the trainer).
  Screen 08 rows have `recording_state`. Locale keys are English in both files (classroom is English only).
- `/egress/*` and `/_next/static/*` skip the demo password gate.
- Not verified: Playwright not run here (port 8000 was held by another app); no real recorder, so the accept test
  (a person watches the MP4 of a class where a student speaks with the camera on) is still open.

## 17. Merge with master (2026-12-26) and OpenVidu removal

- Merged `origin/master` (SIBI's training workflows, labs, interview rooms). Our migrations moved after SIBI's
  `0063_lab_coding`: `0064_live_attendance`, `0065_live_moderation`, `0066_live_recording`.
- OpenVidu removed (owner decision): adapter, webhook, member links, `services/provider_recordings.py`,
  `OPENVIDU_*` settings, the stage component, `docs/deploy/OPENVIDU.md`. `0067_remove_openvidu` drops
  `live_meeting_members`, `recordings.provider_recording_id` and `sessions.record_class` (drops data: review
  before running on a database that ever used OpenVidu).
- SIBI's syllabus recordings now use LiveKit recordings (`egress_id`): in a training-program class the trainer
  previews and publishes the replay (students do not see it before); in an academic class it is released when
  ready, as in PR 6. Interview rooms run on LiveKit; `class_member` admits only the interview's student and
  trainer. Interview recording is off (it recorded the student; D4 allows trainer-only recordings).
- Join tokens stay at 10 minutes and never outlive an interview.
- Trainer pages: SIBI's versions were taken (they carry new features and API shapes); the Fernly shell, theme
  and settings stay. The Fernly page layouts from commit 295953e can be re-applied on top.

## 18. Presence sync (2026-12-27)

- Found while checking the demo on LiveKit Cloud: Cloud cannot call an API on a developer's computer, so no
  join reached attendance, the trainer's "In class" list stayed empty and spotlight had no one to pick.
  A lost webhook in production would do the same to one student.
- `livekit.sync_presence` (every `LIVEKIT_PRESENCE_SYNC_SECONDS`, default 20; beat `irep.live.presence_sync`,
  outbox tick `live.presence_sync` in development) compares `ListParticipants` with the open connections and
  writes the missing "joined" (LiveKit's `joinedAt`) and "left" (when noticed) rows, source `livekit`,
  keyed by `participant_sid`. Webhooks for a connection the sync already wrote are ignored, and the other way
  round. Removed students are removed again (one `moderate` event per new connection). Ended or finalized
  classes and other adapters are not asked; LiveKit errors skip the round.
- Webhook verification allows 60 s of clock difference (this PC was 17 s ahead). Needs a person's review
  (auth-adjacent), as does the new Celery beat entry.
- `ops/livekit_check.py`: in development the default webhook address is the API (`127.0.0.1:8000`, not
  `PUBLIC_BASE_URL`, which is the web app), a localhost webhook is `warn`, a new `presence_sync` line fails
  when the sync is off, and the clock hint covers Windows.
- The real-media spec (`LIVEKIT_E2E=1`) no longer skips attendance and spotlight on Cloud
  (`LIVEKIT_E2E_NO_WEBHOOKS` is gone); tests: `tests/test_live_presence_sync.py`.
