# Virtual Lab: production deployment

Step-by-step instructions are in `docs/deploy/LABS.md`. This page says what was built, what was tested and what is still missing. **No production server was set up, and nothing was bought.**

## What was built

| Requirement | Solution | Where |
|---|---|---|
| Lab routes that exist in production | `/api/v1/virtual-labs/...`, switched on with `WORKSPACES_ENABLED=true`. Without the switch the paths do not exist. `/api/v1/dev/...` stays limited to development | `apps/api/routers/virtual_labs.py`, `apps/api/main.py` |
| Refusal of unsafe settings | At start-up the API stops when the lab key is short or missing, when the manager address or the lab domain is missing, or when the lab domain belongs to the portal's domain | `apps/api/core/production.py` |
| Server of its own for the labs | Compose files with manager, gateway, egress proxy and Caddy; the portal's database is never on that server | `infra/workspaces/compose.yml`, `infra/workspaces/prod/compose.yml` |
| HTTPS and WSS | Caddy with a wildcard certificate for the lab domain | `infra/workspaces/prod/Caddyfile` |
| Separate origins for previews | Every session and every preview has a random host name below the lab domain. Cookies are `HttpOnly; Secure; SameSite=None; Partitioned` | `infra/workspaces/gateway.mjs` |
| Authentication between services | The API sends a shared key to the manager. The manager listens on the private address only | `infra/workspaces/manager.py` |
| Restricted CORS | The gateway accepts WebSockets only from the portal's origin | `infra/workspaces/gateway.mjs` |
| Health checks and restart policies | On manager, gateway, egress and Caddy; `unless-stopped`, log rotation, memory limits | both compose files |
| Monitoring and alerts | `/metrics` of the manager, Prometheus with six rules. **No receiver for the alerts is configured** | `infra/workspaces/prod/{prometheus,alerts}.yml` |
| Backup and restore | Encrypted nightly copies; a restore never replaces a volume that exists | `infra/workspaces/prod/{backup,restore}.sh` |
| Database | Revisions `0062` and `0063` add tables and columns only | `apps/api/alembic/versions` |

## Rollback

1. Check out the earlier release and run the same `docker compose ... up -d --build`. The manager takes over running sessions.
2. The earlier API runs with the newer database, because the revisions only add. `alembic downgrade` would delete the students' DSA work; use it only with a fresh backup.
3. To switch the labs off without a rollback, set `WORKSPACES_ENABLED=false` and restart the API. Projects stay on the lab server.

## Secrets

`infra/prod/.env`, `infra/workspaces/prod/.env`, `prod/manager.key` and the private `age` key never go into git. Example files hold no values.

## What was tested, and where

On one computer, with test data only (`scripts/https`, results `logs/reg-https.out`):

- Production build of the web, API with `ENVIRONMENT=demo` and `WORKSPACES_ENABLED=true` on a separate PostgreSQL 16, Caddy with a local certificate.
- Development paths answer 404, lab paths without a sign-in 401 (PH-001).
- Editor, terminal and preview work over HTTPS and WSS on the lab domain; all cookies are Secure and HttpOnly (PH-002, PH-003). OpenVSCode and JupyterLab open as well (PH-005, PH-006).
- The portal API gives the lab domain no permission for browser requests (PH-004).
- Work is kept after stop and a new sign-in (PW-090, PW-091).
- Migrations from an empty PostgreSQL database, encrypted backup and restore (`logs/portal-db.out`).
- Backup and restore of four lab projects with the scripts of `infra/workspaces/prod` (`logs/bk-*.out`).

## What was not tested

- A real server with a public domain, a certificate from Let's Encrypt and DNS.
- Portal and labs on two servers with WireGuard between them. Here everything ran on one Windows computer with Docker Desktop.
- Sign-in through Keycloak together with the labs. The tests used the local sign-in.
- The API with `ENVIRONMENT=production` end to end. Its start-up checks are covered by unit tests; the browser run used `ENVIRONMENT=demo`, which also leaves the development routes out.
- Delivery of alerts.
- A review of the changes in `infra/`, sign-in rules and migrations by a second person. The project's rules ask for it before release.
