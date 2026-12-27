# Live classes on LiveKit (open source)

`LIVE_CLASS_ADAPTER=livekit` puts audio, video and screen share inside the portal's live classroom
(screen 07). **LiveKit is the chosen engine for live classes** (`docs/plans/LIVEKIT_BUILD_PLAN_v1.2.md`):
LiveKit Cloud's free plan for the demo, self-hosted LiveKit (Apache-2.0, no licence fee) for real classes.
The Teams adapter stays in the code but is not developed further; a meeting keeps the provider it
was created with. OpenVidu was removed on 2026-12-26 (migration `0067_remove_openvidu`).

Versions (pinned, never `latest`): `livekit/livekit-server:v1.14.1`, `livekit/egress:v1.15.0` (recording,
not used yet), `livekit-client` 2.26.x. Both images are published for amd64 and arm64.

Status: works end to end in development (Playwright against a real server). **Production is not
deployed yet**: the media node, TURN and the firewall rules below need a person's review.

## How it works

1. Join (`POST /sessions/{id}/join`) returns a token minted by the API: room
   `irep-{college_id}-{session_id}`, identity `users.id`. Trainers can moderate and share their
   screen; students get camera and mic, and screen share only when the trainer allows it.
2. LiveKit calls `POST /api/v1/webhooks/livekit` (JWT signed with the API secret, carrying the
   body's sha256). `participant_joined/left` (and `participant_connection_aborted`, as a leave)
   become join events, paired per connection (`participant.sid`), so a reconnect is not cut short by
   the old connection's late "left". Only members of the class count (`live_class.class_member`):
   students of its batch, also in shared-program classes, and its trainers. `room_finished` after
   the scheduled end finalizes attendance (75% rule). Retries are deduplicated by the webhook id;
   the handler runs off the event loop (LiveKit gives up after 10 s). Webhook signatures allow 60 s of
   clock difference (`livekit.WEBHOOK_CLOCK_LEEWAY`).
   **Presence sync** (`livekit.sync_presence`, Celery beat `irep.live.presence_sync`; the API's outbox
   thread in development): every `LIVEKIT_PRESENCE_SYNC_SECONDS` (20) it reads `ListParticipants` for
   each live room and writes the joins and leaves no webhook brought (a lost webhook, or LiveKit Cloud
   calling an API on a developer's computer). Rows are keyed by connection, so a later webhook for the
   same join is not counted twice. A leave the sync notices is stamped when it notices it (at most one
   interval late). LiveKit calls happen with no database session open; if LiveKit is down the round is
   skipped. Turn off with `LIVEKIT_PRESENCE_SYNC=false`.
3. A sweep (`live_class.finalize_due`, Celery beat `irep.live.finalize_due` every 60 s; the API's
   outbox thread in development) finalizes classes nobody ended: empty after the scheduled end,
   ended at the last "left"; still occupied 30 minutes after it, the room is closed. Audited as
   `live.auto_finalize`; manual attendance overrides are kept.
4. Class times are stored as naive college-local time, so every app container runs with
   `TZ=Asia/Kolkata` (`infra/prod`, `infra/demo`; `tzdata` in the image) and `core/production.py`
   refuses to start on any other UTC offset.
5. Ending the class, mute, remove and screen-share permission go through the outbox
   (`livekit.end_room`, `livekit.moderate`) to LiveKit's RoomService. All are audited.
6. Moderation that holds: "Remove" adds the student to `live_meetings.removed_user_ids`, so join answers
   403 until the trainer presses "Let back in" (`readmit`). Join tokens last 10 minutes; if an older
   token still connects, the `participant_joined` webhook queues the removal again. Mute all is one
   `livekit.mute_all` event (one `ListParticipants`, then the students' open mics; trainers never).
   A mute older than 30 s is dropped. Trainer actions call `outbox.kick()` after commit, so the worker
   runs that event at once (`irep.outbox.dispatch_one`); the 2 s poll stays the safety net.
7. The REC badge shows only when `is_recording` is true, which only the recorder will set (PR 6).
8. Classroom (`components/live/LiveKitStage.tsx`): one raise-hand, the stored `/hand` API (tiles show hands from the
   class state; no LiveKit data messages). Main view: a shared screen, then the spotlighted person, then the trainer
   (`stageLayout.pickMain`). Students publish at most 360p, the trainer's camera 540p; a shared screen keeps the
   browser's 1080p capture at up to 15 fps with `contentHint: "text"` (no resolution is set: Safari 17 would capture
   low). The share button is hidden where the browser has no `getDisplayMedia`. Below the `lg` width, chat, poll,
   Q&A and attendance are tabs in a bottom sheet with an unread dot (`components/live/PanelSheet.tsx`).
   Separate messages for a blocked camera, no device, a device in use, a room that cannot be reached, removal by
   the trainer and the end of the class.

## Development

```bash
docker compose -f infra/livekit/docker-compose.yml up -d      # LiveKit on :7880, UDP 52000-52100
cd apps/api
LIVE_CLASS_ADAPTER=livekit venv/Scripts/python -m uvicorn main:app --port 8000
```

The defaults in `core/config.py` match `infra/livekit/livekit.dev.yaml` (dev-only key). Webhooks go
to `host.docker.internal:8000`. For a local binary, point webhooks to the loopback API port.
Each meeting keeps the provider it was created with. Use a new test session.

### Isolated Chromium check

Start the media server only. Stop any other local web and API servers on the test ports.
Use the CI development environment and an absolute `DATABASE_URL` for a disposable seeded
SQLite database. The Playwright server copies it and creates a new class. In apps/web run

```bash
pnpm build
PLAYWRIGHT_ISOLATED_SERVERS=1 LIVE_CLASS_ADAPTER=livekit LIVEKIT_E2E=1 pnpm exec playwright test e2e/screen07-livekit.spec.ts --project=chromium
```

Chromium supplies test camera and microphone streams. The LiveKit server handles media,
webhooks, screen permission, mute and room closure. The student interface stays English
with a legacy Tamil preference. The second case verifies parent exclusion. When connecting
to separately hosted test servers, set `LIVEKIT_E2E_SESSION` to a new assigned session.

## Media server for real classes (plan v1.2 PR 5B)

Files: `infra/livekit/prod/`. LiveKit's own generator (`livekit/generate`, source in github.com/livekit/deploy)
is the reference for the layout: Caddy with the layer-4 module takes 443 for two names and ends TLS, so TURN
over TLS gets through campus firewalls that block UDP (defect B11). A person does every step below; nothing in
the repo creates the VM, DNS records or firewall rules.

**VM.** Its own VM, never the portal or database host. Start with 4 vCPU / 8 GB without recording, 8 vCPU /
16 GB with one recording at a time; confirm with the PR 8 load test. Oracle Cloud is the plan's choice (10 TB
of data a month free; a 60-student class-hour is about 46 GB). Ubuntu 24.04, Docker with Compose v2, NTP on.

**DNS.** Two A records to the VM's public IP: `live.<domain>` and `turn.<domain>`.

**Firewall.** Open these in **both** the cloud firewall (on Oracle Cloud: the VCN security list) **and** the
VM's own firewall (Oracle's Ubuntu images block everything in iptables by default):

| Port | Open to | Purpose |
|---|---|---|
| 80/tcp, 443/tcp | Internet | Certificates, signalling (`live.`), TURN over TLS (`turn.`) |
| 7881/tcp | Internet | Media over TCP when UDP is blocked |
| 3478/udp | Internet | TURN over UDP |
| 50000-60000/udp | Internet | Media |
| 22/tcp | Office IP only | Administration |
| 7880, 5349, 6379, 6789, 9090 | Closed | Internal only (LiveKit API, TURN behind Caddy, Valkey, metrics, recorder health) |

### Install

```bash
git clone <repo> /opt/irep && cd /opt/irep/infra/livekit/prod
cp .env.example .env && chmod 600 .env     # fill in the domains, a new key pair and a Valkey password
./render-config.sh                          # writes rendered/ (owner-only); refuses CHANGE_ME and weak values
docker compose build && docker compose up -d
./check.sh                                  # on the media VM
```

Then on the portal VM, in `infra/prod/.env`:

```bash
LIVE_CLASS_ADAPTER=livekit
LIVEKIT_URL=https://live.<domain>          # through Caddy: 7880 is never public
LIVEKIT_WS_URL=wss://live.<domain>
LIVEKIT_API_KEY=<same as the media VM>
LIVEKIT_API_SECRET=<same as the media VM>
LIVEKIT_TURN_DOMAIN=turn.<domain>
```

`docker compose up -d`, then `docker compose run --rm api python ops/livekit_check.py --turn-domain
turn.<domain>`. It checks the keys (ListRooms), that the webhook reaches the API and accepts calls signed
with this pair, both certificates, and that the two clocks agree within 5 s. `ops/golive_check.py` runs the
same checks when the adapter is `livekit`. Last, a test class with UDP blocked on one laptop (below).

Recording: `docker compose --profile recording up -d` starts the recorder (4 CPU, 6 GB limit). Where the files
go is PR 6.

### Upgrade

1. Read the LiveKit server and egress release notes from the current version to the new one.
2. Change the image tags in `infra/livekit/prod/docker-compose.yml` (and `infra/livekit/docker-compose.yml`
   for development) in a PR; run the API tests and, with Docker, `pnpm exec playwright test` with `LIVEKIT_E2E=1`.
3. Between classes: `git pull && docker compose pull && docker compose up -d && ./check.sh`.
   Running classes drop for a few seconds; the browser reconnects.

### Roll back

`git checkout <previous tag> -- infra/livekit/prod && ./render-config.sh && docker compose up -d && ./check.sh`.
The certificates are kept in the `caddy_data` volume.

### Rotate the keys

1. Make a new pair (`echo "API$(openssl rand -hex 6)"`, `openssl rand -base64 36`).
2. Between classes: put it in the media VM's `.env`, `./render-config.sh && docker compose up -d`.
3. At once, put it in the portal's `.env` and `docker compose up -d` there; then `ops/livekit_check.py`.
   Join tokens signed with the old pair stop working (they last 10 minutes anyway).

### Video does not connect

Work down the list; each step rules out one layer.

1. `./check.sh` on the media VM, `ops/livekit_check.py` on the portal. Fix any FAIL first.
2. Browser console on the failing device: a `wss://live.<domain>` error means DNS, the certificate or 443;
   a peer-connection (ICE) failure after the socket connects means media ports.
3. Media ports: the cloud firewall **and** the VM firewall (`sudo iptables -L INPUT -n`; on Oracle images the
   default REJECT rule must come after the new ACCEPT rules). UDP 50000-60000 and TCP 7881.
4. Networks that block UDP (most campuses): the browser falls back to TCP 7881, then TURN over TLS on
   `turn.<domain>:443`. Test on a laptop with outbound UDP blocked (for example
   `New-NetFirewallRule -DisplayName "block udp test" -Direction Outbound -Protocol UDP -Action Block` on
   Windows, remove it after): join a class, video must still work.
5. `use_external_ip`: the VM must find its public IP by STUN. If `docker compose logs livekit` shows a private
   IP as the node IP, set the public IP explicitly (look up the exact `rtc` key in LiveKit's config reference
   for v1.14.1 before adding it to `templates/livekit.yaml.tmpl`), then re-render.
6. Clock: `timedatectl` on both VMs; tokens and webhooks fail when they disagree.

## Upgrade notes (v1.9 to v1.14.1)

Read from the server changelog; nothing in this repo used the removed or changed features.

- v1.13.8 removed the top-level `prometheus_port` key (metrics now go under a `prometheus:` block).
  v1.13.6 refuses to start with a partial Prometheus config. Our configs set no metrics yet.
- v1.12.0 / v1.13.0: TURN no longer relays to private IPs by default, and TURN credentials must
  carry a TTL. v1.13.10 refuses TCP relays. The built-in TURN of the production template is redone
  in PR 5B.
- v1.14.0 (security release): `publish=` suffixes on `/rtc` are refused; a track whose source does
  not match its kind is rejected; webhooks time out after 10 s per attempt (our handler must stay
  fast); `NumParticipants` no longer counts hidden participants. Our join token sets no `publish`
  suffix and no agent grant, and tracks are published through the SDK's camera/mic/screen helpers.
- `participant_connection_aborted` exists since v1.9.1 and is unchanged; PR 1 handles it.

## Recording (plan v1.2 PR 6 and 7)

Off unless `LIVE_RECORDING_ENABLED=true`. Decisions: the trainer presses Record (D5, never automatic, off in the
demo); the file holds only the trainer's voice, camera and shared screen (D4: `RECORDING_TEMPLATE_URL`, the
class template from PR 7; without it the API refuses to start); files are kept 180 days (D6,
`RECORDING_RETENTION_DAYS`).

- **Bucket.** Any S3-compatible bucket (Oracle Object Storage's S3 API, AWS S3, MinIO in development). The
  recorder uploads with the write key in `infra/livekit/prod/.env` (`RECORDING_S3_*`, rendered into
  `egress.yaml`); the portal's `RECORDING_S3_*` key only signs 15-minute read links, so it needs read access only.
  Keys never travel in a request, an outbox event or a log. Other files stay on `STORAGE_ADAPTER=local`.
- **Flow.** `POST /live/{id}/recording/start` (trainer, audited; 409 if the class is not live, recording is
  off, one is running, or the college's storage (L36) cannot hold the rest of the class at about 0.5 GB an
  hour) -> outbox `livekit.egress_start` (ListEgress first, so a retry never starts a second recorder) ->
  webhooks `egress_started` / `egress_updated` / `egress_ended` -> `ready` (the batch is told), `failed` (the
  trainer is told) or `over_quota` (file deleted). `POST .../recording/stop` stops it; ending the class does too.
- **Playback.** `GET /student/recordings/{id}/url` and `GET /trainer/recordings/{id}/url`: a 15-minute signed
  bucket link, so the browser seeks and the API never carries the video (B12; the local `/media/` path is
  still used for the seeded demo files).
- **Sweeps.** Every 5 minutes `irep.recording.sweep_stuck` settles recordings whose webhook was lost; every
  night at 02:15 `irep.recording.expire` deletes files past `expires_on` (the row stays as `expired`).
- **Production.** `core/production.py` refuses recording without LiveKit, the bucket settings or the
  template, and needs https:// for both.

### Recording screens and template (PR 7)

- **Template.** Set `RECORDING_TEMPLATE_URL=https://<portal domain>/egress/live`. The recorder's own browser opens
  it with `?url=&token=`; the page (`apps/web/src/app/egress/live/page.tsx`, `@livekit/egress-sdk` 0.2.1)
  subscribes only to tracks of participants whose join-token metadata says `trainer`
  (`components/live/recordingLayout.ts`): shared screen large with the camera in a corner, or the camera
  full-screen, plus the trainer's microphone and screen audio. Student tracks are never subscribed. It shows no
  names or chat, calls no portal API, is `noindex`, and stays empty without a token. On the demo server
  `/egress/*` and `/_next/static/*` skip the password gate (`infra/demo/Caddyfile`).
- **Trainer.** Record (only when the server says it is available) -> confirmation ("Your voice, camera and
  shared screen will be recorded") -> "Starting recording..." -> timer and Stop -> "Saving recording...". All of it
  comes from `GET /live/{id}` `recording` (`on`; for the trainer also `available` and `active`).
- **Students.** REC badge and a banner while the recorder runs (it follows the recorder's report, not the
  button), and the same notice in the lobby for late joiners. Screen 08 rows show "Recording processing" or
  "Recording failed" (`recording_state`).
- **Before release (a person does this):** record a test class where a student speaks with the camera on and
  watch the MP4: no student voice, face or name may appear.

## Realtime across API processes (plan v1.2 PR 3)

The production API runs two processes. Classroom messages (chat, polls, hands, "ended") go through Valkey
pub/sub (`REALTIME_ADAPTER=valkey`, `REALTIME_URL` on database 2; set in `infra/prod/docker-compose.yml`), so a
message sent on one process, or by a Celery worker after the end-of-class sweep, reaches sockets on both.
`core/production.py` refuses to start without it. If Valkey is down, requests still work: sockets on the same
process get the message directly, and the rest catch up on their next poll. The classroom page refetches once
300-800 ms after a burst of messages and polls every 20 s while its socket is open (5 s when it is not).

Load test (local or staging only): `venv/Scripts/python loadtest/live_class.py --session <id> --students 60
--accounts <50 demo logins>`; targets: GET /live p95 under 500 ms, socket delivery p95 under 1 s.

For a demo on LiveKit Cloud instead of this server, see [LIVEKIT_DEMO.md](LIVEKIT_DEMO.md).
