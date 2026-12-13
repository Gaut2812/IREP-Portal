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

HOME_LIMIT_MB = {"linux": 2048, "docker_k8s": 2048}


def _now() -> str:
    return datetime.datetime.utcnow().replace(microsecond=0).isoformat() + "Z"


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

    def __init__(self, kind: str, home: Dict[str, str]):
        self.kind = kind
        self.home = home                        # shared with the practice home store, so files persist
        self.mtimes: Dict[str, str] = {p: _now() for p in home}
        self.system: Dict = {"users": {}, "groups": {}, "services": {}}
        self.cluster: Dict = {"deployments": {}, "services": {}, "pods": {}, "images": []}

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
                seen[head] = {"name": head, "type": "file", "size_bytes": len(content.encode()), "mtime": self.mtimes.get(p)}
        return sorted(seen.values(), key=lambda e: (e["type"] != "dir", e["name"]))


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
        self.presets = PresetStore()

    # -- lifecycle --------------------------------------------------------------------------
    def start(self, session_id: str, kind: str, home_key: str, setup_script: Optional[str] = None) -> None:
        with self._lock:
            if session_id in self.machines:
                return                                   # idempotent
            if home_key.startswith("fresh:"):
                home = default_home(kind)                # assessments start clean (§6.1a)
            else:
                home = self.homes.setdefault(home_key, default_home(kind))
            self.machines[session_id] = MockMachine(kind, home)
            # TODO(plan): M6 applies setup_script through the mock shell

    def stop(self, session_id: str) -> None:
        with self._lock:
            self.machines.pop(session_id, None)

    def reset(self, session_id: str) -> None:
        with self._lock:
            m = self.machines.get(session_id)
            if m:
                self.machines[session_id] = MockMachine(m.kind, m.home)

    def home_used_mb(self, home_key: str) -> float:
        files = self.homes.get(home_key) or {}
        return round(sum(len(c.encode()) for c in files.values()) / (1024 * 1024), 1)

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

    def home_used_mb(self, home_key: str) -> float:
        files = self.homes.get(home_key) or {}
        return round(sum(len(c.encode()) for c in files.values()) / (1024 * 1024), 2)

    # -- checks -----------------------------------------------------------------------------
    def run_checks(self, session_id: str, tasks: List[Dict]) -> List[Dict]:
        # TODO(plan): M6 evaluates every CHECK_TYPE against the mock state (services/lab_agent_fake/checks.py)
        self.machine(session_id)
        return [{"task_id": t["id"], "status": "not_checked", "message": None} for t in tasks]


__all__ = ["FakeLabAgent", "MockMachine", "PRESETS", "HOME_LIMIT_MB", "default_home"]
