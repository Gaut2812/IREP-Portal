"""Lab-agent for the Linux and Docker & Kubernetes labs (labs plan v1.6, docs/labs/LABS_FRONTEND_PLAN.md).

The agent owns the lab machine: spawn and stop, terminals (§4.6 protocol), the home folder,
the cluster view and assessment checks. The portal API owns sessions, quotas, assessments
and events, and talks to the agent only through this interface.

- `FakeLabAgent` (LAB_ADAPTER=fake, the default): an in-memory mock machine inside the API
  process (services/lab_agent_fake). Development and tests only.
- `AgentClient` (LAB_ADAPTER=agent): the real agent on a lab host. Not built yet (§11; needs a
  person's review before it is).

Production never gets the fake: `get_lab_agent()` refuses it when ENVIRONMENT=production.
"""
from abc import ABC, abstractmethod
from typing import Dict, List, Optional

from core.config import settings

LAB_KINDS = ("linux", "docker_k8s")
PROFILE_TO_KIND = {"linux": "linux", "docker-k8s": "docker_k8s"}   # VirtualLabItem.profile -> kind

CHECK_TYPES = (
    "script", "user_exists", "user_in_group", "file_exists", "file_contains", "file_permissions",
    "service_running", "service_enabled", "port_listening", "http_ok",
    "docker_image_exists", "docker_container_running",
    "k8s_deployment_replicas", "k8s_deployment_image", "k8s_service_port", "k8s_probe_present",
)


class LabsUnavailable(Exception):
    """No lab-agent is available for this environment (shown as `labs_unavailable`)."""


class LabAgent(ABC):
    """What the portal needs from a lab host. Every call is scoped to one session id."""

    name: str = "agent"

    @abstractmethod
    def start(self, session_id: str, kind: str, home_key: str, setup_script: Optional[str] = None,
              user: str = "student", nodes: int = 1) -> None:
        """Create the machine. `home_key` names the persistent home (practice) or a `fresh:` home (assessment), which
        then runs `setup_script` as `user`. `nodes` > 1 (Docker & K8s, trainer-approved) adds worker nodes."""

    @abstractmethod
    def stop(self, session_id: str) -> None:
        """Stop the machine. Idempotent."""

    @abstractmethod
    def reset(self, session_id: str) -> None:
        """Wipe everything except the home folder (practice only)."""

    @abstractmethod
    def tree(self, session_id: str, path: str) -> List[Dict]:
        """Entries of one home-folder directory: [{name, type, size_bytes, mtime}]."""

    @abstractmethod
    def read_file(self, session_id: str, path: str) -> str: ...

    @abstractmethod
    def write_file(self, session_id: str, path: str, content: str) -> None: ...

    @abstractmethod
    def run_checks(self, session_id: str, tasks: List[Dict]) -> List[Dict]:
        """Run each task's check ({id, check_type, check_params, check_script}) against the machine.
        Returns [{task_id, status: pass|fail|error, message}]; KeyError when the machine is gone."""

    @abstractmethod
    def open_terminal(self, session_id: str, name: str, user: str) -> str:
        """Open a terminal (its shell lives on the machine). Returns the terminal id."""

    @abstractmethod
    def terminals(self, session_id: str) -> List[Dict]:
        """[{terminalId, name}] for a running machine, in the order they were opened."""

    @abstractmethod
    def close_terminal(self, session_id: str, terminal_id: str) -> None:
        """Close one terminal. Idempotent."""

    # -- files (M4). Paths are relative to the home folder; leaving it raises ValueError. ------
    @abstractmethod
    def is_dir(self, session_id: str, path: str) -> bool: ...

    @abstractmethod
    def read_bytes(self, session_id: str, path: str) -> bytes:
        """A file's bytes. FileNotFoundError when it is missing or is a folder."""

    @abstractmethod
    def write_bytes(self, session_id: str, path: str, data: bytes) -> None:
        """Create or replace a file, making its parent folders. NotADirectoryError when a parent is a file."""

    @abstractmethod
    def exists(self, session_id: str, path: str) -> bool: ...

    @abstractmethod
    def home_bytes(self, session_id: str) -> int:
        """Bytes used by the machine's home folder (for the 2 GB quota)."""

    @abstractmethod
    def files(self, session_id: str, path: str = "") -> List[Dict]:
        """Every file under a folder: [{path (home-relative), data, mtime}]; empty folders end in "/"."""

    @abstractmethod
    def saved_home_files(self, home_key: str, kind: str) -> List[Dict]:
        """`files()` of a saved practice home, without a running machine."""

    # -- Docker & K8s tabs (M5) ------------------------------------------------------------------
    @abstractmethod
    def cluster(self, session_id: str, namespace: Optional[str] = None) -> Optional[Dict]:
        """The contract's Cluster shape; None when the lab has no cluster (Linux)."""

    @abstractmethod
    def validate_yaml(self, session_id: str, text: str) -> Dict:
        """{ok, errors: [{line, message}]}. Never applies anything."""

    @abstractmethod
    def pod_logs(self, session_id: str, pod: str, tail: int = 200) -> Optional[List[str]]:
        """The last `tail` lines of a pod's log; None when there is no such pod."""

    def home_used_mb(self, home_key: str) -> float:
        """Size of a saved practice home in MB (0 when the agent does not know it yet)."""
        return 0.0

    def resources(self, session_id: str) -> Optional[Dict]:
        """{cpuPct, memMb, diskMb} for the status bar; None when the agent cannot tell."""
        return None

    def supports_read_only(self) -> bool:
        """True only when the agent can serve a terminal view that cannot type (labs.ws.md §4, risk 3). The portal
        refuses a live view (503 SPECTATE_READONLY_UNAVAILABLE) otherwise; it never falls back to a normal one."""
        return False


class AgentClient(LabAgent):
    """The real lab-agent (§11.1). Deliberately not implemented in this phase."""

    name = "agent"

    def _todo(self, *_a, **_k):
        raise LabsUnavailable("The lab-agent is not deployed yet.")   # TODO(plan): §11, needs review

    start = stop = reset = tree = read_file = write_file = run_checks = _todo
    open_terminal = terminals = close_terminal = _todo
    is_dir = read_bytes = write_bytes = exists = home_bytes = files = saved_home_files = _todo
    cluster = validate_yaml = pod_logs = _todo


_fake = None


def get_lab_agent() -> LabAgent:
    """The agent for Linux and Docker & K8s labs. The fake is never used in production."""
    global _fake
    adapter = (settings.LAB_ADAPTER or "fake").lower()
    if adapter == "agent":
        return AgentClient()
    if (settings.ENVIRONMENT or "").lower() == "production":
        raise LabsUnavailable("Production needs the lab-agent for Linux and Docker & Kubernetes labs.")
    if _fake is None:
        from services.lab_agent_fake import FakeLabAgent
        _fake = FakeLabAgent()
    return _fake
