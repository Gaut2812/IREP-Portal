# Demo live classes on LiveKit Cloud

The public demo server (`infra/demo`) can draw real audio and video in `/live/[id]` by using a LiveKit Cloud
project instead of our own media server. This is for demos only. Real classes use the self-hosted server in
[LIVEKIT.md](LIVEKIT.md). The portal code is the same for both: only the five `.env` values below change.

A person does every step here. Nothing in the repo creates the Cloud project, the keys or the webhook.

## 1. Create the Cloud project

1. Sign in at <https://cloud.livekit.io> and create a project (for example `irep-demo`).
2. **Settings → Project**: copy the **Project URL**. It looks like `wss://irep-demo-xxxx.livekit.cloud`.
3. **Settings → API keys**: create a key. Copy the key and the secret now. The secret is shown only once.
   Keep it in a password manager. Never put it in git, chat, a ticket or a screenshot.

## 2. Point the webhook at the demo

**Settings → Webhooks → Create new webhook**:

- **Name**: `irep-demo`
- **URL**: `https://<APP_DOMAIN>/api/v1/webhooks/livekit`
- **Signing API key**: the key from step 1.3. The API checks the signature with `LIVEKIT_API_KEY` and
  `LIVEKIT_API_SECRET`, so this must be the same key.

The webhook is how the portal counts attendance. The demo gate in `infra/demo/Caddyfile` lets this one path
through without the gate cookie. The API refuses any call that is not signed with the key.

## 3. Fill in `.env` on the demo VM

```bash
LIVE_CLASS_ADAPTER=livekit
LIVEKIT_URL=https://irep-demo-xxxx.livekit.cloud     # the Project URL with https:// (server API)
LIVEKIT_WS_URL=wss://irep-demo-xxxx.livekit.cloud    # the Project URL as shown (browsers)
LIVEKIT_API_KEY=API...
LIVEKIT_API_SECRET=...                               # chmod 600 .env
LAB_MAX_RUNNING=2                                    # lab machines at once on this VM
LAB_MAX_RUNNING_DOCKER=1                             # of those, Docker & K8s labs
```

Then restart: `docker compose up -d`. The web image does not change: the browser gets the media address
from the API with its join token.

## 4. Run the check

```bash
docker compose run --rm api python ops/livekit_check.py
```

| Line | What it proves | If it fails |
|---|---|---|
| `settings` | Adapter is `livekit`, all four values are set, not the dev key, browser URL is `wss://` | Fix `.env`, `docker compose up -d` |
| `server` | `LIVEKIT_URL` answers and accepts the key and secret (RoomService `ListRooms`) | Use the `https://` form; copy the key again |
| `webhook` | The public webhook address reaches the API (the API's own 401 for an unsigned call) | Check the Caddyfile exemption and the URL in Cloud |

The check prints no secrets. It cannot prove that Cloud signs with the same key: step 5 does.

## 5. Try a class

1. Sign in as the trainer (`arun.k@demo.edu`) and start today's class from `/trainer/live`.
2. On a phone, sign in as a student (`priya.r@demo.edu`) and join the same class.
3. Check: both see and hear each other; the student shows in the trainer's attendance panel within a few
   seconds (that is the webhook); hand raise, mute and remove work; **End** closes the room for both.
4. The Cloud dashboard's session list should show a room named `irep-<college>-<session>`.

If attendance only moves every 20 s or so, the webhook is failing and the presence sync is covering for it
(`LIVEKIT_PRESENCE_SYNC`, on by default). See the webhook's delivery log in Cloud.
A 401 there means the signing key is not `LIVEKIT_API_KEY`.

On a developer's computer Cloud cannot call the API at all: `ops/livekit_check.py` then shows the webhook
as `warn` (not `FAIL`) and attendance comes from the presence sync. If `clock` fails on Windows, run
`w32tm /resync` from an administrator prompt (webhook signatures allow 60 s, join tokens 10 s).

## Day before a demo

- [ ] Cloud dashboard: enough free minutes left for the demo (participant minutes add up per person).
- [ ] `docker compose run --rm seed`: re-anchors the demo classes to today.
- [ ] `ops/livekit_check.py` passes.
- [ ] One test class from two devices, including a phone on mobile data (not the office Wi-Fi).
- [ ] Nobody else is using the same Cloud project or key at that time.

## Switching servers

The five `.env` values are the whole switch. To go back to the classroom without video, set
`LIVE_CLASS_ADAPTER=fake` and restart. To move to the self-hosted server, use the values from
[LIVEKIT.md](LIVEKIT.md) and change the webhook there (`webhook.urls` in `livekit.yaml`). Classes that are
running carry on until their join tokens expire (10 minutes). Switch between classes, not during one.

When the demo is over, delete the API key in Cloud and set `LIVE_CLASS_ADAPTER=fake`, so the old key works nowhere.

## Notes

- **Labs share the VM.** Video runs in Cloud, but the demo VM still serves the portal and the fake lab
  machines. `LAB_MAX_RUNNING` limits how many lab machines run at once across the server (Docker & K8s
  separately). Past the limit, a student sees "All lab machines are in use right now. Try again in a few
  minutes." and can retry after 2 minutes. `0` means no limit.
- **One API process.** The demo API runs `--workers 1` (already set in `infra/demo/docker-compose.yml`). The
  in-process outbox dispatcher and the classroom's live state stay in one place. Do not raise it on the
  demo.
- **Never real students.** The demo server is demo data only. Cloud stores room and participant names in
  its logs.
