"""Assessment checks for the fake lab-agent (labs plan M6): every CHECK_TYPE evaluated against the mock
machine's state. Development and tests only. The real agent (§11) runs the same check types inside the
lab container.

The fake models the home folder (files, modes), and keeps empty tables for users, groups, services and the
cluster that later shell commands fill (M5). A check on state the fake does not hold yet simply fails, as it
would on a machine where the student has not done the task. A broken check (a missing parameter, a script
line this fake cannot interpret) is "error": the student is not blamed for it.

`script` checks never run a shell: a small allow-listed interpreter reads the mock state.
"""
import posixpath
import re
import shlex
from typing import Dict, Optional, Tuple

from services.lab_agent_fake import cluster as k8s
from services.lab_agent_fake.shell import Shell
from services.lab_agent_fake.system import mode_string, service_ports

Outcome = Tuple[str, Optional[str]]          # (pass | fail | error, detail for the trainer)

REQUIRED = {
    "user_exists": ["user"], "user_in_group": ["user", "group"], "file_exists": ["path"], "file_contains": ["path", "text"],
    "file_permissions": ["path", "mode"], "service_running": ["service"], "service_enabled": ["service"],
    "port_listening": ["port"], "http_ok": ["url"], "docker_image_exists": ["image"], "docker_container_running": ["name"],
    "k8s_deployment_replicas": ["name", "replicas"], "k8s_deployment_image": ["name", "image"],
    "k8s_service_port": ["name"], "k8s_probe_present": ["name"],
}
# the seeded tasks name the object after its kind ("deployment", "service"); the mock uses "name"
ALIASES = {"name": ("deployment", "service", "container")}


def _ok() -> Outcome:
    return "pass", None


def _fail(detail: str) -> Outcome:
    return "fail", detail


def _broken(detail: str) -> Outcome:
    return "error", detail


def _home_rel(m, path: str, user: str) -> Optional[str]:
    """'~/a', 'a' or '/home/<user>/a' -> 'a'; any other absolute path -> None (not modelled by the fake)."""
    p = path.strip()
    home = f"/home/{user}"
    if p.startswith(home + "/") or p == home:
        p = "~" + p[len(home):]
    if p.startswith("/"):
        return None
    if p.startswith("~"):
        p = p[1:]
    parts = []
    for seg in p.split("/"):
        if seg in ("", "."):
            continue
        if seg == "..":
            if not parts:
                return None
            parts.pop()
        else:
            parts.append(seg)
    return "/".join(parts)


def _is_dir(m, rel: str) -> bool:
    return rel == "" or any(k.startswith(rel + "/") for k in m.home)


def _mode(m, rel: str) -> int:
    return m.modes.get(rel, 0o644 if rel in m.home else 0o755)


def _param(p: Dict, name: str) -> Optional[str]:
    if p.get(name) not in (None, ""):
        return str(p[name])
    for alt in ALIASES.get(name, ()):
        if p.get(alt) not in (None, ""):
            return str(p[alt])
    return None


def _image_key(image: str) -> str:
    return image if ":" in image.rsplit("/", 1)[-1] else image + ":latest"


def run_check(m, user: str, check_type: str, params: Optional[Dict], script: Optional[str]) -> Outcome:
    p = dict(params or {})
    if check_type == "script":
        return _script(m, user, script or "")
    if check_type not in REQUIRED:
        return _broken(f"unknown check type {check_type}")
    missing = [n for n in REQUIRED[check_type] if _param(p, n) is None]
    if missing:
        return _broken(f'check parameter "{missing[0]}" is missing')
    get = lambda n: _param(p, n)                 # noqa: E731
    users, groups, services = m.system["users"], m.system["groups"], m.system["services"]
    cluster = m.cluster

    if check_type in ("file_exists", "file_contains", "file_permissions") and _home_rel(m, get("path"), user) is None:
        e = m.system["root"].get(posixpath.normpath(get("path")))      # outside the home folder: /srv, /opt, ...
        if e is None:
            return _fail(f"{get('path')} not found")
        if check_type == "file_exists":
            want = p.get("type")
            return _fail(f"{get('path')} is a {'file' if e['type'] == 'file' else 'folder'}") if want and want != e["type"] else _ok()
        if check_type == "file_contains":
            return _ok() if e["type"] == "file" and get("text") in e["content"] else _fail(f"{get('path')} does not contain the text")
        spec = get("mode")
        if not re.fullmatch(r"[0-7]{3,4}", spec):
            return _broken(f"bad mode {spec}")
        if p.get("owner") and e["owner"] != p["owner"] or p.get("group") and e["group"] != p["group"]:
            return _fail(f"{get('path')} is owned by {e['owner']}:{e['group']}")
        return _ok() if e["mode"] & 0o7777 == int(spec, 8) else _fail(f"{get('path')} is {mode_string(e)}")

    if check_type in ("file_exists", "file_contains", "file_permissions"):
        rel = _home_rel(m, get("path"), user)
        exists = rel is not None and (rel in m.home or _is_dir(m, rel))
        if not exists:
            return _fail(f"{get('path')} not found")
        if check_type == "file_exists":
            want = p.get("type")
            if want == "dir" and rel in m.home:
                return _fail(f"{get('path')} is a file")
            if want == "file" and rel not in m.home:
                return _fail(f"{get('path')} is a folder")
            return _ok()
        if check_type == "file_contains":
            if rel not in m.home:
                return _fail(f"{get('path')} is a folder")
            return _ok() if get("text") in m.home[rel] else _fail(f"{get('path')} does not contain the text")
        spec = get("mode")
        if not re.fullmatch(r"[0-7]{3,4}", spec):
            return _broken(f"bad mode {spec}")
        have = _mode(m, rel)
        return _ok() if have & 0o7777 == int(spec, 8) else _fail(f"{get('path')} is {have & 0o7777:o}")

    if check_type == "user_exists":
        return _ok() if get("user") in users else _fail(f"no user {get('user')}")
    if check_type == "user_in_group":
        if get("user") not in users:
            return _fail(f"no user {get('user')}")
        return _ok() if get("user") in groups.get(get("group"), []) else _fail(f"{get('user')} is not in {get('group')}")
    if check_type == "service_running":
        return _ok() if (services.get(get("service")) or {}).get("active") else _fail(f"{get('service')} is not running")
    if check_type == "service_enabled":
        return _ok() if (services.get(get("service")) or {}).get("enabled") else _fail(f"{get('service')} is not enabled")
    if check_type in ("port_listening", "http_ok"):
        ports = {**service_ports(m.system), **k8s.listening(k8s.ensure(cluster))}
        if check_type == "port_listening":
            return _ok() if int(get("port")) in ports else _fail(f"nothing listens on {get('port')}")
        hit = re.match(r"^https?://(localhost|127\.0\.0\.1|0\.0\.0\.0)(?::(\d+))?(/.*)?$", get("url"))
        if not hit:
            return _broken("only http://localhost URLs can be checked in this lab")
        port = int(hit.group(2) or 80)
        return _ok() if port in ports else _fail("connection refused")

    if m.kind != "docker_k8s":
        return _broken("this lab has no Docker or Kubernetes")
    cluster = k8s.ensure(cluster)
    ns = p.get("namespace") or "default"
    if check_type == "docker_image_exists":
        return _ok() if _image_key(get("image")) in {_image_key(i) for i in cluster["images"]} else _fail(f"no image {get('image')}")
    if check_type == "docker_container_running":
        c = (cluster.get("containers") or {}).get(get("name"))
        return _ok() if c and c.get("status") == "running" else _fail(f"container {get('name')} is not running")
    if check_type in ("k8s_deployment_replicas", "k8s_deployment_image", "k8s_probe_present"):
        d = cluster["deployments"].get(f"{ns}/{get('name')}")
        if not d:
            return _fail(f"no deployment {get('name')}")
        if check_type == "k8s_deployment_replicas":
            want = int(get("replicas"))
            ready = int(d["ready"]) if "ready" in d else k8s.ready_replicas(d)
            return _ok() if ready == want and int(d.get("replicas", 0)) == want else _fail(f"{ready}/{d.get('replicas', 0)} ready")
        if check_type == "k8s_deployment_image":
            images = [_image_key(c.get("image", "")) for c in d.get("containers", [])]
            return _ok() if _image_key(get("image")) in images else _fail("the image does not match")
        kind = p.get("probe") or "readiness"
        return _ok() if any(kind in c.get("probes", []) for c in d.get("containers", [])) else _fail(f"no {kind} probe")
    # k8s_service_port
    svc = cluster["services"].get(f"{ns}/{get('name')}")
    if not svc:
        return _fail(f"no service {get('name')}")
    if p.get("type") and svc.get("type") != p["type"]:
        return _fail(f"service type is {svc.get('type')}")
    port, node_port = p.get("port"), p.get("node_port") or p.get("nodePort")
    ok = any((not port or str(x.get("port")) == str(port)) and (not node_port or str(x.get("nodePort")) == str(node_port))
             for x in svc.get("ports", []))
    if not ok:
        return _fail("the port does not match")
    if "selector" in svc and not k8s.endpoints(cluster, {"namespace": ns, **svc}):
        return _fail("the service has no ready pods behind it")
    return _ok()


# -- script checks: an allow-listed interpreter, never a shell -------------------------------------

def _script(m, user: str, script: str) -> Outcome:
    lines = [ln.strip() for ln in script.splitlines() if ln.strip() and not ln.strip().startswith("#")]
    if not lines:
        return _broken("no script")
    for line in lines:
        if "|" in line.replace("||", "") or "||" in line or ";" in line or "`" in line or "$(" in line:
            return _broken("this check needs the real lab-agent (pipes and substitutions are not modelled)")
        for cmd in line.split("&&"):
            status, detail = _script_cmd(m, user, cmd.strip())
            if status != "pass":
                return status, detail
    return _ok()


def _script_cmd(m, user: str, cmd: str) -> Outcome:
    try:
        argv = shlex.split(cmd)
    except ValueError:
        return _broken("unmatched quote in the check")
    if not argv:
        return _ok()
    name, a = argv[0], argv[1:]
    if name == "[" and a and a[-1] == "]":
        name, a = "test", a[:-1]
    if name == "true":
        return _ok()
    if name == "false":
        return _fail("script exited with 1")
    if name == "exit" and a:
        return _ok() if a[0] == "0" else _fail(f"script exited with {a[0]}")
    if name == "test" and len(a) == 2 and a[0] in ("-f", "-d", "-e", "-x", "-s"):
        rel = _home_rel(m, a[1], user)
        if rel is None:
            return _fail(f"{a[1]} not found")
        is_file, is_dir = rel in m.home, _is_dir(m, rel)
        ok = {"-f": is_file, "-d": is_dir and not is_file, "-e": is_file or is_dir,
              "-x": (is_file or is_dir) and bool(_mode(m, rel) & 0o111), "-s": is_file and bool(m.home.get(rel))}[a[0]]
        return _ok() if ok else _fail(f"test {a[0]} {a[1]} failed")
    if name == "getent" and len(a) == 2 and a[0] in ("group", "passwd"):
        table = m.system["groups"] if a[0] == "group" else m.system["users"]
        return _ok() if a[1] in table else _fail(f"no {a[0]} {a[1]}")
    if name == "id" and len(a) == 2 and a[0] == "-nG":
        return _ok() if a[1] in m.system["users"] else _fail(f"no user {a[1]}")
    if name == "grep" and a and a[0].startswith("-") and "q" in a[0] and len(a) == 3:
        rel = _home_rel(m, a[2], user)
        if rel is None or rel not in m.home:
            return _fail(f"{a[2]} not found")
        text = m.home[rel]
        if "E" in a[0]:
            try:
                return _ok() if re.search(a[1], text, re.M) else _fail(f"{a[2]} does not match")
            except re.error:
                return _broken("bad pattern in the check")
        return _ok() if a[1] in text else _fail(f"{a[2]} does not contain the text")
    return _broken(f"this check needs the real lab-agent ({name} is not modelled)")


def apply_setup(m, user: str, script: Optional[str], clock) -> None:
    """An assessment's setup script, run line by line through the fake shell as the student."""
    if not script:
        return
    sh = Shell(m.home, user, "setup", "", m.mtimes, clock, m.modes, machine=m)
    sh.as_root = True                    # the trainer's setup runs as root, like a real provisioning step
    for line in script.splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            sh.run(line)

