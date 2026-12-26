# Virtual Labs in production

The Virtual Labs run programs that students write. They therefore live on **a server of their own**, never on the server with the portal's database.

| Part | Where | Reached by |
|---|---|---|
| Portal: web, API, PostgreSQL, Keycloak | `infra/prod` | Everybody, `https://APP_DOMAIN` |
| Lab gateway and Caddy | Lab server, `infra/workspaces/prod` | Students' browsers, `https://<random name>.LAB_DOMAIN` |
| Lab manager (starts containers) | Lab server, port 19841 on the private address | Only the portal's API, with `IREP_WORKSPACE_KEY` |
| Egress proxy | Lab server | Only the workspaces; lets approved hosts through |

**Status: the files are written and checked for syntax and start-up rules. They have not been installed on a real server yet.** Changes here need a person's review before real students use them.

## 1. The server

- Linux (Ubuntu 24.04 LTS), x86-64, Docker Engine 27 or newer with the Compose plugin, `age`.
- `/dev/kvm` must exist: Linux, DevOps, Networking and Cloud labs are virtual machines. Check with `ls -l /dev/kvm`. Many cloud servers do not offer it; ask for "nested virtualisation" or take a dedicated server.
- Arm servers (for example Oracle Cloud A1) cannot run these images as they are: they are built for x86-64, and nested KVM is not offered on A1. Do not plan the virtual machine labs there.
- Size: see `docs/virtual-lab-remediation/infrastructure-capacity-plan.md`.
- GPU labs need an NVIDIA card with the driver and the NVIDIA Container Toolkit. One student uses it at a time.

## 2. Network

1. **A domain of its own for the labs**, for example `irep-labs.example`. Not a part of the portal's domain: pages made by students answer there, and a browser must treat them as strangers. The API refuses to start otherwise.
2. DNS: `*.irep-labs.example` leads to the lab server.
3. A private connection between the two servers (WireGuard, or a private cloud network). The manager listens only there.
4. Firewall of the lab server: 80 and 443 from everywhere, 19841 only from the portal server's private address, SSH only from your office.

## 3. Install the lab server

```bash
cd /opt/irep/infra/workspaces
cp prod/.env.example prod/.env && chmod 600 prod/.env      # fill in every value
docker compose -f images.yml --profile cpu --profile ai --profile vm build      # add --profile gpu with an NVIDIA card
docker compose --env-file prod/.env -f compose.yml -f prod/compose.yml up -d --build
docker compose --env-file prod/.env -f compose.yml -f prod/compose.yml ps                           # all "healthy"
```

Build the images on the server or push them to a private registry. Rebuilding a virtual machine image gives students a fresh system disk; their files in `/workspace` stay.

## 4. Switch the labs on in the portal

In `infra/prod/.env`:

```
WORKSPACES_ENABLED=true
WORKSPACE_MANAGER_URL=http://10.8.0.2:19841
WORKSPACE_PUBLIC_ORIGIN=https://irep-labs.example
IREP_WORKSPACE_KEY=<the same value as on the lab server>
```

Then `docker compose build web && docker compose up -d` (the web build contains the lab domain). The API checks these values at start-up and names each problem. Without the switch the paths `/api/v1/virtual-labs/...` do not exist. The development helpers below `/api/v1/dev/...` never exist in production.

An administrator then allows environments for programs or batches on the page **Lab environments**.

## 5. Check before students come

1. Open a lab as a test student: the address of the lab screens is `wss://b….irep-labs.example`, and the certificate is valid.
2. Start a web server in the terminal, open Preview.
3. `curl -i http://<public address>:19841/health` from outside must fail.
4. From a workspace terminal, `curl https://example.com` must be refused, `pip download six` must work.
5. Run `prod/backup.sh`, then restore one project under step 7.

## 6. Updates and going back

```bash
git fetch && git checkout <release tag>
export IREP_VERSION=<release tag>
docker compose --env-file prod/.env -f compose.yml -f prod/compose.yml up -d --build
```

- The manager writes down its running sessions. After an update it takes them over; programs of students go on. The screens connect again by themselves in a few seconds.
- **Back:** check out the earlier tag and run the same command. Before a change of the database, make a backup: `infra/prod/backup.sh`. The revisions `0062` and `0063` only add tables and columns, so the earlier API also runs with the new database. `alembic downgrade` deletes those tables with the students' DSA work; do not use it unless a backup is there.

## 7. Backup and restore

`prod/backup.sh` (cron, at night) copies all project volumes and the manager's records, encrypted with `age`. `infra/prod/backup.sh` does the same for the portal's database, which holds assignments, submissions, projects and DSA code. **Both are needed.**

```bash
prod/restore.sh /var/backups/irep-labs/2026-12-25_024500 /root/key.txt irep-data-<id> irep-home-<id>
```

A volume that exists is never replaced. Volume names come from the student and project ids (see `store.py`), so a restored project opens in the portal without further steps.

## 8. Monitoring

`--profile monitoring` starts Prometheus (local port 19090) with the rules in `prod/alerts.yml`: manager down, little memory or disk, long queue, failed starts, old figures. Put the lab key in `prod/manager.key` first. To send the alerts, add your Alertmanager to `prod/prometheus.yml`; none is configured.

## 9. Troubles

| What you see | Look at |
|---|---|
| "Manager unreachable" | WireGuard, the firewall for 19841, `docker compose logs manager` |
| Lab screens stay on "Connecting" | The certificate for `*.LAB_DOMAIN`, `LAB_DOMAIN` on both sides, `docker compose logs gateway caddy` |
| Everybody waits in the queue | Free memory and disk: `curl -H "Authorization: Bearer $KEY" http://10.8.0.2:19841/metrics` |
| One lab type cannot start | `/dev/kvm` for the virtual machines, the image for the others |
| Disk nearly full | Old images: `docker image ls`. Never use `docker system prune --volumes`: projects that nobody has open look unused to Docker |
