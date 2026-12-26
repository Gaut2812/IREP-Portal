# Run the IREP Virtual Lab locally

This setup adds isolated student workspaces (3 at a time by default) to the existing portal. Use a trusted Windows development machine, fictional learners and a development database. Students only need Chrome. The operator needs Docker Desktop using Linux containers, a working IREP Python 3.11 API environment, Node and the repository's installed web dependencies. The test machine had 8 GiB assigned to Docker. Leave room for builds and other services. Image builds require Internet access. Workspaces have no direct Internet access. Package downloads go through an egress proxy with a host list per environment. See the [functionality report](VIRTUAL_LAB_FUNCTIONALITY_REPORT.md) for what works and how it was tested.

## Start from PowerShell

Start Docker Desktop. From the repository root, run the integrated portal with the existing API environment and database.

```powershell
.\scripts\start-irep.ps1
```

With a restricted PowerShell policy, use `powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\start-irep.ps1`. This applies only to the launched shell. Use the same prefix for check and stop. No system policy changes are required.

Use the existing development database configured for apps/api. The launcher starts the API from that directory and sets the portal origin and browser API URL for the child processes. It never runs seed scripts. Use `API_PYTHON` to select an existing interpreter if detection is ambiguous. The default ports are 3018 and 8018. Set `IREP_WEB_PORT` and `IREP_API_PORT` before starting to override them. An already provisioned gateway must match the exact localhost origin. Stop the managed portal before changing ports. Project catalogues are browser-origin specific.

The launcher reads the user-specific Windows DPAPI file `%LOCALAPPDATA%\IREP-Portal\workspace.dpapi`. On first use it imports an existing private IREP_WORKSPACE_KEY from the shell or API .env, or creates a random secret for a new installation. With an existing manager and no saved secret, run once from its original configured shell. Never put this key in a public Next.js variable. See the [runtime report](IREP_VIRTUAL_LAB_RUNTIME_FIX_REPORT.md) for verified results.

Open http://localhost:3018 and sign in using the portal login and an existing student account. A role switch without a valid bearer token cannot start a workspace. Open Student → Virtual Lab → Code Workspace, name the project and follow the six steps. Choose CPU Standard. Save files under `/workspace` before stopping, switching, submitting or leaving. Stop the active project before opening another. For a notebook choose Notebook Workspace. For practice use Coding Practice or SQL Workspace. The GPU demo is an explicit browser-only mode. Return to live tools before working on real files.

## Settings and operations

| Variable | Default | Used by |
| --- | --- | --- |
| IREP_WORKSPACE_KEY | stored by launcher | Manager and API only |
| IREP_PORTAL_ORIGIN | http://localhost:3018 | Exact gateway frame and form origin |
| IREP_SEATS | 3 | Workspaces that may run at the same time. One per student |
| IREP_CPU_SECONDS | 14400 | CPU workspace time per account per UTC day |
| IREP_GPU_SECONDS | 7200 | GPU workspace time per account per UTC day |
| IREP_DISK_MB | 6144 | Project and home storage per project, checked every 30 seconds |
| IREP_EGRESS_HOSTS | empty | Extra hosts that every workspace may reach, separated by spaces. The normal lists are per environment in `infra/workspaces/catalogue.py` |
| IREP_SESSION_SECONDS | 7200 | Hard session lifetime |
| IREP_IDLE_SECONDS | 900 | Timeout since last visible portal heartbeat |
| IREP_ADVANCED | 0 | Set 1 to offer a 4 vCPU, 4 GiB profile |
| NEXT_PUBLIC_API_URL | set by launcher | Derived from IREP_API_PORT |

CPU Standard uses 2 vCPU and 2 GiB. GPU Standard (2 vCPU, 4 GiB, PyTorch only, one student at a time) appears only when the `torch-gpu` image is built and a container has really used the GPU. The admin lab page shows live use and lets IREP staff change the limits. Limits saved there win over the variables above. After changing manager settings repeat the Compose up command. Save first. Restarting ends active sessions.

```powershell
.\scripts\check-irep.ps1
.\scripts\stop-irep.ps1
```

Stop active projects in IREP first. The stop script leaves previously running containers alone. Do not use `down -v` or prune volumes. Project data uses Docker volumes named `irep-data-<hash>` and `irep-home-<hash>`. The manager keeps the project list, so projects open from any browser. Browser storage holds local backups and individual submission history. The ZIP button in the workspace bar downloads the whole project. Assignments and submissions are saved in the portal database and file storage.

## Machine labs: Linux, Networking, DevOps, Cloud

These labs give each student a virtual machine. They need KVM on the Docker host and their own images (7.6 GB in total as Docker lists them, plus build cache; the build can take 20 minutes or more):

```powershell
docker compose -f infra\workspaces\images.yml --profile vm build
```

Then start the portal again. `start-irep.ps1` loads the KVM module in Docker Desktop's own Linux machine and gives access to `/dev/kvm`. This lasts until Docker Desktop restarts, and the start script repeats it. If virtualization is unavailable, these labs are reported as unavailable and the others keep working.

| Environment | CPU, memory, storage | Contents |
| --- | --- | --- |
| Linux | 2 vCPU, 2 GiB, 8 GB | Ubuntu 24.04 with systemd, administrator rights |
| Networking | 2 vCPU, 2 GiB, 8 GB | The same, plus `irep-net`, a routed network with a client, a router, two servers and a load balancer |
| DevOps | 4 vCPU, 4 GiB, 20 GB | Docker, Compose, Kubernetes (k3s), Terraform, OpenTofu, Ansible, GitHub CLI, act. Jenkins, Prometheus and Grafana start as containers from the starter project |
| Cloud | 4 vCPU, 3 GiB, 16 GB | AWS, Azure, Google Cloud and Oracle command lines, Terraform, and local emulators. `irep-cloud` tells emulated from real |

Each machine also uses 512 MiB for QEMU. The manager refuses a start that would leave the Docker host less than 1.5 GiB.

## Real cloud accounts (off by default)

Only AWS is implemented. Set these for the API, from a secret store, and restart it:

| Variable | Default | Meaning |
| --- | --- | --- |
| LAB_CLOUD_AWS_ROLE_ARN | empty | Role that students' temporary credentials come from |
| LAB_CLOUD_AWS_ACCESS_KEY_ID, LAB_CLOUD_AWS_SECRET_ACCESS_KEY | empty | A user that may only assume that role. Never the root account |
| LAB_CLOUD_REGIONS | ap-south-1 | Approved regions |
| LAB_CLOUD_MAX_HOURS | 4 | Longest access per request |
| LAB_CLOUD_MONTHLY_LIMIT_INR | 0 | Approvals stop when this much is reserved. 0 allows none |

Use a separate AWS account for labs. The role needs EC2 and S3 rights only, because each session is limited further but can never exceed the role. Set the EC2 quota low and add an AWS Budget with alerts, because the portal's limit counts approved budgets and not the invoice. Run the worker, which removes expired resources every 5 minutes.

## Troubleshooting

* **Machine labs unavailable** — Check that virtualization is on in the BIOS and that the `vm` images are built, then run `start-irep.ps1` again.
* **A site is blocked inside a lab** — This is intended. Add a host for one environment in `catalogue.py`, then start again.

* **Offline manager** — Check Docker Desktop, health checks and matching key. Run the API on the Windows host. Ports 19841 and 19842 bind to IPv4 loopback. An unrelated service on port 8000 can stay up.
* **Frame denied** — Use the exact localhost origin and a Chromium browser supporting partitioned cookies on localhost. Allow `*.localhost` loopback resolution. Keep form POST, iframe, WebSocket and cookie support enabled. Reconnect after suspension. Do not disable browser security.
* **Image missing** — Build the named profile in images.yml. CPU-only installs omit the optional torch and tensorflow images. Confirm Docker has sufficient disk space.
* **All seats occupied** — Raise IREP_SEATS if the computer has the memory, stop your previous session from the dashboard or ask a signed-in IREP administrator to end it. Closing a tab leaves usage running until the manager expires the session.
* **Preview unavailable** — Start the application, then select its port (3000, 5173, 5000, 8000, 8080 or 8501). Applications bound to 127.0.0.1 work too. No host port publication is needed.
* **Snapshot too large** — The volume keeps all saved files. The local archive transfer is bounded at 24 MiB including tar overhead. Browser imports cap entries at 250, binary files at 20 MiB and editable files at 2 MiB. Exclude large assets manually and put references in the README. Trainer sharing has a 5 MiB encoded limit. The file picker and browser backup are unsuitable for large model exports.
* **No GPU** — Run `docker compose -f infra\workspaces\images.yml --profile gpu build` (about 15 GB), then start again. The host needs an NVIDIA driver with WSL support.

## Architecture

```mermaid
flowchart LR
 Student[Next.js portal] -->|IREP bearer| API[FastAPI development lab routes]
 API -->|loopback key| Manager[Docker controller]
 Manager -->|lease| Routes[(Gateway routes)]
 Manager --> Ledger[(Session history)]
 Student -->|one-use form POST| Gateway[Workspace gateway]
 Routes --> Gateway
 Gateway -->|HTTP and WebSocket| Runtime[Private OpenVSCode or JupyterLab]
 Gateway -->|separate origin| App[Allowed preview port]
 Manager --> Runtime
 Runtime --> Files[(Student project volume)]
 Runtime -->|approved HTTPS hosts| Egress[Egress proxy]
 API --> Exchange[Scoped assignment exchange]
 Trainer --> API
 Admin --> API
```

See [IDE](IREP_OPENVSCODE_INTEGRATION.md), [notebooks](IREP_JUPYTERLAB_INTEGRATION.md), [security and storage migration](IREP_WORKSPACE_SECURITY.md) and [verification and file list](IREP_VIRTUAL_LAB_TEST_REPORT.md).
