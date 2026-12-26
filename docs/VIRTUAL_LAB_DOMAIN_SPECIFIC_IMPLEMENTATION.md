# IREP Virtual Lab: domain-specific interfaces

25 December 2026. Tested on one Windows 11 laptop: 16 GB RAM, Docker Desktop with 12 CPUs and 7.6 GB, NVIDIA RTX 3050 6 GB.

## Summary

- **Each of the nine lab types now has its own screen inside the portal.** Each screen is connected to the student's own running environment.
- **All lab checks pass:** 105 checks of the new screens' backend, 14 browser tests of the lab screens, and the earlier lab checks again (section 9).
- **`print("HI")` works.** The student clicks Run, and the terminal shows `HI` from a real Python process.
- **Not production-ready.** The workspace routes exist only in development, and the gateway accepts only `localhost` (section 13).
- **Real cloud accounts are not connected.** AWS access is built but has never run against real AWS. Azure, Google Cloud and Oracle are not implemented. The local Cloud lab is an emulator, and the screen says so.
- **Two trainer requirements are partial:** resource limits per assignment, and starting a lab from the course page (section 8).
- **The full API test suite has 3 failures** in attendance and at-risk code that this work did not change (section 9).
- Nothing is committed. `infra/` and lab changes need a person's review (CLAUDE.md).

Status words: **PASS** was tested and works. **PARTIAL** works with the limit stated. **NOT IMPLEMENTED** does not exist. **BLOCKED BY INFRASTRUCTURE** needs hardware or an account that is missing. No lab feature is classified FAIL.

## 1. What existed before

The [functionality report](VIRTUAL_LAB_FUNCTIONALITY_REPORT.md) of 23 December describes the earlier state.

| Area | Before this work | Decision |
|---|---|---|
| Execution (containers, virtual machines, GPU) | Worked: 22 of 22 core checks passed before any change | Kept |
| Sign-in, batches, programs, assignments, reviews, limits | Worked | Kept |
| Screens | Every lab opened the same VS Code screen, or JupyterLab | Replaced by one screen per lab type |
| Database lab | SQLite files in the code editor. No server and no query tool | New image and screen |
| Linux, Networking, Cloud, DevOps | Real machines, used only through a terminal in VS Code | New screens on the same machines |
| Landing page | Project list with quick-launch buttons | Lab cards |

No lab category was renamed or removed. The landing page lists the labs that IREP already had, and each one opens the matching screen.

## 2. Screens

![Landing page](verification/domain-labs/ui-landing.png)

| Lab type | Screen | Opened by |
|---|---|---|
| Programming | VS Code (code-server) | Python, Java, C and C++, DSA |
| Linux | Full-size terminals, exercises, files, system information | Linux Administration |
| Cloud | Console with ten sections | Cloud Computing |
| Data science | JupyterLab with files, variables and outputs | Data Science, Data Analytics |
| AI and ML | Notebook or Python editor, runtime choice, metrics, training log | AI, Machine Learning, Deep Learning, Generative AI |
| Web | Editor, live preview, browser console | Web Development, Full Stack |
| Database | Explorer, SQL editor, results, relationships | SQL and Database |
| DevOps | Console with ten sections | DevOps |
| Networking | Topology canvas, device settings, tests | Networking |

`kind.ts` chooses the screen from the project's environment. `RemoteWorkspace.tsx` draws the common header: Back to Virtual Labs, lab and workspace name, connection, save status, resource usage, Help, Stop Workspace. It also holds submit, checks, ZIP, restart and full screen. Each lab screen loads only when it is opened.

**Back to Virtual Labs** leaves the workspace running, so the student can resume it. **Stop Workspace** ends it. Files stay in both cases.

## 3. Backend

```mermaid
flowchart LR
 Screen[Lab screen] -->|bearer token| API[FastAPI]
 API -->|private key| Manager
 Screen -->|WebSocket, one-use ticket| Gateway
 Gateway -->|session token| Bridge[Bridge in the student's environment]
 Bridge --> Work[Shell, files, jobs, kernels, databases, network]
 Manager -->|creates| Box[Container or virtual machine]
 Box --- Bridge
 Box -->|approved hosts only| Egress[Egress proxy]
```

The **bridge** is new. It is a small Python program that runs inside each student's environment, with that student's rights. The screens use it for terminals, files, commands, long-running jobs, Jupyter kernels, SQL and the lab network. It needs no extra packages and is mounted read-only from the volume `irep-lab-tools`.

How a connection is protected:

1. The API checks the user and asks the manager for a ticket.
2. The ticket works once, within 30 seconds, and only from the portal's own address.
3. The gateway adds a session token that the browser never sees. The bridge refuses connections without it.
4. The portal renews the connection with heartbeats. Without them it ends after 75 seconds.

Containers run Programming, Web, Data, AI and Database labs. Linux, Networking, DevOps and Cloud labs need administrator rights, so each student gets a KVM virtual machine.

## 4. Feature status by lab

### Programming

![Programming](verification/domain-labs/ui-programming.png)

| Feature | Status | Notes |
|---|---|---|
| `main.py` with `print("HI")`, Run, `HI` in the terminal | PASS | Browser test |
| Python, C, C++, Java, JavaScript | PASS | Also TypeScript, SQL and Shell |
| Multi-file imports, input, compilation | PASS | |
| Files, search, tabs, highlighting | PASS | |
| Packages (`pip`, `npm`) | PASS | Approved package hosts only |
| Python debugging | PASS | |
| Java and C++ debugging in the editor | NOT IMPLEMENTED | `gdb` works in the C++ terminal |

### Linux

![Linux](verification/domain-labs/ui-linux.png)

| Feature | Status | Notes |
|---|---|---|
| Bash, several terminals, split, restart, clear | PASS | |
| Resize, history, Tab, Ctrl+C | PASS | |
| All commands listed in the request | PASS | |
| Permissions, scripts, processes, `apt`, logs, services | PASS | |
| Files and installed packages after a restart | PASS | |
| Exercises with an automatic check | PASS | One exercise checked in the browser |
| Terminals survive a lost connection | PASS | |

### Cloud

![Cloud](verification/domain-labs/ui-cloud-compute.png)

| Feature | Status | What it really is |
|---|---|---|
| Create, stop, terminate a server | PASS, emulated | A record in Moto. No server runs |
| Networks, subnets, firewalls, databases, users | PASS, emulated | Records in Moto. No traffic flows and permissions are not enforced |
| Object storage | PASS | A real S3-compatible server on the student's machine, not Amazon S3 |
| Deploy an application and open it | PASS | A real container on the student's machine |
| Cloud shell | PASS | A real shell with `aws`, `az`, `gcloud` and `oci` |
| Terraform and OpenTofu | PASS | Real tools, run against the emulator |
| Monitoring and resource usage | PASS | Measured on the student's machine |
| Real AWS | BLOCKED BY INFRASTRUCTURE | Built, but no account is configured. "Real AWS" is disabled until staff approve a request |
| Spending on real cloud | PARTIAL | Shows the approved amount, not the AWS invoice |
| Real Azure, Google Cloud and Oracle | NOT IMPLEMENTED | Only the command-line tools are installed |

No billable resource was created.

### Data science

![Data science](verification/domain-labs/ui-data-science.png)

| Feature | Status | Notes |
|---|---|---|
| Notebook cells, Markdown, Run, Run All, Save | PASS | JupyterLab with a real kernel |
| Interrupt and restart the kernel, separate kernels | PASS | |
| Variables, data preview, generated charts | PASS | Read from the running kernel |
| CSV, Excel and JSON | PASS | |
| NumPy, Pandas, Matplotlib, scikit-learn, packages | PASS | |
| Notebook import and export, saved data | PASS | JupyterLab opens on its launcher; the student then opens the notebook |

### AI and ML

![AI with a GPU](verification/domain-labs/ui-ai-gpu.png)

| Feature | Status | Notes |
|---|---|---|
| Train a model, live loss and accuracy | PASS | `train.py` trains on real digit images. Accuracy was about 0.98 on the test images |
| Training jobs that keep running, stop training | PASS | Jobs continue when the browser is closed, until the session ends |
| Save, reload and download weights | PASS | Reloaded in a new process |
| CPU or GPU choice | PASS | Tested on the RTX 3050. Without a GPU, the option is unavailable and the screen says so |
| GPU use and GPU memory | PASS | |
| PyTorch, scikit-learn, OpenCV | PASS | |
| TensorFlow, Transformers | PASS | Run in the workspace. Transformers used a small local model |
| Experiment charts for the student's own code | PARTIAL | The code must write its metrics with `irep_ml`, as `train.py` does |

### Web

![Web](verification/domain-labs/ui-web.png)

| Feature | Status | Notes |
|---|---|---|
| Editor, Run, Stop, Refresh, terminal | PASS | |
| Live preview of the running application | PASS | |
| Browser console with messages and errors | PASS | |
| Desktop, tablet and mobile widths | PASS | |
| HTML, Node.js, React, Next.js, Flask, FastAPI | PASS | |
| Preview ports | PASS | Fixed list, reachable only by the student's own session |

### Database

![Database](verification/domain-labs/ui-database-relationships.png)

| Feature | Status | Notes |
|---|---|---|
| PostgreSQL and SQLite | PASS | |
| MySQL | PARTIAL | The server is MariaDB, which is MySQL-compatible. It is not Oracle MySQL, and the screen says so |
| Tables, insert, update, delete, select | PASS | On all three engines |
| Results, execution time, real error messages | PASS | |
| Begin, Commit, Rollback | PASS | |
| Structure, relationships, CSV import and export | PASS | The Export CSV button itself has no test |
| Saved scripts, backup file, data after a restart | PASS | Backup tested with PostgreSQL |
| Own database per student | PASS | The servers run inside the student's container. The IREP database cannot be reached |

### DevOps

![DevOps](verification/domain-labs/ui-devops-kubernetes.png)

| Feature | Status | Notes |
|---|---|---|
| Git: initialize, commit, branch, history, clone | PASS | |
| Build images, run and stop containers, logs, use | PASS | Docker runs inside the student's machine. The host's Docker socket is not shared |
| Compose | PASS | Deployed in the browser |
| Terraform, OpenTofu, Ansible | PASS | Tested on the machine. Their buttons on the Deployments page have no browser test |
| Pipelines with stages | PASS | GitHub Actions workflows, run locally with `act`. Jenkins runs as a container |
| Kubernetes: deploy, scale, logs, restart after failure | PASS | One k3s node. The first start takes about 90 seconds |
| Pipelines on GitHub's servers | NOT IMPLEMENTED | Needs the student's own GitHub account |

### Networking

![Networking](verification/domain-labs/ui-networking.png)

| Feature | Status | Notes |
|---|---|---|
| Computers, servers, routers, switches, firewalls, cables | PASS | Linux network namespaces, not vendor devices. The screen says so |
| Addresses, subnets, routes, DNS | PASS | |
| Ping, traceroute, DNS lookup, HTTP | PASS | Real packets. A cut cable or a firewall rule really blocks them |
| Interface state and counters, terminal on a device | PASS | |
| Save and restore the topology | PASS | |
| Dynamic routing (OSPF, BGP), VLANs, Cisco commands | NOT IMPLEMENTED | Static routes only |

## 5. Files

All of `infra/workspaces/` and `apps/web/src/features/labs/projects/` was already uncommitted before this work, so git shows whole new files.

| Area | New | Changed |
|---|---|---|
| Bridge | `infra/workspaces/bridge/` | |
| Images and services | Stage `database` in `Dockerfile` | `manager.py`, `gateway.mjs`, `catalogue.py`, `store.py`, `Services.Dockerfile`, `images.yml`, `vm/irep-vm`, `scripts/irep-local.ps1` |
| API | | `routers/dev_workspaces.py`, `routers/dev_lab_access.py`, `services/lab_environments.py` |
| Starters | `seed/lab_starters/ai/`, `seed/lab_starters/sql/` | |
| Web | `LabCard.tsx`, `domain/` (one file per lab, plus shared parts) | `RemoteWorkspace.tsx` (rewritten), `ProjectHome.tsx`, `Create.tsx`, `services.ts`, `model.ts`, `workspaces.ts` |
| Tests | `infra/workspaces/domain_checks.py`, `e2e/virtual-lab-domains.spec.ts` | `checks.py`, four lab browser specs, `workspaces.test.ts`, `test_dev_workspaces.py`, `test_dev_lab_access.py` |

Removed: `remote.module.css`, which only the old workspace screen used.

There is no database migration. `openapi.json` does not change, because development routes are not part of it.

## 6. API endpoints

Under `/api/v1/dev/labs`, in development only.

| Route | Who | Change |
|---|---|---|
| `POST /workspaces/bridge` | Student | **New.** Returns the address and one-use ticket for the lab screen |
| `POST /workspaces/start`, `/restart` | Student | Also accept the `database` environment, the `ui` tool and a file to open |
| `POST /workspaces/stop`, `/status`, `/heartbeat`, `/preview`, `/export`, `/snapshot`, `/delete` | Student | Unchanged addresses |
| `GET /starters/{lab}` | Student | Also `sql` and `ai` |
| `GET /environments`, `PUT /environments/batches/{id}`, `PUT /environments/programs/{id}` | All, trainer, staff | The database environment can be assigned |
| `PUT /workspaces/admin/limits` | Staff | Unchanged |
| `/cloud…` | Student, staff | Unchanged |

Requests on the WebSocket: `term.*`, `exec`, `job.*`, `fs.*`, `stats`, `kernel.*`, `runs`, `net`, `sql`.

## 7. Images, infrastructure and settings

Images start only when a student opens a lab that needs them.

| Image `irep-project-…:2` | Size | Contents |
|---|---|---|
| `python`, `java`, `cpp`, `web` | 2.2 to 2.8 GB | Languages and editor |
| `notebook` | 3.8 GB | JupyterLab and data libraries |
| `database` (new) | 2.7 GB | PostgreSQL, MariaDB, SQLite |
| `torch`, `tensorflow` | 5.3 and 5.7 GB | AI on the CPU |
| `torch-gpu` | 15.1 GB | PyTorch with CUDA |
| `linux`, `network` | 1.2 GB each | Ubuntu virtual machines |
| `devops`, `cloud` | 2.2 and 3.0 GB | Virtual machines with Docker and tools |

| Needs | For |
|---|---|
| 2 vCPU and 2 GB per student | Container labs, Linux, Networking |
| 4 vCPU and 3 to 4 GB per student, plus 0.5 GB | Cloud, DevOps |
| KVM (`/dev/kvm`) | Linux, Networking, DevOps, Cloud |
| NVIDIA GPU and driver | GPU runtime, one student at a time |

There are no new environment variables. The main ones are below; the [setup guide](IREP_VIRTUAL_LAB_SETUP.md) has the full list. Limits that staff save in the portal win over these variables.

| Variable | Default | Meaning |
|---|---|---|
| `IREP_WORKSPACE_KEY` | Created by the start script | Secret between API and manager |
| `IREP_PORTAL_ORIGIN` | `http://localhost:3018` | The only address that may open a lab |
| `IREP_SEATS` | 3 | Workspaces at the same time |
| `IREP_CPU_SECONDS`, `IREP_GPU_SECONDS` | 14400, 7200 | Daily time per student |
| `IREP_SESSION_SECONDS`, `IREP_IDLE_SECONDS` | 7200, 900 | Longest session, idle stop |
| `IREP_DISK_MB` | 6144 | Storage per project |
| `LAB_CLOUD_*` | Empty | Real AWS. Off without them |

## 8. Landing page, trainers and training programs

| Requirement | Status | Notes |
|---|---|---|
| Card with icon, description, tools, needs, status, Launch or Resume | PASS | |
| Resource usage on the card | PASS | Only while the workspace runs. Nothing is shown otherwise |
| Only labs of the student's program and batch | PASS | The API also refuses other environments |
| Trainer assigns environments to a batch | PASS | |
| Practical assignment, starter files, datasets, expected results | PASS | Uploads up to 5 MB |
| Review work, monitor completion | PASS | |
| Trainer sets resource limits | PARTIAL | The trainer chooses the runtime type for an assignment. Limits in CPU, memory or time are set by staff for all labs |
| Student starts the assigned lab from the training program | PARTIAL | It starts directly under Virtual Labs, "Trainer assigned". There is no button on the course page |

## 9. Test results

All results are from 25 December 2026. The outputs are in [verification/domain-labs](verification/domain-labs/).

| Check | Result |
|---|---|
| New lab checks, `domain_checks.py` | 105 of 105: Linux 22, Networking 12, Cloud 4, DevOps 7, Database 24, Web 9, Data 9, AI 7, Security 8, Capacity 3 |
| Browser tests of the new screens | 14 of 14 |
| Earlier browser tests of the labs | 22 of 22. Expectations were updated for the new screens |
| Earlier checks, `checks.py`: core and isolation | 46 of 46 |
| Machine security | 11 of 11 |
| Packages, frameworks, ML, Linux, Networking, Cloud, DevOps, monitoring | 75 of 75 |
| PyTorch, TensorFlow, Transformers | 3 of 3 |
| Limits, three students at once, GPU | All passed |
| Web unit tests, types, lab style check, production build | 400 unit tests passed, the rest clean |
| **Full API test suite** | **965 passed, 10 skipped, 3 failed, 1 clean-up error** |

**The API failures.** All are in code that this work did not change:

- `test_screen_09_attendance.py`: `test_class_ended_on_07_shows_75_percent_rule_on_09`. Deleting a live meeting breaks a foreign key. The clean-up error has the same cause.
- `test_screen_13_trainer_dashboard.py`: `test_rule_engine_flags_karthik_for_attendance_and_score` and `test_parent_call_action_notifies_parent_once`. The low-attendance rule does not fire.

These results come from a freshly seeded database. On the everyday development database, 29 tests failed before the run stopped at its failure limit. Other data and the running API change that database during the tests.

**Changes to test expectations.** One machine security check first failed because it expected the new shared tools volume to be deleted with a workspace. The check now leaves out that one volume. Two machine browser tests passed only when run alone, because this laptop has too little memory for several machines.

**Required cross-cutting tests**

| Test | Status |
|---|---|
| Files, database rows and Linux changes remain after stop and start | PASS |
| Signed-out user gets 401, wrong role gets 403, other students get no ticket | PASS |
| Reconnection keeps terminals and jobs | PASS |
| Several students at once | PASS with three containers, and with one large machine plus one container |
| A start that needs more memory than is free is refused with a reason | PASS |

## 10. Security

| Requirement | Status | Notes |
|---|---|---|
| Separate environment and network per student | PASS | Containers share the host's kernel |
| Non-root, read-only tools, no Docker socket | PASS | Students are administrator only inside their own virtual machine |
| CPU, memory and process limits | PASS | |
| One GPU workspace at a time | PASS | No memory limit per student on the GPU |
| Storage limit | PARTIAL | Measured every 30 seconds, so it can be exceeded briefly |
| Internet only through approved hosts | PASS | |
| WebSocket and preview access | PASS | Wrong, reused and foreign tickets are refused |
| IREP database, API and manager not reachable from a lab | PASS | |
| Automatic stop and clean-up | PASS | |
| Temporary AWS credentials, quotas, clean-up | BLOCKED BY INFRASTRUCTURE | Tested only against an emulator that does not enforce permissions |
| Independent security test | NOT IMPLEMENTED | Needed before production |

## 11. Known limitations

- **Memory.** This laptop runs one large machine (DevOps or Cloud) at a time. More students need larger servers.
- **Disk safety in machine labs.** The machine's system disk now uses the `unsafe` cache mode, because Kubernetes could not start on a slow disk without it. A power failure of the host can damage that system disk. Project files are stored separately.
- **One reset system disk.** The Linux, Networking and DevOps images were rebuilt. One Linux project's system disk, last used in today's tests, will be created again at its next start. Packages installed there are lost. Project files are kept.
- **Kubernetes** loads its images at every start, which takes about 20 seconds.
- **Automatic checks can be cheated.** The student controls the machine that is checked, so trainers should still read the work.
- **Screen size.** The labs are designed for laptops and desktops.
- **Unit tests on Node 26** need `NODE_OPTIONS=--no-experimental-webstorage`. Without it, 56 tests fail for a reason unrelated to the labs.

## 12. Start and test locally

From the repository root, in PowerShell, with Docker Desktop running:

```powershell
# Images. The first build needs Internet access; the machine images can take 20 minutes or more
docker compose -f infra\workspaces\images.yml --profile cpu build
docker compose -f infra\workspaces\images.yml --profile ai build
docker compose -f infra\workspaces\images.yml --profile vm build
docker compose -f infra\workspaces\images.yml --profile gpu build     # only with an NVIDIA GPU

# Start and stop
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\start-irep.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\stop-irep.ps1
```

Open http://localhost:3018, sign in as `priya.r@demo.edu` with `password123`, and choose Virtual Labs.

```powershell
# Backend checks: linux web database data ai network devops cloud security capacity
$env:PYTHONIOENCODING = 'utf8'
apps\api\venv\Scripts\python.exe infra\workspaces\domain_checks.py web database

# Browser tests
cd apps\web
$env:IREP_LOCAL_CHECK = '1'
$env:PLAYWRIGHT_API_URL = 'http://localhost:8018/api/v1'
$env:PLAYWRIGHT_TEST_BASE_URL = 'http://localhost:3018'
pnpm exec playwright test virtual-lab-domains --workers 1
```

Each student can have one running workspace. Add `--student=uma.s@demo.edu` to use another account.

## 13. Production deployment

**Do not deploy this yet.** `ENVIRONMENT=production` does not load the workspace routes, and that should stay so until these steps are done:

1. Get the changes to `infra/`, the gateway and the lab routes reviewed by a person.
2. Run workspaces on their own Linux servers with KVM, never on the database or API server.
3. Give workspaces their own wildcard domain with TLS, and change the gateway, which accepts only `localhost`.
4. Add a stronger sandbox, such as gVisor or Kata Containers, for the container labs. Repeat the isolation checks.
5. Replace the single manager with one that handles several servers. Move its JSON files into the database.
6. Use volumes with hard quotas, encryption, backups and a tested restore.
7. Scan and sign the images, and push them to a private registry.
8. For real cloud, use a separate AWS account with a low EC2 quota and a budget alert. Test permissions and clean-up there first.
9. Get an independent security test and a load test at the real class size.

Then set the variables of section 7 from a secret manager and start with one class.
