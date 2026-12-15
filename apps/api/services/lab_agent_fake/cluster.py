"""The fake agent's Docker and Kubernetes (labs plan M5): a small in-memory cluster that `docker`, `kubectl`,
`kind` and `helm` in the fake shell change, and that the Cluster, YAML and Logs tabs and the assessment checks
read. Development and tests only; nothing here talks to a real Docker or Kubernetes.

State lives in `MockMachine.cluster`:
  images      list of "name:tag"
  containers  docker containers {name: {image, status, ports: [(host, container)]}}
  deployments {"ns/name": {name, namespace, replicas, labels, selector, containers: [{name, image, ports, probes}]}}
  services    {"ns/name": {name, namespace, type, selector, ports: [{port, targetPort, nodePort?, protocol}]}}
  namespaces  list
  events      [{type, reason, message, object, at}]
Pods and ReplicaSets are derived from deployments, with deterministic names.
"""
import datetime
import hashlib
import json
import re
from typing import Dict, List, Optional, Tuple

NODE = "irep-control-plane"
NODE_PORT_RANGE = (30000, 32767)
_IMAGE = re.compile(r"^[a-z0-9]+([._/-][a-z0-9]+)*(:[A-Za-z0-9_.-]{1,128})?$")


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _h(*parts: str, n: int = 10) -> str:
    digest = hashlib.sha256("/".join(parts).encode()).hexdigest()       # 32 pairs: n <= 32
    alphabet = "bcdfghjklmnpqrstvwxz2456789"
    return "".join(alphabet[int(digest[i:i + 2], 16) % len(alphabet)] for i in range(0, 2 * n, 2))


def image_key(image: str) -> str:
    return image if ":" in image.rsplit("/", 1)[-1] else image + ":latest"


def image_ok(image: str) -> bool:
    """Images pull unless the name is malformed or says it does not exist (to practise ImagePullBackOff)."""
    return bool(_IMAGE.match(image or "")) and "doesnotexist" not in image and "does-not-exist" not in image


def ensure(cluster: Dict) -> Dict:
    cluster.setdefault("images", [])
    cluster.setdefault("containers", {})
    cluster.setdefault("deployments", {})
    cluster.setdefault("services", {})
    cluster.setdefault("pods", {})
    cluster.setdefault("namespaces", ["default", "kube-system"])
    cluster.setdefault("events", [])
    cluster.setdefault("workers", 0)                 # extra nodes: a trainer-approved multi-node lab
    return cluster


def node_names(c: Dict) -> List[str]:
    return [NODE] + [f"irep-worker-{i}" for i in range(1, int(c.get("workers") or 0) + 1)]


def _event(c: Dict, obj: str, reason: str, message: str, kind: str = "Normal") -> None:
    c["events"].append({"type": kind, "reason": reason, "message": message, "object": obj, "at": _now()})
    del c["events"][:-50]


# -- derived objects --------------------------------------------------------------------------

def replica_set(d: Dict) -> str:
    return f"{d['name']}-{_h(d['namespace'], d['name'], json.dumps(d['containers'], sort_keys=True))}"


def pods_of(d: Dict) -> List[Dict]:
    rs = replica_set(d)
    ok = all(image_ok(x["image"]) for x in d["containers"])
    return [{"name": f"{rs}-{_h(rs, str(i), n=5)}", "namespace": d["namespace"], "owner": f"ReplicaSet/{rs}",
             "labels": dict(d["labels"]), "ready": ok, "status": "Running" if ok else "ImagePullBackOff",
             "image": d["containers"][0]["image"] if d["containers"] else "", "deployment": d["name"],
             "probes": sorted({p for x in d["containers"] for p in x.get("probes", [])})}
            for i in range(int(d["replicas"]))]


def ready_replicas(d: Dict) -> int:
    return sum(1 for p in pods_of(d) if p["ready"])


def endpoints(c: Dict, svc: Dict) -> List[Dict]:
    sel = svc.get("selector") or {}
    if not sel:
        return []
    out = []
    for d in c["deployments"].values():
        if d["namespace"] == svc["namespace"]:
            out += [p for p in pods_of(d) if p["ready"] and all(p["labels"].get(k) == v for k, v in sel.items())]
    return out


def listening(c: Dict) -> Dict[int, str]:
    """Host ports something answers on: published docker ports and NodePorts with ready pods behind them."""
    ports: Dict[int, str] = {}
    for name, ct in c["containers"].items():
        if ct["status"] == "running" and image_ok(ct["image"]):
            for host, _container in ct.get("ports", []):
                ports[int(host)] = f"container {name}"
    for s in c["services"].values():
        if s["type"] == "NodePort" and endpoints(c, s):
            for p in s["ports"]:
                if p.get("nodePort"):
                    ports[int(p["nodePort"])] = f"service {s['name']}"
    return ports


def _node_port(c: Dict, key: str) -> int:
    used = {p.get("nodePort") for s in c["services"].values() for p in s["ports"]}
    port = NODE_PORT_RANGE[0] + int(hashlib.sha1(key.encode()).hexdigest(), 16) % (NODE_PORT_RANGE[1] - NODE_PORT_RANGE[0])
    while port in used:
        port += 1
    return port


def _obj(kind: str, name: str, ns: str, **extra) -> Dict:
    return {"kind": kind, "name": name, "namespace": ns, **{k: v for k, v in extra.items() if v is not None}}


def cluster_view(c: Dict, namespace: Optional[str] = None) -> Dict:
    """The contract's Cluster shape (Cluster tab)."""
    c = ensure(c)
    want = lambda ns: namespace in (None, "", ns)                       # noqa: E731
    deps = [d for d in c["deployments"].values() if want(d["namespace"])]
    pods, rss = [], []
    for d in deps:
        rs = replica_set(d)
        rss.append(_obj("ReplicaSet", rs, d["namespace"], owner=f"Deployment/{d['name']}", replicas=d["replicas"],
                        readyReplicas=ready_replicas(d), labels=d["labels"]))
        for p in pods_of(d):
            pods.append(_obj("Pod", p["name"], p["namespace"], status=p["status"], owner=p["owner"], labels=p["labels"],
                             image=p["image"], probes=p["probes"]))
    return {
        "nodes": [_obj("Node", n, "", status="Ready") for n in node_names(c)],
        "pods": pods,
        "deployments": [_obj("Deployment", d["name"], d["namespace"], replicas=d["replicas"], readyReplicas=ready_replicas(d),
                             labels=d["labels"], selector=d["selector"], image=d["containers"][0]["image"] if d["containers"] else None,
                             probes=sorted({p for x in d["containers"] for p in x.get("probes", [])}),
                             status="Available" if ready_replicas(d) == d["replicas"] else "Progressing")
                        for d in deps],
        "replicaSets": rss,
        "services": [_obj("Service", s["name"], s["namespace"], status=s["type"], selector=s["selector"],
                          ports=[{k: v for k, v in (("port", p["port"]), ("nodePort", p.get("nodePort")),
                                                    ("protocol", p.get("protocol", "TCP"))) if v is not None} for p in s["ports"]])
                     for s in c["services"].values() if want(s["namespace"])],
        "ingresses": [],
        "events": list(c["events"][-30:]),
    }


def pod_logs(c: Dict, pod: str) -> Optional[List[str]]:
    for d in c["deployments"].values():
        for p in pods_of(d):
            if p["name"] == pod:
                if not p["ready"]:
                    return []
                if "nginx" in p["image"]:
                    return ["/docker-entrypoint.sh: Configuration complete; ready for start up",
                            "2026/01/01 00:00:00 [notice] 1#1: nginx started", '10.244.0.1 - - "GET / HTTP/1.1" 200 615']
                return [f"Started {p['image']} in pod {pod}"]
    return None


# -- YAML (kubectl apply -f, the YAML tab) ------------------------------------------------------

SUPPORTED = ("Deployment", "Service", "Namespace")


def _line_of(node, *path) -> int:
    """1-based line of the deepest key of `path` found in a composed YAML node (the key's own line, so
    "selector:" rather than the mapping under it; the document's first line when nothing matches)."""
    cur, line = node, node.start_mark.line + 1
    for key in path:
        if cur is None or not hasattr(cur, "value") or not isinstance(cur.value, list):
            break
        nxt = None
        for item in cur.value:
            if isinstance(item, tuple) and getattr(item[0], "value", None) == key:
                nxt, line = item[1], item[0].start_mark.line + 1
                break
            if not isinstance(item, tuple) and isinstance(key, int):
                nxt = cur.value[key] if key < len(cur.value) else None
                if nxt is not None:
                    line = nxt.start_mark.line + 1
                break
        if nxt is None:
            break
        cur = nxt
    return line


def parse_yaml(text: str) -> Tuple[List[Dict], List[Dict]]:
    """(objects, errors). Errors are [{line, message}] and name the line a student should look at."""
    import yaml
    errors: List[Dict] = []
    try:
        nodes = [n for n in yaml.compose_all(text) if n is not None]
        docs = [d for d in yaml.safe_load_all(text) if d is not None]
    except yaml.YAMLError as exc:
        mark = getattr(exc, "problem_mark", None)
        return [], [{"line": (mark.line + 1) if mark else 1, "message": str(getattr(exc, "problem", None) or exc).strip()}]
    objs = []
    for node, doc in zip(nodes, docs):
        if not isinstance(doc, dict):
            errors.append({"line": node.start_mark.line + 1, "message": "Each document must be a mapping (key: value)."})
            continue
        kind, name = doc.get("kind"), (doc.get("metadata") or {}).get("name")
        if not doc.get("apiVersion"):
            errors.append({"line": _line_of(node, "apiVersion"), "message": "apiVersion is missing."})
        if not kind:
            errors.append({"line": node.start_mark.line + 1, "message": "kind is missing."})
            continue
        if kind not in SUPPORTED:
            errors.append({"line": _line_of(node, "kind"), "message": f"{kind} is not available in this practice cluster (Deployment, Service, Namespace)."})
            continue
        if not name:
            errors.append({"line": _line_of(node, "metadata"), "message": "metadata.name is missing."})
            continue
        spec = doc.get("spec") or {}
        if kind == "Deployment":
            tmpl = (spec.get("template") or {})
            containers = ((tmpl.get("spec") or {}).get("containers")) or []
            if not containers:
                errors.append({"line": _line_of(node, "spec", "template"), "message": "spec.template.spec.containers is empty."})
                continue
            for i, ctr in enumerate(containers):
                if not isinstance(ctr, dict) or not ctr.get("image"):
                    errors.append({"line": _line_of(node, "spec", "template", "spec", "containers"), "message": f"Container {i + 1} has no image."})
            labels = ((tmpl.get("metadata") or {}).get("labels")) or {}
            match = ((spec.get("selector") or {}).get("matchLabels")) or {}
            if not match:
                errors.append({"line": _line_of(node, "spec", "selector"), "message": "spec.selector.matchLabels is missing."})
            elif any(labels.get(k) != v for k, v in match.items()):
                errors.append({"line": _line_of(node, "spec", "selector"), "message": "The selector does not match the template labels."})
        if kind == "Service":
            ports = spec.get("ports") or []
            if not ports:
                errors.append({"line": _line_of(node, "spec"), "message": "spec.ports is empty."})
            for p in ports:
                np = (p or {}).get("nodePort")
                if np is not None and not (NODE_PORT_RANGE[0] <= int(np) <= NODE_PORT_RANGE[1]):
                    errors.append({"line": _line_of(node, "spec", "ports"), "message": f"nodePort {np} is outside 30000-32767."})
        objs.append(doc)
    return (objs if not errors else []), errors


def _probes(ctr: Dict) -> List[str]:
    return [k for k, key in (("readiness", "readinessProbe"), ("liveness", "livenessProbe"), ("startup", "startupProbe")) if ctr.get(key)]


def apply_objects(c: Dict, objs: List[Dict], default_ns: str = "default") -> List[str]:
    c = ensure(c)
    out = []
    for doc in objs:
        kind, meta, spec = doc["kind"], doc.get("metadata") or {}, doc.get("spec") or {}
        name, ns = meta["name"], meta.get("namespace") or default_ns
        if kind == "Namespace":
            verb = "unchanged" if name in c["namespaces"] else "created"
            if name not in c["namespaces"]:
                c["namespaces"].append(name)
            out.append(f"namespace/{name} {verb}")
            continue
        if ns not in c["namespaces"]:
            out.append(f'Error from server (NotFound): namespaces "{ns}" not found')
            continue
        key = f"{ns}/{name}"
        if kind == "Deployment":
            tmpl = spec.get("template") or {}
            containers = [{"name": x.get("name") or name, "image": x["image"],
                           "ports": [int(p.get("containerPort")) for p in x.get("ports") or [] if p.get("containerPort")],
                           "probes": _probes(x)} for x in (tmpl.get("spec") or {}).get("containers", [])]
            new = {"name": name, "namespace": ns, "replicas": int(spec.get("replicas", 1)),
                   "labels": dict((tmpl.get("metadata") or {}).get("labels") or {}),
                   "selector": dict((spec.get("selector") or {}).get("matchLabels") or {}), "containers": containers}
            old = c["deployments"].get(key)
            verb = "created" if old is None else ("unchanged" if old == new else "configured")
            c["deployments"][key] = new
            _event(c, f"deployment/{name}", "ScalingReplicaSet", f"Scaled up replica set {replica_set(new)} to {new['replicas']}")
            out.append(f"deployment.apps/{name} {verb}")
        else:  # Service
            typ = spec.get("type") or "ClusterIP"
            ports = []
            for p in spec.get("ports") or []:
                port = {"port": int(p["port"]), "targetPort": int(p.get("targetPort") or p["port"]), "protocol": p.get("protocol", "TCP")}
                if typ == "NodePort":
                    port["nodePort"] = int(p.get("nodePort") or _node_port(c, f"{key}:{port['port']}"))
                ports.append(port)
            new = {"name": name, "namespace": ns, "type": typ, "selector": dict(spec.get("selector") or {}), "ports": ports}
            old = c["services"].get(key)
            verb = "created" if old is None else ("unchanged" if old == new else "configured")
            c["services"][key] = new
            out.append(f"service/{name} {verb}")
    return out


# -- commands -------------------------------------------------------------------------------------

def _flag(args: List[str], *names: str) -> Optional[str]:
    """--name=value, --name value or -n value."""
    for i, a in enumerate(args):
        for n in names:
            if a.startswith(n + "="):
                return a.split("=", 1)[1]
            if a == n and i + 1 < len(args):
                return args[i + 1]
    return None


def _positional(args: List[str], takes_value=("-n", "--namespace", "-o", "--output", "-f", "--filename", "--image", "--replicas",
                                               "--port", "--target-port", "--type", "--name", "-p", "--patch", "--tcp",
                                               "--node-port", "-l", "--selector", "-c", "--container", "--tail", "--type",
                                               "-t", "--tag", "-e")) -> List[str]:
    out, skip = [], False
    for a in args:
        if skip:
            skip = False
            continue
        if a.startswith("-"):
            if a in takes_value:
                skip = True
            continue
        out.append(a)
    return out


def _table(rows: List[List[str]]) -> str:
    widths = [max(len(r[i]) for r in rows) for i in range(len(rows[0]))]
    return "\n".join("   ".join(v.ljust(widths[i]) for i, v in enumerate(r)).rstrip() for r in rows)


_KINDS = {"po": "pods", "pod": "pods", "pods": "pods", "deploy": "deployments", "deployment": "deployments",
          "deployments": "deployments", "svc": "services", "service": "services", "services": "services",
          "rs": "replicasets", "replicaset": "replicasets", "replicasets": "replicasets", "no": "nodes", "node": "nodes",
          "nodes": "nodes", "ns": "namespaces", "namespace": "namespaces", "namespaces": "namespaces", "all": "all",
          "events": "events", "ev": "events"}


def kubectl(sh, c: Dict, args: List[str]) -> Tuple[str, bool]:
    c = ensure(c)
    if not args:
        return "kubectl controls the Kubernetes cluster manager.\nTry: kubectl get pods", True
    verb, rest = args[0], args[1:]
    ns = _flag(rest, "-n", "--namespace") or "default"
    all_ns = "-A" in rest or "--all-namespaces" in rest
    pos = _positional(rest)

    if verb == "version":
        return "Client Version: v1.31.0\nServer Version: v1.31.0 (kind)", True
    if verb == "cluster-info":
        return "Kubernetes control plane is running at https://127.0.0.1:6443", True
    if verb == "get":
        if not pos:
            return "error: You must specify the type of resource to get.", False
        what = _KINDS.get(pos[0].split("/")[0])
        if what is None:
            return f'error: the server doesn\'t have a resource type "{pos[0]}"', False
        return _get(c, what, None if all_ns else ns, pos[1] if len(pos) > 1 else None), True
    if verb == "create":
        if pos[:1] == ["deployment"] and len(pos) > 1:
            image = _flag(rest, "--image")
            if not image:
                return "error: required flag(s) \"image\" not set", False
            if ns not in c["namespaces"]:
                return f'error: failed to create deployment: namespaces "{ns}" not found', False
            if f"{ns}/{pos[1]}" in c["deployments"]:
                return f'error: failed to create deployment: deployments.apps "{pos[1]}" already exists', False
            apply_objects(c, [{"kind": "Deployment", "metadata": {"name": pos[1], "namespace": ns}, "spec": {
                "replicas": int(_flag(rest, "--replicas") or 1), "selector": {"matchLabels": {"app": pos[1]}},
                "template": {"metadata": {"labels": {"app": pos[1]}}, "spec": {"containers": [
                    {"name": image.split("/")[-1].split(":")[0], "image": image}]}}}}], ns)
            return f"deployment.apps/{pos[1]} created", True
        if pos[:2] == ["service", "nodeport"] or pos[:2] == ["service", "clusterip"]:
            if len(pos) < 3:
                return "error: exactly one NAME is required", False
            tcp = (_flag(rest, "--tcp") or "80:80").split(":")
            node = _flag(rest, "--node-port")
            typ = "NodePort" if pos[1] == "nodeport" else "ClusterIP"
            port = {"port": int(tcp[0]), "targetPort": int(tcp[-1])}
            if node:
                port["nodePort"] = int(node)
            if f"{ns}/{pos[2]}" in c["services"]:
                return f'error: failed to create NodePort service: services "{pos[2]}" already exists', False
            apply_objects(c, [{"kind": "Service", "metadata": {"name": pos[2], "namespace": ns},
                               "spec": {"type": typ, "selector": {"app": pos[2]}, "ports": [port]}}], ns)
            return f"service/{pos[2]} created", True
        if pos[:1] in (["namespace"], ["ns"]) and len(pos) > 1:
            if pos[1] in c["namespaces"]:
                return f'Error from server (AlreadyExists): namespaces "{pos[1]}" already exists', False
            c["namespaces"].append(pos[1])
            return f"namespace/{pos[1]} created", True
        return "error: this practice cluster supports: create deployment, create service nodeport|clusterip, create namespace", False
    if verb == "scale":
        target = _target(pos, rest)
        reps = _flag(rest, "--replicas")
        d = c["deployments"].get(f"{ns}/{target}") if target else None
        if d is None or reps is None:
            return f'Error from server (NotFound): deployments.apps "{target}" not found' if reps else "error: --replicas is required", False
        d["replicas"] = int(reps)
        _event(c, f"deployment/{target}", "ScalingReplicaSet", f"Scaled replica set {replica_set(d)} to {reps}")
        return f"deployment.apps/{target} scaled", True
    if verb == "expose":
        target = _target(pos, rest)
        d = c["deployments"].get(f"{ns}/{target}") if target else None
        if d is None:
            return f'Error from server (NotFound): deployments.apps "{target}" not found', False
        name = _flag(rest, "--name") or target
        if f"{ns}/{name}" in c["services"]:
            return f'Error from server (AlreadyExists): services "{name}" already exists', False
        port = _flag(rest, "--port") or (str(d["containers"][0]["ports"][0]) if d["containers"] and d["containers"][0]["ports"] else None)
        if not port:
            return "error: couldn't find port via --port flag or introspection", False
        typ = _flag(rest, "--type") or "ClusterIP"
        apply_objects(c, [{"kind": "Service", "metadata": {"name": name, "namespace": ns}, "spec": {
            "type": typ, "selector": dict(d["selector"]),
            "ports": [{"port": int(port), "targetPort": int(_flag(rest, "--target-port") or port)}]}}], ns)
        return f"service/{name} exposed", True
    if verb == "set" and pos[:1] == ["image"]:
        target = pos[1].split("/", 1)[-1] if len(pos) > 1 else None
        d = c["deployments"].get(f"{ns}/{target}") if target else None
        if d is None or len(pos) < 3 or "=" not in pos[2]:
            return "error: usage: kubectl set image deployment/NAME CONTAINER=IMAGE", False
        cname, image = pos[2].split("=", 1)
        for ctr in d["containers"]:
            if ctr["name"] == cname or cname == "*":
                ctr["image"] = image
        return f"deployment.apps/{target} image updated", True
    if verb == "patch":
        kind = pos[0] if pos else ""
        target = pos[1] if len(pos) > 1 else (kind.split("/", 1)[1] if "/" in kind else None)
        kind = _KINDS.get(kind.split("/")[0])
        body = _flag(rest, "-p", "--patch")
        if not body or kind not in ("services", "deployments") or not target:
            return "error: usage: kubectl patch service|deployment NAME -p '<json>'", False
        try:
            patch = json.loads(body)
        except ValueError:
            return "error: unable to parse the patch as JSON", False
        return _patch(c, kind, ns, target, patch)
    if verb == "apply":
        rel = _flag(rest, "-f", "--filename")
        if not rel:
            return "error: must specify one of -f and -k", False
        text = sh.read_text(rel)
        if text is None:
            return f'error: the path "{rel}" does not exist', False
        objs, errors = parse_yaml(text)
        if errors:
            return "\n".join(f"error: {rel}: line {e['line']}: {e['message']}" for e in errors), False
        return "\n".join(apply_objects(c, objs, ns)), True
    if verb == "delete":
        if not pos:
            return "error: You must provide one or more resources", False
        if "/" in pos[0]:
            kind, name = pos[0].split("/", 1)
        elif len(pos) > 1:
            kind, name = pos[0], pos[1]
        else:
            return "error: resource(s) were provided, but no name was specified", False
        table = {"deployments": "deployments", "services": "services"}.get(_KINDS.get(kind, ""))
        if not table or c[table].pop(f"{ns}/{name}", None) is None:
            return f'Error from server (NotFound): {kind} "{name}" not found', False
        return f'{"deployment.apps" if table == "deployments" else "service"} "{name}" deleted', True
    if verb == "logs":
        pod = pos[0] if pos else None
        lines = pod_logs(c, pod) if pod else None
        if lines is None:
            return f'Error from server (NotFound): pods "{pod}" not found', False
        return "\n".join(lines), True
    if verb == "describe":
        if len(pos) < 2 and not (pos and "/" in pos[0]):
            return "error: usage: kubectl describe deployment|service|pod NAME", False
        kind, name = (pos[0].split("/", 1) if "/" in pos[0] else (pos[0], pos[1]))
        return _describe(c, _KINDS.get(kind, ""), ns, name)
    if verb == "rollout" and pos[:1] == ["status"]:
        target = pos[1].split("/", 1)[-1] if len(pos) > 1 else None
        d = c["deployments"].get(f"{ns}/{target}") if target else None
        if d is None:
            return f'Error from server (NotFound): deployments.apps "{target}" not found', False
        return (f'deployment "{target}" successfully rolled out' if ready_replicas(d) == d["replicas"]
                else f'Waiting for deployment "{target}" rollout to finish: {ready_replicas(d)} of {d["replicas"]} updated replicas are available...'), True
    return f'error: unknown command "{verb}" for "kubectl" in this practice cluster', False


def _target(pos: List[str], rest: List[str]) -> Optional[str]:
    if not pos:
        return None
    if "/" in pos[0]:
        return pos[0].split("/", 1)[1]
    return pos[1] if len(pos) > 1 else None


def _patch(c: Dict, kind: str, ns: str, name: str, patch: Dict) -> Tuple[str, bool]:
    key = f"{ns}/{name}"
    obj = c[kind].get(key)
    if obj is None:
        return f'Error from server (NotFound): {kind} "{name}" not found', False
    spec = patch.get("spec") or {}
    if kind == "services":
        if spec.get("type"):
            obj["type"] = spec["type"]
        for i, p in enumerate(spec.get("ports") or []):
            if i < len(obj["ports"]):
                if p.get("nodePort") is not None:
                    np = int(p["nodePort"])
                    if not NODE_PORT_RANGE[0] <= np <= NODE_PORT_RANGE[1]:
                        return f"The Service \"{name}\" is invalid: spec.ports[{i}].nodePort: Invalid value: {np}: provided port is not in the valid range", False
                    obj["ports"][i]["nodePort"] = np
                if p.get("port") is not None:
                    obj["ports"][i]["port"] = int(p["port"])
        if obj["type"] == "NodePort":
            for p in obj["ports"]:
                p.setdefault("nodePort", _node_port(c, f"{key}:{p['port']}"))
        return f"service/{name} patched", True
    if spec.get("replicas") is not None:
        obj["replicas"] = int(spec["replicas"])
    for ctr in ((spec.get("template") or {}).get("spec") or {}).get("containers") or []:
        for mine in obj["containers"]:
            if mine["name"] == ctr.get("name"):
                if ctr.get("image"):
                    mine["image"] = ctr["image"]
                mine["probes"] = sorted(set(mine.get("probes", [])) | set(_probes(ctr)))
    return f"deployment.apps/{name} patched", True


def _get(c: Dict, what: str, ns: Optional[str], name: Optional[str]) -> str:
    inns = lambda x: ns is None or x["namespace"] == ns              # noqa: E731
    if what == "all":
        parts = [_get(c, w, ns, None) for w in ("pods", "services", "deployments", "replicasets")]
        return "\n\n".join(p for p in parts if not p.startswith("No resources")) or f"No resources found in {ns or 'any'} namespace."
    if what == "nodes":
        return _table([["NAME", "STATUS", "ROLES", "AGE", "VERSION"]]
                      + [[n, "Ready", "control-plane" if n == NODE else "<none>", "1d", "v1.31.0"] for n in node_names(c)])
    if what == "namespaces":
        return _table([["NAME", "STATUS", "AGE"]] + [[n, "Active", "1d"] for n in c["namespaces"]])
    if what == "events":
        rows = [["TYPE", "REASON", "OBJECT", "MESSAGE"]] + [[e["type"], e["reason"], e["object"], e["message"]] for e in c["events"][-20:]]
        return _table(rows) if len(rows) > 1 else f"No resources found in {ns or 'any'} namespace."
    rows: List[List[str]] = []
    if what == "deployments":
        rows = [["NAME", "READY", "UP-TO-DATE", "AVAILABLE", "AGE"]] + [
            [d["name"], f"{ready_replicas(d)}/{d['replicas']}", str(d["replicas"]), str(ready_replicas(d)), "1m"]
            for d in c["deployments"].values() if inns(d) and name in (None, d["name"])]
    elif what == "replicasets":
        rows = [["NAME", "DESIRED", "CURRENT", "READY", "AGE"]] + [
            [replica_set(d), str(d["replicas"]), str(d["replicas"]), str(ready_replicas(d)), "1m"]
            for d in c["deployments"].values() if inns(d)]
    elif what == "pods":
        rows = [["NAME", "READY", "STATUS", "RESTARTS", "AGE"]] + [
            [p["name"], "1/1" if p["ready"] else "0/1", p["status"], "0", "1m"]
            for d in c["deployments"].values() if inns(d) for p in pods_of(d) if name in (None, p["name"])]
    elif what == "services":
        rows = [["NAME", "TYPE", "CLUSTER-IP", "EXTERNAL-IP", "PORT(S)", "AGE"]]
        if ns in (None, "default") and name in (None, "kubernetes"):
            rows.append(["kubernetes", "ClusterIP", "10.96.0.1", "<none>", "443/TCP", "1d"])
        for i, s in enumerate(c["services"].values()):
            if inns(s) and name in (None, s["name"]):
                ports = ",".join(f"{p['port']}:{p['nodePort']}/TCP" if p.get("nodePort") else f"{p['port']}/TCP" for p in s["ports"])
                rows.append([s["name"], s["type"], f"10.96.{10 + i}.{20 + i}", "<none>", ports, "1m"])
    if len(rows) <= 1:
        if name:
            return f'Error from server (NotFound): {what} "{name}" not found'
        return f"No resources found in {ns or 'any'} namespace."
    return _table(rows)


def _describe(c: Dict, what: str, ns: str, name: str) -> Tuple[str, bool]:
    if what == "deployments":
        d = c["deployments"].get(f"{ns}/{name}")
        if d:
            lines = [f"Name:               {name}", f"Namespace:          {ns}",
                     f"Selector:           {','.join(f'{k}={v}' for k, v in d['selector'].items())}",
                     f"Replicas:           {d['replicas']} desired | {ready_replicas(d)} available"]
            for ctr in d["containers"]:
                lines += [f"  {ctr['name']}:", f"    Image:      {ctr['image']}"]
                lines += [f"    {p.capitalize()}:  configured" for p in ctr.get("probes", [])]
            return "\n".join(lines), True
    if what == "services":
        s = c["services"].get(f"{ns}/{name}")
        if s:
            eps = endpoints(c, s)
            lines = [f"Name:              {name}", f"Namespace:         {ns}", f"Type:              {s['type']}",
                     f"Selector:          {','.join(f'{k}={v}' for k, v in s['selector'].items())}"]
            for p in s["ports"]:
                lines.append(f"Port:              {p['port']}/TCP")
                if p.get("nodePort"):
                    lines.append(f"NodePort:          {p['nodePort']}/TCP")
            target = s["ports"][0]["targetPort"] if s["ports"] else 80
            addrs = ", ".join(f"10.244.0.{i + 5}:{target}" for i in range(len(eps))) or "<none>"
            lines.append(f"Endpoints:         {addrs}")
            return "\n".join(lines), True
    if what == "pods":
        for d in c["deployments"].values():
            for p in pods_of(d):
                if p["name"] == name and p["namespace"] == ns:
                    return "\n".join([f"Name:         {name}", f"Namespace:    {ns}", f"Status:       {p['status']}",
                                      f"Image:        {p['image']}"]), True
    return f'Error from server (NotFound): {what or "resource"} "{name}" not found', False


def docker(sh, c: Dict, args: List[str]) -> Tuple[str, bool]:
    c = ensure(c)
    if not args:
        return "Usage:  docker [OPTIONS] COMMAND", True
    verb, rest = args[0], args[1:]
    pos = _positional(rest)
    if verb == "version":
        return "Docker version 27.3.1 (IREP practice)", True
    if verb == "pull":
        if not pos:
            return '"docker pull" requires exactly 1 argument.', False
        if not image_ok(pos[0]):
            return f"Error response from daemon: manifest for {pos[0]} not found", False
        if image_key(pos[0]) not in c["images"]:
            c["images"].append(image_key(pos[0]))
        return f"Status: Downloaded newer image for {image_key(pos[0])}", True
    if verb == "images":
        rows = [["REPOSITORY", "TAG", "IMAGE ID", "SIZE"]] + [
            [i.rsplit(":", 1)[0], i.rsplit(":", 1)[1], _h(i, n=12), "187MB"] for i in c["images"]]
        return _table(rows), True
    if verb == "build":
        tag = _flag(rest, "-t", "--tag")
        ctx = pos[-1] if pos else None
        if not tag or not ctx:
            return "usage: docker build -t NAME[:TAG] PATH", False
        dockerfile = sh.read_text(ctx.rstrip("/") + "/Dockerfile" if ctx != "." else "Dockerfile")
        if dockerfile is None:
            return "ERROR: failed to solve: failed to read dockerfile: open Dockerfile: no such file or directory", False
        steps = [ln for ln in dockerfile.splitlines() if ln.strip() and not ln.strip().startswith("#")]
        if not steps or not steps[0].upper().startswith("FROM"):
            return "ERROR: failed to solve: dockerfile parse error: the first instruction must be FROM", False
        if image_key(tag) not in c["images"]:
            c["images"].append(image_key(tag))
        out = [f"[+] Building 1.2s ({len(steps)}/{len(steps)}) FINISHED"]
        out += [f" => [{i + 1}/{len(steps)}] {s.strip()}" for i, s in enumerate(steps)]
        return "\n".join(out + [f" => naming to docker.io/library/{image_key(tag)}"]), True
    if verb == "run":
        if not pos:
            return '"docker run" requires at least 1 argument.', False
        image = pos[0]
        name = _flag(rest, "--name") or f"{image.split('/')[-1].split(':')[0]}-{_h(image, str(len(c['containers'])), n=4)}"
        if name in c["containers"]:
            return f'docker: Error response from daemon: Conflict. The container name "/{name}" is already in use.', False
        if not image_ok(image):
            return f"docker: Error response from daemon: manifest for {image} not found.", False
        ports = []
        for i, a in enumerate(rest):
            if a in ("-p", "--publish") and i + 1 < len(rest):
                host, _, inner = rest[i + 1].rpartition(":")
                if not host or not host.isdigit() or not inner.isdigit():
                    return f"docker: invalid publish spec: {rest[i + 1]}", False
                if int(host) in listening(c):
                    return f"docker: Error response from daemon: port {host} is already allocated.", False
                ports.append((int(host), int(inner)))
        if image_key(image) not in c["images"]:
            c["images"].append(image_key(image))
        c["containers"][name] = {"image": image, "status": "running", "ports": ports}
        return _h(name, n=32), True
    if verb == "ps":
        show = c["containers"].items() if ("-a" in rest or "--all" in rest) else [(n, x) for n, x in c["containers"].items() if x["status"] == "running"]
        rows = [["CONTAINER ID", "IMAGE", "STATUS", "PORTS", "NAMES"]] + [
            [_h(n, n=12), x["image"], "Up 1 minute" if x["status"] == "running" else "Exited (0)",
             ", ".join(f"0.0.0.0:{h}->{p}/tcp" for h, p in x["ports"]), n] for n, x in show]
        return _table(rows), True
    if verb in ("stop", "start", "rm", "logs", "restart"):
        if not pos:
            return f'"docker {verb}" requires at least 1 argument.', False
        x = c["containers"].get(pos[0])
        if x is None:
            return f"Error response from daemon: No such container: {pos[0]}", False
        if verb == "logs":
            return ("/docker-entrypoint.sh: Configuration complete; ready for start up" if "nginx" in x["image"] else f"{x['image']} started"), True
        if verb == "rm":
            if x["status"] == "running" and "-f" not in rest:
                return f"Error response from daemon: cannot remove container {pos[0]}: container is running: stop the container before removing or force remove", False
            del c["containers"][pos[0]]
        else:
            x["status"] = "exited" if verb == "stop" else "running"
        return pos[0], True
    return f"docker: '{verb}' is not a docker command in this practice lab.", False


def kind_cmd(args: List[str]) -> Tuple[str, bool]:
    if args[:2] == ["get", "clusters"]:
        return "irep", True
    return "kind: this practice lab has one cluster (irep). Try: kind get clusters", args[:1] == ["version"]


def helm(args: List[str]) -> Tuple[str, bool]:
    if args[:1] in (["list"], ["ls"]):
        return "NAME\tNAMESPACE\tREVISION\tUPDATED\tSTATUS\tCHART\tAPP VERSION", True
    if args[:1] == ["version"]:
        return 'version.BuildInfo{Version:"v3.16.2"}', True
    return "Error: this practice lab supports helm list and helm version only", False


__all__ = ["kubectl", "docker", "kind_cmd", "helm", "cluster_view", "pod_logs", "parse_yaml", "apply_objects",
           "endpoints", "listening", "ready_replicas", "image_key", "ensure"]
