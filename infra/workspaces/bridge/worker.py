"""Runs as the student, inside the student's own container or virtual machine. One JSON object per line on stdin/stdout.

It is what the lab screens talk to: terminals, commands, files, background jobs, resource figures, networks and
databases. It has no rights the student does not already have in a terminal, so it is not a security boundary.
Standard library only, because it also runs in the virtual machines (database drivers are imported when needed).
"""
import asyncio
import base64
import codecs
import contextlib
import errno
import fcntl
import hashlib
import json
import os
import pwd
import re
import secrets
import shutil
import signal
import socket
import struct
import subprocess
import sys
import termios
import time
from pathlib import Path

ROOT = Path("/workspace")
STATE = ROOT / ".irep"  # Job logs and run settings, kept with the project.
HERE = Path(__file__).resolve().parent
SKIP = {".git", ".venv", ".next", "node_modules", "__pycache__", ".ipynb_checkpoints", ".terraform", ".irep"}
OUTPUT = 2 * 1024 * 1024
SCROLLBACK = 200_000
FILE_LIMIT = 16 * 1024 * 1024
terms, jobs, ops = {}, {}, {}


class Problem(Exception):
    """A message for the student. The code lets the screen offer the right next step."""
    def __init__(self, text, code=None):
        super().__init__(text)
        self.code = code


def op(name):
    def add(fn):
        ops[name] = fn
        return fn
    return add


class Out:
    """Ordered output with back pressure: a flood in one terminal waits for the browser instead of filling memory."""
    def __init__(self):
        self.lock = asyncio.Lock()

    async def open(self):
        loop = asyncio.get_running_loop()
        transport, protocol = await loop.connect_write_pipe(asyncio.streams.FlowControlMixin, sys.stdout.buffer)
        self.writer = asyncio.StreamWriter(transport, protocol, None, loop)

    async def send(self, **data):
        async with self.lock:
            self.writer.write(json.dumps(data, default=str).encode() + b"\n")
            await self.writer.drain()


out = Out()


# --- Terminals --------------------------------------------------------------------------------------------------------
class Term:
    def __init__(self, key, argv, title, cols, rows, cwd):
        self.key, self.title, self.buffer, self.argv = key, title, "", argv
        self.decoder = codecs.getincrementaldecoder("utf-8")("replace")
        self.fd, slave = os.openpty()
        self.resize(cols, rows)

        def control():
            fcntl.ioctl(0, termios.TIOCSCTTY, 0)
        env = dict(os.environ, TERM="xterm-256color", COLORTERM="truecolor")
        try:
            self.process = subprocess.Popen(argv, stdin=slave, stdout=slave, stderr=slave, cwd=cwd, env=env,
                                            start_new_session=True, preexec_fn=control)
        finally:
            os.close(slave)
        os.set_blocking(self.fd, False)
        self.loop = asyncio.get_running_loop()
        self.loop.add_reader(self.fd, self.readable)

    def resize(self, cols, rows):
        cols, rows = max(2, min(int(cols), 1000)), max(1, min(int(rows), 500))
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))

    def readable(self):
        try:
            data = os.read(self.fd, 65536)
        except BlockingIOError:
            return
        except OSError:  # The shell and everything it started have closed the terminal.
            data = b""
        self.loop.remove_reader(self.fd)
        spawn(self.deliver(data))

    async def deliver(self, data):
        if not data:
            code = await asyncio.to_thread(self.process.wait)
            os.close(self.fd)
            terms.pop(self.key, None)
            return await out.send(ev="term.end", term=self.key, code=code)
        text = self.decoder.decode(data)
        self.buffer = (self.buffer + text)[-SCROLLBACK:]
        await out.send(ev="term", term=self.key, data=text)
        self.loop.add_reader(self.fd, self.readable)

    async def write(self, data):
        data = data.encode()
        while data:
            try:
                data = data[os.write(self.fd, data):]
            except BlockingIOError:
                await asyncio.sleep(0.01)
            except OSError:
                return

    def cwd(self):
        with contextlib.suppress(OSError):
            return os.readlink(f"/proc/{self.process.pid}/cwd")


tasks = set()


def spawn(work):
    task = asyncio.ensure_future(work)
    tasks.add(task)
    task.add_done_callback(tasks.discard)


@op("term.open")
async def term_open(cols=80, rows=24, title="bash", argv=None, cwd=None):
    if len(terms) >= 12:
        raise Problem("Close a terminal first. The limit is 12.")
    key = secrets.token_hex(6)
    folder = cwd if cwd and os.path.isdir(cwd) else str(ROOT)
    terms[key] = Term(key, argv or ["bash", "-i"], title, cols, rows, folder)
    return dict(term=key, title=title)


@op("term.list")
async def term_list():
    return [dict(term=t.key, title=t.title, data=t.buffer) for t in terms.values()]


@op("term.input")
async def term_input(term, data):
    if term in terms:
        await terms[term].write(data)


@op("term.resize")
async def term_resize(term, cols, rows):
    if term in terms:
        terms[term].resize(cols, rows)


@op("term.close")
async def term_close(term):
    if term in terms:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(terms[term].process.pid, signal.SIGHUP)
            await asyncio.sleep(0.3)
            os.killpg(terms[term].process.pid, signal.SIGKILL)


@op("term.cwd")
async def term_cwd(term):
    return terms[term].cwd() if term in terms else None


# --- Commands and background jobs -------------------------------------------------------------------------------------
def environment():
    return dict(os.environ, TERM="dumb", NO_COLOR="1")


def end(process, sig):
    with contextlib.suppress(ProcessLookupError):
        os.killpg(process.pid, sig)


@op("exec")
async def execute(cmd, timeout=30, stdin=None, cwd=None):
    """One command, its real exit code and its real output."""
    began = time.monotonic()
    process = await asyncio.create_subprocess_exec(
        "bash", "-c", cmd, cwd=cwd or str(ROOT), env=environment(), start_new_session=True,
        stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        so, se = await asyncio.wait_for(process.communicate(stdin.encode() if stdin is not None else None), min(timeout, 300))
        code = process.returncode
    except asyncio.TimeoutError:
        end(process, signal.SIGKILL)
        await process.wait()
        so, se, code = b"", f"Stopped after {timeout} seconds.".encode(), 124
    return dict(code=code, out=so[:OUTPUT].decode(errors="replace"), err=se[-65536:].decode(errors="replace"),
                cut=len(so) > OUTPUT, ms=round((time.monotonic() - began) * 1000))


def job_files(key):
    if not re.fullmatch(r"[0-9]+-[a-f0-9]{6}", key):
        raise Problem("Unknown job")
    return STATE / "jobs" / (key + ".json"), STATE / "jobs" / (key + ".log")


def save(info):
    file = job_files(info["id"])[0]
    file.with_suffix(".tmp").write_text(json.dumps(info))
    file.with_suffix(".tmp").replace(file)


@op("job.start")
async def job_start(cmd, name="job", kind="job", cwd=None):
    """Keeps running when the browser closes. The log is a file in the project."""
    if sum(j["process"].returncode is None for j in jobs.values()) >= 8:
        raise Problem("Stop a running job first. The limit is 8.")
    (STATE / "jobs").mkdir(parents=True, exist_ok=True)
    old = sorted((STATE / "jobs").glob("*.json"))
    for file in old[:-40]:
        if file.stem not in jobs:
            file.unlink(missing_ok=True)
            file.with_suffix(".log").unlink(missing_ok=True)
    key = f"{int(time.time() * 1000)}-{secrets.token_hex(3)}"
    env = dict(environment(), PYTHONUNBUFFERED="1", IREP_JOB=key)
    process = await asyncio.create_subprocess_exec(
        "bash", "-c", cmd, cwd=cwd or str(ROOT), env=env, start_new_session=True,
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    info = dict(id=key, name=name, kind=kind, cmd=cmd, start=time.time(), state="Running")
    jobs[key] = dict(info=info, process=process)
    save(info)
    spawn(follow(key))
    return info


async def follow(key):
    job, log = jobs[key], job_files(key)[1]
    decoder, written = codecs.getincrementaldecoder("utf-8")("replace"), 0
    with log.open("w", encoding="utf-8") as file:
        while data := await job["process"].stdout.read(65536):
            text = decoder.decode(data)
            if written < 20 * 1024 * 1024:  # A loop that prints must not use up the student's storage.
                written += file.write(text)
                file.flush()
            await out.send(ev="job", job=key, data=text)
    code = await job["process"].wait()
    info = job["info"]
    info.update(end=time.time(), code=code, state="Stopped" if job.get("stopped") else "Succeeded" if code == 0 else "Failed")
    save(info)
    await out.send(ev="job.end", job=key, info=info)


@op("job.list")
async def job_list(kind=None):
    rows = []
    for file in sorted((STATE / "jobs").glob("*.json"), reverse=True)[:40]:
        with contextlib.suppress(ValueError, OSError):
            info = json.loads(file.read_text())
            if info["state"] == "Running" and info["id"] not in jobs:
                info["state"] = "Interrupted"  # The workspace was stopped while it ran.
            if kind is None or info["kind"] == kind:
                rows.append(info)
    return rows


@op("job.log")
async def job_log(job, tail=200_000):
    file = job_files(job)[1]
    if not file.exists():
        return ""
    with file.open("rb") as f:
        f.seek(max(0, file.stat().st_size - tail))
        return f.read().decode(errors="replace")


@op("job.stop")
async def job_stop(job):
    row = jobs.get(job)
    if not row or row["process"].returncode is not None:
        return
    row["stopped"] = True
    end(row["process"], signal.SIGINT)  # Like Ctrl+C, so that a training script can save its model.
    for sig, wait in ((signal.SIGTERM, 4), (signal.SIGKILL, 3)):
        with contextlib.suppress(asyncio.TimeoutError):
            await asyncio.wait_for(asyncio.shield(row["process"].wait()), wait)
            break
        end(row["process"], sig)


# --- Files ------------------------------------------------------------------------------------------------------------
def place(path):
    return Path(os.path.normpath(ROOT / path))


def entry(path):
    info = path.lstat()
    try:
        owner = pwd.getpwuid(info.st_uid).pw_name
    except KeyError:
        owner = str(info.st_uid)
    return dict(name=path.name, path=str(path), dir=path.is_dir(), size=info.st_size, time=info.st_mtime,
                mode=oct(info.st_mode & 0o7777)[2:], owner=owner)


def explain(fn):
    async def run(**args):
        try:
            return await fn(**args)
        except PermissionError as exc:
            raise Problem("Permission denied: " + str(exc.filename), "denied") from None
        except OSError as exc:
            raise Problem(f"{exc.strerror}: {exc.filename}" if exc.filename else str(exc.strerror)) from None
    return run


@op("fs.list")
@explain
async def fs_list(path=""):
    rows = []
    for child in place(path).iterdir():
        if child.name.endswith(PART):
            continue
        with contextlib.suppress(OSError):
            rows.append(entry(child))
    return sorted(rows, key=lambda r: (not r["dir"], r["name"].lower()))[:2000]


@op("fs.find")
@explain
async def fs_find(ext=None, path=""):
    """Project files, without installed packages. ext filters by ending."""
    rows, top = [], place(path)
    for base, folders, files in os.walk(top):
        folders[:] = sorted(f for f in folders if f not in SKIP)
        for name in sorted(files):
            if not name.endswith(PART) and (not ext or name.lower().endswith(tuple(ext))):
                with contextlib.suppress(OSError):
                    rows.append(dict(entry(Path(base, name)), rel=os.path.relpath(os.path.join(base, name), top)))
        if len(rows) > 2000:
            break
    return rows[:2000]


@op("fs.read")
@explain
async def fs_read(path, offset=0, length=None, binary=False, root=False):
    file = place(path)
    if root:
        done = await execute("sudo -n base64 -w0 -- " + quote(file))
        if done["code"]:
            raise Problem(done["err"] or "Could not read the file")
        data, total = base64.b64decode(done["out"]), None
    else:
        total = file.stat().st_size
        if length is None and total > FILE_LIMIT:
            raise Problem("This file is too large to open here. Download it instead.")
        with file.open("rb") as f:
            f.seek(offset)
            data = f.read(min(length or FILE_LIMIT, FILE_LIMIT))
    whole = version(data) if not offset and length is None else None
    if not binary:
        with contextlib.suppress(UnicodeDecodeError):
            text = data.decode()
            if "\0" not in text:
                return dict(text=text, size=total, version=whole)
    return dict(binary=base64.b64encode(data).decode(), size=total, version=whole)


def quote(value):
    import shlex
    return shlex.quote(str(value))


# No operation below replaces a file unless the request says so. The kernel makes each check and its change one step
# (O_EXCL, link, RENAME_NOREPLACE, a file lock), so two tabs or a program in a terminal cannot get in between.
EXISTS = "A file with this name already exists"
PART = ".irep-part"


def taken(file):
    return Problem("A folder with this name already exists" if file.is_dir() else EXISTS, "exists")


def version(data):
    return hashlib.sha256(data).hexdigest()[:32]


def create(file, data):
    try:
        fd = os.open(file, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o666)
    except FileExistsError:
        raise taken(file) from None
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
    except OSError:  # Storage full: leave no half file behind.
        file.unlink(missing_ok=True)
        raise


def put(file, data, expected=None, overwrite=False):
    """Save. Without `expected` (the version that was opened) or `overwrite` this only makes new files."""
    if not expected and not overwrite:
        create(file, data)
        return version(data)
    try:
        fd = os.open(file, os.O_RDWR | (0 if expected else os.O_CREAT), 0o666)
    except FileNotFoundError:
        raise Problem("This file was deleted or renamed after you opened it", "gone") from None
    with os.fdopen(fd, "r+b") as f:  # In place, so that owner, mode and links stay.
        for attempt in range(40):
            try:
                fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                time.sleep(0.05)
        else:
            raise Problem("Another program has locked this file. Try again.")
        old = f.read()
        if expected and version(old) != expected:
            raise Problem("This file was changed after you opened it", "changed")

        def fill(content):
            f.seek(0)
            f.write(content)
            f.truncate()
            f.flush()
        try:
            fill(data)
        except OSError:  # Storage full: put the old text back.
            with contextlib.suppress(OSError):
                fill(old)
            raise
    return version(data)


@op("fs.write")
@explain
async def fs_write(path, text=None, binary=None, root=False, expected=None, overwrite=False):
    file = place(path)
    data = base64.b64decode(binary) if binary is not None else text.encode()
    if root:  # The same code as root, so that the same rules hold.
        args = json.dumps(dict(path=str(file), expected=expected, overwrite=overwrite))
        done = await execute(f"base64 -d | sudo -n python3 -I {quote(Path(__file__).resolve())} put {quote(args)}", stdin=base64.b64encode(data).decode())
        reply = {}
        with contextlib.suppress(ValueError):
            reply = json.loads(done["out"])
        if "version" not in reply:
            raise Problem(reply.get("error") or done["err"] or "Could not save the file", reply.get("code"))
        return reply
    file.parent.mkdir(parents=True, exist_ok=True)
    return dict(version=await asyncio.to_thread(put, file, data, expected, overwrite))


@op("fs.create")
async def fs_create(path, text="", binary=None, root=False):
    """A new file, never an existing one."""
    return await fs_write(path=path, text=text, binary=binary, root=root)


@op("fs.exists")
@explain
async def fs_exists(paths):
    return [p for p in paths[:500] if os.path.lexists(place(p))]


def upload(path, key):
    if not re.fullmatch(r"[a-f0-9]{16,32}", key):
        raise Problem("Unknown upload")
    file = place(path)
    return file, file.parent / f".{key}{PART}"


@op("fs.part")
@explain
async def fs_part(path, key, at, binary):
    """One piece of an upload. The file gets its name in fs.publish, when it is complete."""
    file, part = upload(path, key)
    file.parent.mkdir(parents=True, exist_ok=True)
    if at == 0:
        for old in file.parent.glob(".*" + PART):  # Left by uploads that were cut off.
            with contextlib.suppress(OSError):
                if old.stat().st_mtime < time.time() - 86400:
                    old.unlink()
    with part.open("xb" if at == 0 else "r+b") as f:
        f.seek(0, os.SEEK_END)
        if f.tell() != at:
            raise Problem("The upload was interrupted. Try again.")
        f.write(base64.b64decode(binary))


@op("fs.publish")
@explain
async def fs_publish(path, key, overwrite=False):
    file, part = upload(path, key)
    if overwrite and file.exists():
        if file.is_dir():
            raise taken(file)
        os.chmod(part, file.stat().st_mode & 0o7777)
        part.replace(file)
        return
    try:
        os.link(part, file)  # Fails when the name is in use. A rename would replace the file.
    except FileExistsError:
        raise taken(file) from None
    part.unlink()


@op("fs.discard")
@explain
async def fs_discard(path, key):
    upload(path, key)[1].unlink(missing_ok=True)


@op("fs.mkdir")
@explain
async def fs_mkdir(path):
    file = place(path)
    file.parent.mkdir(parents=True, exist_ok=True)
    try:
        file.mkdir()
    except FileExistsError:
        raise taken(file) from None


def rename(old, new):
    """rename(2) that refuses to replace anything."""
    import ctypes
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.renameat2(-100, os.fsencode(old), -100, os.fsencode(new), 1):  # AT_FDCWD, RENAME_NOREPLACE
        code = ctypes.get_errno()
        if code == errno.EEXIST:
            raise taken(new)
        if code == errno.EXDEV:
            raise Problem("This folder is on another disk. Copy the file and delete the old one.")
        raise OSError(code, os.strerror(code), str(old))


@op("fs.move")
@explain
async def fs_move(path, to):
    file = place(to)
    file.parent.mkdir(parents=True, exist_ok=True)
    rename(place(path), file)


@op("fs.copy")
@explain
async def fs_copy(path, to):
    old, new = place(path), place(to)
    if old == new or old in new.parents:
        raise taken(new) if old == new else Problem("A folder cannot be copied into itself")
    new.parent.mkdir(parents=True, exist_ok=True)

    def copy():
        if old.is_dir():
            try:
                new.mkdir()
            except FileExistsError:
                raise taken(new) from None
            shutil.copytree(old, new, symlinks=True, dirs_exist_ok=True)
            return
        try:
            with old.open("rb") as a, new.open("xb") as b:
                try:
                    shutil.copyfileobj(a, b, 1024 * 1024)
                except OSError:
                    new.unlink(missing_ok=True)
                    raise
        except FileExistsError:
            raise taken(new) from None
        shutil.copymode(old, new)
    await asyncio.to_thread(copy)


@op("fs.delete")
@explain
async def fs_delete(path):
    file = place(path)
    if file in (ROOT, Path("/"), Path.home()) or ROOT not in file.parents:
        raise Problem("Only files inside the project can be deleted here. Use the terminal for others.")
    shutil.rmtree(file) if file.is_dir() and not file.is_symlink() else file.unlink()


# --- Resource figures -------------------------------------------------------------------------------------------------
def number(path, field=None):
    with contextlib.suppress(OSError, ValueError, StopIteration):
        text = Path(path).read_text()
        return int(next(row.split()[1] for row in text.splitlines() if row.split()[0].rstrip(":") == field) if field else text)


FIXED = (80, 3000, 5173, 5000, 8000, 8080, 8501, 9001, 9090, 30080)  # The images' own relay offers P as P + 10000.
SERVICES = {22, 53, 2222, 3306, 5355, 5432, 6443, 6444, 8472, 10010, 8888, 8890, 8891, 8892, 18999, 33060, 2379, 2380, 9333, 9340, 9341, 18333, 18888,
            19333, 19340, 19341, *range(10248, 10261), *(10000 + p for p in FIXED)}


def sockets():
    found = set()
    for table in ("/proc/net/tcp", "/proc/net/tcp6"):
        with contextlib.suppress(OSError):
            found |= {int(m[1], 16) for m in re.finditer(r"^\s*\d+: [0-9A-F]+:([0-9A-F]{4}) \S+ 0A ", Path(table).read_text(), re.M)}
    return found


def listening():
    """Ports with a program behind them that a student may want to see. Editors, databases and Kubernetes itself are left
    out, and so is the range that programs use for short connections. Such a port can still be typed in Preview."""
    return sorted(p for p in sockets() if p not in SERVICES and p < 32768)


@op("ping")
async def ping():
    """The browser checks its connection with this."""


published = dict(at=-60.0, ports=())


async def open_ports():
    """Kubernetes sends a NodePort on with a rule of the kernel, so no program listens there. Those ports come from the rules."""
    if 6443 not in sockets():
        return listening()
    if time.monotonic() - published["at"] > 5:
        published["at"] = time.monotonic()
        rules = await execute("sudo -n iptables-save -t nat | grep -e '-A KUBE-NODEPORTS'", 4)
        published["ports"] = {int(p) for p in re.findall(r"--dport (\d+)", rules["out"])}
    return sorted({*listening(), *published["ports"]})


@op("ports")
async def ports():
    return await open_ports()


@op("stats")
async def stats():
    """Read from the kernel. cpu is a running total in seconds, so the browser can draw the difference."""
    disk = os.statvfs(ROOT)
    row = dict(at=time.monotonic(), ports=await open_ports(), load=os.getloadavg(), user=pwd.getpwuid(os.getuid()).pw_name,
               host=socket.gethostname(), cores=os.cpu_count(), disk_free=disk.f_bavail * disk.f_frsize)
    used = number("/sys/fs/cgroup/memory.current")
    if used is not None:  # In a container the limits are those of its control group.
        cache = number("/sys/fs/cgroup/memory.stat", "inactive_file") or 0
        limit = number("/sys/fs/cgroup/memory.max")
        row.update(cpu=(number("/sys/fs/cgroup/cpu.stat", "usage_usec") or 0) / 1e6, memory=max(0, used - cache), memory_limit=limit)
        with contextlib.suppress(OSError, ValueError):
            quota, period = Path("/sys/fs/cgroup/cpu.max").read_text().split()
            row["cores"] = int(quota) / int(period)
    else:
        ticks = [int(v) for v in Path("/proc/stat").read_text().splitlines()[0].split()[1:9]]
        total = number("/proc/meminfo", "MemTotal") * 1024
        row.update(cpu=(sum(ticks) - ticks[3] - ticks[4]) / os.sysconf("SC_CLK_TCK"), memory_limit=total,
                   memory=total - number("/proc/meminfo", "MemAvailable") * 1024,
                   uptime=float(Path("/proc/uptime").read_text().split()[0]))
        root = os.statvfs("/")
        row.update(root_total=root.f_blocks * root.f_frsize, root_free=root.f_bavail * root.f_frsize)
    if shutil.which("nvidia-smi"):
        done = await execute("nvidia-smi --query-gpu=name,utilization.gpu,memory.used,memory.total,temperature.gpu --format=csv,noheader,nounits", 5)
        if done["code"] == 0 and done["out"].count(",") >= 4:
            name, load, mem, total, heat = [v.strip() for v in done["out"].splitlines()[0].split(",")]
            row["gpu"] = dict(name=name, load=int(load), memory=int(mem), total=int(total), temperature=int(heat))
    return row


# --- Notebooks and training runs --------------------------------------------------------------------------------------
def jupyter(path, method="GET"):
    import urllib.request
    call = urllib.request.Request("http://127.0.0.1:8888/api/" + path, method=method, data=b"" if method == "POST" else None,
                                  headers={"Authorization": "token " + os.environ["JUPYTER_TOKEN"]})
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(call, timeout=8) as reply:
        body = reply.read()
        return json.loads(body) if body else None


def ask_kernel(key, expression):
    """Evaluate one expression in a running kernel, without a history entry and without touching its output."""
    import ast
    from jupyter_client import BlockingKernelClient
    from jupyter_core.paths import jupyter_runtime_dir
    client = BlockingKernelClient(connection_file=os.path.join(jupyter_runtime_dir(), f"kernel-{key}.json"))
    client.load_connection_file()
    client.start_channels()
    try:
        client.wait_for_ready(timeout=5)
        sent = client.execute("", silent=True, store_history=False, user_expressions={"value": expression})
        until = time.monotonic() + 8
        while time.monotonic() < until:
            reply = client.get_shell_msg(timeout=8)
            if reply["parent_header"].get("msg_id") == sent:
                value = reply["content"].get("user_expressions", {}).get("value", {})
                if value.get("status") != "ok":
                    raise Problem(value.get("evalue", "The kernel did not answer"))
                return json.loads(ast.literal_eval(value["data"]["text/plain"]))
    finally:
        client.stop_channels()
    raise Problem("The kernel did not answer")


@op("kernel.list")
async def kernel_list():
    rows = await asyncio.to_thread(jupyter, "sessions")
    return [dict(id=r["kernel"]["id"], path=r["path"], state=r["kernel"]["execution_state"], name=r["kernel"]["name"]) for r in rows]


@op("kernel.variables")
async def kernel_variables(kernel):
    import queue
    try:
        return await asyncio.to_thread(ask_kernel, kernel, "__import__('irep_inspect').variables(globals())")
    except (queue.Empty, RuntimeError):
        raise Problem("The kernel is busy") from None


@op("kernel.act")
async def kernel_act(kernel, action):
    if action not in ("interrupt", "restart") or not re.fullmatch(r"[a-f0-9-]{36}", kernel):
        raise Problem("Unknown action")
    await asyncio.to_thread(jupyter, f"kernels/{kernel}/{action}", "POST")


@op("runs")
async def runs():
    """Training metrics written by irep_ml.Run: one JSON object per line in runs/<name>/metrics.jsonl."""
    rows = []
    for file in sorted(ROOT.glob("runs/*/metrics.jsonl"), key=lambda f: -f.stat().st_mtime)[:12]:
        points = []
        for line in file.read_text(errors="replace").splitlines()[-2000:]:
            with contextlib.suppress(ValueError):
                points.append(json.loads(line))
        info = {}
        with contextlib.suppress(OSError, ValueError):
            info = json.loads((file.parent / "run.json").read_text())
        rows.append(dict(info, name=file.parent.name, points=points, time=file.stat().st_mtime))
    return rows


# --- Networks and databases live in their own files -------------------------------------------------------------------
@op("net")
async def net(action, topology=None):
    done = await execute(f"sudo -n python3 {quote(HERE / 'net.py')} {quote(action)}", 60, stdin=json.dumps(topology or {}))
    if done["code"]:
        raise Problem((done["err"] or done["out"]).strip()[-1500:] or "The network could not be built")
    return json.loads(done["out"] or "null")


@op("sql")
async def sql(action, **args):
    sys.path.insert(0, str(HERE)) if str(HERE) not in sys.path else None
    import database
    try:
        return await asyncio.to_thread(getattr(database, "do_" + action), **args)
    except database.Failed as exc:
        raise Problem(str(exc)) from None


async def answer(req):
    key = req.pop("id", None)
    fn = ops.get(req.pop("op", ""))
    try:
        if not fn:
            raise Problem("Unknown operation")
        reply = dict(ok=True, data=await fn(**req))
    except Problem as exc:
        reply = dict(ok=False, error=str(exc), code=exc.code)
    except Exception as exc:
        reply = dict(ok=False, error=f"{type(exc).__name__}: {exc}"[:500])
    if key is not None:
        await out.send(id=key, **reply)


async def main():
    await out.open()
    loop = asyncio.get_running_loop()
    reader = asyncio.StreamReader(limit=64 * 1024 * 1024)
    await loop.connect_read_pipe(lambda: asyncio.StreamReaderProtocol(reader), sys.stdin.buffer)
    await out.send(ev="ready")
    while line := await reader.readline():
        req = json.loads(line)
        if req.get("op") == "term.input":
            await answer(req)  # Keys stay in order.
        else:
            spawn(answer(req))


def put_as_root(options):
    """`worker.py put {...}` with the new content on stdin, started by fs.write with sudo."""
    try:
        print(json.dumps(dict(version=put(Path(options["path"]), sys.stdin.buffer.read(), options["expected"], options["overwrite"]))))
    except Problem as exc:
        print(json.dumps(dict(error=str(exc), code=exc.code)))
    except OSError as exc:
        print(json.dumps(dict(error=f"{exc.strerror}: {exc.filename}")))


if __name__ == "__main__":
    put_as_root(json.loads(sys.argv[2])) if sys.argv[1:2] == ["put"] else asyncio.run(main())
