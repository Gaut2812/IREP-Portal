"""Labs plan M5 on the fake lab-agent: Linux system commands (sudo, users, groups, services, folders outside home)
and Docker & Kubernetes (docker, kubectl, apply -f), the Cluster, YAML and Logs tabs, and the seeded assessments
passed with the commands a student would type."""
import datetime
import sys
import uuid
from pathlib import Path

api_dir = str(Path(__file__).resolve().parent.parent)
if api_dir not in sys.path:
    sys.path.insert(0, api_dir)

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import (
    LabAssessmentAttempt, LabSelfCheck, LabSession, LabSubmission, LabTaskResult, UsageLedger,
)
from seed.seed_lab_assessments import TASKS
from services import outbox
from services.lab_agent import get_lab_agent
from services.lab_agent_fake import FakeLabAgent
from services.lab_agent_fake.checks import run_check
from tests.labs_contract import assert_matches

client = TestClient(app)
BASE = "/api/v1/labs"
PRIYA_ID = "std_priya_01"
PRIYA = {"Authorization": "Bearer " + create_access_token(
    {"sub": "usr_priya_01", "role": "student", "college_id": "col_demo_001", "name": "Priya"})}

DEPLOY_YAML = """apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: nginx
          image: nginx:1.27
          ports:
            - containerPort: 80
          readinessProbe:
            httpGet:
              path: /
              port: 80
"""


def _machine(kind):
    agent = FakeLabAgent()
    agent.start("m5", kind, "fresh:m5", user="priya")
    tid = agent.open_terminal("m5", "", "priya")
    return agent, agent.shell("m5", tid)


def _grade(agent, aid):
    m = agent.machine("m5")
    return [run_check(m, "priya", ctype, params, script)[0] for (_i, _o, _t, _p, ctype, params, script, _f) in TASKS[aid]]


def test_the_users_assessment_passes_with_real_commands():
    agent, sh = _machine("linux")
    assert _grade(agent, "la_demo_users") == ["fail"] * 5
    assert "Permission denied" in sh.run("useradd devuser")                          # needs sudo
    for line in ("sudo useradd -m devuser", "sudo groupadd developers", "sudo usermod -aG developers devuser",
                 "sudo mkdir -p /srv/app", "sudo chgrp developers /srv/app", "sudo chmod 2770 /srv/app"):
        assert sh.run(line) == "", line
    assert _grade(agent, "la_demo_users") == ["pass"] * 5
    assert sh.run("id devuser") == "uid=1001(devuser) gid=1001(devuser) groups=1001(devuser),1002(developers)"
    assert sh.run("ls -ld /srv/app").startswith("drwxrws--- 1 root developers")
    assert "Permission denied" in sh.run("cat /etc/shadow")
    assert "devuser:x:1001" in sh.run("cat /etc/passwd")
    assert "Permission denied" in sh.run("mkdir /srv/mine")                          # not root
    assert sh.run("mkdir /tmp/mine") == ""                                           # /tmp is open to all


def test_services_and_packages():
    agent, sh = _machine("linux")
    m = agent.machine("m5")
    assert run_check(m, "priya", "service_running", {"service": "nginx"}, None)[0] == "fail"
    assert "Permission denied" in sh.run("apt install nginx")
    sh.run("sudo apt install -y nginx")
    assert sh.run("systemctl is-active nginx") == "active"
    assert run_check(m, "priya", "port_listening", {"port": "80"}, None)[0] == "pass"
    assert run_check(m, "priya", "http_ok", {"url": "http://localhost/"}, None)[0] == "pass"
    sh.run("sudo systemctl stop nginx && sudo systemctl disable nginx")
    assert run_check(m, "priya", "service_running", {"service": "nginx"}, None)[0] == "fail"
    assert run_check(m, "priya", "service_enabled", {"service": "nginx"}, None)[0] == "fail"
    assert "kubectl: command not found" in sh.run("kubectl get pods")                # Linux lab has no cluster


def test_the_deploy_assessment_passes_with_kubectl():
    agent, sh = _machine("docker_k8s")
    assert sh.run("kubectl create deployment web --image=nginx:1.27") == "deployment.apps/web created"
    assert _grade(agent, "la_demo_deploy") == ["pass", "fail", "fail", "fail"]
    assert sh.run("kubectl scale deployment web --replicas=3") == "deployment.apps/web scaled"
    assert sh.run("kubectl get pods").count("Running") == 3
    assert sh.run("kubectl create service nodeport web --tcp=80:80 --node-port=30080") == "service/web created"
    assert _grade(agent, "la_demo_deploy") == ["pass", "pass", "pass", "fail"]
    agent.write_file("m5", "web.yaml", DEPLOY_YAML)                                  # the Files panel
    assert sh.run("kubectl apply -f web.yaml") == "deployment.apps/web configured"
    assert _grade(agent, "la_demo_deploy") == ["pass"] * 4
    assert "30080" in sh.run("kubectl get svc web")


def test_expose_and_patch_also_work_and_a_bad_image_is_not_ready():
    agent, sh = _machine("docker_k8s")
    sh.run("kubectl create deployment web --image=nginx:1.27 --replicas=3")
    assert sh.run("kubectl expose deployment web --type=NodePort --port=80") == "service/web exposed"
    assert sh.run("""kubectl patch service web -p '{"spec":{"ports":[{"port":80,"nodePort":30080}]}}'""") == "service/web patched"
    assert _grade(agent, "la_demo_deploy")[:3] == ["pass"] * 3
    sh.run("kubectl set image deployment/web nginx=nginx:doesnotexist")
    assert "ImagePullBackOff" in sh.run("kubectl get pods")
    assert _grade(agent, "la_demo_deploy")[1:3] == ["fail", "fail"]                # no ready pods behind the service


def test_docker_commands():
    agent, sh = _machine("docker_k8s")
    m = agent.machine("m5")
    assert "Downloaded" in sh.run("docker pull nginx:1.27")
    sh.run("docker run -d --name site -p 8080:80 nginx:1.27")
    assert "site" in sh.run("docker ps")
    assert run_check(m, "priya", "docker_container_running", {"name": "site"}, None)[0] == "pass"
    assert run_check(m, "priya", "port_listening", {"port": "8080"}, None)[0] == "pass"
    assert "already allocated" in sh.run("docker run -d -p 8080:80 nginx")
    agent.write_file("m5", "app/Dockerfile", "FROM nginx:1.27\nCOPY . /usr/share/nginx/html\n")
    sh.run("cd app")
    assert "FINISHED" in sh.run("docker build -t shop:1.0 .")
    assert run_check(m, "priya", "docker_image_exists", {"image": "shop:1.0"}, None)[0] == "pass"
    sh.run("docker stop site")
    assert run_check(m, "priya", "docker_container_running", {"name": "site"}, None)[0] == "fail"


@pytest.fixture
def k8s_lab():
    since = datetime.datetime.now() - datetime.timedelta(seconds=1)
    db = SessionLocal()
    for s in db.execute(select(LabSession).where(LabSession.student_id == PRIYA_ID, LabSession.status.in_(["starting", "running"]))).scalars():
        s.status, s.stopped_at, s.stop_reason = "stopped", datetime.datetime.now(), "user"
    db.commit()
    db.close()
    r = client.post(f"{BASE}/lab-sessions", json={"kind": "docker_k8s", "stopActive": True},
                    headers={**PRIYA, "Idempotency-Key": f"test-{uuid.uuid4().hex[:12]}"})
    assert r.status_code == 202, r.text
    outbox.dispatch_pending(SessionLocal, limit=100_000)
    yield r.json()["sessionId"]
    _cleanup(since)


def _cleanup(since, assessment_id=None):
    db = SessionLocal()
    made = db.execute(select(LabSession.id).where(LabSession.student_id == PRIYA_ID, LabSession.started_at >= since,
                                                  LabSession.idempotency_key.is_not(None))).scalars().all()
    for sid in made:
        get_lab_agent().stop(sid)
    if assessment_id:
        atts = db.execute(select(LabAssessmentAttempt.id).where(LabAssessmentAttempt.assessment_id == assessment_id,
                                                                LabAssessmentAttempt.student_id == PRIYA_ID,
                                                                LabAssessmentAttempt.started_at >= since)).scalars().all()
        if atts:
            subs = db.execute(select(LabSubmission.id).where(LabSubmission.attempt_id.in_(atts))).scalars().all()
            checks = db.execute(select(LabSelfCheck.id).where(LabSelfCheck.attempt_id.in_(atts))).scalars().all()
            db.execute(delete(LabTaskResult).where(LabTaskResult.submission_id.in_(subs or ["_"])))
            db.execute(delete(LabTaskResult).where(LabTaskResult.self_check_id.in_(checks or ["_"])))
            db.execute(delete(LabSubmission).where(LabSubmission.attempt_id.in_(atts)))
            db.execute(delete(LabSelfCheck).where(LabSelfCheck.attempt_id.in_(atts)))
            db.execute(delete(LabAssessmentAttempt).where(LabAssessmentAttempt.id.in_(atts)))
    if made:
        db.execute(delete(UsageLedger).where(UsageLedger.ref_id.in_(made)))
        db.execute(delete(LabSession).where(LabSession.id.in_(made)))
    db.commit()
    db.close()


def test_cluster_yaml_and_logs_tabs(k8s_lab):
    sid = k8s_lab
    get_lab_agent().shell(sid, "term-1").run("kubectl create deployment web --image=nginx:1.27 --replicas=2")
    r = client.get(f"{BASE}/lab-sessions/{sid}/cluster", headers=PRIYA)
    assert r.status_code == 200, r.text
    assert_matches(r.json(), "Cluster")
    c = r.json()
    assert [d["name"] for d in c["deployments"]] == ["web"] and len(c["pods"]) == 2
    assert c["pods"][0]["owner"] == f"ReplicaSet/{c['replicaSets'][0]['name']}"

    v = client.post(f"{BASE}/lab-sessions/{sid}/yaml/validate", json={"yaml": DEPLOY_YAML}, headers=PRIYA).json()
    assert_matches(v, "YamlValidation")
    assert v == {"ok": True, "errors": []}
    bad = DEPLOY_YAML.replace("      app: web\n  template", "      app: api\n  template")
    v = client.post(f"{BASE}/lab-sessions/{sid}/yaml/validate", json={"yaml": bad}, headers=PRIYA).json()
    assert v["ok"] is False and v["errors"][0] == {"line": 7, "message": "The selector does not match the template labels."}
    v = client.post(f"{BASE}/lab-sessions/{sid}/yaml/validate", json={"yaml": "kind: Deployment\n  bad: [\n"}, headers=PRIYA).json()
    assert v["ok"] is False and v["errors"][0]["line"] >= 1
    assert client.get(f"{BASE}/lab-sessions/{sid}/cluster", headers=PRIYA).json()["deployments"][0]["replicas"] == 2  # validate never applies

    pod = c["pods"][0]["name"]
    logs = client.get(f"{BASE}/lab-sessions/{sid}/logs", params={"pod": pod, "tail": 1}, headers=PRIYA).json()
    assert len(logs["lines"]) == 1 and "200" in logs["lines"][0]
    missing = client.get(f"{BASE}/lab-sessions/{sid}/logs", params={"pod": "nope"}, headers=PRIYA)
    assert missing.status_code == 404 and missing.json()["error"]["code"] == "NOT_FOUND"
    other = {"Authorization": "Bearer " + create_access_token({"sub": "usr_cse_2_001_6c05", "role": "student", "college_id": "col_demo_001", "name": "x"})}
    assert client.get(f"{BASE}/lab-sessions/{sid}/cluster", headers=other).status_code == 404


def test_a_linux_lab_has_no_cluster():
    since = datetime.datetime.now() - datetime.timedelta(seconds=1)
    try:
        r = client.post(f"{BASE}/lab-sessions", json={"kind": "linux", "stopActive": True},
                        headers={**PRIYA, "Idempotency-Key": f"test-{uuid.uuid4().hex[:12]}"})
        outbox.dispatch_pending(SessionLocal, limit=100_000)
        c = client.get(f"{BASE}/lab-sessions/{r.json()['sessionId']}/cluster", headers=PRIYA)
        assert c.status_code == 409 and c.json()["error"]["code"] == "CONFLICT"
    finally:
        _cleanup(since)


@pytest.mark.link("L41")
def test_the_seeded_deploy_assessment_scores_50_of_50_on_the_api():
    since = datetime.datetime.now() - datetime.timedelta(seconds=1)
    try:
        r = client.post(f"{BASE}/assessments/la_demo_deploy/start", json={"stopActive": True},
                        headers={**PRIYA, "Idempotency-Key": f"test-{uuid.uuid4().hex[:12]}"})
        assert r.status_code == 202, r.text
        outbox.dispatch_pending(SessionLocal, limit=100_000)
        sid = r.json()["sessionId"]
        get_lab_agent().write_file(sid, "web.yaml", DEPLOY_YAML)
        out = get_lab_agent().shell(sid, "term-1").run(
            "kubectl apply -f web.yaml && kubectl create service nodeport web --tcp=80:80 --node-port=30080")
        assert out == "deployment.apps/web created\nservice/web created"
        check = client.post(f"{BASE}/assessments/la_demo_deploy/self-check", headers=PRIYA).json()
        assert [t["status"] for t in check["tasks"]] == ["pass"] * 4
        sub = client.post(f"{BASE}/assessments/la_demo_deploy/submit", headers=PRIYA).json()
        assert (sub["score"], sub["totalPoints"]) == (50, 50)
    finally:
        _cleanup(since, "la_demo_deploy")
