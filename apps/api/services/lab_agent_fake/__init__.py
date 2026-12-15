"""Fake lab-agent (LAB_ADAPTER=fake): an in-memory mock machine for development and tests.

Labs plan v1.6 §5. State lives in this process only (D6): an API restart loses open fake
machines, and their sessions report `host_lost`. The shell (M3) and the cluster (M5) build
on the filesystem here. Nothing here ever runs a real command.
"""
import datetime
import posixpath
import threading
from typing import Dict, List, Optional

from services.lab_agent import LabAgent
from services.lab_agent_fake.presets import PRESETS, PresetStore
from services.lab_agent_fake.checks import apply_setup, run_check
from services.lab_agent_fake.shell import Shell
from services.lab_agent_fake.system import default_system
from services.lab_agent_fake.cluster import cluster_view, parse_yaml, pod_logs
from services.lab_agent_fake.cluster import ensure as ensure_cluster

HOME_LIMIT_MB = {"linux": 2048, "docker_k8s": 2048}


def _now() -> str:
    # fixed width with microseconds: the browser compares these strings to pick up only newer files (/changes)
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


# File contents are str. Bytes that are not UTF-8 (uploads) survive the round trip as surrogates.
def to_bytes(content: str) -> bytes:
    return content.encode("utf-8", "surrogateescape")


def from_bytes(data: bytes) -> str:
    return data.decode("utf-8", "surrogateescape")


def default_home(kind: str) -> Dict[str, str]:
    """Starter files of a fresh practice home ("~/" is the root of these paths)."""
    files = {
        ".bashrc": "# ~/.bashrc\nexport PS1='\\u@irep:\\w\\$ '\n",
        "notes.md": "# Notes\n\nYour own lab. Nothing here is graded.\n",
        "practice.sh": "#!/bin/bash\necho \"Hello from your lab\"\n",
        "projects/.keep": "",
    }
    if kind == "docker_k8s":
        files["projects/deploy.yaml"] = ""
    return files


class MockMachine:
    """One lab machine: a home folder (path -> text) plus per-kind machine state."""

    def __init__(self, kind: str, home: Dict[str, str], mtimes: Optional[Dict[str, str]] = None,
                 modes: Optional[Dict[str, int]] = None, user: str = "student"):
        self.kind, self.user = kind, user
        self.modes: Dict[str, int] = modes if modes is not None else {}      # chmod bits, kept with the home
        self.home = home                        # shared with the practice home store, so files persist
        self.mtimes: Dict[str, str] = mtimes if mtimes is not None else {}   # kept with the home, too
        for p in home:
            self.mtimes.setdefault(p, _now())
        self.system: Dict = default_system(user)        # users, groups, services, folders outside home (M5)
        self.cluster: Dict = ensure_cluster({})          # Docker and Kubernetes state (M5)
        self.terminals: Dict[str, Dict] = {}     # terminal id -> {"name", "shell"}; shells outlive sockets
        self.next_terminal = 1

    def entries(self, path: str) -> List[Dict]:
        base = _norm(path)
        prefix = "" if base == "" else base + "/"
        seen: Dict[str, Dict] = {}
        for p, content in self.home.items():
            if not p.startswith(prefix):
                continue
            rest = p[len(prefix):]
            head, _, tail = rest.partition("/")
            if tail:
                seen.setdefault(head, {"name": head, "type": "dir", "size_bytes": 0, "mtime": self.mtimes.get(p)})
            elif head and head != ".keep":
                seen[head] = {"name": head, "type": "file", "size_bytes": len(to_bytes(content)), "mtime": self.mtimes.get(p)}
        return sorted(seen.values(), key=lambda e: (e["type"] != "dir", e["name"]))

    def is_dir(self, rel: str) -> bool:
        return rel == "" or any(p.startswith(rel + "/") for p in self.home)

    def snapshot(self, rel: str) -> List[Dict]:
        return _snapshot(self.home, self.mtimes, rel)


def _snapshot(home: Dict[str, str], mtimes: Dict[str, str], rel: str) -> List[Dict]:
    """Files under `rel` (home-relative paths); a folder kept only by .keep shows as "folder/"."""
    prefix = "" if rel == "" else rel + "/"
    out = []
    for p in sorted(home):
        if not p.startswith(prefix):
            continue
        if posixpath.basename(p) == ".keep":
            folder = posixpath.dirname(p)
            if not any(q.startswith(folder + "/") and q != p for q in home):
                out.append({"path": folder + "/", "data": b"", "mtime": mtimes.get(p) or _now()})
            continue
        out.append({"path": p, "data": to_bytes(home[p]), "mtime": mtimes.get(p) or _now()})
    return out


def _norm(path: str) -> str:
    """'~/a/../b' -> 'b'. Anything that leaves the home folder raises ValueError."""
    p = (path or "").strip()
    if p.startswith("~"):
        p = p[1:]
    parts: List[str] = []
    for seg in p.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if not parts:
                raise ValueError("outside home")     # refuse, never clamp
            parts.pop()
        else:
            parts.append(seg)
    return posixpath.join(*parts) if parts else ""


class FakeLabAgent(LabAgent):
    name = "fake"

    def __init__(self):
        self._lock = threading.Lock()
        self.machines: Dict[str, MockMachine] = {}
        self.homes: Dict[str, Dict[str, str]] = {}      # home_key -> files (practice homes persist here)
        self.home_mtimes: Dict[str, Dict[str, str]] = {}
        self.home_modes: Dict[str, Dict[str, int]] = {}
        self.presets = PresetStore()
        self.screens: Dict[tuple, Dict] = {}            # (session, terminal) -> recent output, for read-only views

    # read-only views (spectate): the terminal socket taps its output here; viewers only read it
    SCREEN_KEEP = 64 * 1024

    def tap(self, session_id: str, terminal_id: str, text: str) -> None:
        with self._lock:
            s = self.screens.setdefault((session_id, terminal_id), {"text": "", "start": 0})
            s["text"] += text
            over = len(s["text"]) - self.SCREEN_KEEP
            if over > 0:
                s["text"], s["start"] = s["text"][over:], s["start"] + over

    def screen_since(self, session_id: str, terminal_id: str, offset: int) -> tuple:
        """(text written since `offset`, the new offset). A viewer far behind gets the last 64 KB."""
        s = self.screens.get((session_id, terminal_id)) or {"text": "", "start": 0}
        end = s["start"] + len(s["text"])
        return s["text"][max(0, offset - s["start"]):], end

    def supports_read_only(self) -> bool:
        return True

    def resources(self, session_id: str) -> Dict:
        """A plausible, deterministic reading: memory grows with terminals, containers and pods."""
        m = self.machine(session_id)
        c = m.cluster
        pods = sum(int(d.get("replicas") or 0) for d in c.get("deployments", {}).values())
        busy = len(m.terminals) + len(c.get("containers", {})) + pods
        disk = sum(len(to_bytes(x)) for x in m.home.values()) / (1024 * 1024)
        base = 420 if m.kind == "docker_k8s" else 90
        return {"cpuPct": float(min(95, 2 + 3 * busy)), "memMb": float(base + 24 * busy), "diskMb": round(disk + (1200 if m.kind == "docker_k8s" else 300), 1)}

    # -- lifecycle --------------------------------------------------------------------------
    def start(self, session_id: str, kind: str, home_key: str, setup_script: Optional[str] = None,
              user: str = "student", nodes: int = 1) -> None:
        with self._lock:
            if session_id in self.machines:
                return                                   # idempotent
            if home_key.startswith("fresh:"):
                home, mtimes, modes = default_home(kind), {}, {}    # assessments start clean (§6.1a)
            else:
                home = self.homes.setdefault(home_key, default_home(kind))
                mtimes = self.home_mtimes.setdefault(home_key, {})
                modes = self.home_modes.setdefault(home_key, {})
            m = MockMachine(kind, home, mtimes, modes, user)
            if kind == "docker_k8s":
                m.cluster["workers"] = max(0, int(nodes) - 1)
            apply_setup(m, user, setup_script, _now)
            self.machines[session_id] = m

    def stop(self, session_id: str) -> None:
        with self._lock:
            self.machines.pop(session_id, None)
            for k in [k for k in self.screens if k[0] == session_id]:
                self.screens.pop(k, None)

    def reset(self, session_id: str) -> None:
        with self._lock:
            m = self.machines.get(session_id)
            if m:
                fresh = MockMachine(m.kind, m.home, m.mtimes, m.modes, m.user)  # same terminals, fresh shells
                for tid, t in m.terminals.items():
                    old = t["shell"]
                    fresh.terminals[tid] = {"name": t["name"],
                                            "shell": Shell(m.home, old.user, old.host, old.banner, m.mtimes, _now, m.modes,
                                                           machine=fresh)}
                fresh.next_terminal = m.next_terminal
                self.machines[session_id] = fresh

    # -- terminals (M3) ----------------------------------------------------------------------
    BANNERS = {"linux": "Welcome to Ubuntu 24.04.1 LTS (IREP practice lab)",
               "docker_k8s": "Welcome to Ubuntu 24.04.1 LTS with Docker and k3s (IREP practice lab)"}
    HOSTS = {"linux": "irep-linux", "docker_k8s": "irep-k8s"}

    def open_terminal(self, session_id: str, name: str, user: str) -> str:
        with self._lock:
            m = self.machine(session_id)
            tid = f"term-{m.next_terminal}"
            m.next_terminal += 1
            m.terminals[tid] = {"name": name or f"Terminal {tid.split('-')[1]}",
                                "shell": Shell(m.home, user, self.HOSTS.get(m.kind, "irep-lab"),
                                               self.BANNERS.get(m.kind, ""), m.mtimes, _now, m.modes, machine=m)}
            return tid

    def terminals(self, session_id: str) -> List[Dict]:
        m = self.machines.get(session_id)
        return [{"terminalId": tid, "name": t["name"]} for tid, t in m.terminals.items()] if m else []

    def close_terminal(self, session_id: str, terminal_id: str) -> None:
        with self._lock:
            m = self.machines.get(session_id)
            if m:
                m.terminals.pop(terminal_id, None)

    def shell(self, session_id: str, terminal_id: str) -> Shell:
        """The fake's own data plane: the API's fake terminal socket drives this shell."""
        t = self.machine(session_id).terminals.get(terminal_id)
        if t is None:
            raise KeyError("no such terminal")
        return t["shell"]

    def has(self, session_id: str) -> bool:
        return session_id in self.machines

    def machine(self, session_id: str) -> MockMachine:
        m = self.machines.get(session_id)
        if m is None:
            raise KeyError("host_lost")                  # e.g. after an API restart (D6)
        return m

    # -- files ------------------------------------------------------------------------------
    def tree(self, session_id: str, path: str) -> List[Dict]:
        return self.machine(session_id).entries(path)

    def read_file(self, session_id: str, path: str) -> str:
        m = self.machine(session_id)
        p = _norm(path)
        if p not in m.home:
            raise FileNotFoundError(path)
        return m.home[p]

    def write_file(self, session_id: str, path: str, content: str) -> None:
        m = self.machine(session_id)
        p = _norm(path)
        if not p:
            raise ValueError("not a file")
        m.home[p] = content
        m.mtimes[p] = _now()

    def is_dir(self, session_id: str, path: str) -> bool:
        return self.machine(session_id).is_dir(_norm(path))

    def exists(self, session_id: str, path: str) -> bool:
        m = self.machine(session_id)
        p = _norm(path)
        return p in m.home or m.is_dir(p)

    def read_bytes(self, session_id: str, path: str) -> bytes:
        return to_bytes(self.read_file(session_id, path))

    def write_bytes(self, session_id: str, path: str, data: bytes) -> None:
        with self._lock:
            m = self.machine(session_id)
            p = _norm(path)
            if not p or m.is_dir(p):
                raise IsADirectoryError(path)
            parts = p.split("/")
            for i in range(1, len(parts)):
                if "/".join(parts[:i]) in m.home:
                    raise NotADirectoryError(path)       # a parent is a file
            m.home[p] = from_bytes(data)
            m.mtimes[p] = _now()

    def home_bytes(self, session_id: str) -> int:
        return sum(len(to_bytes(c)) for c in self.machine(session_id).home.values())

    def files(self, session_id: str, path: str = "") -> List[Dict]:
        return self.machine(session_id).snapshot(_norm(path))

    def saved_home_files(self, home_key: str, kind: str) -> List[Dict]:
        home = self.homes.get(home_key)
        if home is None:
            home = default_home(kind)                    # never practised: what the first lab would start with
        return _snapshot(home, self.home_mtimes.get(home_key, {}), "")

    def home_used_mb(self, home_key: str) -> float:
        files = self.homes.get(home_key) or {}
        return round(sum(len(to_bytes(c)) for c in files.values()) / (1024 * 1024), 2)

    # -- Docker & K8s tabs (M5) ------------------------------------------------------------------
    def cluster(self, session_id: str, namespace: Optional[str] = None) -> Optional[Dict]:
        m = self.machine(session_id)
        return cluster_view(m.cluster, namespace) if m.kind == "docker_k8s" else None

    def validate_yaml(self, session_id: str, text: str) -> Dict:
        self.machine(session_id)
        _objs, errors = parse_yaml(text)
        return {"ok": not errors, "errors": errors}

    def pod_logs(self, session_id: str, pod: str, tail: int = 200) -> Optional[List[str]]:
        lines = pod_logs(self.machine(session_id).cluster, pod)
        return None if lines is None else lines[-max(1, tail):]

    # -- checks -----------------------------------------------------------------------------
    def run_checks(self, session_id: str, tasks: List[Dict]) -> List[Dict]:
        """tasks: [{id, check_type, check_params, check_script}] -> [{task_id, status, message}]. `message` is the
        detail for the trainer; the student sees the task's own fail message instead."""
        m = self.machine(session_id)
        out = []
        for t in tasks:
            try:
                status, detail = run_check(m, m.user, t.get("check_type", ""), t.get("check_params"), t.get("check_script"))
            except Exception as exc:                     # a broken check never breaks the submit
                status, detail = "error", f"check crashed: {exc.__class__.__name__}"
            out.append({"task_id": t["id"], "status": status, "message": detail})
        return out


__all__ = ["FakeLabAgent", "MockMachine", "PRESETS", "HOME_LIMIT_MB", "default_home"]
