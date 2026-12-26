"""Lab environments per program and batch, automatic assignment checks, and company cloud access."""
import datetime as dt
import json

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from pydantic import SecretStr

from core.config import settings
from core.database import SessionLocal
from core.security import create_access_token
from main import app
from models.schema import AuditLog, LabCloudRequest, LabEnvironmentRule, LabPractical, LabPracticalWork, OutboxEvent
from services import lab_cloud
from services.workspace_provider import provider

client = TestClient(app)
base = "/api/v1/dev/labs"


def auth(sub, role, college="col_demo_001"):
    return {"Authorization": "Bearer " + create_access_token(dict(sub=sub, role=role, college_id=college, name="Demo"))}


trainer, other = auth("usr_arun_01", "trainer"), auth("usr_other_trainer", "trainer", "col_other_999")
student, classmate = auth("usr_priya_01", "student"), auth("usr_other_99", "student", "col_other_999")


@pytest.fixture
def staff():
    from sqlalchemy import select
    from models.schema import User
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == "staff@irep.demo"))
        return auth(user.id, "irep_admin", user.college_id)


class Manager:
    """Stands in for the workspace manager and records what the API asks of it."""
    calls = []
    output = "8\n"

    def request(self, action, **data):
        self.calls.append((action, data))
        if action == "verify":
            return {"results": [dict(code=0, output=self.output, seconds=0.1) for _ in data["commands"]]}
        return {"state": "Running"}


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    began = dt.datetime.utcnow()
    with SessionLocal() as db:
        if db.query(LabEnvironmentRule).count() or db.query(LabCloudRequest).filter(LabCloudRequest.status != "cleaned").count():
            pytest.skip("This database holds real environment rules or cloud requests")
    Manager.calls = []
    monkeypatch.setitem(app.dependency_overrides, provider, Manager)
    yield
    with SessionLocal() as db:  # Only what this test made.
        for model in (LabPracticalWork, LabPractical, LabEnvironmentRule, LabCloudRequest):
            db.query(model).filter(model.created_at >= began).delete()
        db.commit()


def batch():
    return client.get(base + "/projects", headers=student).json()["batch"]


def start(profile, lab, headers=student, **meta):
    fields = dict(name="x", lab=lab, mode="Code Editor", tech="Bash", runtime="Virtual Machine", **meta)
    return client.post(base + "/workspaces/start", headers=headers, json=dict(project="p", profile=profile, meta=fields))


def practical(**extra):
    return dict(dict(batch=batch(), title="Disk use", lab="linux", tech="Bash", program="x", runtime="", due=str(dt.date.today()),
                     difficulty="Beginner", instructions="Do it.", criteria="Works.", files=[]), **extra)


def test_batch_rule_limits_environments_and_is_enforced_at_start(staff):
    key = batch()
    assert len(client.get(base + "/environments", headers=student).json()["environments"]) == 10
    assert start("linux", "linux").status_code == 200
    url = f"{base}/environments/batches/{key}"
    assert client.put(url, headers=student, json=dict(environments=["web"])).status_code == 403
    assert client.put(url, headers=other, json=dict(environments=["web"])).status_code == 404
    assert client.put(url, headers=trainer, json=dict(environments=["nope"])).status_code == 422
    assert client.put(url, headers=trainer, json=dict(environments=["web", "network"])).status_code == 200
    assert [e["key"] for e in client.get(base + "/environments", headers=student).json()["environments"]] == ["web", "network"]
    assert start("linux", "linux").status_code == 403
    assert start("devops", "net").status_code == 403, "a permitted lab name does not open another image"
    assert start("network", "net").status_code == 200
    # An assignment opens its own lab, for its own batch.
    task = client.post(base + "/projects", headers=trainer, json=practical()).json()["id"]
    assert start("linux", "linux", assignment=task).status_code == 200
    assert start("devops", "ops", assignment=task).status_code == 403
    assert client.put(url, headers=trainer, json=dict(environments=None)).status_code == 200
    assert start("linux", "linux").status_code == 200
    with SessionLocal() as db:
        assert db.query(AuditLog).filter_by(action="lab.environments_set", entity_id=key).count() >= 2


def test_program_rules_are_for_staff(staff):
    rows = client.get(base + "/environments", headers=staff).json()["programs"]
    assert client.put(base + "/environments/programs/none", headers=staff, json=dict(environments=["web"])).status_code == 404
    assert client.put(base + "/environments/programs/none", headers=trainer, json=dict(environments=["web"])).status_code == 403
    if rows:
        url = f"{base}/environments/programs/{rows[0]['id']}"
        assert client.put(url, headers=staff, json=dict(environments=["cloud"])).json()["environments"] == ["cloud"]


def test_checks_run_in_the_workspace_and_expected_values_stay_private():
    body = practical(checks=[dict(name="Counts files", command="ls | wc -l", expected="8"),
                             dict(name="Has a report", command="cat report", expected="done")])
    key = client.post(base + "/projects", headers=trainer, json=body).json()["id"]
    url = f"{base}/projects/{key}"
    row = client.get(base + "/projects", headers=student).json()["assignments"][-1]
    assert row["checks"] == ["Counts files", "Has a report"] and "wc -l" not in json.dumps(row)
    assert client.post(url + "/start", headers=student).status_code == 200
    assert client.post(url + "/check", headers=student, json=dict(project="p")).status_code == 409
    assert client.post(url + "/check", headers=classmate, json=dict(project="p", session="s")).status_code == 404
    seen = client.post(url + "/check", headers=student, json=dict(project="p", session="s")).json()["results"]
    assert [r["ok"] for r in seen] == [True, False]
    assert Manager.calls[-1][1]["commands"] == ["ls | wc -l", "cat report"]
    work = dict(project="p", session="s", name="n", description="d", outcomes="o", files=[dict(path="a.txt", text="hi")])
    sent = client.post(url + "/submit", headers=student, json=work).json()
    board = client.get(base + "/projects", headers=trainer).json()["progress"]
    board = next(p for p in board if p["assignment"] == key)
    assert board["versions"][0]["results"][1]["ok"] is False
    full = client.get(f"{url}/{board['student']}/{sent['id']}", headers=trainer).json()
    assert full["files"] == work["files"] and full["results"][0]["output"] == "8\n"
    with SessionLocal() as db:  # Saved, not held in this process.
        assert db.get(LabPracticalWork, sent["id"]).files_key


def test_machine_labs_have_starters():
    for lab in ("linux", "net", "ops", "cloud"):
        files = client.get(f"{base}/starters/{lab}", headers=student).json()["files"]
        assert "README.md" in [f["path"] for f in files] and all(f["text"].strip() for f in files)
    paths = {lab: [f["path"] for f in client.get(f"{base}/starters/{lab}", headers=student).json()["files"]] for lab in ("sql", "ai")}
    assert "01-company.sql" in paths["sql"] and "train.py" in paths["ai"]
    assert client.get(base + "/starters/other", headers=student).status_code == 422
    assert client.get(base + "/starters/linux", headers=trainer).status_code == 403


# --- Company cloud accounts -------------------------------------------------------------------------------------------
ask = dict(provider="aws", template="storage", region="ap-south-1", hours=2, reason="Static site practice")


@pytest.fixture
def account(monkeypatch):
    monkeypatch.setattr(settings, "LAB_CLOUD_AWS_ROLE_ARN", "arn:aws:iam::123456789012:role/irep-lab")
    monkeypatch.setattr(settings, "LAB_CLOUD_AWS_ACCESS_KEY_ID", "broker")
    monkeypatch.setattr(settings, "LAB_CLOUD_AWS_SECRET_ACCESS_KEY", SecretStr("secret"))
    monkeypatch.setattr(settings, "LAB_CLOUD_MONTHLY_LIMIT_INR", 5)


def test_unconfigured_clouds_are_reported_as_blocked():
    states = {p["key"]: p["state"] for p in client.get(base + "/cloud", headers=student).json()["providers"]}
    assert states == dict(aws="blocked_by_credentials", azure="not_implemented", gcp="not_implemented", oci="not_implemented")
    assert client.post(base + "/cloud", headers=student, json=ask).status_code == 409


def test_cloud_request_approval_limits_keys_and_cleanup(account, staff, monkeypatch):
    for change in (dict(region="us-east-1"), dict(hours=9), dict(template="gpu")):
        assert client.post(base + "/cloud", headers=student, json=dict(ask, **change)).status_code == 422
    row = client.post(base + "/cloud", headers=student, json=ask).json()
    url = f"{base}/cloud/{row['id']}"
    assert client.post(base + "/cloud", headers=student, json=ask).status_code == 409, "one open request per student"
    target = dict(project="p", session="s")
    assert client.post(url + "/connect", headers=student, json=target).status_code == 409, "not approved yet"
    assert client.post(url + "/decision", headers=student, json=dict(approve=True)).status_code == 403
    assert client.post(url + "/decision", headers=trainer, json=dict(approve=True)).status_code == 403
    start("cloud", "cloud")
    assert Manager.calls[-1][1]["hosts"] == []
    assert client.post(url + "/decision", headers=staff, json=dict(approve=True)).json()["status"] == "active"
    assert client.post(url + "/decision", headers=staff, json=dict(approve=True)).status_code == 409
    start("cloud", "cloud")
    assert "s3.ap-south-1.amazonaws.com" in Manager.calls[-1][1]["hosts"]
    start("linux", "linux")
    assert Manager.calls[-1][1]["hosts"] == [], "only the Cloud lab reaches the cloud"

    secret = dict(aws_access_key_id="ASIA", aws_secret_access_key="very-secret", aws_session_token="t")
    monkeypatch.setattr(lab_cloud, "assume", lambda *a, **k: secret)
    reply = client.post(url + "/connect", headers=student, json=target)
    assert reply.status_code == 200 and "very-secret" not in reply.text
    assert Manager.calls[-1][0] == "cloud-keys" and Manager.calls[-1][1]["keys"]["aws_secret_access_key"] == "very-secret"
    assert client.post(url + "/connect", headers=classmate, json=target).status_code == 404
    with SessionLocal() as db:
        kept = [json.dumps(r.detail) for r in db.query(AuditLog).filter_by(entity_id=row["id"])] + [
            json.dumps(r.payload) for r in db.query(OutboxEvent).filter_by(entity_id=row["id"])]
        assert len(kept) >= 3 and "very-secret" not in "".join(kept)
        db.get(LabCloudRequest, row["id"]).expires_at = lab_cloud.now()
        db.commit()
    assert client.post(url + "/connect", headers=student, json=target).status_code == 409

    # Cleanup is repeated until nothing is found and the last credentials have ended.
    found = [Exception("offline"), dict(removed=["irep-bucket"]), dict(removed=[]), dict(removed=[])]

    def remove(_):
        step = found.pop(0)
        if isinstance(step, Exception):
            raise step
        return step
    monkeypatch.setattr(lab_cloud, "remove_resources", remove)
    states = []
    for turn in range(4):
        if turn == 3:
            with SessionLocal() as db:
                db.get(LabCloudRequest, row["id"]).keys_until = lab_cloud.now()
                db.commit()
        lab_cloud.sweep(SessionLocal)
        states.append(client.get(base + "/cloud", headers=student).json()["requests"][0]["status"])
    assert states == ["cleaning", "cleaning", "cleaning", "cleaned"]


def test_monthly_spending_limit_blocks_approval(account, staff):
    first = client.post(base + "/cloud", headers=student, json=dict(ask, hours=4)).json()
    url = f"{base}/cloud/{first['id']}/"
    assert client.post(url + "decision", headers=staff, json=dict(approve=True)).status_code == 200  # Rs 4 of 5
    assert client.post(url + "end", headers=student).json()["status"] == "cleaning"
    with SessionLocal() as db:
        db.get(LabCloudRequest, first["id"]).status = "cleaned"
        db.commit()
    second = client.post(base + "/cloud", headers=student, json=ask).json()
    refused = client.post(f"{base}/cloud/{second['id']}/decision", headers=staff, json=dict(approve=True))
    assert refused.status_code == 409 and "spending limit" in refused.text


@pytest.mark.parametrize("template", ["storage", "server"])
def test_session_policy_is_small_and_scoped(template):
    row = LabCloudRequest(id="a" * 12, template=template, region="ap-south-1", status="active",
                          expires_at=lab_cloud.now() + dt.timedelta(minutes=30))
    text = lab_cloud.policy(row)
    assert len(text) <= 2048, "AWS refuses longer session policies"
    for rule in json.loads(text)["Statement"]:
        actions = [rule["Action"]] if isinstance(rule["Action"], str) else rule["Action"]
        assert "*" not in actions and not any(a.startswith(("iam:", "s3:*", "ec2:*")) for a in actions)
        assert "a" * 12 in json.dumps(rule) or rule["Condition"]["StringEquals"]["aws:RequestedRegion"] == "ap-south-1"
    assert 900 <= lab_cloud.lease(row) <= 1800
    row.expires_at = lab_cloud.now() + dt.timedelta(minutes=5)
    with pytest.raises(HTTPException):
        lab_cloud.lease(row)


def test_readiness_share_is_an_administrators_decision(staff):
    from models.schema import AuditLog, ReadinessConfig
    from services import readiness

    url = "/api/v1/dev/labs/readiness"
    with SessionLocal() as db:
        saved = readiness.get_config(db, "col_demo_001")
        before = (saved in db, dict(saved.weights), saved.version)
    for who in (student, trainer):
        assert client.put(url + "/col_demo_001", headers=who, json=dict(percent=10)).status_code == 403
    try:
        rows = client.get(url, headers=staff)
        assert rows.status_code == 200, rows.text
        assert {r["id"]: r["percent"] for r in rows.json()["colleges"]}["col_demo_001"] == 0  # Off until somebody decides.
        assert client.put(url + "/col_demo_001", headers=staff, json=dict(percent=31)).status_code == 422
        assert client.put(url + "/col_nowhere", headers=staff, json=dict(percent=10)).status_code == 404
        weights = client.put(url + "/col_demo_001", headers=staff, json=dict(percent=10)).json()["weights"]
        assert weights["virtual_labs"] == 0.1 and abs(sum(weights.values()) - 1) < 1e-4
        assert "virtual_labs" not in client.put(url + "/col_demo_001", headers=staff, json=dict(percent=0)).json()["weights"]
        with SessionLocal() as db:
            assert db.query(AuditLog).filter_by(action="readiness.lab_weight_set").count() >= 2
    finally:
        with SessionLocal() as db:
            row = db.query(ReadinessConfig).filter_by(college_id="col_demo_001").first()
            if row and before[0]:
                row.weights, row.version = before[1], before[2]
            elif row:
                db.delete(row)
            db.query(AuditLog).filter_by(action="readiness.lab_weight_set").delete()
            db.commit()
