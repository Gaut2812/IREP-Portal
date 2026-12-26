"""Loopback-only controller for student workspaces on one Docker host.

Every session gets its own container, its own project volume and its own private network. The only other members of
that network are the gateway (browser traffic in) and the egress proxy (approved package hosts out).
"""
import contextlib
import hashlib
import http.server
import io
import ipaddress
import json
import os
import re
import secrets
import shlex
import signal
import tarfile
import threading
import time
import traceback
import urllib.parse
from collections import defaultdict
from pathlib import Path

import docker
from docker.errors import APIError, NotFound
from docker.types import DeviceRequest, IPAMConfig, IPAMPool, LogConfig, Ulimit
import practice
from catalogue import profiles
from store import ProjectStorageService

client = docker.from_env(timeout=60, max_pool_size=64)
key = os.environ["KEY"]
if len(key) < 32:
    raise RuntimeError("Use a random workspace key")
TAG = ":2"
machines = {"CPU Standard": (2, 2)}  # vCPU, GiB. The editor and its language server need two while they start.
if os.environ["ADVANCED"] == "1":
    machines["CPU Advanced"] = (4, 4)
GPU = {"GPU Standard": (2, 4)}
VM = "Virtual Machine"  # Its size depends on the environment.
KVM_GROUP = "36"  # Owns /dev/kvm on the Docker host, see scripts/irep-local.ps1.
limits = {name: int(os.environ[key]) for name, key in dict(
    seats="SEATS", quota="CPU_SECONDS", gpu_quota="GPU_SECONDS", idle="IDLE_SECONDS", lifetime="SESSION_SECONDS",
    disk="DISK_MB").items()}
bounds = dict(seats=(1, 200), quota=(600, 86400), gpu_quota=(0, 86400), idle=(60, 7200), lifetime=(300, 28800), disk=(512, 102400))
settings = Path("/ledger/limits")
if settings.exists():
    limits.update(json.loads(settings.read_text()))  # Set by an administrator, wins over the environment.
extra_hosts = tuple(os.environ.get("EXTRA_HOSTS", "").split())
host = client.info()
SCHEME, DOMAIN = (os.environ.get("LAB_ORIGIN") or "http://localhost:19842").rstrip("/").split("://")  # As the browser sees the lab server.
RESERVE = int(os.environ.get("RESERVE_MB") or 1536)  # MiB kept free on the Docker host for the services themselves.
DISK_RESERVE = int(os.environ.get("DISK_RESERVE_MB") or 4096)  # Below this, no new workspace starts.
CPU_SHARE = int(os.environ.get("CPU_OVERCOMMIT") or 4)  # Virtual CPUs given out per real one. Students rarely compute at once.
PATIENCE = 30  # Seconds after which a queue place without a sign of life is given up.
routes = Path("/routes")
ledger = Path("/ledger/history")
catalogue = Path("/ledger/projects")
register = Path("/ledger/sessions")  # Running sessions with their access keys, so that a new manager can take over.
gateway, egress = "irep-lab-gateway", "irep-lab-egress"
managed = {"irep.managed": "local"}
TOOLS = "irep-lab-tools"  # Read-only in every workspace: the programs behind the lab screens (bridge/).
BRIDGE, DOOR = 8890, 8891  # The lab screens, and the way to the applications (bridge/bridge.py).
subnets = list(ipaddress.ip_network("10.213.0.0/16").subnets(new_prefix=28))
state = threading.RLock()  # Guards the dictionaries and files below, never held during a Docker call.
owners = defaultdict(threading.RLock)  # One operation at a time per student. Students do not wait for each other.
practices = threading.BoundedSemaphore(2)
history = json.loads(ledger.read_text()) if ledger.exists() else []
projects = json.loads(catalogue.read_text()) if catalogue.exists() else {}
sessions = {}  # session id -> live session
queue = []  # Students waiting for room, in order: dict(owner, gpu, at, seen).
starting = threading.BoundedSemaphore(int(os.environ.get("PARALLEL_STARTS") or 3))  # Booting machines slows down everyone.
starts = []  # (seconds, profile) of the last starts, for the figures of the administrator.
gpu_host = None  # Name of the GPU once a container has really seen it.
metrics = {}  # Docker storage and cleanup figures for the administrator.
images = set()  # Installed profiles, refreshed in the background.


def now():
    return int(time.time())


def write(file, data):
    temp = file.with_suffix("." + secrets.token_hex(4))
    temp.write_text(json.dumps(data))
    temp.replace(file)


def record(row):
    with state:
        history.append(row)
        del history[:-5000]
        write(ledger, history)


def remaining(owner, gpu=False):
    end = now()
    midnight = end // 86400 * 86400
    with state:
        used = sum(max(0, (r.get("end") or end) - max(r["start"], midnight)) for r in history
                   if r["owner"] == owner and r.get("machine", "").startswith("GPU") == gpu)
    return max(0, limits["gpu_quota" if gpu else "quota"] - used)


def detect_gpu():
    """Report a GPU only after a container has used it. A driver on the host alone proves nothing."""
    global gpu_host
    try:
        client.images.get("irep-project-torch-gpu" + TAG)
        found = client.containers.run(
            "irep-project-torch-gpu" + TAG, ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader"],
            remove=True, network_mode="none", device_requests=[DeviceRequest(count=1, capabilities=[["gpu"]])],
            labels=managed, log_config=LogConfig(type="json-file"))  # run() returns no output with other drivers.
        gpu_host = found.decode().strip().splitlines()[0]
        machines.update(GPU)
        print("GPU available:", gpu_host)
    except (NotFound, APIError, docker.errors.ContainerError, IndexError, AttributeError) as exc:
        print("No GPU for workspaces:", type(exc).__name__)


def watch_vm():
    """KVM is loaded by the start script, which can be later than this manager after Docker has restarted."""
    while VM not in machines:
        time.sleep(20)
        detect_vm(quiet=True)


def install_tools():
    """Put bridge/ in a volume, so that a change reaches every environment without building images or resetting machines."""
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode="w") as tar:
        tar.add("/bridge", ".", filter=lambda i: None if "__pycache__" in i.name else i.replace(uid=0, gid=0, mode=0o755))
    client.volumes.create(TOOLS)
    box = client.containers.create("irep-project-python" + TAG, command="true", network_mode="none", labels=managed,
                                   volumes={TOOLS: {"bind": "/tools", "mode": "rw"}})
    try:
        box.put_archive("/tools", stream.getvalue())
    finally:
        box.remove(force=True)


def detect_vm(quiet=False):
    """Offer virtual machines only when an ordinary container user can really open /dev/kvm."""
    try:
        client.containers.run("irep-project-python" + TAG, ["/usr/local/bin/python", "-I", "-c",
                              "import os; os.close(os.open('/dev/kvm', os.O_RDWR))"], remove=True, network_mode="none",
                              user="1000:1000", cap_drop=["ALL"], devices=["/dev/kvm"], group_add=[KVM_GROUP], labels=managed)
        machines[VM] = (2, 2)
        print("Virtual machines available")
    except (NotFound, APIError, docker.errors.ContainerError) as exc:
        if not quiet:
            print("No virtual machines, /dev/kvm is not usable:", type(exc).__name__)


def stop(session, reason):
    """End one session: routes first, then the container, then its network."""
    with state:
        live = sessions.get(session)
        if not live:
            return
        live["ending"] = now()
        for name in live["hosts"]:
            (routes / name).unlink(missing_ok=True)
    if (live["vm"] or live["profile"] == "database") and "container" in live:
        with contextlib.suppress(NotFound, APIError):
            live["container"].stop(timeout=20)  # The guest shuts down and writes its disk. Databases write their files.
    remove(live["name"])
    (routes / live["policy"]).unlink(missing_ok=True)
    with state:
        sessions.pop(session, None)
        live["row"].update(end=now(), reason=reason)
        write(ledger, history)
        remember()


def remember():
    """Write the running sessions down. Everything a new manager needs to go on, except what Docker knows itself."""
    with state:
        rows = [{**{k: v for k, v in s.items() if k not in ("container", "row", "cpu_mark")}, "hosts": sorted(s["hosts"]), "subnet": str(s["subnet"])}
                for s in sessions.values() if s["state"] == "Running" and not s.get("ending")]
        write(register, rows)


def remove(name):
    with contextlib.suppress(NotFound):
        box = client.containers.get(name)
        if box.labels.get("irep.managed") != "local":
            raise RuntimeError("Unexpected container")
        try:
            box.remove(force=True)
        except APIError as exc:
            if exc.status_code != 409:
                raise
            # Docker is already removing it (slow disk, or a second stop). Wait for that instead of failing.
            box.wait(condition="removed")
    with contextlib.suppress(NotFound):
        net = client.networks.get(name)
        if (net.attrs["Labels"] or {}).get("irep.managed") != "local":
            raise RuntimeError("Unexpected network")
        for member in (gateway, egress):
            with contextlib.suppress(NotFound, APIError):
                net.disconnect(member, force=True)
        net.remove()


# Runs in every workspace as a user of its own, so that a student's program cannot end or change it. It prints one line
# every few seconds. The manager keeps the last one: no request of a student waits for Docker.
SAMPLER = """
import json, socket, time
def number(path, field=None):
    try:
        text = open("/sys/fs/cgroup/" + path).read()
        return int(next(r.split()[1] for r in text.splitlines() if r.split()[0] == field) if field else text)
    except (OSError, ValueError, StopIteration):
        return 0
while True:
    ports = []
    try:
        with socket.create_connection(("127.0.0.1", %d), 2) as s:
            s.settimeout(6); s.sendall(b"LIST\\n"); data = b""
            while part := s.recv(65536): data += part
            ports = json.loads(data or "[]")
    except (OSError, ValueError):
        pass
    print(json.dumps(dict(ports=ports, cpu=number("cpu.stat", "usage_usec") / 1e6,
                          memory=max(0, number("memory.current") - number("memory.stat", "inactive_file")))), flush=True)
    time.sleep(3)
""" % DOOR


def sample(live):
    """One thread per session, which sleeps most of the time."""
    while live["session"] in sessions and not live.get("ending"):
        try:
            made = client.api.exec_create(live["container"].id, ["/usr/local/bin/python", "-I", "-u", "-c", SAMPLER], user="1001:1001", stderr=False)
            text = b""
            for part in client.api.exec_start(made["Id"], stream=True):
                *lines, text = (text + part).split(b"\n")
                for line in lines:
                    row = json.loads(line)
                    live.update(ports=row["ports"], memory=row["memory"], cpu_seconds=row["cpu"], measured=now())
                if live.get("ending"):
                    return
        except (NotFound, APIError, OSError, ValueError, KeyError):
            pass
        except Exception as exc:  # A closed connection comes as one of several library errors.
            print("Sampling interrupted:", type(exc).__name__)
        time.sleep(3)


def used_disk(box):
    """MiB in the project and home volumes."""
    out = box.exec_run(["du", "-smc", "/workspace", "/home/lab"], demux=True).output[0]
    return int(out.split()[-2]) if out else 0


def audit(live):
    """Every 30 seconds per session: keep busy training alive, enforce the disk quota."""
    cpu, at = live.get("cpu_seconds", 0), time.monotonic()
    before, then = live.get("cpu_mark", (cpu, at))
    live["cpu_mark"] = (cpu, at)
    if at > then:
        live["load"] = round((cpu - before) / (at - then), 2)  # In CPUs.
        # An idle virtual machine still runs its own services, so it needs more load to count as work.
        if live["load"] > (0.6 if live["vm"] else 0.25):
            live["touch"] = now()
    if live["machine"] in GPU:
        out = live["container"].exec_run(["nvidia-smi", "--query-gpu=utilization.gpu,memory.used", "--format=csv,noheader,nounits"]).output
        with contextlib.suppress(ValueError):
            live["gpu_load"], live["gpu_memory"] = (int(v) for v in out.decode().split(","))
    live["disk"] = used_disk(live["container"]) or live["disk"]
    # Someone already over the limit may come back to clean up, but not to grow further.
    if live["disk"] > max(live["disk_limit"], live["disk_start"] + 64):
        stop(live["session"], "Storage quota exceeded")


def supervise(live, running, deep):
    if now() - live.get("ending", 0) < 60:
        return  # A clean stop takes some seconds. One that failed is tried again after a minute.
    if live["state"] != "Running":
        # Docker stalled during the start and again during the cleanup. Give the seat back.
        if now() - live["started"] > 180:
            stop(live["session"], "Startup failed")
    elif now() >= live["expires"]:
        stop(live["session"], "Expired")
    elif now() - live["touch"] >= limits["idle"]:
        stop(live["session"], "Idle")
    elif live["name"] not in running and live["started"] < now() - 5:
        stop(live["session"], "Failed")
    elif deep:
        audit(live)


def sweep(running):
    """Remove workspaces that belong to no session, for example after Docker stalled during a stop."""
    with state:
        known = {s["name"] for s in sessions.values()}
    for name in running - known:
        remove(name)
        metrics["cleaned"] = metrics.get("cleaned", 0) + 1
    metrics.update(orphans=0, checked=now())


def measure():
    """Docker's own storage figures. Slow to collect, so they are refreshed in the background."""
    while True:
        try:
            data = client.df()
            volumes = [v["UsageData"]["Size"] for v in data["Volumes"] or [] if (v["Labels"] or {}).get("irep.managed") == "local"]
            metrics.update(volumes=len(volumes), volume_bytes=sum(v for v in volumes if v > 0), image_bytes=data.get("LayersSize", 0))
        except Exception as exc:
            print("Storage figures unavailable:", type(exc).__name__)
        time.sleep(600)


def watchdog():
    last = 0
    while True:
        time.sleep(3)
        try:
            running = {c.name for c in client.containers.list(filters={"label": "irep.session"})}
            sweep(running)
            deep = time.monotonic() - last > 30
            if deep:
                last = time.monotonic()
                remember()
            for live in list(sessions.values()):
                try:
                    supervise(live, running, deep)
                except NotFound:
                    pass
                except Exception:  # A failed stop is tried again on the next round.
                    traceback.print_exc()
        except Exception:
            traceback.print_exc()


def probe(box, port):
    """True when something in the workspace listens on this port, on IPv4 or IPv6 loopback."""
    code = ("import socket\nfor h in ('127.0.0.1','::1'):\n try:\n  socket.create_connection((h,%d),1).close(); raise SystemExit(0)\n"
            " except OSError: pass\nraise SystemExit(1)" % port)
    return box.exec_run(["/usr/local/bin/python", "-I", "-c", code]).exit_code == 0


def answers(box):
    """True once the editor in a virtual machine replies. QEMU accepts connections long before that."""
    return box.exec_run(["curl", "-sf", "-m", "2", "-o", "/dev/null", "http://127.0.0.1:8888/"]).exit_code == 0


def reaches(live, port):
    """Whether something answers on this port, asked at the same door that the preview uses."""
    code = f"import socket; s=socket.create_connection(('127.0.0.1',{DOOR}),2); s.settimeout(9); s.sendall(b'TEST {int(port)}\\n'); print(s.recv(9).decode())"
    return b"yes" in live["container"].exec_run(["/usr/local/bin/python", "-I", "-c", code]).output


def environment(cpu, gpu, allowed):
    proxy = "http://" + egress + ":3128"
    env = {"OPENBLAS_NUM_THREADS": cpu, "OMP_NUM_THREADS": cpu, "HTTPS_PROXY": proxy, "https_proxy": proxy,
           "NO_PROXY": "localhost,127.0.0.1,::1", "no_proxy": "localhost,127.0.0.1,::1",
           "MAVEN_OPTS": "-Dhttps.proxyHost=" + egress + " -Dhttps.proxyPort=3128"}
    if not gpu and "download.pytorch.org" in allowed:  # A blocked index would slow down every installation.
        # Without this, "pip install torch" fetches several GB of CUDA libraries that a CPU seat cannot use.
        env["PIP_EXTRA_INDEX_URL"] = "https://download.pytorch.org/whl/cpu"
    return env


def meminfo():
    rows = dict(line.split(":") for line in Path("/proc/meminfo").read_text().splitlines())
    return {k: int(rows[k].split()[0]) // 1024 for k in ("MemTotal", "MemAvailable")}


def weight(ram, vm):
    """MiB to plan for. Virtual machines use what they are given, containers rarely reach their limit."""
    return ram * 1024 + 512 if vm else ram * 512


def capacity():
    """What is left on this server. Memory counts twice: by plan, and as the kernel sees it, because other programs run here too."""
    memory = meminfo()
    with state:
        live = list(sessions.values())
    planned = [weight(s["ram"], s["vm"]) for s in live]
    growth = sum(max(0, w - s.get("memory", 0) // 2**20) for w, s in zip(planned, live))
    disk = os.statvfs("/ledger")  # A Docker volume, so on the disk that holds the students' volumes.
    return dict(memory=max(0, min(memory["MemTotal"] - RESERVE - sum(planned), memory["MemAvailable"] - 512 - growth)),
                memory_total=memory["MemTotal"], cpu=host["NCPU"] * CPU_SHARE - sum(s["cpu"] for s in live), seats=limits["seats"] - len(live),
                disk=disk.f_bavail * disk.f_frsize // 2**20, gpu=bool(gpu_host) and not any(s["machine"] in GPU for s in live))


def size(profile, machine, wanted=None):
    """vCPU and GiB. A trainer's assignment can ask for another size, except of virtual machines."""
    spec = profiles[profile]
    if spec["vm"]:
        return spec["cpu"], spec["ram"]
    cpu, ram = machines[machine]
    wanted = wanted or {}
    return min(wanted.get("cpu") or cpu, host["NCPU"]), wanted.get("ram") or ram


def shortage(room, cpu, ram, vm, gpu):
    """Why this does not fit now, in words for a student. Empty when it fits."""
    if room["seats"] <= 0:
        return "All workspace seats are occupied."
    if gpu and not room["gpu"]:
        return "The GPU is in use by another student."
    if weight(ram, vm) > room["memory"]:
        return f"The lab server has {room['memory']} MB of free memory. This environment needs {weight(ram, vm)} MB."
    if cpu > room["cpu"]:
        return "All processors of the lab server are in use."
    if room["disk"] < DISK_RESERVE:
        return "The disk of the lab server is almost full. Tell your trainer."
    return ""


def waiting():
    """The queue without students who have gone away. The caller holds the lock."""
    queue[:] = [t for t in queue if now() - t["seen"] < PATIENCE]
    return queue


def reserve(req, name, session):
    """Take a seat atomically, before any slow Docker work. Returns a place in the queue when there is no room."""
    machine, owner, wanted = req["machine"], req["owner"], req.get("limits") or {}
    gpu = machine in GPU
    with state:
        room = capacity()  # Inside the lock: two starts at the same moment must not count the same free memory.
        if machine not in machines:
            raise ValueError("Runtime unavailable. Select an installed profile.")
        if gpu and wanted.get("gpu") is False:
            raise ValueError("Your trainer's assignment does not include the GPU. Choose a CPU runtime.")
        left = remaining(owner, gpu)
        if left <= 0:
            raise ValueError("Your daily " + ("GPU" if gpu else "computing") + " time is used up. It starts again at 05:30.")
        spec = profiles[req["profile"]]
        if spec["vm"] != (machine == VM):
            raise ValueError("This environment needs " + ("a virtual machine." if spec["vm"] else "a container runtime."))
        cpu, ram = size(req["profile"], machine, wanted)
        # Each kind of place has its own line. Nobody overtakes a student who asked earlier.
        line = [t["owner"] for t in waiting() if t["gpu"] == gpu]
        ahead = line.index(owner) if owner in line else len(line)
        why = shortage(room, cpu, ram, spec["vm"], gpu) or ("Other students are waiting before you." if ahead else "")
        if why:
            if not req.get("wait"):
                raise ValueError(why + " Try again when another student stops.")
            if weight(ram, spec["vm"]) > room["memory_total"] - RESERVE:
                raise ValueError("This lab server is too small for this environment.")
            ticket = next((t for t in queue if t["owner"] == owner and t["gpu"] == gpu), None)
            if not ticket:
                queue[:] = [t for t in queue if t["owner"] != owner]
                queue.append(ticket := dict(owner=owner, student=req["student"], gpu=gpu, profile=req["profile"], at=now()))
            ticket["seen"] = now()
            return dict(state="Queued", position=ahead + 1, reason=why)
        queue[:] = [t for t in queue if t["owner"] != owner]
        used = {str(s["subnet"]) for s in sessions.values()}
        row = {k: req[k] for k in ("owner", "student", "batch", "program", "project", "profile", "machine", "tool")}
        row.update(start=now(), session=session)
        subnet = next(s for s in subnets if str(s) not in used)
        seconds = min(left, limits["lifetime"], (wanted.get("minutes") or 1440) * 60)
        live = dict(row, row=row, name=name, state="Starting", touch=now(), started=now(), hosts=set(), cpu=cpu, ram=ram,
                    vm=spec["vm"], disk_limit=spec.get("disk", limits["disk"]), expires=now() + seconds,
                    subnet=subnet, address=str(subnet[4]), policy="egress-" + str(subnet[4]))
        sessions[session] = live
        record(row)
    return live


def attach(live):
    """The gateway and the egress proxy join the private network of this session."""
    net = client.networks.get(live["name"])
    members = {c["Name"] for c in net.attrs["Containers"].values()}
    for service, place in ((gateway, 3), (egress, 2)):
        if service not in members:
            net.connect(service, ipv4_address=str(live["subnet"][place]))


def launch(req, store):
    profile, tool = req["profile"], req["tool"]
    if profile not in profiles:
        raise ValueError("Runtime unavailable. Select an installed profile.")
    if tool == "lab" and profile not in ("notebook", "torch", "tensorflow"):
        raise ValueError("Choose a notebook profile")
    gpu = req["machine"] in GPU
    if gpu and profile != "torch":
        raise ValueError("The GPU runtime needs the PyTorch profile.")
    image = "irep-project-" + profile + ("-gpu" if gpu else "") + TAG
    try:
        client.images.get(image)
    except NotFound:
        raise ValueError("Build the " + profile + " workspace image first")
    existing = store.existing()
    if req.get("resume") and not existing:
        raise ValueError("Project volume missing. Restore a backup to a new project.")
    session = secrets.token_hex(16)
    name = "irep-ws-" + session
    live = reserve(req, name, session)
    if live["state"] == "Queued":
        return live
    began = time.monotonic()
    fresh = False
    starting.acquire()
    try:
        live["allowed"] = [*profiles[profile]["hosts"], *extra_hosts, *req.get("hosts", ())]
        env = environment(str(live["cpu"]), gpu, live["allowed"])
        if live["vm"]:
            env = {"VM_CPUS": str(live["cpu"]), "VM_MB": str(live["ram"] * 1024)}
        write(routes / live["policy"], live["allowed"])
        live["bridge"] = env["BRIDGE_TOKEN"] = secrets.token_hex(32)
        if tool == "lab":
            live["token"] = env["JUPYTER_TOKEN"] = secrets.token_hex(32)
        # Isolated mode: no host address on the bridge, so the host itself is unreachable too.
        client.networks.create(
            name, internal=True, labels=managed, ipam=IPAMConfig(pool_configs=[IPAMPool(subnet=str(live["subnet"]))]),
            options={"com.docker.network.bridge.gateway_mode_ipv4": "isolated"})
        attach(live)
        if not existing:
            client.volumes.create(store.name, labels=managed)
            fresh = True
        memory = f"{live['ram'] * 1024 + (512 if live['vm'] else 0)}m"  # QEMU itself needs some, too.
        box = client.containers.create(
            image, command=["/opt/irep-lab/start", "vm" if live["vm"] else tool], name=name, hostname="irep-lab",
            labels={**managed, "irep.session": session}, network=name, dns=[str(live["subnet"][2])],
            networking_config={name: client.api.create_endpoint_config(ipv4_address=live["address"])},
            devices=["/dev/kvm"] if live["vm"] else None, group_add=[KVM_GROUP] if live["vm"] else None,
            volumes={store.name: {"bind": "/workspace", "mode": "rw"}, store.home: {"bind": "/home/lab", "mode": "rw"},
                     TOOLS: {"bind": "/opt/irep-lab", "mode": "ro"}},
            user="1000:1000", read_only=True, init=True, cap_drop=["ALL"],
            security_opt=["no-new-privileges:true"], environment=env,
            tmpfs={"/tmp": "rw,nosuid,nodev,size=256m,mode=1777"}, shm_size="256m",
            mem_limit=memory, memswap_limit=memory, nano_cpus=live["cpu"] * 10**9,
            pids_limit=512, ulimits=[Ulimit(name="nofile", soft=16384, hard=16384),
                                     Ulimit(name="fsize", soft=live["disk_limit"] * 2**20, hard=live["disk_limit"] * 2**20)],
            device_requests=[DeviceRequest(count=1, capabilities=[["gpu"]])] if gpu else None,
            log_config=LogConfig(type="local", config={"max-size": "5m"}))
        if fresh:
            store.seed(box, req["files"])
            fresh = False
        box.start()
        box.reload()
        live.update(container=box, started=now(), ip=box.attrs["NetworkSettings"]["Networks"][name]["IPAddress"])
        until = time.monotonic() + (90 if live["vm"] else 45)
        while time.monotonic() < until:
            if answers(box) if live["vm"] else probe(box, BRIDGE if tool == "ui" else 8888):
                # Measured before the student gets in, so that a quick fill cannot raise the allowance.
                live["disk"] = live["disk_start"] = used_disk(box)
                with state:
                    live["state"] = "Running"
                    starts.append((round(time.monotonic() - began, 1), profile))
                    del starts[:-200]
                    remember()
                threading.Thread(target=sample, args=(live,), daemon=True).start()
                return live
            time.sleep(0.4)
        raise ValueError("Workspace failed its readiness check")
    except Exception:
        stop(session, "Startup failed")
        if fresh:
            store.existing().remove()
        raise
    finally:
        starting.release()


def access(live, port=None, document=""):
    if port is not None and not reaches(live, port):
        raise ValueError(f"Nothing is running on port {port}. Start your application, then open the preview.")
    # A stable, unguessable host per project keeps editor tabs and terminals across page refreshes.
    seed = f"{key}:{live['owner']}:{live['project']}:{live['tool']}:{port or ''}"
    host = ("p" if port else "a") + hashlib.sha256(seed.encode()).hexdigest()[:32]
    ticket = secrets.token_hex(32)
    # The AI lab shows one notebook at a time, next to its own file list.
    notebook = "/doc/tree/" + urllib.parse.quote(document) if document else "/lab"
    path = "/" if port else notebook if live["tool"] == "lab" else "/?folder=/workspace"
    with state:
        live["hosts"].add(host)
        write(routes / host, dict(ip=live["ip"], port=DOOR if port else 8888, app=port, session=live["session"],
              token=None if port else live.get("token"), path=path, grant=now() + 30, ticket=ticket,
              until=min(now() + 75, live["expires"])))
    return dict(origin=f"{SCHEME}://{host}.{DOMAIN}", ticket=ticket)


def bridge(live):
    """Access for the portal's own lab screens. The ticket opens one WebSocket. A reconnect asks for a new one."""
    host = "b" + hashlib.sha256(f"{key}:{live['session']}:bridge".encode()).hexdigest()[:32]
    ticket = secrets.token_hex(32)
    with state:
        live["hosts"].add(host)
        file = routes / host
        # Two tabs, or a fast reconnect: a ticket that was just given out stays valid next to the new one.
        earlier = json.loads(file.read_text())["tickets"] if file.exists() else {}
        tickets = {t: until for t, until in earlier.items() if until > now()}
        write(file, dict(ip=live["ip"], port=BRIDGE, session=live["session"], token=live["bridge"], tickets={**tickets, ticket: now() + 30},
                         until=min(now() + 75, live["expires"])))
    return dict(origin=f"{SCHEME}://{host}.{DOMAIN}", ticket=ticket)


def renew(live):
    with state:
        for name in live["hosts"]:
            file = routes / name
            with contextlib.suppress(FileNotFoundError):
                write(file, dict(json.loads(file.read_text()), until=min(now() + 75, live["expires"])))


def inspect(live):
    fields = ("session", "student", "batch", "program", "project", "profile", "tool", "machine", "cpu", "ram",
              "start", "touch", "expires", "disk", "disk_limit", "state", "vm", "load", "memory", "gpu_load", "gpu_memory", "measured")
    return {k: live[k] for k in fields if k in live}


def overview(req, admin):
    usable = [p for p in profiles if p in images and (VM in machines or not profiles[p]["vm"])]
    room = capacity()
    with state:
        seats = limits["seats"]
        waiting()
        # Per environment: empty when it would start now, else why it has to wait.
        waits = {p: shortage(room, *size(p, VM if profiles[p]["vm"] else "CPU Standard"), profiles[p]["vm"], False) for p in usable}
        mine = next((s for s in sessions.values() if s["owner"] == req.get("owner")), None)
        report = dict(profiles=usable, machines=machines, quota=limits["quota"], idle=limits["idle"], lifetime=limits["lifetime"],
                      disk=limits["disk"], vm=VM in machines, sizes={
                          p: dict(cpu=v["cpu"], ram=v["ram"], disk=v["disk"], hosts=v["hosts"]) for p, v in profiles.items() if v["vm"]},
                      gpu=bool(gpu_host), gpuName=gpu_host, seats=seats, used=len(sessions),
                      gpuBusy=any(s["machine"] in GPU for s in sessions.values()),
                      waits=waits, queued=len(queue), free=sum(not w for w in waits.values()) and room["seats"], memory_free=room["memory"])
        if admin:
            live = [inspect(s) for s in sessions.values()]
            failed = [r for r in history if r.get("reason") == "Startup failed" and r["start"] > now() - 604800]
            return dict(report, busy=len(sessions) >= seats, active=live[0] if live else None, sessions=live,
                        limits=limits, bounds=bounds, metrics=metrics, failures=len(failed),
                        host=dict(cpus=host["NCPU"], memory=host["MemTotal"], **{k: room[k] for k in ("disk", "cpu")}),
                        queue=[dict(student=t["student"], gpu=t["gpu"], profile=t["profile"], since=t["at"]) for t in queue], starts=starts[-50:],
                        history=[{k: v for k, v in r.items() if k != "owner"} for r in history[-200:]])
        return dict(report, busy=len(sessions) >= seats or bool(mine), active=inspect(mine) if mine else None,
                    remaining=remaining(req["owner"]), gpuRemaining=remaining(req["owner"], True))


def catalog(owner, project=None, meta=None, forget=False, name=None):
    with state:
        mine = projects.setdefault(owner, {})
        if meta:
            # A browser that still shows an old name must not bring it back. Only "rename" changes it.
            known = mine.get(project, {}).get("name")
            mine[project] = dict(meta, id=project, opened=now() * 1000, **({"name": known} if known else {}))
        if name:
            if project not in mine:
                raise ValueError("This project is not on the lab server yet. Open it once, then rename it.")
            mine[project]["name"] = name
        if forget:
            mine.pop(project, None)
        if meta or forget or name:
            write(catalogue, projects)
        return list(mine.values())


def handle(req):
    action = req["action"]
    if action in ("admin", "overview"):
        return overview(req, action == "admin")
    if action == "admin-stop":
        if req["session"] not in sessions:
            raise ValueError("Session already ended")
        stop(req["session"], "Admin stopped")
        return overview(req, True)
    if action == "admin-limits":
        return configure(req)
    if action == "admin-drain":  # Before the services are switched off for good. An update does not need it.
        workers = [threading.Thread(target=stop, args=(s, "Lab server switched off")) for s in list(sessions)]
        for worker in workers:
            worker.start()
        for worker in workers:
            worker.join()
        return {"running": len(sessions)}
    owner = req["owner"]
    if action == "projects":
        return {"projects": catalog(owner)}
    if action == "judge":
        return judge(req, owner)
    project = req["project"]
    if action == "rename":
        catalog(owner, project, name=req["name"])
        return {"name": req["name"]}
    store = ProjectStorageService(client, owner, project)
    if action == "practice":
        return exercise(req, owner, project)
    if action == "snapshot":
        return store.snapshot()
    with owners[owner]:
        return operate(req, action, owner, project, store)


def configure(req):
    changes = {k: req[k] for k in limits if req.get(k) is not None}
    for name, value in changes.items():
        low, high = bounds[name]
        if type(value) is not int or not low <= value <= high:
            raise ValueError(f"{name} must be between {low} and {high}")
    with state:
        limits.update(changes)
        write(settings, limits)
    return overview(req, True)


def verify(live, commands):
    """Run a trainer's checks in the student's machine and report what really happened."""
    results, until = [], time.monotonic() + 90  # The portal waits a little longer than this.
    for command in commands[:20]:
        if time.monotonic() > until:
            results.append(dict(code=124, output="Not run: the earlier checks took too long.", seconds=0))
            continue
        # ssh starts in the home folder, but checks are about the project's files.
        shell = ["irep-exec", "cd /workspace || exit 1\n" + command] if live["vm"] else ["bash", "-c", command]
        began = time.monotonic()
        result = live["container"].exec_run(["timeout", "-k", "2", "30", *shell], workdir="/workspace")
        results.append(dict(code=result.exit_code, output=(result.output or b"")[-4000:].decode(errors="replace"),
                            seconds=round(time.monotonic() - began, 1)))
    return {"results": results}


def cloud_keys(live, keys):
    """Store temporary cloud credentials as the AWS profile "company" in the student's own machine."""
    if live["profile"] != "cloud":
        raise ValueError("Open your Cloud lab first")
    script = "umask 077\n" + "".join(
        f"aws configure set {name} {shlex.quote(keys[name])} --profile company\n"
        for name in ("aws_access_key_id", "aws_secret_access_key", "aws_session_token", "region"))
    # Through the environment of this one command, so that the keys are on no command line.
    done = live["container"].exec_run(["sh", "-c", 'printf %s "$KEYS" | irep-exec "bash -s"'], environment={"KEYS": script})
    if done.exit_code:
        raise RuntimeError("Credentials could not be stored")
    return {}


@contextlib.contextmanager
def runner(req, owner, project):
    """One of the few places for short program runs. The time counts towards the student's daily quota."""
    if remaining(owner) < 10:
        raise ValueError("Daily CPU quota exhausted.")
    if not practices.acquire(timeout=20):
        raise ValueError("Exercise runners are busy. Try again in a moment.")
    row = dict(owner=owner, student=req["student"], batch=req["batch"], program=req["program"],
               project=project, session=secrets.token_hex(16), start=now(), profile=req["language"])
    try:
        yield
    finally:
        practices.release()
        record(dict(row, end=max(row["start"] + 1, now()), reason="Practice"))


def exercise(req, owner, project):
    with runner(req, owner, project):
        return practice.run(client, ProjectStorageService(client, owner, "practice:" + project), req)


def judge(req, owner):
    with runner(req, owner, "Coding problem"):
        return practice.judge(client, req)


def current(owner):
    """The owner's session. One that is being stopped is waited for, so that nobody gets a workspace that is going away."""
    until = time.monotonic() + 40
    while True:
        mine = next((s for s in list(sessions.values()) if s["owner"] == owner), None)
        if not mine or not mine.get("ending") or time.monotonic() > until:
            return mine
        time.sleep(0.3)


def operate(req, action, owner, project, store):
    try:
        return perform(req, action, owner, project, store)
    except (NotFound, APIError):
        # The watchdog may have stopped the session during this request. Then say so. Never repeat a start.
        mine = next((s for s in list(sessions.values()) if s["owner"] == owner), None)
        if action in ("start", "restart", "stop", "delete") or mine and not mine.get("ending"):
            raise
        return perform(req, action, owner, project, store)


def perform(req, action, owner, project, store):
    mine = current(owner)
    here = mine if mine and mine["project"] == project else None
    if action == "delete":
        if here:
            stop(here["session"], "Deleted")
        sql = ProjectStorageService(client, owner, "practice:" + project)
        for name in (sql.name, store.name, store.home):
            with contextlib.suppress(NotFound):
                client.volumes.get(name).remove()
        catalog(owner, project, forget=True)
        return {}
    if action == "stop":
        with state:
            queue[:] = [t for t in queue if t["owner"] != owner]
        if here:
            stop(here["session"], "Stopped")
        return {"state": "Stopped"}
    if action in ("start", "restart"):
        if mine and not here:
            raise ValueError("You already have a workspace running. Stop it before opening another project.")
        if here and (action == "restart" or any(req[k] != here[k] for k in ("tool", "profile", "machine"))):
            stop(here["session"], "Restarted")
            here = None
        if not here:
            if req.get("limits") is None:  # Not named in this request. Those of the project's assignment stay in force.
                req["limits"] = next((p.get("limits") for p in catalog(owner) if p["id"] == project), None)
            here = launch(req, store)
            if here["state"] == "Queued":
                return here
            catalog(owner, project, req.get("meta") and dict(req["meta"], limits=req["limits"]))
        here["touch"] = now()
        return dict(access(here, document=req.get("document", "")), session=inspect(here), state="Running")
    if not here or here["session"] != req["session"]:
        with state:
            old = next((r for r in reversed(history) if r["session"] == req["session"] and r["owner"] == owner), {})
        raise ValueError("Session ended" + (": " + old["reason"] if old.get("reason") else ""))
    if action == "preview":
        return access(here, req["port"])
    if action == "bridge":
        here["touch"] = now()
        renew(here)
        return bridge(here)
    if action == "verify":
        return verify(here, req["commands"])
    if action == "cloud-keys":
        return cloud_keys(here, req["keys"])
    # A hidden tab sends "status". It keeps the connection open, but only visible use or CPU load counts as activity.
    if action == "heartbeat":
        here["touch"] = now()
    renew(here)
    gpu = here["machine"] in GPU
    return dict(state="Running", session=inspect(here), left=here["expires"] - now(), memory=here.get("memory"), measured=here.get("measured"),
                disk=here.get("disk"), diskLimit=here["disk_limit"], ports=here.get("ports", []), remaining=remaining(owner, gpu))


class Controller(http.server.BaseHTTPRequestHandler):
    def respond(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        with contextlib.suppress(BrokenPipeError, ConnectionResetError):  # The caller gave up waiting.
            self.wfile.write(body)

    def stream(self, chunks):
        """Chunked, so that a failure half way is visible to the reader as a broken download."""
        chunks = iter(chunks)
        first = next(chunks, b"")
        self.protocol_version = "HTTP/1.1"
        self.close_connection = True
        self.send_response(200)
        self.send_header("Content-Type", "application/zip")
        self.send_header("Transfer-Encoding", "chunked")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            while first is not None:
                if first:
                    self.wfile.write(b"%x\r\n%s\r\n" % (len(first), first))
                first = next(chunks, None)
            self.wfile.write(b"0\r\n\r\n")
        except Exception:
            traceback.print_exc()

    def do_GET(self):
        if self.path == "/health":
            return self.respond(200 if client.ping() else 503, {})
        if self.path == "/metrics" and secrets.compare_digest(self.headers.get("Authorization", ""), "Bearer " + key):
            return self.text(figures())
        self.respond(404, {})

    def text(self, body):
        self.send_response(200)
        self.send_header("Content-Type", "text/plain; version=0.0.4")
        self.end_headers()
        self.wfile.write(body.encode())

    def do_POST(self):
        if self.path != "/" or not secrets.compare_digest(self.headers.get("Authorization", ""), "Bearer " + key):
            return self.respond(403, {})
        size = int(self.headers.get("Content-Length", "0"))
        if size > 36 * 1024 * 1024:
            return self.respond(413, {"detail": "Starter too large"})
        try:
            req = json.loads(self.rfile.read(size))
            if req["action"] == "export":
                return self.stream(ProjectStorageService(client, req["owner"], req["project"]).export())
            self.respond(200, handle(req))
        except ValueError as exc:
            self.respond(409, {"detail": str(exc)})
        except Exception:
            traceback.print_exc()
            self.respond(503, {"detail": "Docker operation failed. Check the local manager logs."})

    def log_message(self, *args):
        pass


def figures():
    """For Prometheus. No student ids."""
    room = capacity()
    with state:
        rows = dict(irep_lab_sessions=len(sessions), irep_lab_queue=len(waiting()), irep_lab_seats=limits["seats"], irep_lab_memory_free_mib=room["memory"],
                    irep_lab_disk_free_mib=room["disk"], irep_lab_vm_available=int(VM in machines), irep_lab_gpu_available=int(bool(gpu_host)),
                    irep_lab_failed_starts_day=sum(r.get("reason") == "Startup failed" and r["start"] > now() - 86400 for r in history),
                    irep_lab_start_seconds_max=max((s for s, _ in starts[-20:]), default=0),
                    irep_lab_stale_samples=sum(now() - s.get("measured", now()) > 60 for s in sessions.values()))
    return "".join(f"# TYPE {k} gauge\n{k} {v}\n" for k, v in rows.items())


def look_at_images():
    """Which environments are installed. Asking Docker for each of them took most of the time of the student's page."""
    names = {tag for image in client.images.list() for tag in image.tags}
    found = {p for p in profiles if "irep-project-" + p + TAG in names}
    images.intersection_update(found)
    images.update(found)


def watch_images():
    while True:
        time.sleep(60)
        with contextlib.suppress(Exception):
            look_at_images()


def adopt(saved):
    """Take over a workspace that a former manager started. Only one that is really there, runs, and carries our own labels."""
    live = dict(saved, hosts=set(saved["hosts"]), subnet=ipaddress.ip_network(saved["subnet"]))
    try:
        box = client.containers.get(live["name"])
    except NotFound:
        return None
    if box.status != "running" or box.labels.get("irep.managed") != "local" or box.labels.get("irep.session") != live["session"]:
        return None
    row = next((r for r in reversed(history) if r["session"] == live["session"]), None)
    if row is None or "end" in row or live["machine"] not in {*machines, *GPU, VM}:
        return None
    attach(live)  # The gateway may be new as well.
    write(routes / live["policy"], live["allowed"])
    # The student could not report while nobody listened, so the idle time starts again.
    live.update(container=box, row=row, touch=now(), adopted=now())
    live.pop("ending", None)
    return live


def recover():
    """Go on with the sessions that are still running, and clean up what belongs to none. Project volumes are never touched."""
    saved = json.loads(register.read_text()) if register.exists() else []
    for entry in saved:
        try:
            live = adopt(entry)
        except Exception:
            traceback.print_exc()
            live = None
        if live:
            sessions[live["session"]] = live
            renew(live)
            threading.Thread(target=sample, args=(live,), daemon=True).start()
    keep = {name for s in sessions.values() for name in (*s["hosts"], s["policy"])}
    for file in routes.iterdir():
        if file.name not in keep:
            file.unlink(missing_ok=True)
    names = {s["name"] for s in sessions.values()}
    for box in client.containers.list(all=True, filters={"label": "irep.managed=local"}):
        if box.name not in names:
            with contextlib.suppress(NotFound):
                box.remove(force=True)
    for net in client.networks.list(filters={"label": "irep.managed=local"}):
        if net.name not in names:
            remove(net.name)
    for row in history:
        if "end" not in row and row["session"] not in sessions:
            row.update(end=now(), reason="Lab service restarted")
    write(ledger, history)
    remember()
    metrics.update(adopted=len(sessions), lost=len(saved) - len(sessions))
    print(f"Took over {len(sessions)} of {len(saved)} workspaces")


if __name__ == "__main__":
    look_at_images()
    recover()
    install_tools()
    threading.Thread(target=watchdog, daemon=True).start()
    detect_vm()
    threading.Thread(target=watch_vm, daemon=True).start()
    threading.Thread(target=detect_gpu, daemon=True).start()
    threading.Thread(target=measure, daemon=True).start()
    threading.Thread(target=watch_images, daemon=True).start()
    signal.signal(signal.SIGTERM, lambda *_: exit(0))

    class Server(http.server.ThreadingHTTPServer):
        request_queue_size = 128

    try:
        Server(("", 19841), Controller).serve_forever()
    finally:  # The workspaces go on. The next manager takes them over, see recover().
        remember()
