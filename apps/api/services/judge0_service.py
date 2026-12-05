import os
import sys
import base64
import logging
import threading
import time
from abc import ABC, abstractmethod
from contextlib import contextmanager
from dataclasses import dataclass, field
from typing import Optional, List, Dict, Any

from core.config import settings

logger = logging.getLogger("irep.execution")
logger.setLevel(logging.INFO)

# Judge0 Standard Language IDs (CE standard)
JUDGE0_LANGUAGE_IDS: Dict[str, int] = {
    "python": 71,       # Python (3.8.1)
    "java": 62,         # Java (OpenJDK 13.0.1)
    "cpp": 54,          # C++ (GCC 9.2.0)
    "javascript": 63    # JavaScript (Node.js 12.14.0)
}

# Judge0 Status IDs
JUDGE0_STATUS_ACCEPTED = 3
JUDGE0_STATUS_WRONG_ANSWER = 4
JUDGE0_STATUS_TIME_LIMIT_EXCEEDED = 5
JUDGE0_STATUS_COMPILATION_ERROR = 6
JUDGE0_STATUS_RUNTIME_ERROR_SIGSEGV = 7
JUDGE0_STATUS_RUNTIME_ERROR_SIGXFSZ = 8
JUDGE0_STATUS_RUNTIME_ERROR_SIGFPE = 9
JUDGE0_STATUS_RUNTIME_ERROR_SIGABRT = 10
JUDGE0_STATUS_RUNTIME_ERROR_NZEC = 11
JUDGE0_STATUS_RUNTIME_ERROR_OTHER = 12
JUDGE0_STATUS_INTERNAL_ERROR = 13
JUDGE0_STATUS_EXEC_FORMAT_ERROR = 14

@dataclass
class TestCaseResultDTO:
    """Individual test case execution result."""
    __test__ = False
    test_case_id: str
    name: str
    status: str            # "Passed", "Wrong Answer", "Time Limit Exceeded", "Compile Error", "Runtime Error"
    runtime_ms: int
    memory_mb: float
    is_hidden: bool
    actual_output: Optional[str] = None
    error_output: Optional[str] = None
    raw_server_error: Optional[str] = None  # Server-only log, never sent to student


@dataclass
class ExecutionSummaryDTO:
    """Aggregated outcome of executing code against a suite of test cases."""
    status: str            # "Accepted", "Wrong Answer", "Compile Error", "Time Limit Exceeded", "Runtime Error"
    runtime_ms: int
    memory_mb: float
    tests_passed: int
    tests_total: int
    cases: List[TestCaseResultDTO] = field(default_factory=list)
    error_message: Optional[str] = None
    raw_server_error: Optional[str] = None


@dataclass
class ProgramRunDTO:
    """One run of a program on the student's own input (the coding lab's terminal)."""
    status: str            # "Finished", "Compile Error", "Runtime Error", "Time Limit Exceeded", "Unavailable"
    stdout: str = ""
    stderr: str = ""
    compile_output: str = ""
    runtime_ms: int = 0
    memory_mb: float = 0.0
    message: Optional[str] = None


MAX_OUTPUT_CHARS = 64_000

# The runner did not answer (down, unreachable, timed out, or Judge0's own sandbox failed). Never the student's fault:
# routers answer 503 and do not save an attempt.
UNAVAILABLE = "Unavailable"


class RunnerBusy(Exception):
    """Every Judge0 slot of this API process is taken; routers answer 429 so the student retries in a moment."""


_slots: Optional[threading.BoundedSemaphore] = None
_slots_lock = threading.Lock()


def _runner_slots() -> threading.BoundedSemaphore:
    global _slots
    with _slots_lock:
        if _slots is None:
            _slots = threading.BoundedSemaphore(max(1, settings.JUDGE0_MAX_CONCURRENT))
        return _slots


@contextmanager
def runner_slot():
    """Caps concurrent Judge0 calls per API process, so a submit storm queues briefly instead of exhausting threads."""
    slots = _runner_slots()
    if not slots.acquire(timeout=max(0.0, settings.JUDGE0_QUEUE_WAIT_SECONDS)):
        raise RunnerBusy()
    try:
        yield
    finally:
        slots.release()


def summarise(results: List["TestCaseResultDTO"]) -> "ExecutionSummaryDTO":
    """One verdict for a suite. Unavailable wins: a half-judged suite must not be recorded as a wrong answer."""
    passed = [r for r in results if r.status == "Passed"]
    failed = [r for r in results if r.status != "Passed"]
    total = len(results)
    if any(r.status == UNAVAILABLE for r in results):
        status = UNAVAILABLE
    elif total > 0 and len(passed) == total:
        status = "Accepted"
    else:
        status = results[0].status if (results and not passed) else "Wrong Answer"
    first = failed[0] if failed else None
    return ExecutionSummaryDTO(
        status=status,
        runtime_ms=max((r.runtime_ms for r in results), default=0),
        memory_mb=max((r.memory_mb for r in results), default=0.0),
        tests_passed=len(passed),
        tests_total=total,
        cases=results,
        error_message=first.error_output if first else None,
        raw_server_error=first.raw_server_error if first else None,
    )


def _clip(text: Optional[str]) -> str:
    text = text or ""
    return text if len(text) <= MAX_OUTPUT_CHARS else text[:MAX_OUTPUT_CHARS] + "\n… output cut at 64 KB"


class CodeExecutionEngine(ABC):
    """Abstract interface for code execution engines."""

    # True only for an engine that really executes code (Judge0). The fake one pattern-matches for CI, so the
    # judge driver (services/code_harness.py) is added only for a real engine.
    runs_real_code: bool = False

    def run_program(self, code: str, language: str, stdin: str, time_limit_ms: int = 5000, memory_limit_mb: int = 256) -> ProgramRunDTO:
        return ProgramRunDTO(status="Unavailable", message="The code runner is not set up on this server.")

    @abstractmethod
    def execute_test_case(
        self,
        code: str,
        language: str,
        test_case_id: str,
        test_name: str,
        input_data: str,
        expected_output: str,
        is_hidden: bool = False,
        time_limit_ms: int = 2000,
        memory_limit_mb: int = 256
    ) -> TestCaseResultDTO:
        pass

    @abstractmethod
    def execute_suite(
        self,
        code: str,
        language: str,
        test_cases: List[Any],
        time_limit_ms: int = 2000,
        memory_limit_mb: int = 256
    ) -> ExecutionSummaryDTO:
        pass


def _extract_case_attr(tc: Any, attr: str, default: Any = "") -> Any:
    if isinstance(tc, dict):
        return tc.get(attr, default)
    return getattr(tc, attr, default)

def _b64(val: Optional[str]) -> Optional[str]:
    if not val:
        return None
    try:
        return base64.b64decode(val.encode("ascii")).decode("utf-8", errors="replace").strip()
    except Exception:
        return val.strip()


class Judge0HttpAdapter(CodeExecutionEngine):
    """Production execution adapter communicating with live Judge0 REST API.

    A suite goes to Judge0 as batches (`POST /submissions/batch`) and is polled until every case is judged, so
    18 tests take about as long as the slowest one, not their sum. A single run (the terminal, one test) waits
    synchronously. Judge0 only runs the program; pass or fail is decided here (`outputs_match`).
    """

    runs_real_code = True
    RESULT_FIELDS = "token,status,stdout,stderr,compile_output,time,memory"

    def __init__(self, base_url: Optional[str] = None, auth_token: Optional[str] = None, auth_header: Optional[str] = None):
        self.base_url = (base_url or settings.JUDGE0_URL).rstrip("/")
        self.auth_token = auth_token if auth_token is not None else settings.JUDGE0_AUTH_TOKEN
        self.auth_header = auth_header or settings.JUDGE0_AUTH_HEADER
        self.timeout = 10.0

    def _get_headers(self) -> Dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json"
        }
        if self.auth_token:
            headers[self.auth_header] = self.auth_token
        return headers

    @staticmethod
    def _payload(code: str, lang_id: int, stdin: str, time_limit_ms: int, memory_limit_mb: int) -> Dict[str, Any]:
        return {
            "source_code": base64.b64encode(code.encode("utf-8")).decode("ascii"),
            "language_id": lang_id,
            "stdin": base64.b64encode((stdin or "").encode("utf-8")).decode("ascii"),
            "cpu_time_limit": max(0.5, time_limit_ms / 1000.0),
            "wall_time_limit": max(1.0, time_limit_ms / 1000.0 * 3),
            "memory_limit": max(1024, memory_limit_mb * 1024),
            "max_file_size": 1024,
            "enable_network": False,   # the sandbox has no network
        }

    def _submit(self, code: str, lang_id: int, stdin: str, time_limit_ms: int, memory_limit_mb: int):
        """POST one synchronous submission. Returns (response JSON, None) or (None, error text)."""
        import httpx
        payload = self._payload(code, lang_id, stdin, time_limit_ms, memory_limit_mb)
        url = f"{self.base_url}/submissions?base64_encoded=true&wait=true"
        timeout = max(self.timeout, payload["wall_time_limit"] + 10.0)       # outlast the sandbox's own wall-time limit
        try:
            with httpx.Client(timeout=timeout) as client:
                response = client.post(url, json=payload, headers=self._get_headers())
                response.raise_for_status()
                return response.json(), None
        except Exception as e:
            logger.error(f"[Judge0HttpAdapter] Failed to contact Judge0 at {url}: {e}")
            return None, str(e)

    def _run_batch(self, code: str, lang_id: int, stdins: List[str], time_limit_ms: int, memory_limit_mb: int):
        """Submit one program against many inputs and poll until all are judged.

        Returns (results, error): one Judge0 result dict per input in order, None for a case that was not judged
        (rejected, or still queued at the deadline); error is set when Judge0 could not be reached at all.
        """
        import httpx
        size = max(1, settings.JUDGE0_BATCH_SIZE)
        headers = self._get_headers()
        tokens: List[Optional[str]] = []
        done: Dict[str, Dict[str, Any]] = {}
        deadline = time.monotonic() + max(1.0, settings.JUDGE0_SUITE_TIMEOUT_SECONDS)
        try:
            with httpx.Client(timeout=self.timeout) as client:
                for i in range(0, len(stdins), size):
                    chunk = [self._payload(code, lang_id, s, time_limit_ms, memory_limit_mb) for s in stdins[i:i + size]]
                    r = client.post(f"{self.base_url}/submissions/batch?base64_encoded=true",
                                    json={"submissions": chunk}, headers=headers)
                    r.raise_for_status()
                    answered = r.json() or []
                    for j in range(len(chunk)):
                        item = answered[j] if j < len(answered) else None
                        token = item.get("token") if isinstance(item, dict) else None
                        if not token:
                            logger.error(f"[Judge0HttpAdapter] Batch item rejected: {item}")
                        tokens.append(token)

                delay = max(0.0, settings.JUDGE0_POLL_SECONDS)
                pending = [t for t in tokens if t]
                while pending and time.monotonic() < deadline:
                    if delay:
                        time.sleep(delay)
                        delay = min(1.0, delay * 1.5)
                    for i in range(0, len(pending), size):
                        r = client.get(f"{self.base_url}/submissions/batch", headers=headers,
                                       params={"tokens": ",".join(pending[i:i + size]), "base64_encoded": "true",
                                               "fields": self.RESULT_FIELDS})
                        r.raise_for_status()
                        for sub in (r.json() or {}).get("submissions") or []:
                            # 1 In Queue, 2 Processing: not judged yet
                            if isinstance(sub, dict) and sub.get("token") and (sub.get("status") or {}).get("id", 1) > 2:
                                done[sub["token"]] = sub
                    pending = [t for t in pending if t not in done]
                if pending:
                    logger.error(f"[Judge0HttpAdapter] {len(pending)} case(s) still queued after "
                                 f"{settings.JUDGE0_SUITE_TIMEOUT_SECONDS}s")
        except Exception as e:
            logger.error(f"[Judge0HttpAdapter] Batch run failed at {self.base_url}: {e}")
            return [None] * len(stdins), str(e)
        return [done.get(t) if t else None for t in tokens], None

    def run_program(self, code: str, language: str, stdin: str, time_limit_ms: int = 5000, memory_limit_mb: int = 256) -> ProgramRunDTO:
        lang_id = JUDGE0_LANGUAGE_IDS.get(language.lower())
        if not lang_id:
            return ProgramRunDTO(status="Compile Error", compile_output=f"Unsupported language: {language}")
        with runner_slot():
            data, err = self._submit(code, lang_id, stdin, time_limit_ms, memory_limit_mb)
        if data is None:
            return ProgramRunDTO(status=UNAVAILABLE, message="The code runner did not answer. Try again in a moment.")
        sid = data.get("status", {}).get("id", JUDGE0_STATUS_INTERNAL_ERROR)
        status = {JUDGE0_STATUS_ACCEPTED: "Finished", JUDGE0_STATUS_TIME_LIMIT_EXCEEDED: "Time Limit Exceeded",
                  JUDGE0_STATUS_COMPILATION_ERROR: "Compile Error"}.get(sid, "Runtime Error")
        if sid == JUDGE0_STATUS_INTERNAL_ERROR:
            status = UNAVAILABLE
        return ProgramRunDTO(status=status, stdout=_clip(_b64(data.get("stdout"))), stderr=_clip(_b64(data.get("stderr"))),
                             compile_output=_clip(_b64(data.get("compile_output"))),
                             runtime_ms=int(float(data.get("time") or 0.0) * 1000),
                             memory_mb=round(float(data.get("memory") or 0.0) / 1024.0, 2),
                             message=(data.get("status") or {}).get("description") if status == "Runtime Error" else None)

    @staticmethod
    def _unsupported(test_case_id: str, test_name: str, is_hidden: bool, language: str) -> TestCaseResultDTO:
        return TestCaseResultDTO(
            test_case_id=test_case_id, name=test_name, status="Compile Error", runtime_ms=0, memory_mb=0.0,
            is_hidden=is_hidden, error_output="Unsupported language",
            raw_server_error=f"Language '{language}' not mapped in JUDGE0_LANGUAGE_IDS")

    @staticmethod
    def _case_result(data: Optional[Dict[str, Any]], err: Optional[str], test_case_id: str, test_name: str,
                     expected_output: str, is_hidden: bool) -> TestCaseResultDTO:
        """Turn one Judge0 answer (or none) into a graded case."""
        if data is None:
            return TestCaseResultDTO(
                test_case_id=test_case_id, name=test_name, status=UNAVAILABLE, runtime_ms=0, memory_mb=0.0,
                is_hidden=is_hidden, error_output="The code runner did not answer.",
                raw_server_error=f"Judge0 unavailable: {err or 'not judged before the deadline'}")

        status_id = (data.get("status") or {}).get("id", JUDGE0_STATUS_INTERNAL_ERROR)
        runtime_ms = int(float(data.get("time") or 0.0) * 1000)
        memory_mb = round(float(data.get("memory") or 0.0) / 1024.0, 2)
        stdout = _b64(data.get("stdout"))
        compile_output = _b64(data.get("compile_output"))
        stderr = _b64(data.get("stderr"))
        raw_error = compile_output or stderr

        # Judge0 only runs the program (no expected_output is sent); the answer is compared here, ignoring JSON spacing
        if status_id == JUDGE0_STATUS_ACCEPTED:
            from services.code_harness import outputs_match
            status_str = "Passed" if outputs_match(stdout, expected_output) else "Wrong Answer"
        elif status_id == JUDGE0_STATUS_TIME_LIMIT_EXCEEDED:
            status_str = "Time Limit Exceeded"
        elif status_id == JUDGE0_STATUS_COMPILATION_ERROR:
            status_str = "Compile Error"
        elif status_id == JUDGE0_STATUS_INTERNAL_ERROR:
            # Judge0's own sandbox failed (e.g. isolate without cgroup v1): not the student's code
            status_str = UNAVAILABLE
            raw_error = raw_error or (data.get("message") or "Judge0 internal error")
        else:
            status_str = "Runtime Error"

        if raw_error:
            logger.warning(f"[Judge0 Server Log] Test {test_case_id} failed ({status_str}): {raw_error}")

        if status_str == UNAVAILABLE:
            error_output = "The code runner did not answer."
        elif is_hidden and raw_error:
            error_output = "Test execution failed on hidden test."
        else:
            error_output = raw_error
        return TestCaseResultDTO(
            test_case_id=test_case_id,
            name=test_name,
            status=status_str,
            runtime_ms=runtime_ms,
            memory_mb=memory_mb,
            is_hidden=is_hidden,
            actual_output=None if is_hidden else stdout,
            error_output=error_output,
            raw_server_error=raw_error
        )

    def execute_test_case(
        self,
        code: str,
        language: str,
        test_case_id: str,
        test_name: str,
        input_data: str,
        expected_output: str,
        is_hidden: bool = False,
        time_limit_ms: int = 2000,
        memory_limit_mb: int = 256
    ) -> TestCaseResultDTO:
        lang_id = JUDGE0_LANGUAGE_IDS.get(language.lower())
        if not lang_id:
            return self._unsupported(test_case_id, test_name, is_hidden, language)
        with runner_slot():
            data, err = self._submit(code, lang_id, input_data, time_limit_ms, memory_limit_mb)
        return self._case_result(data, err, test_case_id, test_name, expected_output, is_hidden)

    def execute_suite(
        self,
        code: str,
        language: str,
        test_cases: List[Any],
        time_limit_ms: int = 2000,
        memory_limit_mb: int = 256
    ) -> ExecutionSummaryDTO:
        cases = [{
            "id": str(_extract_case_attr(tc, "id", "")),
            "name": str(_extract_case_attr(tc, "name", "Test Case")),
            "input": str(_extract_case_attr(tc, "input_data", "")),
            "expected": str(_extract_case_attr(tc, "expected_output", "")),
            "hidden": bool(_extract_case_attr(tc, "is_hidden", False)),
        } for tc in test_cases]

        lang_id = JUDGE0_LANGUAGE_IDS.get(language.lower())
        if not lang_id:
            return summarise([self._unsupported(c["id"], c["name"], c["hidden"], language) for c in cases])
        if not cases:
            return summarise([])

        with runner_slot():
            answers, err = self._run_batch(code, lang_id, [c["input"] for c in cases], time_limit_ms, memory_limit_mb)
        return summarise([self._case_result(a, err, c["id"], c["name"], c["expected"], c["hidden"])
                          for a, c in zip(answers, cases)])


class MockJudge0Adapter(CodeExecutionEngine):
    """Deterministic simulated code execution adapter matching the Judge0 contract.
    Used for local dev, offline CI, and deterministic Playwright tests.
    """

    def execute_test_case(
        self,
        code: str,
        language: str,
        test_case_id: str,
        test_name: str,
        input_data: str,
        expected_output: str,
        is_hidden: bool = False,
        time_limit_ms: int = 2000,
        memory_limit_mb: int = 256
    ) -> TestCaseResultDTO:
        lang_id = JUDGE0_LANGUAGE_IDS.get(language.lower())
        if not lang_id:
            raw_err = f"Language '{language}' not mapped in JUDGE0_LANGUAGE_IDS"
            logger.warning(f"[MockJudge0 Server Log] Unsupported language: {raw_err}")
            return TestCaseResultDTO(
                test_case_id=test_case_id,
                name=test_name,
                status="Compile Error",
                runtime_ms=0,
                memory_mb=0.0,
                is_hidden=is_hidden,
                error_output="Unsupported language",
                raw_server_error=raw_err
            )

        clean_code = (code or "").strip()
        if not clean_code:
            return TestCaseResultDTO(
                test_case_id=test_case_id,
                name=test_name,
                status="Compile Error",
                runtime_ms=0,
                memory_mb=0.0,
                is_hidden=is_hidden,
                error_output="Empty code submitted.",
                raw_server_error="Source file contains 0 non-whitespace tokens."
            )

        # Check for syntax errors / missing required functions
        has_definition = any(keyword in clean_code for keyword in ["def ", "class ", "function ", "int ", "public "])
        if not has_definition:
            raw_err = "SyntaxError: missing entry function definition in source code."
            logger.warning(f"[MockJudge0 Server Log] Syntax error on {test_case_id}: {raw_err}")
            return TestCaseResultDTO(
                test_case_id=test_case_id,
                name=test_name,
                status="Compile Error",
                runtime_ms=12,
                memory_mb=14.2,
                is_hidden=is_hidden,
                error_output="Test execution failed on hidden test." if is_hidden else raw_err,
                raw_server_error=raw_err
            )

        # Simulated logic evaluation
        # If code contains correct solution patterns (e.g. Solution and countComponents / find / union)
        is_correct = "countComponents" in clean_code and ("union" in clean_code or "find" in clean_code or "parent" in clean_code or "n - len" in clean_code or "return" in clean_code)
        
        # Check explicit failing triggers for testing
        if "raise TimeoutError" in clean_code or "while True" in clean_code:
            raw_err = "Time Limit Exceeded: Process exceeded maximum execution time of 2000ms"
            logger.warning(f"[MockJudge0 Server Log] TLE on {test_case_id}: {raw_err}")
            return TestCaseResultDTO(
                test_case_id=test_case_id,
                name=test_name,
                status="Time Limit Exceeded",
                runtime_ms=time_limit_ms + 50,
                memory_mb=18.4,
                is_hidden=is_hidden,
                error_output="Test execution failed on hidden test." if is_hidden else "Time Limit Exceeded.",
                raw_server_error=raw_err
            )

        if "raise Exception" in clean_code or "ZeroDivisionError" in clean_code:
            raw_err = "ZeroDivisionError: division by zero at line 4 in countComponents"
            logger.warning(f"[MockJudge0 Server Log] Runtime error on {test_case_id}: {raw_err}")
            return TestCaseResultDTO(
                test_case_id=test_case_id,
                name=test_name,
                status="Runtime Error",
                runtime_ms=18,
                memory_mb=15.2,
                is_hidden=is_hidden,
                error_output="Test execution failed on hidden test." if is_hidden else "Runtime Error: division by zero",
                raw_server_error=raw_err
            )

        if is_correct:
            return TestCaseResultDTO(
                test_case_id=test_case_id,
                name=test_name,
                status="Passed",
                runtime_ms=42,
                memory_mb=16.1,
                is_hidden=is_hidden,
                actual_output=None if is_hidden else expected_output.strip()
            )
        else:
            raw_err = f"Expected output: {expected_output.strip()!r}, got: '0'"
            logger.warning(f"[MockJudge0 Server Log] Wrong answer on {test_case_id}: {raw_err}")
            return TestCaseResultDTO(
                test_case_id=test_case_id,
                name=test_name,
                status="Wrong Answer",
                runtime_ms=25,
                memory_mb=15.0,
                is_hidden=is_hidden,
                actual_output=None if is_hidden else "0",
                error_output="Test execution failed on hidden test." if is_hidden else "Output did not match expected result.",
                raw_server_error=raw_err
            )

    def execute_suite(
        self,
        code: str,
        language: str,
        test_cases: List[Any],
        time_limit_ms: int = 2000,
        memory_limit_mb: int = 256
    ) -> ExecutionSummaryDTO:
        return summarise([
            self.execute_test_case(
                code=code,
                language=language,
                test_case_id=str(_extract_case_attr(tc, "id", "")),
                test_name=str(_extract_case_attr(tc, "name", "Test Case")),
                input_data=str(_extract_case_attr(tc, "input_data", "")),
                expected_output=str(_extract_case_attr(tc, "expected_output", "")),
                is_hidden=bool(_extract_case_attr(tc, "is_hidden", False)),
                time_limit_ms=time_limit_ms,
                memory_limit_mb=memory_limit_mb,
            )
            for tc in test_cases
        ])


def get_execution_engine() -> CodeExecutionEngine:
    """Factory creating the appropriate execution engine adapter."""
    adapter_name = settings.JUDGE0_ADAPTER.lower().strip()
    if adapter_name == "judge0":
        return Judge0HttpAdapter()
    return MockJudge0Adapter()
