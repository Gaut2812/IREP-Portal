"""The cloud broker's real AWS calls, against an emulator. Never against a real account.

    docker run -d --rm --name irep-moto-check -p 127.0.0.1:5055:5000 python:3.11-slim \
        sh -c "pip install -q 'moto[server]==5.2.7' && moto_server -H 0.0.0.0 -p 5000"
    LAB_CLOUD_EMULATOR=http://127.0.0.1:5055 venv/Scripts/python -m pytest tests/test_lab_cloud_emulator.py -q

Moto accepts any policy, so this proves the calls and the cleanup. It does not prove that AWS enforces the session policy.
"""
import datetime as dt
import os

import pytest
from pydantic import SecretStr

from core.config import settings
from models.schema import LabCloudRequest
from services import lab_cloud

endpoint = os.environ.get("LAB_CLOUD_EMULATOR", "")
pytestmark = pytest.mark.skipif(not endpoint.startswith("http://127.0.0.1:"), reason="Set LAB_CLOUD_EMULATOR to a local emulator")


@pytest.fixture(autouse=True)
def emulator(monkeypatch):
    monkeypatch.setattr(settings, "LAB_CLOUD_AWS_ENDPOINT", endpoint)
    monkeypatch.setattr(settings, "LAB_CLOUD_AWS_ROLE_ARN", "arn:aws:iam::123456789012:role/irep-lab")
    monkeypatch.setattr(settings, "LAB_CLOUD_AWS_ACCESS_KEY_ID", "broker")
    monkeypatch.setattr(settings, "LAB_CLOUD_AWS_SECRET_ACCESS_KEY", SecretStr("secret"))


def grant(key, template):
    return LabCloudRequest(id=key, template=template, region="ap-south-1", status="active", expires_at=lab_cloud.now() + dt.timedelta(hours=1))


def test_server_is_created_with_temporary_keys_and_removed():
    mine, theirs = grant("a1b2c3d4e5f6", "server"), grant("ffffffffffff", "server")

    def run(row):
        keys = lab_cloud.assume(row, "irep-" + row.id, lab_cloud.lease(row))
        assert keys["aws_session_token"] and keys["aws_access_key_id"].startswith("ASIA")
        ec2 = lab_cloud.session(row.region, keys)("ec2")
        tags = [dict(ResourceType=k, Tags=[dict(Key="irep-request", Value=row.id)]) for k in ("instance", "volume")]
        made = ec2.run_instances(ImageId="ami-12c6146b", InstanceType="t3.micro", MinCount=1, MaxCount=1, TagSpecifications=tags)
        return ec2, made["Instances"][0]["InstanceId"]

    ec2, first = run(mine)
    _, second = run(theirs)
    assert first in lab_cloud.remove_resources(mine)["removed"]
    states = {i["InstanceId"]: i["State"]["Name"] for r in ec2.describe_instances()["Reservations"] for i in r["Instances"]}
    assert states[first] in ("shutting-down", "terminated") and states[second] == "running"
    assert first not in lab_cloud.remove_resources(mine)["removed"]
    lab_cloud.remove_resources(theirs)


def test_buckets_with_old_versions_are_removed():
    row = grant("0123456789ab", "storage")
    s3 = lab_cloud.session(row.region, lab_cloud.assume(row, "irep-" + row.id))("s3")
    place = dict(LocationConstraint=row.region)
    s3.create_bucket(Bucket="irep-0123456789ab-site", CreateBucketConfiguration=place)
    s3.create_bucket(Bucket="irep-other-site", CreateBucketConfiguration=place)
    s3.put_bucket_versioning(Bucket="irep-0123456789ab-site", VersioningConfiguration=dict(Status="Enabled"))
    for text in (b"one", b"two"):
        s3.put_object(Bucket="irep-0123456789ab-site", Key="index.html", Body=text)
    s3.delete_object(Bucket="irep-0123456789ab-site", Key="index.html")
    assert lab_cloud.remove_resources(row) == dict(removed=["irep-0123456789ab-site"])
    assert [b["Name"] for b in s3.list_buckets()["Buckets"]] == ["irep-other-site"]
    s3.delete_bucket(Bucket="irep-other-site")
