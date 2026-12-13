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
    def start(self, session_id: str, kind: str, home_key: str, setup_script: Optional[str] = None) -> None:
        """Create the machine. `home_key` names the persistent home (practice) or None-like fresh home (assessment)."""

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
        """Run each task's check against the machine. Returns [{task_id, status, message}]."""

    def home_used_mb(self, home_key: str) -> float:
        """Size of a saved practice home in MB (0 when the agent does not know it yet)."""
        return 0.0


class AgentClient(LabAgent):
    """The real lab-agent (§11.1). Deliberately not implemented in this phase."""

    name = "agent"

    def _todo(self, *_a, **_k):
        raise LabsUnavailable("The lab-agent is not deployed yet.")   # TODO(plan): §11, needs review

    start = stop = reset = tree = read_file = write_file = run_checks = _todo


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
