# Unified lab server: implementation plan

**Goal.** Run three server labs (Linux Sandbox, Full-Stack Workspace, Docker & Kubernetes) on **one Ubuntu server with a 30 GB disk**, next to the Judge0 code runner that already runs there. Then connect the portal so a student can launch each lab from `/student/labs` and work in it.

**Who this is for.** A developer picking this up without having followed the earlier work. Read sections 1 to 3 before you start coding.

**Status (5 Dec 2026).** The labs code exists in `infra/labs/` and `apps/api/services/lab_orchestrator.py` but has **never run on a real server**. Judge0 already runs on a local VirtualBox VM that has the right kernel setup (section 2.3).

---

## 1. Background: what already exists

### 1.1 The portal side (done; you mostly reuse it)

| Piece | Where | What it does |
|---|---|---|
| Lab catalogue | `seed/seed_screen29.py` (`VirtualLabItem`) | Lab items with a `profile`: `linux`, `fullstack`, `docker-k8s`, `ai-cpu`, `cyber-range` |
| Launch rules | `services/lab_orchestrator.launch()` | Entitlement, monthly quota, one lab at a time, trainer approval where needed |
| Start and stop | outbox events `lab.start` and `lab.stop` (`_start_server`, `_stop_server`) | Never inside the HTTP request (CLAUDE.md rule 3); handlers are idempotent |
| JupyterHub client | `JupyterHubAdapter` in `lab_orchestrator.py` | One pseudonymous hub user per student, one named server per session, `{"profile": lab.profile, "session": id}`, and a scoped token for "Open workspace" |
| Culling and metering | `cull()`, `services/lab_metering.py` (cAdvisor) | Idle 30 min, hard expiry, CPU and memory per session |
| Trainer board | `/trainer/labs` | Live sessions, stop with a note |
| Settings | `core/config.py` | `LAB_ADAPTER`, `JUPYTERHUB_URL`, `JUPYTERHUB_PUBLIC_URL`, `JUPYTERHUB_API_TOKEN`, `LAB_METER_URL` |

### 1.2 The server side (written, never deployed)

`infra/labs/`:

- `docker-compose.yml`:
  - JupyterHub (`irep/lab-hub:1`, DockerSpawner)
  - `registry-cache`: a docker.io pull-through cache, and the only container with internet access
  - `cadvisor`
  - the networks: `irep-labs-users` is `internal: true`, so lab containers have **no internet**
- `hub/jupyterhub_config.py`: profiles → image and limits in `pre_spawn()`. `docker-k8s` exists only when `LAB_SYSBOX=1` and then runs with the `sysbox-runc` runtime.
- `images/`: **one image per lab**: `linux`, `fullstack` (code-server), `docker-k8s` (Docker plus **kind**), `ai-cpu`.
- Tests that guard all of this: `apps/api/tests/test_lab_isolation.py`. **Read it first.** It is the security contract you must keep green.

### 1.3 Why it does not fit on 30 GB as written

- Each lab image starts from `quay.io/jupyter/base-notebook` (about 1 GB). Three separate images, each with its own large layer of tools.
- **kind** pulls a Kubernetes node image of about 1 GB inside every Docker & K8s session.
- Judge0 already uses about 14 GB on the VM. Docker 29's default "containerd image store" keeps a compressed copy of every image (about 3.5 GB for Judge0) next to the unpacked one.

---

## 2. Rules you must not break

From `CLAUDE.md` and `docs/labs/README.md`:

1. **Untrusted code never runs on the database or API host.** Judge0 and labs may share a node with each other, but not with the portal's database or API.
2. **The lab network stays `internal: true`.** No internet, no cloud metadata, no portal subnet. The registry cache is the only way out. If students need packages, add a mirror on the lab network; do not open egress.
3. **No `privileged: true` for lab containers.** Docker inside a lab works only through **Sysbox** (`runtime: sysbox-runc`). Judge0 is the one exception: it needs privileged mode for its own sandbox, and that is already reviewed.
4. **Side effects go through the outbox** (`services/outbox.emit()`), never inside a request.
5. **Every user-facing string is in English and Tamil.** Server messages carry `message_ta`. Web strings go in both `apps/web/src/locales/en.json` and `ta.json`; `tests/test_locale_parity.py` checks this.
6. **Never commit secrets:** `infra/labs/.env`, `infra/judge0/judge0.conf`, tokens.
7. **Changes to `infra/` and labs need the owner's review** before merging. Open a PR; do not push to `master`.

---

## 3. Target design

```
                      ONE Ubuntu 22.04 server (2-4 vCPU, 8 GB RAM, 30 GB disk, cgroup v1)
 ┌──────────────────────────────────────────────────────────────────────────────────────────┐
 │  Docker (overlay2 storage) + Sysbox runtime                                              │
 │                                                                                          │
 │  infra/judge0   Judge0 server + worker + db + redis        (already running)             │
 │                                                                                          │
 │  infra/labs     jupyterhub ──spawns──▶ irep-lab-...  (ONE image: irep/lab-unified:1)     │
 │                 registry-cache (only egress)          profile linux      runc            │
 │                 cadvisor                              profile fullstack  runc            │
 │                                                       profile docker-k8s sysbox-runc     │
 │                                                          └─ dockerd + k3s inside         │
 └──────────────────────────────────────────────────────────────────────────────────────────┘
        ▲ hub :8000 (private)                                   ▲ judge0 :2358 (private)
        │                                                       │
   portal API (LAB_ADAPTER=jupyterhub)  ─────────────────────────┘
```

### 3.1 One image for three labs

`irep/lab-unified:1`, built on `python:3.11-slim-bookworm` instead of the 1 GB Jupyter base:

| Layer | Contents | Approx. size |
|---|---|---|
| Base | Debian slim, Python 3.11, `jupyterhub==5.2.1` (**same version as the hub**), `jupyterlab`, `jupyter-server-proxy`, `jupyter-vscode-proxy` | ~450 MB |
| Linux tools | git, vim, nano, less, tree, curl, wget, zip, unzip, jq, htop, procps, iputils-ping, man-db, tini | ~80 MB |
| Full-stack | code-server 4.95.3 (`.deb`), Node.js 20 (Debian or NodeSource), `postgresql-client` | ~550 MB |
| Docker & K8s | docker-ce, docker-ce-cli, containerd.io, **k3s** binary (includes kubectl), k3s airgap images | ~550 MB |
| **Total** | | **≈ 1.6–2 GB, stored once** |

The profile decides the limits, the first page and the runtime. The image is the same.

| Profile | First page (`default_url`) | CPU | Memory | Runtime | Starts at boot |
|---|---|---|---|---|---|
| `linux` | `/lab` (terminal) | 0.5 | 768 MB | runc, uid 1000, all capabilities dropped | nothing |
| `fullstack` | `/vscode/` | 1.0 | 1.5 GB | runc, uid 1000, all capabilities dropped | nothing |
| `docker-k8s` | `/lab` | 2.0 | 3 GB | **sysbox-runc**, starts as root, then drops to uid 1000 | `dockerd`, then `k3s server` |

`ai-cpu` keeps its own image and is **not** built on this server (it does not fit). Leave it in the hub config only when its image exists.

### 3.2 Why k3s instead of kind

- kind runs Kubernetes nodes as Docker containers and pulls a node image of about 1 GB per session.
- k3s is one binary (about 70 MB). Its few system images ship inside our image as the official airgap tarball, so a session needs **no download and no internet**.
- Students still use the standard `kubectl`.
- Start it lean: `k3s server --disable traefik --disable metrics-server --disable servicelb --write-kubeconfig-mode 644`. Expect about 500–700 MB of RAM.
- k3s has its own containerd, separate from Docker. To run an image a student built with Docker: `docker save myapp:1 | sudo k3s ctr images import -`. Put this in the lab's README in the home folder.

### 3.3 Disk and memory budget

| Item | Disk |
|---|---|
| Ubuntu + Docker + Sysbox | ~3 GB |
| Judge0 (after task T1) | ~10.5 GB |
| `irep/lab-unified:1` + hub + cAdvisor + registry | ~2.5 GB |
| Registry cache (expires after 72 h) | ≤ 2 GB |
| 2 Docker & K8s sessions running (inner Docker + k3s data) | ~3 GB |
| Linux and Full-Stack sessions (deleted when they stop) | ~1 GB |
| **Total** | **~22 GB of 29 GB usable, ~7 GB free** |

Memory: Judge0 idle is about 0.6 GB, the hub and friends about 0.4 GB, and then each session up to its limit. With **8 GB of RAM** the box runs, for example, 4 Linux + 2 Full-Stack + 1 Docker & K8s together. Session caps (task T5) enforce this.

---

## 4. Work breakdown

Do the tasks in order. Each ends with something you can check. Branch from the owner's latest branch (ask which); name it `feat/labs-unified-server`.

### T0. Get a server to work on (½ day)

Use **one** of:

- **A. The owner's VM.** VirtualBox VM `irep-judge0` in `D:\VMs\irep-judge0` on the owner's PC: Ubuntu 22.04, cgroup v1, Judge0 running. SSH: `ssh -i D:/VMs/irep-judge0/id_ed25519 -p 2222 ubuntu@127.0.0.1`.
  - First raise its RAM to 8 GB, with the VM powered off: `VBoxManage modifyvm irep-judge0 --memory 8192 --cpus 4`.
- **B. Your own VM.** Any Ubuntu 22.04 x86_64 machine (cloud or VirtualBox) with 2–4 vCPU, 8 GB RAM and a 30 GB disk. Then:
  - Run `infra/judge0/setup-ubuntu.sh` as described in `docs/deploy/JUDGE0.md`, section "Judge0 on its own VM". It installs Docker, switches to cgroup v1 (one reboot) and starts Judge0.
  - Check with `apps/api/ops/judge0_check.py`. All 10 checks must pass before you continue.

> VirtualBox on Windows runs on top of Hyper-V and is slow. One reboot of the owner's VM hung at "Loading essential drivers" and needed `VBoxManage controlvm irep-judge0 reset`. Expect that.

**Done when:** you can SSH in, `stat -fc %T /sys/fs/cgroup` prints `tmpfs`, and `judge0_check.py` passes.

### T1. Free disk: Docker back to classic `overlay2` storage (½ day)

Docker 29 keeps compressed image blobs in its containerd store, which costs about 3.5 GB for Judge0 alone. Sysbox also works best with classic overlay2.

1. Note the current state: `df -h /`, `docker system df`.
2. `sudo docker compose -f ~/judge0/docker-compose.yml down` (Judge0 stops).
3. Write `/etc/docker/daemon.json`:
   ```json
   {
     "features": { "containerd-snapshotter": false },
     "storage-driver": "overlay2",
     "log-driver": "local",
     "log-opts": { "max-size": "10m", "max-file": "3" }
   }
   ```
4. `sudo systemctl restart docker`. The old images are no longer visible.
5. Remove the old store to get the space back: `sudo docker system prune -a` and `sudo ctr -n moby images ls`. If space is still used, ask the owner before deleting `/var/lib/containerd` content by hand.
6. `cd ~/judge0 && sudo bash setup-ubuntu.sh`. This pulls Judge0 again (3.3 GB) and runs its smoke test.
7. Add steps 3–4 to `infra/judge0/setup-ubuntu.sh` (idempotent: only when `daemon.json` differs), so new servers start this way.

**Done when:** `docker info` shows `Storage Driver: overlay2` with no containerd image store, Judge0 passes `judge0_check.py` again, and `df -h /` shows at least 3 GB more free than in step 1.

### T2. Install Sysbox (½–1 day; the main technical risk)

1. Read the Sysbox CE install guide for Ubuntu 22.04 and its compatibility notes for **Docker version** and **cgroup v1**. Install the `.deb` from the official `nestybox/sysbox` GitHub releases and check its SHA-256. The installer restarts Docker, so stop Judge0 first.
2. Check: `docker info | grep -i runtimes` lists `sysbox-runc`.
3. Smoke test, all of which must work without `--privileged`:
   ```bash
   docker run --rm --runtime=sysbox-runc nestybox/ubuntu-jammy-systemd-docker docker run --rm hello-world
   ```
   This needs internet for the test images. Do it before the lab network exists.
4. Start Judge0 again and rerun `judge0_check.py`. Sysbox must not break Judge0.

**Done when:** Docker-in-Sysbox runs `hello-world`, and Judge0 still passes.
**If Sysbox does not work** with this Docker version, kernel or cgroup v1 combination: stop and report to the owner with the exact error. The fallback is a separate small VM for Docker & K8s; do not use `privileged`.

### T3. Build `irep/lab-unified:1` (1–2 days)

Create `infra/labs/images/unified/`:

- `Dockerfile` with the layers in section 3.1. Pin every version (code-server, Node, docker-ce, k3s and its airgap tarball, the pip packages). Download binaries over https and check their SHA-256 where upstream publishes one. End with `apt-get clean` and `rm -rf /var/lib/apt/lists/*`. Create user `jovyan` with uid 1000 and gid 100 (the hub runs non-Sysbox profiles as `user: "1000"`).
- `irep-lab-start` (entrypoint, run under `tini`):
  - If the uid is 0 **and** `IREP_LAB_PROFILE=docker-k8s`:
    1. Start `dockerd`, using `/etc/docker/daemon.json` with registry mirror `http://registry-cache:5000`, `log-driver: local` and overlay2.
    2. Wait for `docker info`.
    3. Start `k3s server …` (flags in section 3.2) with `/etc/rancher/k3s/registries.yaml` pointing docker.io at the cache.
    4. Wait for `kubectl get nodes` to be Ready, with a 120 s timeout. If it is not ready, log and continue: the terminal must still open.
    5. Copy the kubeconfig to `~jovyan/.kube/config`.
    6. Drop privileges with `setpriv --reuid=1000 --regid=100 --init-groups` and `exec jupyterhub-singleuser`.
  - Otherwise, already running as uid 1000: `exec jupyterhub-singleuser` straight away. Never try to start dockerd.
- `daemon.json`, `registries.yaml`, and a short `README-lab.md` copied to the home folder: how to use VS Code, Docker, `kubectl`, and `docker save | k3s ctr images import -`.

Then:

- In `infra/labs/docker-compose.yml`, add the `lab-unified` build service under `profiles: ["images"]`. Keep the old image services for now; remove them in T8.
- Build on the server: `docker compose --profile images build lab-unified`, then `docker image ls irep/lab-unified`. **The target is ≤ 2 GB.** If it is bigger, use `docker history` to find the heavy layer.

**Done when:** the image is ≤ 2 GB and these work by hand:
```bash
docker run --rm -u 1000 irep/lab-unified:1 bash -lc 'git --version && node -v && psql --version && code-server --version'
docker run --rm -d --runtime=sysbox-runc -e IREP_LAB_PROFILE=docker-k8s --name t irep/lab-unified:1
docker exec t bash -lc 'docker run --rm hello-world && kubectl get nodes'     # needs the registry cache or internet for hello-world
docker rm -f t
```

### T4. Point the hub at the unified image (1 day)

In `infra/labs/hub/jupyterhub_config.py`:

- `PROFILES` becomes one image for three profiles, with the limits and `default_url` from section 3.1. Add a per-profile `"url"` and set `spawner.default_url` in `pre_spawn()`.
- `docker-k8s` is still added only when `LAB_SYSBOX=1`, and still uses `runtime: sysbox-runc`, `pids_limit` 2048, no `cap_drop`, `user: "0"`.
- `ai-cpu` stays a separate image. Register it only if `LAB_AI_CPU=1` (new env, default 0), because it is not built on this server.
- Keep everything `test_lab_isolation.py` checks: null authenticator, one named server per user, `remove=True`, `cap_drop ALL`, `no-new-privileges`, `pids_limit ≤ 512` for runc profiles, the `irep.session` label, `memswap_limit == mem_limit`, the culler flags.
- The hub port in compose is `"8000:8000"` (all interfaces). Change it to `"${HUB_BIND:-127.0.0.1}:8000:8000"`, like Judge0's `JUDGE0_BIND`, and document it in `.env.example`.

Update `apps/api/tests/test_lab_isolation.py` to the new design. Do not weaken it:

- `test_profiles_get_limits_and_unknown_ones_are_refused`: `linux` and `fullstack` use `irep/lab-unified:1`; `ai-cpu` is refused unless `LAB_AI_CPU=1`.
- New: the `fullstack` default URL is `/vscode/`.
- New: compose publishes the hub only on `${HUB_BIND:-127.0.0.1}`.

**Done when:** `venv/Scripts/python -m pytest tests/test_lab_isolation.py tests/test_labs_track.py tests/test_labs_s13.py tests/test_screen_29_virtual_labs.py -q` passes.

### T5. Guardrails: "lab is full" and "disk is low" (1–2 days)

The lab node is shared, so the **hub** is the right place to say no, because it sees the real node.

In `pre_spawn()`:

1. **Per-profile caps.** Count running containers with label `irep.profile=<profile>` through the Docker API. DockerSpawner's client or the `docker` Python SDK in the hub image both work. Add that label next to `irep.session`. Caps come from env with defaults `LAB_MAX_LINUX=4`, `LAB_MAX_FULLSTACK=2`, `LAB_MAX_DOCKER_K8S=1`. Over the cap, raise an error whose text starts with `irep:lab_full`.
2. **Disk floor.** `shutil.disk_usage("/srv/jupyterhub/data")` sits on the host's disk through the `hub-data` volume. Below `LAB_MIN_FREE_GB` (default 3), raise `irep:disk_low`.
3. **Registry cache size.** Set `REGISTRY_PROXY_TTL: 72h` on `registry-cache`, so cached images expire.

In `apps/api/services/lab_orchestrator.py`:

- In `JupyterHubAdapter.start()`, when the hub answers with an error containing `irep:lab_full` or `irep:disk_low`, raise a new `LabCapacityError`.
- In `_start_server`, on `LabCapacityError`: **no retry**. Set the session to `failed` with `stop_reason` `lab_full` or `disk_low`, and notify the student with `notify_user()` (English and Tamil):
  - `lab_full`: "All {lab} workspaces are busy. Try again in a few minutes." / Tamil version.
  - `disk_low`: "The lab server is full right now. Your trainer has been told." / Tamil version. Also notify the batch trainer.
- Show these reasons on the student's lab page. Add the locale keys to **both** `en.json` and `ta.json`.

Tests (pytest, with the hub faked like `FakeJudge0` in `tests/test_coding_terminal.py`):

- The hub `pre_spawn` refuses over the cap and under the disk floor (call `pre_spawn` directly with a fake Docker client and a patched `shutil.disk_usage`).
- `_start_server` marks the session `failed` with the right reason, does not retry, and sends a notification with `_ta` text.
- The usual CLAUDE.md set: happy path, a wrong-role guard (403), and a cross-college check (404) on any route you touch.

**Done when:** those tests pass, and on the server a 3rd concurrent Full-Stack launch is refused with the message.

### T6. Connect the portal to the hub on the server (1 day)

1. On the server: copy `infra/labs/` (without `.env`). Create `.env` from `.env.example` with:
   - `IREP_LABS_SERVICE_TOKEN=$(openssl rand -hex 32)`
   - `LAB_SYSBOX=1`
   - `HUB_BIND=<private IP>`, or `10.0.2.15` on the owner's VM
2. Build and start: `docker compose --profile images build lab-unified hub`, then `docker compose up -d`.
3. Make the hub reachable from the portal:
   - **Owner's VM:** add a VirtualBox port forward with the VM off: `VBoxManage modifyvm irep-judge0 --natpf1 "labs,tcp,127.0.0.1,18000,,8000"`.
   - **Cloud:** a firewall rule that allows only the API host.
4. In `apps/api/.env`:
   - `LAB_ADAPTER=jupyterhub`
   - `JUPYTERHUB_URL=http://localhost:18000`
   - `JUPYTERHUB_PUBLIC_URL=http://localhost:18000`
   - `JUPYTERHUB_API_TOKEN=<same token>`
   - `LAB_METER_URL=http://localhost:18081`, with a forward for cAdvisor's 8081 if you want metering
5. Restart the API and the outbox dispatcher. In development the API thread delivers outbox events.

**Done when:** as `priya.r@demo.edu`, all three labs launch from `/student/labs` and "Open workspace" works:
- Linux: a terminal; `whoami` prints `jovyan`; `curl https://example.com` **fails** (no internet).
- Full-Stack: VS Code opens; `node -v` and `psql --version` work.
- Docker & K8s:
  - `docker run --rm hello-world` works through the cache
  - `kubectl get nodes` shows one Ready node
  - `kubectl create deployment web --image=nginx:alpine` reaches Running
- Stop from the portal removes the container (`docker ps` on the server).
- The trainer board `/trainer/labs` shows the sessions.
- `df -h /` stays within the budget in section 3.3.

### T7. Load and cleanup checks (½ day)

- Run `apps/api/loadtest/lab_storm.py` with small numbers that match the caps, for example `--students 8 --window 120`. Confirm refusals are clean messages, not 500s, and that nothing is left running afterwards.
- Idle culler: open a lab, close the tab, wait 30 min. The session stops and the container is gone.
- After a Docker & K8s session stops, `df -h /` returns to roughly where it was. The inner Docker and k3s data lived in the container, which is removed.

### T8. Clean up and document (½–1 day)

- Remove `images/linux`, `images/fullstack` and `images/docker-k8s` (with `kind-config.yaml`) and their compose services, **after** the owner agrees. Update any test that referenced them.
- Update `docs/labs/README.md`:
  - the "What is built" table: unified image, k3s instead of kind
  - the deployment steps
  - the caps and disk floor settings
- Add the new settings to `infra/labs/.env.example`: `HUB_BIND`, `LAB_MAX_*`, `LAB_MIN_FREE_GB`, `LAB_AI_CPU`.
- Update `CLAUDE.md` "Current state", labs bullet: one line on the unified image and the server.
- If routes or models changed:
  - regenerate `apps/api/openapi.json`
  - run `cd packages/api-client && npm run generate`
  - run `alembic check`

### T9. Before the PR

From `CLAUDE.md`, "Definition of done". All must be green:

```bash
cd apps/api
venv/Scripts/python -m pytest tests -q
venv/Scripts/python -m alembic check
cd ../web
pnpm exec tsc --noEmit
pnpm build
python scripts/ui_codemod.py --check src
pnpm exec playwright test e2e/screen29*.spec.ts      # lab pages
```

Then open a PR titled `feat(labs): unified lab server (Linux, Full-Stack, Docker & K8s) on one 30 GB node`. In the description, include:
- the `df -h /` and `free -m` numbers from T6
- the image size from T3
- the Sysbox version from T2
- anything you could not do

**The owner reviews before merging** (`infra/` and labs).

---

## 5. Estimates

| Task | Days |
|---|---|
| T0 server, T1 overlay2 | 1 |
| T2 Sysbox | 0.5–1 |
| T3 unified image | 1–2 |
| T4 hub config + tests | 1 |
| T5 guardrails + tests | 1–2 |
| T6 portal connection | 1 |
| T7 load/cleanup, T8 docs, T9 checks | 1.5 |
| **Total** | **7–9 working days** |

## 6. Risks and open questions

| Risk | What to do |
|---|---|
| Sysbox does not support this Docker 29 + kernel 5.15 + cgroup v1 combination | Find out in T2 before anything else. Fallback: a second small VM for Docker & K8s only, with no `privileged`. |
| k3s inside Sysbox fails on overlay snapshots | Try `--snapshotter native` (slower, more disk), and check Sysbox's k3s notes. |
| 8 GB RAM is not enough in real classes | Lower the caps (T5), or give the node more RAM. Disk is not the limit, RAM is. |
| A lab escape could reach Judge0 on the same node | Accepted for the pilot (both are untrusted-code services). For large classes, split labs and Judge0 onto separate nodes. |
| Students lose work when a session ends (`remove=True`) | By design for disk. Tell students in `README-lab.md` to push to git or download files. Persistent homes are a separate decision for the owner. |
| The registry cache fills the disk | 72 h TTL (T5) plus the disk floor. If needed, restrict it to `docker.io/library/*`. |

## 7. Out of scope

- AI Notebook (`ai-cpu`) on this server, and GPU labs.
- Cyber Range: it has its own isolated node (`infra/cyber-range`) and must never run on this hub (`test_cyber_range_never_runs_on_the_shared_lab_hub`).
- TLS and public access for the hub (needed for production; separate task).
- Hosting the portal on Render or Vercel.

## 8. Quick reference

| What | Where |
|---|---|
| Lab rules and adapter | `apps/api/services/lab_orchestrator.py` |
| Lab settings | `apps/api/core/config.py` (`LAB_*`, `JUPYTERHUB_*`) |
| Hub config | `infra/labs/hub/jupyterhub_config.py` |
| Compose for labs | `infra/labs/docker-compose.yml`, `.env.example` |
| Security tests | `apps/api/tests/test_lab_isolation.py` |
| Labs docs | `docs/labs/README.md` |
| Judge0 node setup | `infra/judge0/setup-ubuntu.sh`, `docs/deploy/JUDGE0.md` |
| Judge0 check | `apps/api/ops/judge0_check.py` |
| Project rules | `CLAUDE.md` (read "Architecture rules" and "Definition of done") |
| Demo logins | `priya.r@demo.edu` (student), `arun.k@demo.edu` (trainer); password `password123` |
