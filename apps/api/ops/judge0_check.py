"""Check that the API's Judge0 really runs student code safely (docs/deploy/JUDGE0.md).

    venv/Scripts/python ops/judge0_check.py                 # uses JUDGE0_URL and JUDGE0_AUTH_TOKEN
    venv/Scripts/python ops/judge0_check.py --url http://localhost:12358 --token <AUTHN_TOKEN>
    docker compose run --rm api python ops/judge0_check.py  # production

Each line proves one thing:
  reach      Judge0 answers at the URL with this token
  auth       Judge0 refuses a request without the token
  languages  Python 3, Java, C++ and Node.js are installed under the ids the API uses
  sandbox    a program runs and prints (fails as Internal Error without cgroup v1)
  java/cpp/javascript   each language compiles and runs
  batch      a suite runs through the batch API, the way Run and Submit send it
  network    the sandbox cannot open a network connection
  time       an endless loop is stopped as Time Limit Exceeded
Nothing is stored; the programs are tiny.
"""
import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core.config import settings
from services.judge0_service import JUDGE0_LANGUAGE_IDS, Judge0HttpAdapter

HINTS = {
    "reach": "is Judge0 up (docker compose ps), is the URL right, is the SSH tunnel open, does the firewall admit this host?",
    "auth": "set AUTHN_TOKEN in judge0.conf and restart Judge0: without it anyone who reaches the port can run code",
    "languages": "the Judge0 image is not judge0/judge0:1.13.1, or JUDGE0_LANGUAGE_IDS no longer matches GET /languages",
    "sandbox": "isolate needs cgroup v1: on the Judge0 VM `stat -fc %T /sys/fs/cgroup` must print tmpfs (setup-ubuntu.sh, then reboot)",
    "java": "Java did not compile or run: docker compose logs worker",
    "cpp": "C++ did not compile or run: docker compose logs worker",
    "javascript": "Node.js did not run: docker compose logs worker",
    "batch": "set ENABLE_BATCHED_SUBMISSIONS=true in judge0.conf; Run and Submit use the batch API",
    "network": "set ENABLE_NETWORK=false and ALLOW_ENABLE_NETWORK=false in judge0.conf and restart Judge0",
    "time": "CPU_TIME_LIMIT / MAX_CPU_TIME_LIMIT in judge0.conf are missing or too high",
}

HELLO = {
    "java": "public class Main { public static void main(String[] a) { System.out.println(6 * 7); } }",
    "cpp": "#include <iostream>\nint main() { std::cout << 6 * 7 << std::endl; }\n",
    "javascript": "console.log(6 * 7)\n",
}
NETWORK_PROBE = (
    "import socket\n"
    "try:\n"
    "    socket.create_connection(('1.1.1.1', 53), timeout=3)\n"
    "    print('open')\n"
    "except Exception:\n"
    "    print('blocked')\n"
)


class CheckFailed(Exception):
    pass


def _expect(cond: bool, detail: str) -> None:
    if not cond:
        raise CheckFailed(detail)


def run(url: str, token: str) -> int:
    import httpx
    http = httpx.Client(timeout=15.0)
    adapter = Judge0HttpAdapter(base_url=url, auth_token=token)
    headers = adapter._get_headers()
    base = adapter.base_url

    def reach():
        r = http.get(f"{base}/about", headers=headers)
        _expect(r.status_code == 200, f"GET /about answered {r.status_code}")
        version = (r.json() or {}).get("version", "?")
        _expect(str(version).startswith("1.13"), f"Judge0 {version}, expected 1.13.x")
        return f"Judge0 {version}"

    def auth():
        _expect(bool(token), "no token configured (JUDGE0_AUTH_TOKEN)")
        r = http.get(f"{base}/about", headers={"Accept": "application/json"})
        _expect(r.status_code in (401, 403), f"a request without the token got {r.status_code}, not 401")

    def languages():
        r = http.get(f"{base}/languages", headers=headers)
        _expect(r.status_code == 200, f"GET /languages answered {r.status_code}")
        names = {lang["id"]: lang["name"] for lang in r.json()}
        missing = [f"{k} ({v})" for k, v in JUDGE0_LANGUAGE_IDS.items() if v not in names]
        _expect(not missing, "missing: " + ", ".join(missing))
        return ", ".join(names[v] for v in JUDGE0_LANGUAGE_IDS.values())

    def program(language, code, stdin=""):
        return adapter.run_program(code, language, stdin, time_limit_ms=5000, memory_limit_mb=256)

    def sandbox():
        out = program("python", "print(sum(map(int, input().split())))", "40 2")
        _expect(out.status == "Finished" and out.stdout.strip() == "42",
                f"status {out.status}, stdout {out.stdout.strip()!r} {out.message or out.stderr or ''}".strip())

    def language_check(lang):
        def check():
            out = program(lang, HELLO[lang])
            _expect(out.status == "Finished" and out.stdout.strip() == "42",
                    f"status {out.status}: {(out.compile_output or out.stderr or out.message or '').strip()[:200]}")
        return check

    def batch():
        cases = [{"id": f"c{i}", "name": f"c{i}", "input_data": f"{i} {i}", "expected_output": str(2 * i),
                  "is_hidden": False} for i in range(3)]
        s = adapter.execute_suite("print(sum(map(int, input().split())))", "python", cases, time_limit_ms=5000)
        _expect(s.tests_passed == 3, f"{s.tests_passed}/3 passed, status {s.status}: {s.raw_server_error or ''}")

    def network():
        out = program("python", NETWORK_PROBE)
        _expect(out.stdout.strip() == "blocked", f"the sandbox reached the internet (status {out.status}, {out.stdout.strip()!r})")

    def time_limit():
        out = adapter.run_program("while True:\n    pass\n", "python", "", time_limit_ms=1000, memory_limit_mb=128)
        _expect(out.status == "Time Limit Exceeded", f"status {out.status}")

    checks = [("reach", reach), ("auth", auth), ("languages", languages), ("sandbox", sandbox),
              ("java", language_check("java")), ("cpp", language_check("cpp")),
              ("javascript", language_check("javascript")), ("batch", batch), ("network", network),
              ("time", time_limit)]
    failed = 0
    for name, check in checks:
        try:
            note = check()
            print(f"ok    {name}" + (f"  ({note})" if note else ""))
        except Exception as e:                       # one bad check must not hide the others
            failed += 1
            print(f"FAIL  {name}: {e}\n      -> {HINTS[name]}")
            if name in ("reach", "sandbox"):         # nothing after them can pass either
                break
    print("all checks passed: Judge0 is ready for the coding lab" if not failed else f"{failed} check(s) failed")
    return 1 if failed else 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--url", default=settings.JUDGE0_URL)
    ap.add_argument("--token", default=settings.JUDGE0_AUTH_TOKEN)
    args = ap.parse_args()
    return run(args.url, args.token)


if __name__ == "__main__":
    sys.exit(main())
