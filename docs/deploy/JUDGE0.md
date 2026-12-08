# Judge0: the coding lab's code runner

The coding lab (screen 24) runs student code in [Judge0 CE](https://github.com/judge0/judge0) 1.13.1, behind `services/judge0_service.py`.

- `JUDGE0_ADAPTER=fake` (the default) never runs code. Run and Submit pattern-match, for CI only; their results carry `simulated: true` and the page shows a "Demo runner" notice. The Terminal says "the code runner is not set up".
- `JUDGE0_ADAPTER=judge0` runs everything for real.

Judge0 runs untrusted code. It must never run on the database host (CLAUDE.md rule 10), and any shared use needs a person's review.

## What runs where

| Action | What Judge0 runs | How it is judged |
|---|---|---|
| **Terminal** ("Run with my input") | The student's program as written, any of Python 3, Java (class `Main`), C++ or Node.js, with their input as stdin | Not judged; stdout, stderr and compiler output are shown |
| **Run** (sample tests) and **Submit** (all tests) on a *function* problem (the LeetCode-style seeded ones) | The student's class plus the judge driver (`services/code_harness.py`), which parses `nums = [2,7], target = 9`, builds linked lists and trees, calls the method and prints compact JSON | `outputs_match`: equal JSON values, spacing ignored. Python only for now. |
| **Run** and **Submit** on a *stdio* problem (trainer-made) | The student's program, reading stdin | `outputs_match` |

`tests/test_code_harness.py` runs every seeded problem's reference answer through the driver and checks every expected output, including the 18 hidden tests.

Only a problem's real tests are run. A problem with no sample tests answers Run with 422 `no_sample_tests`, and one with no tests at all answers Submit with 422 `no_tests`.

## How the API talks to Judge0

- **Suites are batched.** Run and Submit send the tests as `POST /submissions/batch` (at most `JUDGE0_BATCH_SIZE`, default 20, per request: Judge0's `MAX_SUBMISSION_BATCH_SIZE`) and poll `GET /submissions/batch` until every case is judged. The first poll waits `JUDGE0_POLL_SECONDS` (0.25), then up to 1 s. A case still queued after `JUDGE0_SUITE_TIMEOUT_SECONDS` (60) is not judged. The Terminal sends one request with `wait=true`.
- **Down is not wrong.** If Judge0 cannot be reached, times out, or reports its own *Internal Error* (status 13, e.g. the sandbox has no cgroup v1), the suite is `Unavailable`. Run and Submit answer 503 `runner_unavailable` (`Retry-After: 30`, with `message_ta`) and Submit saves no attempt.
- **Busy is a short wait.** Each API process makes at most `JUDGE0_MAX_CONCURRENT` (8) Judge0 calls at once. A request waits up to `JUDGE0_QUEUE_WAIT_SECONDS` (5) for a slot, then gets 429 `runner_busy` (`Retry-After: 3`). Size it with the number of Judge0 workers.

`tests/test_judge0_runner.py` covers these with Judge0's HTTP API faked.

## Development setup

```bash
cp infra/judge0/judge0.conf.example infra/judge0/judge0.conf     # set the passwords and AUTHN_TOKEN; never commit it
docker compose -f infra/judge0/docker-compose.yml up -d
curl -H "X-Auth-Token: <AUTHN_TOKEN>" http://localhost:2358/languages    # 71 Python, 62 Java, 54 C++, 63 JavaScript
```

Then start the API with:

```bash
JUDGE0_ADAPTER=judge0 JUDGE0_URL=http://localhost:2358 JUDGE0_AUTH_TOKEN=<AUTHN_TOKEN> venv/Scripts/python -m uvicorn main:app --port 8000
```

**Docker Desktop on Windows (WSL 2):** Judge0 1.13's sandbox (`isolate`) expects cgroup v1, and WSL 2 uses cgroup v2 by default. When that bites, every submission comes back as *Internal Error* ("No such file or directory @ rb_sysopen - /box/script.py"; `isolate --cg --init` fails on `/sys/fs/cgroup/memory/box-0/`), and Run, Submit and the Terminal answer "Unavailable". Setting `kernelCommandLine = systemd.unified_cgroup_hierarchy=0` in `%UserProfile%\.wslconfig` was tried on 5 Dec 2026 (WSL 2.6.3, kernel 6.6.87) and did **not** help: the flag reaches the kernel, but Docker Desktop's VM has no systemd and still mounts cgroup v2 only. Use a Linux VM for real execution.

## Judge0 on its own VM (AWS or Oracle)

This is the way to get real execution from a Windows PC, and the production layout. Nothing is compiled: the VM pulls the official `judge0/judge0:1.13.1` image.

**1. Create the VM.** Ubuntu 22.04 LTS, **x86_64** (Judge0's images are x86 only), 2 vCPU, 4 GB RAM, 30 GB disk.

- AWS: EC2, `t3.medium`, Ubuntu Server 22.04 LTS (64-bit x86). Security group: SSH (22) from your IP only.
- Oracle: Compute instance, AMD shape `VM.Standard.E4.Flex` (or `E5.Flex`) with 1 OCPU (= 2 vCPU) and 4 GB, image Canonical Ubuntu 22.04 (not the free Ampere/ARM shape). Ingress rule: 22 from your IP only.
- No database, no secrets, nothing else on this VM. Do **not** open port 2358 to the internet.

**2. Set it up** from the repo root in **Git Bash** on your PC (the `{a,b,c}` file list is bash syntax). The user is `ubuntu` on both clouds' Ubuntu images; add `-i <key.pem>` to `ssh`/`scp` if the cloud gave you a key file.

```bash
ssh ubuntu@<vm-ip> mkdir -p judge0
scp infra/judge0/{docker-compose.yml,judge0.conf.example,setup-ubuntu.sh} ubuntu@<vm-ip>:judge0/
ssh ubuntu@<vm-ip>
cd ~/judge0 && sudo bash setup-ubuntu.sh   # Docker + cgroup v1; says "sudo reboot"
sudo reboot
ssh ubuntu@<vm-ip>
cd ~/judge0 && sudo bash setup-ubuntu.sh   # writes judge0.conf, starts Judge0, runs print(6*7)
sudo grep AUTHN_TOKEN judge0.conf          # the token for the API
```

**3. Connect your development API through an SSH tunnel.** Judge0 stays on the VM's `127.0.0.1`; nothing is exposed. Local port 12358 avoids a clash with a Docker Desktop Judge0 on 2358.

```bash
ssh -N -L 12358:127.0.0.1:2358 ubuntu@<vm-ip>      # keep this window open
cd apps/api
venv/Scripts/python ops/judge0_check.py --url http://localhost:12358 --token <AUTHN_TOKEN>   # all checks must pass
```

Then set in `apps/api/.env` and restart the API: `JUDGE0_ADAPTER=judge0`, `JUDGE0_URL=http://localhost:12358`, `JUDGE0_AUTH_TOKEN=<AUTHN_TOKEN>`. The coding lab's Run, Submit and Terminal now execute code, and the "Demo runner" notice disappears.

**4. Production (API on another VM in the same network).** On the Judge0 VM, put `JUDGE0_BIND=<this VM's private IP>` in `~/judge0/.env` and run `sudo docker compose up -d`. In the cloud firewall (AWS security group / Oracle security list), allow TCP 2358 **only from the API VM's private IP**. Set the API's `JUDGE0_URL=http://<judge0-private-ip>:2358`, then run `docker compose run --rm api python ops/judge0_check.py`.

`ops/judge0_check.py` proves, one line each: reach, token required, the four languages, the sandbox runs code, Java/C++/Node.js compile, the batch API, **no network from the sandbox**, and endless loops stopped. A failure line says what to fix.

## Production

Production runs Judge0 on its own node, with no database, no secrets and a firewall that allows only the API.

- `ENVIRONMENT=production` refuses `JUDGE0_ADAPTER=fake` unless `judge0` is listed in `ALLOW_DEMO_ADAPTERS` (`core/production.py`).
- Production needs `JUDGE0_URL` and `JUDGE0_AUTH_TOKEN`.
- Keep `ENABLE_NETWORK=false` and `ALLOW_ENABLE_NETWORK=false`.

## Not done yet

- Judging Java, C++ and Node.js on function problems: each needs a per-language driver. Until then those problems are judged in Python, and the other languages run in the Terminal.
