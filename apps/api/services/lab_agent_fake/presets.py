"""Development presets for the fake lab-agent (labs plan v1.6 §5.4).

A preset changes how the fake behaves for one student (the next launch or the current
session), so every unhappy path can be shown and tested. Set through `POST /dev/labs/preset`,
which exists only in development and test environments.
"""
import threading
from typing import Dict, Optional, Tuple

PRESETS = (
    "happy", "queue", "queue-timeout", "spawn-fail", "quota-exhausted", "not-entitled", "labs-unavailable",
    "slow-network", "terminal-drop", "expiring", "idle-warning", "host-lost", "trainer-message", "trainer-stop",
    "assessment-not-open", "assessment-late-start", "assessment-5-min-left", "assessment-time-up",
    "self-checks-exhausted", "already-submitted", "practice-already-running", "practice-outside-lab-hours",
    "practice-while-assessment-open", "upload-too-large", "home-quota-full", "upload-name-clash",
    "transfer-off-in-assessment", "host-lost-in-assessment", "outage-short-in-assessment",
    "trainer-extend-assessment", "trainer-viewing", "trainer-view-request",
)


class PresetStore:
    """Preset per (college_id, student_id). `happy` clears it."""

    def __init__(self):
        self._lock = threading.Lock()
        self._by_student: Dict[Tuple[str, str], str] = {}

    def set(self, college_id: str, student_id: str, preset: str) -> None:
        if preset not in PRESETS:
            raise ValueError(preset)
        with self._lock:
            if preset == "happy":
                self._by_student.pop((college_id, student_id), None)
            else:
                self._by_student[(college_id, student_id)] = preset

    def get(self, college_id: str, student_id: str) -> Optional[str]:
        return self._by_student.get((college_id, student_id))

    def clear(self) -> None:
        with self._lock:
            self._by_student.clear()
