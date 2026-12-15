"""Git forge adapter for project tracks (docs/labs/REAL_WORLD_LABS_SPEC.md D1, section 0.1 R3 and R9).

No other module calls a forge directly. Calls happen only in outbox handlers (never inside a request), and
every method is idempotent: calling it again with the same arguments returns the same result.

FORGE_ADAPTER=fake (default; dev, tests, demo) or forgejo (real labs; production refuses fake unless
`labs` is in ALLOW_DEMO_ADAPTERS, core/production.py). The Forgejo client is not written yet (phase P2).
"""
from typing import Protocol

from core.config import settings


class GitForge(Protocol):
    def ensure_user(self, username: str, full_name: str) -> None: ...
    def ensure_org(self, org: str) -> None: ...
    def fork_template(self, template: str, owner: str, repo: str) -> str:
        """Create `owner/repo` from the template repo if it is missing; return its clone URL."""
        ...


class FakeForge:
    """Remembers what it created, in memory. Clone URLs use the forge's DNS name so screens look real."""

    BASE = "http://git.lab.irep"

    def __init__(self) -> None:
        self.users: set = set()
        self.orgs: set = set()
        self.repos: dict = {}

    def ensure_user(self, username: str, full_name: str) -> None:
        self.users.add(username)

    def ensure_org(self, org: str) -> None:
        self.orgs.add(org)

    def fork_template(self, template: str, owner: str, repo: str) -> str:
        url = f"{self.BASE}/{owner}/{repo}.git"
        self.repos.setdefault(f"{owner}/{repo}", {"template": template, "url": url})
        return url


_fake = FakeForge()


def get_forge() -> GitForge:
    name = (settings.FORGE_ADAPTER or "fake").lower()
    if name == "fake":
        return _fake
    if name == "forgejo":
        raise NotImplementedError("FORGE_ADAPTER=forgejo is planned for phase P2 (REAL_WORLD_LABS_SPEC.md 0.3)")
    raise ValueError(f"unknown FORGE_ADAPTER {name!r}")
