"""The lab server, reached through its manager. The API process has no Docker privileges."""
import contextlib
import ipaddress
import logging
import re
from collections.abc import Iterator
from typing import Protocol
from urllib.parse import urlsplit

import httpx
from fastapi import HTTPException

from core.config import settings
from core.security import DEMO_AUTH_ENVIRONMENTS

MANAGER = settings.WORKSPACE_MANAGER_URL.rstrip("/") + "/"


def enabled():
    """Development has the labs by itself. Any other installation names them on purpose."""
    return settings.WORKSPACES_ENABLED or (settings.ENVIRONMENT or "").strip().lower() in DEMO_AUTH_ENVIRONMENTS


def is_lab_address(url: str):
    """Is this a page below the lab domain, such as an editor or a preview of a student's program?"""
    host, labs = urlsplit(url).hostname or "", urlsplit(settings.WORKSPACE_PUBLIC_ORIGIN).hostname or ""
    return bool(labs) and host.endswith("." + labs) and re.fullmatch(r"[abp][a-f0-9]{32}", host.split(".")[0]) is not None


def problems():
    """Start-up checks for production. Student programs run behind these addresses, so they are strict."""
    out = []
    if not settings.WORKSPACES_ENABLED:
        return out
    key = settings.IREP_WORKSPACE_KEY.get_secret_value()
    if len(key) < 32 or not key.isascii():
        out.append("WORKSPACES_ENABLED needs IREP_WORKSPACE_KEY, the same random value of 32 or more characters as on the lab server (openssl rand -hex 32).")
    labs, portal = urlsplit(settings.WORKSPACE_PUBLIC_ORIGIN), urlsplit(settings.PUBLIC_BASE_URL)
    if labs.scheme != "https" or not labs.hostname or "." not in labs.hostname or labs.path not in ("", "/"):
        out.append("WORKSPACE_PUBLIC_ORIGIN must be the https address of the lab domain, for example https://irep-labs.in (its subdomains lead to the lab server).")
    elif portal.hostname and (labs.hostname == portal.hostname or labs.hostname.endswith("." + portal.hostname) or portal.hostname.endswith("." + labs.hostname)):
        out.append("WORKSPACE_PUBLIC_ORIGIN must not be the portal's own domain or a part of it: programs of students answer there.")
    manager = urlsplit(settings.WORKSPACE_MANAGER_URL)
    try:
        private = ipaddress.ip_address(manager.hostname or "").is_private
    except ValueError:
        private = "." not in (manager.hostname or ".")  # A name inside the Docker network.
    if manager.scheme != "https" and not private:
        out.append("WORKSPACE_MANAGER_URL must use https, or a private address such as the one of a WireGuard tunnel.")
    return out


def unavailable(code: str, message: str):
    logging.getLogger(__name__).warning("Workspace provider failure: %s", code)
    return HTTPException(503, {"code": code, "message": message})


class WorkspaceProvider(Protocol):
    def request(self, action: str, **data) -> dict: ...

    def stream(self, action: str, **data) -> Iterator[bytes]: ...


def manager_key():
    key = settings.IREP_WORKSPACE_KEY.get_secret_value()
    if len(key) < 32 or not key.isascii() or not key.isprintable():
        raise unavailable("manager_key", "Workspace key missing or invalid in the API. Run start-irep.ps1.")
    return key


class LocalDockerProvider:
    def stream(self, action: str, **data):
        """Open the manager response now, so that errors become an HTTP status, and hand back its body."""
        client = httpx.Client(timeout=httpx.Timeout(120, connect=3), trust_env=False)
        try:
            result = client.send(client.build_request("POST", MANAGER, json=dict(action=action, **data),
                                                      headers={"Authorization": "Bearer " + manager_key()}), stream=True)
            if result.status_code != 200:
                result.read()
                if result.status_code == 409:
                    raise HTTPException(409, result.json()["detail"])
                raise unavailable("manager_response", "The project could not be exported.")
        except httpx.HTTPError:
            client.close()
            raise unavailable("manager_unreachable", "Manager unreachable. Check Docker Desktop and the lab services.") from None
        except HTTPException:
            client.close()
            raise

        def body():
            with contextlib.closing(client), contextlib.closing(result):
                yield from result.iter_raw()
        return body()

    def request(self, action: str, **data):
        key = manager_key()
        try:
            # A virtual machine boots in about 10 seconds, and in up to 90 when many start together.
            seconds = 10 if action in ("overview", "admin", "projects") else 110 if action in ("start", "restart", "verify", "judge") else 55
            timeout = httpx.Timeout(seconds, connect=3)
            with httpx.Client(timeout=timeout, trust_env=False) as client:
                result = client.post(MANAGER, json=dict(action=action, **data),
                                     headers={"Authorization": "Bearer " + key})
            if result.status_code in (401, 403):
                raise unavailable("manager_auth", "Manager authentication failed. Check the API and manager keys.")
            if result.status_code == 503:
                raise unavailable("docker_error", "Manager reachable. Docker is unavailable or its operation failed.")
            if result.status_code == 200:
                payload = result.json()
                if isinstance(payload, dict):
                    return payload
            if result.status_code in (409, 413):
                raise HTTPException(result.status_code, result.json()["detail"])
        except httpx.TimeoutException:
            raise unavailable("manager_timeout", "Workspace manager timed out. Retry connection.") from None
        except httpx.NetworkError:
            raise unavailable("manager_unreachable", "Manager unreachable. Check Docker Desktop and the lab services.") from None
        except (httpx.HTTPError, ValueError, KeyError, TypeError):
            pass
        raise unavailable("manager_response", "Unexpected workspace manager response. Check the local services.")


class CloudRuntimeProvider:
    def request(self, action: str, **data):
        raise HTTPException(503, "Cloud runtime infrastructure is not configured")


class MockRuntimeProvider:
    def request(self, action: str, **data):
        if action == "overview":
            return {"simulation": True, "gpu": False, "profiles": [], "machines": {}}
        raise HTTPException(409, "Simulation cannot issue workspace access")


def provider() -> WorkspaceProvider:
    return LocalDockerProvider()
