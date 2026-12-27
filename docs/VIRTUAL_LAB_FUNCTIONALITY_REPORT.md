# IREP Virtual Lab: functionality report

> **Note (2026-12-27):** OpenVidu was removed from the portal on 2026-12-26. Live classes and interview rooms run on LiveKit (`docs/deploy/LIVEKIT.md`). OpenVidu results below are kept as the record of that day's testing.

23 December 2026. Tested on one Windows 11 development computer (16 GB RAM, Docker Desktop with 12 CPUs and 8 GB, NVIDIA RTX 3050 6 GB).

The lab screens changed on 25 December 2026. See [domain-specific interfaces](VIRTUAL_LAB_DOMAIN_SPECIFIC_IMPLEMENTATION.md). This report still describes the execution services.

## Summary

- **Run works.** A student creates `main.py`, writes `print("HI")`, clicks Run and sees `HI` in the integrated terminal. The output comes from a real Python process in the student's own container.
- **Linux, Networking, DevOps and Cloud labs work.** Each student gets a real Ubuntu virtual machine with administrator rights, opened in the same editor. Commands, services, containers and Kubernetes run in that machine (section 3).
- **The Cloud lab uses local emulators.** Most of them keep state but start no real cloud computers. Real AWS access is built but **BLOCKED BY CREDENTIALS**. Azure, Google Cloud and Oracle accounts are not connected (section 4).
- Trainers choose environments per batch, add automatic checks to assignments and see the real results. Administrators see real figures and change limits (section 5).
- **Not production-ready.** The workspace routes exist only in development, and the gateway accepts only `localhost`. Section 14 lists what is missing.
- Up to 10 students were measured on this computer, with Python containers. At most two virtual machines ran at once.
- GPU support was tested on a real GPU, with one student at a time.
- There is a new database migration, `0062_lab_environments`. Nothing has been committed. Changes to `infra/`, labs and migrations need a person's review (CLAUDE.md).

## 1. Root causes

Python itself always worked: `python main.py` inside the old container printed `HI`. The failures were around it. Evidence: [00-before.txt](verification/virtual-lab/evidence/00-before.txt).

| # | Cause | Effect for the student | Fix |
|---|---|---|---|
| 1 | No installed extension provided a Run command | No working Run button | New `irep-runner` extension and `irep-run` program |
| 2 | The gateway had no restart policy and stayed down after a Docker restart | Dead editor and terminal | `restart: unless-stopped` |
| 3 | Workspaces had no route to package hosts | `pip install` and `npm install` failed | Egress proxy with a fixed host list |
| 4 | Node, npm, GCC, G++, Java, tsx and SQLite were missing from the Python image | Other languages could not run | All runtimes in the shared base image |
| 5 | Home was a 512 MB temporary, non-executable folder | Tools and history were lost or blocked | Persistent home volume and a `.venv` per project |
| 6 | One seat for the whole portal, and one failed heartbeat closed the editor | Others were locked out, work was interrupted | Concurrent sessions, reconnect without closing the editor |

Testing the new version found more defects, now fixed:

| Defect | Evidence | Fix |
|---|---|---|
| The first terminal stayed blank for up to about 28 s. VS Code creates the terminal service from a queue that runs only when the browser is idle, or else one item every 500 ms | Terminal backend ready after 2.8 to 16.3 s in six sessions, and prompts after up to 28 s in others | The forced step is now 20 ms. 12 of 12 terminals opened in 1.1 to 2.1 s |
| The first Run in a new session could stop with "The file could not be saved, so it was not run" | At least 2 of 10 new sessions | Run waits until the editor confirms the save. 16 of 16 new sessions printed `HI` |
| A student who filled the disk in the first 30 s raised their own storage limit | Quota check failed | Storage is measured before the student gets access |
| If Docker stalled during both start and cleanup, the seat stayed occupied | Found in the code after a real stall. The fix has no test of its own | The watchdog releases such a seat after 3 minutes |
| The Python debugger could not write to its read-only folder | Breakpoints did not work | The folder now points to temporary storage |
| In machine labs, automatic checks started in the wrong folder, so checks on project files failed | UI test | Checks now start in `/workspace` |
| Downloads failed when one of a site's addresses did not answer | OpenTofu download failed twice. One of GitHub's four addresses was dead from this network | The egress proxy tries the next address |
| A student who reopened a workspace at the moment it was stopped could get the workspace that was going away | The idle check failed once | Requests now wait until the stop has finished |
| `kubectl logs` showed nothing | DevOps check | Docker in the machine now keeps logs in a format Kubernetes can read |

## 2. Architecture

**Before:** portal → API → manager → one container for the whole portal, on an internal network without package access.

**After:**

```mermaid
flowchart LR
 Browser[Portal in the browser] -->|bearer token| API[FastAPI]
 API -->|private key, loopback| Manager
 Browser -->|one-use ticket, then cookie| Gateway
 Manager -->|creates| Box[Container per student]
 Gateway -->|editor, terminal, previews| Box
 Box --> Data[(Project and home volumes)]
 Box -->|HTTPS to approved hosts| Egress[Egress proxy]
```

- The Run button starts `irep-run` as a VS Code task in the integrated terminal. It saves open files, picks the runtime, compiles if needed, and reports the exit status.
- Each session has its own network, which contains only the student's container, the gateway and the egress proxy.
- `irep-relay` makes applications that listen on `127.0.0.1` available to the preview.
- Files are in Docker volumes, so they outlive the container.

## 3. Machine labs

Shared containers cannot safely give students administrator rights. These labs therefore run one KVM virtual machine per student, inside the same locked-down container as the other labs. No container is privileged and no Docker socket is shared. Files in `/workspace`, installed packages and services survive stop and start.

| Lab | Tested in the student's machine | Status |
|---|---|---|
| Linux, 16 checks | Files, permissions, users and groups, processes, storage, `apt`, systemd services, logs, cron, SSH, firewall, shell scripts | PASS |
| Networking, 13 checks | Two routed subnets, ping, traceroute, DNS, TCP, UDP, load balancer, reverse proxy with HTTPS, firewall rule, packet capture | PASS |
| DevOps, 16 checks | Docker, Compose, Kubernetes (deploy, scale, logs, self-healing), Terraform, OpenTofu, Ansible, Git, clone from GitHub, preview of a deployed application | PASS |
| DevOps, 2 checks | Jenkins builds a job. Prometheus and Grafana show real metrics | PASS |
| Cloud, 12 checks | See section 4 | PASS on emulators |

The machines started in 10 to 17 s. The Linux machine restarted in 11 s.

Limits:

- **GitHub Actions: PARTIALLY WORKING.** Workflows run locally with `act`. Pushing to GitHub and GitHub-hosted runs need the student's own account and were not tested.
- **Networking stays inside the lab.** The lab network is virtual, inside one machine. From the Internet only approved sites answer, and `ping` to the Internet does not work.
- **Kubernetes has one node** and is started by the student, because it needs memory.
- **Compose service names.** HTTP calls between containers skip the download proxy only for common names such as `web`, `api` or `db`. The starter's README explains the setting for other names.
- **Computers without KVM: BLOCKED BY INFRASTRUCTURE.** The portal then reports these labs as unavailable. On Windows, the start script loads the KVM module in Docker Desktop's own Linux machine.

## 4. Cloud lab

### Local practice (works without an account)

`irep-cloud` in the terminal tells the student what is emulated.

| Service | What it is | Tested |
|---|---|---|
| Object storage | A real S3 server (SeaweedFS), not Amazon S3 | Buckets, upload, download, signed links |
| EC2, VPC, security groups, IAM, DynamoDB, load balancers, alarms | **Emulated** by Moto. State is kept, but no computer or load balancer starts | Create, list, remove |
| Lambda | Emulated by Moto. The student's code really runs in a container | `{"sum":42}` |
| Azure Storage | **Emulated** by Azurite | Blob upload, list, download |
| Google Cloud Storage | **Emulated** by fake-gcs-server | Bucket upload, list, download |
| Oracle Cloud | No emulator. Only the `oci` command is installed | Version only |
| Terraform with AWS | Real Terraform against the emulator | 5 resources created and destroyed |

Azure and Google virtual machines, networks and IAM have no local emulator and are **not available**. SSH to a cloud server is not possible with emulated EC2. Students practise SSH in the Linux lab.

### Real cloud accounts

| Provider | Status | Reason |
|---|---|---|
| AWS | BLOCKED BY CREDENTIALS | Built, but no company account is configured. Never run against real AWS |
| Azure, Google Cloud, Oracle Cloud | NOT IMPLEMENTED | Also no credentials. Only the command-line tools are installed |

How AWS access works once it is configured:

1. The student asks for one of two templates: S3 storage, or one small server (`t3.micro` or `t4g.micro`).
2. IREP staff approve or decline. Approval fails when the monthly limit would be exceeded, and staff are notified at 80%.
3. The student's machine receives credentials that last one hour at most. The portal does not store or show them.
4. The credentials allow only the approved region, sizes and the student's own names or tags.
5. After the end time, a job removes the resources and repeats until nothing is left. Every step is in the audit log.

This was tested against the Moto emulator, which does not enforce IAM policies. **Before real use**, test the policy and the cleanup in a separate AWS account. Two limits need settings in AWS itself:

- IAM cannot cap how many approved servers one session starts. Set a low EC2 quota.
- The portal's limit counts approved amounts, not the invoice. Set an AWS Budget with alerts.

No real cloud account was used and nothing billable was created.

## 5. Environments, trainers and administrators

| Feature | Status | Notes |
|---|---|---|
| Ten environments, chosen per training program (staff) or batch (trainer) | PASS | The API enforces it at start. The batch setting wins |
| Images are separate and start on demand | PASS | Installed images only |
| Assignment with starter files, datasets, instructions, deadline, expected results | PASS | Saved in the database and file storage |
| Automatic checks | PASS | Commands run in the student's workspace. The trainer sees exit code and output |
| Review, marks, feedback, resubmission | PASS | |
| Active workspaces, containers, machines, CPU, memory, GPU, storage, failed starts, idle time | PASS | Measured every 30 s, storage every 10 min |
| Change limits, stop a workspace | PASS | |
| Cloud expenditure | PARTIALLY WORKING | Shows the approved amount, not the provider's invoice |

Automatic checks help the trainer but are no proof against cheating. The student is administrator of the machine and can change what a check finds. Trainers should still read the work.

The fictional figures on the administrator page were removed.

Screenshots: [student in the Linux lab](verification/virtual-lab/machine-student-linux.png), [trainer's assignment](verification/virtual-lab/machine-trainer-assign.png), [trainer's review](verification/virtual-lab/machine-trainer-review.png), [environments](verification/virtual-lab/machine-trainer-environments.png), [cloud accounts](verification/virtual-lab/machine-cloud-access.png), [administrator](verification/virtual-lab/machine-admin.png).

## 6. Code workspaces: feature status

| Feature | Status | Notes |
|---|---|---|
| Create, save, run and see output (`HI`) | PASS | UI test |
| Python, JavaScript, TypeScript, C, C++, Java, SQL, Shell | PASS | SQL uses SQLite |
| HTML | PASS | Served and shown in Preview |
| Auto-save, arguments, input, exit status, Stop | PASS | |
| Missing-runtime message | PASS | |
| Terminal: history, tab completion, Ctrl+C, several terminals, resize, reconnect | PASS | UI test |
| Explorer: create, rename, delete, copy, upload, search, ZIP | PASS | UI test |
| Explorer: move by drag and drop | NOT TESTED | Standard VS Code function |
| Files after refresh, stop, new container and another browser | PASS | |
| Multi-file projects and imports | PASS | |
| pip, npm, virtual environments, `requirements.txt` | PASS | Approved package hosts only |
| NumPy, Pandas, Matplotlib, scikit-learn, OpenCV | PASS | |
| PyTorch, TensorFlow, Transformers (CPU) | PASS | Transformers ran a small local model. No large download was tested |
| JupyterLab | PASS | UI test |
| GPU (PyTorch) | PASS | RTX 3050, one student at a time. No GPU memory limit per student |
| Preview: HTML, Express, Flask, FastAPI, React, Next.js, Streamlit | PASS | |
| CPU, memory, process and file-size limits | PASS | |
| Idle stop and session time limit | PASS | Tested with short limits |
| Storage quota | PARTIALLY WORKING | Checked every 30 s, so it can be exceeded for a short time |
| Isolation between students | PASS | Containers share the host kernel, see section 12 |
| Python highlighting, completion, errors, formatting, find, undo, debugging | PASS | UI test |
| C++ completion (clangd) | NOT TESTED | Installed in the C++ image |
| Java language server, C++ debugging in the editor | NOT IMPLEMENTED | `gdb` works in the terminal image |
| Extension marketplace | NOT IMPLEMENTED | Extensions are fixed in the image |
| 25 to 100 students | BLOCKED BY INFRASTRUCTURE | Estimated in section 13 |
| Production deployment | NOT IMPLEMENTED | See section 14 |

## 7. Files

Most workspace code was already uncommitted before this work, so git shows whole new files.

| Area | Files |
|---|---|
| Images | `infra/workspaces/Dockerfile`, `images.yml`, `.dockerignore` |
| Services | `infra/workspaces/compose.yml`, `Services.Dockerfile`, `manager.py`, `store.py`, `practice.py`, `gateway.mjs`, `egress.mjs` (new) |
| Inside the workspace (new) | `infra/workspaces/runtime/`, `infra/workspaces/extension/` |
| API | `apps/api/routers/dev_workspaces.py`, `apps/api/services/workspace_provider.py` |
| Web | `apps/web/src/features/labs/projects/`: `RemoteWorkspace.tsx`, `ProjectHome.tsx`, `Create.tsx`, `LiveManagement.tsx`, `workspaces.ts` |
| Tests | `infra/workspaces/checks.py` (new), `apps/web/e2e/virtual-lab-execution.spec.ts` (new), `apps/web/e2e/docker-workspaces.spec.ts`, `apps/api/tests/test_dev_workspaces.py`, `apps/api/tests/test_docker_workspaces.py`, `workspaces.test.ts` |
| Virtual machines (new) | `infra/workspaces/vm/`, `infra/workspaces/catalogue.py` (sizes and approved hosts per environment) |
| Environments, assignments, cloud | `apps/api/services/lab_environments.py`, `lab_cloud.py`, `apps/api/routers/dev_lab_access.py`, `dev_lab_projects.py`, `apps/api/seed/lab_starters/`, migration `0062_lab_environments` |
| Machine lab screens and tests | `Environments.tsx`, `CloudAccess.tsx`, `access.ts`, `Assignments.tsx`, `Submit.tsx`; `virtual-lab-machines.spec.ts`, `test_dev_lab_access.py`, `test_lab_cloud_emulator.py` |
| Scripts and docs | `scripts/irep-local.ps1`, `.gitattributes`, `docs/IREP_VIRTUAL_LAB_SETUP.md`, `docs/IREP_WORKSPACE_SECURITY.md` |

## 8. API changes

Workspace routes, under `/api/v1/dev/labs/workspaces`, with a student's bearer token unless stated:

| Route | Change |
|---|---|
| `GET /projects` | New. The student's projects, so that they open from any browser |
| `POST /export` | New. Streams the project as a ZIP |
| `POST /start` | Also accepts project details (`meta`) |
| `POST /preview` | Also accepts port 8501 (Streamlit) |
| `POST /status`, `POST /heartbeat` | Also return memory, storage and running ports |
| `POST /gpu-request`, `POST /gpu-cancel` | Removed. The web app did not use them |
| `PUT /admin/limits` | New, IREP staff only. Changes the lab limits |

New routes under `/api/v1/dev/labs`:

| Route | Who | Purpose |
|---|---|---|
| `GET /environments`, `PUT /environments/batches/{id}`, `PUT /environments/programs/{id}` | All, trainer, staff | Read and set allowed environments |
| `GET /starters/{lab}` | Student | Starter project of a machine lab |
| `GET /cloud`, `POST /cloud` | Student, staff | Cloud status and requests |
| `POST /cloud/{id}/decision`, `/end`, `/connect` | Staff, both, student | Approve or decline, end, send credentials to the machine |
| `POST /projects/{id}/check` | Student | Run the assignment's checks |

**Database:** migration `0062_lab_environments` adds `lab_environment_rules`, `lab_practicals`, `lab_practical_work` and `lab_cloud_requests`. It changes no existing table. Session history, the project list and the limits are still JSON files in a volume of the manager.

## 9. Docker and settings

- Images are tagged `:2`: `python`, `notebook`, `web`, `java`, `cpp`, `torch`, `tensorflow` and the optional `torch-gpu` (15 GB). The machine images are `linux` (1.2 GB), `network` (1.2 GB), `devops` (2.2 GB) and `cloud` (3.0 GB). The old `:1` images are still on the computer.
- Every container runs as user 1000 with a read-only system, no Linux capabilities, no new privileges and no host folders. CPU Standard has 2 vCPU and 2 GiB, GPU Standard 2 vCPU and 4 GiB. Machine labs have 2 to 4 vCPU and 2 to 4 GiB, and are the only ones with access to `/dev/kvm`.

| Variable | Default | Meaning |
|---|---|---|
| `IREP_WORKSPACE_KEY` | created by the launcher | Secret between the API and the manager |
| `IREP_SEATS` | 3 | Workspaces at the same time |
| `IREP_CPU_SECONDS`, `IREP_GPU_SECONDS` | 14400, 7200 | Daily time per student |
| `IREP_SESSION_SECONDS`, `IREP_IDLE_SECONDS` | 7200, 900 | Session and idle limits |
| `IREP_DISK_MB` | 6144 | Storage per project |
| `IREP_ADVANCED` | 0 | 1 offers 4 vCPU and 4 GiB |
| `IREP_EGRESS_HOSTS` | empty | Extra hosts for every environment. The normal lists are in `catalogue.py` |
| `LAB_CLOUD_*` | empty, limit 0 | Real AWS access, see the [setup guide](IREP_VIRTUAL_LAB_SETUP.md) |

## 10. Tests

| Command (short form) | Result |
|---|---|
| `checks.py linux` | 16 of 16 |
| `checks.py network` | 13 of 13 |
| `checks.py devops` | 16 of 16 |
| `checks.py monitoring` (Jenkins, Prometheus, Grafana) | 2 of 2 |
| `checks.py cloud` | 12 of 12 |
| `checks.py vmsecurity` | 11 of 11 |
| `checks.py core`, `packages`, `web` | 22 of 22, 6 of 6, 7 of 7 |
| `checks.py ml`, `deep`, `gpu` | 3 of 3 each |
| `checks.py isolation` | 24 of 24 |
| `checks.py limits` | 3 of 3, run twice |
| `checks.py load --students 3` | Passed. The rounds with 10 students are from before the machine labs: 7 of 8 |
| Playwright `virtual-lab-machines` | 4 of 4 |
| Playwright `virtual-lab-execution` | 7 of 7 |
| Playwright `docker-workspaces` | 5 of 5 |
| Playwright `virtual-lab-projects` | 12 of 12 (6 tests, run twice) |
| pytest, full API suite on test databases | 964 passed, 3 failed, 10 skipped, see below |
| pytest, cloud access against the Moto emulator | 11 passed |
| Alembic upgrade and check on SQLite and PostgreSQL 16 | no differences |
| vitest | 399 of 399 |
| `pnpm build` and lab bundle check | passed |
| `tsc --noEmit`, ESLint and UI standards on the lab files | no findings |

Actual output for the required program:

```text
$ irep-run main.py
HI
[main.py exited with code 0 in 0.04 s]
```

Full outputs are in [evidence](verification/virtual-lab/evidence/). Screenshots: [HI](verification/virtual-lab/exec-hi.png), [input](verification/virtual-lab/exec-input.png), [error](verification/virtual-lab/exec-error.png), [debugger](verification/virtual-lab/exec-debug.png), [preview](verification/virtual-lab/exec-preview.png).

### Failures and open questions

- **One load round of 10 students failed and the cause is unknown.** The check did not record which condition failed. It now does, and the next 7 rounds passed.
- **Two events were seen once and not again:** a blank editor frame for 45 s right after the manager was replaced, and a terminal shortcut without effect in a session that had just opened.
- **3 API tests fail, outside the labs.** `test_screen_09_attendance.py` has one that fails because the local `.env` selects OpenVidu; without that setting the error does not occur. `test_screen_13_trainer_dashboard.py` has two that also fail alone on a fresh database. They concern the at-risk rules, which have other uncommitted changes.
- **Use a fresh database for API tests.** Tests failed earlier on the shared development database, which has old demo dates.
- **vitest fails on Node 26** unless `NODE_OPTIONS=--no-experimental-webstorage` is set.
- The link gate and the Playwright tests of other modules were not run.

## 11. Required failure cases

| Case | Observed |
|---|---|
| Syntax error | `SyntaxError: '(' was never closed`, exit code 1 |
| Compilation error | GCC message with line and column |
| Infinite loop | Stopped by the Stop button, and the next Run worked |
| Too much memory | Process killed, the workspace kept running |
| Too many processes | Refused at 494 |
| Unknown package | `No matching distribution found` |
| Unsupported file type | Message with the supported languages |
| Network loss of 20 s | The same shell continued |
| Nothing running on the preview port | `Nothing is running on port 5000. Start your application, then open the preview.` (checked by hand) |

## 12. Security checks

**Machine labs:** all 11 checks passed. A student who is administrator inside the machine could not:

- reach another student's machine or files, the host computer, the manager or unapproved Internet addresses
- leave the shared project folder through links
- affect another student by using up memory

The container around each machine has no privileges, no Docker socket and no host folder.

**Container labs:**

All 24 isolation checks passed. A student could not:

- reach another student's files, processes, session or network address
- use the editor, terminal or a preview without the session cookie, or use a ticket twice
- become root, write to the system, or find a Docker socket or credentials
- reach the Internet beyond the approved hosts, the host computer or internal services

Limits of these checks:

- Containers share the host's kernel. A kernel flaw could break the isolation, so code from untrusted users needs a stronger sandbox.
- The manager controls Docker. Whoever has its key or its host controls every workspace.
- Approved hosts such as Hugging Face, GitHub and the container registries accept uploads, so students can send data out.
- Machine labs have their own kernel, but a flaw in KVM or QEMU could still break the isolation.
- No independent security review has been done.

## 13. Performance

**Measured** on this computer:

| Students at once | All started | Run `main.py` (median) | Heartbeat (median) |
|---|---|---|---|
| 1 | 3.9 s | 0.25 s | 125 ms |
| 3 | 3.7 s | 0.30 s | 157 ms |
| 10 | 6.0 to 18.6 s (7 rounds) | 0.66 to 0.76 s | 313 to 563 ms |

- A workspace without a browser uses about 55 MiB. The load test had no browsers attached.
- With the editor open, the UI tests used 276 MiB (median), 426 MiB (90th percentile) and at most 590 MiB.
- Opening the editor briefly uses the full 2 vCPU.
- A machine lab reserves its full memory plus 512 MiB. On this computer that means two Linux machines, or one DevOps or Cloud machine.
- Starts take much longer while Docker unpacks a large image. One start timed out for that reason.

**Estimated, not tested.** This assumes 1 GiB and 0.5 vCPU per active student on average, plus reserve for class-start peaks:

| Students at once | Suggested capacity |
|---|---|
| 25 | 1 server with 16 vCPU and 48 GB RAM |
| 50 | 2 such servers |
| 100 | 4 such servers, or a Kubernetes cluster of that size |

These figures are for container labs. For machine labs, plan 2.5 to 4.5 GB per active student. Classes that train models need more. Use separate GPU servers. Without GPU partitioning, plan one GPU per active GPU student. Check these numbers with a load test that includes real browsers before buying anything.

## 14. Before production

`ENVIRONMENT=production` does not load these routes, and that must stay so until these steps are done:

1. **Separate servers.** Run workspaces on their own Linux hosts, never with the database or API.
2. **Stronger sandbox.** Machine labs already use virtual machines. Use gVisor, Kata Containers or microVMs for the container labs too, then repeat the isolation checks.
3. **Domain and TLS.** Give workspaces their own wildcard domain. Change the gateway, which now accepts only `localhost`.
4. **Several hosts.** Replace the single manager with an orchestrator, and move the JSON files to the database.
5. **Storage.** Use volumes with hard quotas, encryption, backups and a tested restore.
6. **Cloud accounts.** Use a separate AWS account. Test the policy, the cleanup and the budget alerts there before students get access.
7. **Supply chain.** Scan and sign the images. Use a package mirror instead of public hosts.
8. **Review.** Get an independent security test, and run a load test at the real class size.

Then build the images, push them to a private registry, set the variables of section 9 from a secret manager, and try one class first.

## 15. Start and test on Windows

Run these from the repository root in PowerShell. Docker Desktop must be installed.

```powershell
# Start, check, stop
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\start-irep.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\check-irep.ps1
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\stop-irep.ps1

# Optional images: PyTorch and TensorFlow, then GPU (15 GB)
docker compose -f infra\workspaces\images.yml --profile ai build
docker compose -f infra\workspaces\images.yml --profile gpu build

# Machine labs: Linux, Networking, DevOps, Cloud (7.6 GB)
docker compose -f infra\workspaces\images.yml --profile vm build
```

Open http://localhost:3018 and sign in as `priya.r@demo.edu` / `password123`. Then go to Virtual Lab → Code Workspace, create a project, write `print("HI")` in `main.py` and click Run (▷).

```powershell
# Server checks. Groups: core packages web ml deep gpu isolation linux network devops monitoring cloud vmsecurity
# Run devops, monitoring and cloud one after another: each needs up to 4.5 GB
$env:PYTHONIOENCODING = 'utf8'
apps\api\venv\Scripts\python.exe infra\workspaces\checks.py core isolation

# Load: start with enough seats first
$env:IREP_SEATS = '10'
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\scripts\start-irep.ps1
apps\api\venv\Scripts\python.exe infra\workspaces\checks.py load --students 10
Remove-Item Env:IREP_SEATS   # then start again for the default

# UI tests
cd apps\web
$env:IREP_LOCAL_CHECK = '1'
$env:PLAYWRIGHT_API_URL = 'http://localhost:8018/api/v1'
$env:PLAYWRIGHT_TEST_BASE_URL = 'http://localhost:3018'
pnpm exec playwright test virtual-lab-execution virtual-lab-machines --workers 1
```

Changing settings and starting again ends running sessions. Files are kept.
