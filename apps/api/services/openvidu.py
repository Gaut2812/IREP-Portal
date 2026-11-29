
"""OpenVidu Meet 3.10 integration for IREP Portal."""

from urllib.parse import quote

import httpx
from core.config import settings


def request(method: str, path: str, payload=None):
    """Send an authenticated request to OpenVidu Meet."""

    if not settings.OPENVIDU_MEET_API_KEY:
        raise RuntimeError("OpenVidu API key is missing")

    url = (
        settings.OPENVIDU_MEET_API_URL.rstrip("/")
        + "/"
        + path.lstrip("/")
    )

    headers = {
        "X-API-KEY": settings.OPENVIDU_MEET_API_KEY,
        "Content-Type": "application/json",
    }

    with httpx.Client(timeout=20.0) as client:
        response = client.request(
            method,
            url,
            headers=headers,
            json=payload,
        )

        response.raise_for_status()

        if response.status_code == 204 or not response.content:
            return None

        return response.json()


def list_rooms():
    """Retrieve existing OpenVidu rooms."""
    return request("GET", "/rooms")


def create_room(name: str):
    """Create an OpenVidu classroom."""

    return request(
        "POST",
        "/rooms",
        {
            "roomName": name
        },
    )


def get_room(room_id: str):
    """Retrieve an existing classroom."""

    return request(
        "GET",
        f"/rooms/{quote(room_id, safe='')}",
    )


def get_join_url(room_id: str, role: str):
    """Return a role-specific link for local testing."""

    room = get_room(room_id)

    if role not in ("trainer", "student"):
        raise ValueError("Unsupported classroom role")

    access_role = (
        "moderator" if role == "trainer" else "speaker"
    )

    return room["access"]["anonymous"][access_role]["url"]

def end_meeting(room_id: str):
    """End the active OpenVidu meeting."""

    return request(
        "DELETE",
        f"/meetings/{quote(room_id, safe='')}",
    )
