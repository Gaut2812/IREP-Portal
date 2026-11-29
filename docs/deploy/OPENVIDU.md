# Live classes on OpenVidu Meet (self-hosted)

`LIVE_CLASS_ADAPTER=openvidu` puts the class video inside the portal's live classroom (screen 07) using
[OpenVidu Meet](https://openvidu.io/latest/meet/) 3.10 or later. OpenVidu Meet is open source and self-hosted; it
runs LiveKit underneath. Teams (`TEAMS_SETUP.md`) and plain LiveKit (`LIVEKIT.md`) stay available; a meeting keeps
the provider it was created with.

**Status:** works end to end against a real OpenVidu Meet 3.10 server (local deployment, two Edge browsers, see
"Checked on a real server"). **Production is not deployed yet**: the media VM and its firewall need a person's review.

## How it works (`services/openvidu.py`)

1. **One room per class, created at the first join.** Viewing the class page never creates a room. The room's shared
   anonymous links (moderator, speaker, recording) are switched off right away, so a forwarded room link lets nobody in.
2. **A personal link for each person.** At their first join, each trainer and student becomes a room member
   ("identified guest"): own secret, fixed display name. Trainers are moderators, students speakers. The link is
   fetched from OpenVidu at each join and is never stored or logged (`live_meeting_members` keeps only the member id).
3. **Attendance from signed webhooks.** OpenVidu posts `participantJoined` / `participantLeft` to
   `POST /api/v1/webhooks/openvidu`. The portal checks `x-signature` = hex HMAC-SHA256 of `<x-timestamp>.<raw body>`,
   keyed with the API key, and refuses deliveries older than 2 minutes. `participantIdentity` is the member id, which
   maps to exactly one user of one college. Retries are recognised and ignored.
4. **Ending the class.** The trainer's End button finalises attendance (75% rule) at once and queues
   `openvidu.end_meeting` in the outbox, which disconnects everyone. OpenVidu closes an empty meeting after about
   20 seconds; before the scheduled end that is treated as a dropped connection, not the end of the class.
5. **If OpenVidu is down,** joining answers 503 with a message in English and Tamil, and nothing is half-created.

## Settings (API)

| Setting | Development | Production |
|---|---|---|
| `LIVE_CLASS_ADAPTER` | `openvidu` | `openvidu` |
| `OPENVIDU_MEET_API_URL` | `http://localhost:9080/meet/api/v1` (default) | the Meet API as the API server reaches it (private address is fine) |
| `OPENVIDU_MEET_PUBLIC_URL` | `https://192-168-1-7.openvidu-local.dev:9443/meet` (your LAN address) | `https://meet.yourdomain.in/meet` |
| `OPENVIDU_MEET_API_KEY` | `meet-api-key` (default) | the deployment's own key, 24+ characters |

`core/production.py` refuses the default key, a short key and a non-`https://` public address.

The webhook must point at the portal: `https://<portal domain>/api/v1/webhooks/openvidu`, with events
`participantJoined`, `participantLeft`, `meetingEnded`. Set it in OpenVidu Meet's **Embedded** page, or with
`MEET_INITIAL_WEBHOOK_URL` in `meet.env` before the first start.

## Development (Windows, Docker Desktop)

The quick `oci://` install has a known Docker Desktop bug on Windows; use the local deployment repository:

```bash
git clone https://github.com/OpenVidu/openvidu-local-deployment     # outside the repo, or it stays git-ignored here
cd openvidu-local-deployment/community
./configure_lan_private_ip_windows.bat                               # writes LAN_PRIVATE_IP into .env
# meet.env: MEET_INITIAL_WEBHOOK_URL=http://host.docker.internal:8000/api/v1/webhooks/openvidu
docker compose up -d                                                  # about 4 CPU and 8 GB RAM
```

Then run the API with `LIVE_CLASS_ADAPTER=openvidu OPENVIDU_MEET_PUBLIC_URL=https://<lan-ip-dashed>.openvidu-local.dev:9443/meet`.
OpenVidu's browser app wants the HTTPS LAN address: `http://localhost:9080` loads the room but media may not connect.

## Checked on a real server (29 Nov 2026, OpenVidu Meet 3.10.0)

- Trainer and student joined through `POST /sessions/{id}/join`: different personal links; the room's shared links off
  (the old shared link shows "Anonymous access disabled").
- Both appeared in the portal's participant list from the webhooks, the same as OpenVidu's own list.
- End: attendance finalised at once; the outbox ended the meeting ("The meeting was ended by a moderator").
- The member page sends no `X-Frame-Options` or `frame-ancestors`, so it embeds in the portal.
- Playwright's bundled Chromium does not get past OpenVidu's lobby; Microsoft Edge (and Chrome) do.

## Not done yet

- Recording (rooms are created with recording off; screen 08 is not wired to OpenVidu recordings).
- `config.maxParticipants` is left unset: OpenVidu caps a set value at 30, which is below a full class.
- Load test with a full class, and a production media VM guide (ports: 443/tcp, 7881/tcp, 3478/udp, the LiveKit
  UDP range) in the style of `infra/livekit/prod`.
