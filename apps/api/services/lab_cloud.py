"""Practice on real company cloud accounts (Mode B). Off until an administrator configures a provider.

Safeguards, in order: approved templates and regions only, one open request per student, a cap on hours, a monthly
spending limit that every approval reserves against, approval by IREP staff, temporary AWS credentials that carry a
restricted session policy, and automatic cleanup after the end time. The portal never shows or stores credentials: they
go straight into the student's own workspace.

Limits of this design: AWS IAM cannot cap how many approved instances one session starts. Set the account's EC2 quota low.
The spending limit works on reserved amounts, not on the provider's invoice. Set an AWS Budget as a second line.
"""
import datetime
import json
import logging
import time
import uuid

from fastapi import HTTPException
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from core.config import settings
from models.schema import LabCloudRequest, Student, User
from services.audit import record_audit
from services.notifications import notify_user, notify_users
from services.outbox import on_tick

log = logging.getLogger(__name__)
SIZES = ("t3.micro", "t4g.micro")
PROVIDERS = {"aws": "Amazon Web Services", "azure": "Microsoft Azure", "gcp": "Google Cloud", "oci": "Oracle Cloud"}
# budget_paise is what one hour reserves from the monthly limit. Deliberately above list price.
TEMPLATES = {
    "storage": dict(name="Object storage (S3)", budget_paise=100),
    "server": dict(name="One small Linux server (EC2 " + " or ".join(SIZES) + ")", budget_paise=300),
}
OPEN = ("pending", "active", "cleaning")
now = datetime.datetime.utcnow


def aws_ready() -> bool:
    return bool(settings.LAB_CLOUD_AWS_ROLE_ARN and settings.LAB_CLOUD_AWS_ACCESS_KEY_ID
                and settings.LAB_CLOUD_AWS_SECRET_ACCESS_KEY.get_secret_value())


def providers() -> list[dict]:
    """Say plainly what cannot be used, and why."""
    def state(key):
        if key != "aws":
            return "not_implemented", "No company account is connected. Only its command-line tool works in the lab."
        if not aws_ready():
            return "blocked_by_credentials", "No company AWS account is configured on this server."
        if settings.LAB_CLOUD_MONTHLY_LIMIT_INR <= 0:
            return "blocked_by_limit", "The monthly spending limit is 0."
        return "ready", ""
    return [dict(key=k, name=name, **dict(zip(("state", "detail"), state(k)))) for k, name in PROVIDERS.items()]


def regions():
    return [r.strip() for r in settings.LAB_CLOUD_REGIONS.split(",") if r.strip()]


def reserved(db: Session) -> int:
    """Paise reserved this month by approved requests."""
    first = now().replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return db.scalar(select(func.coalesce(func.sum(LabCloudRequest.budget_paise), 0)).where(
        LabCloudRequest.decided_at >= first, LabCloudRequest.status.in_(("active", "cleaning", "cleaned"))))


def view(row: LabCloudRequest) -> dict:
    stamp = lambda t: t.isoformat() + "Z" if t else None  # noqa: E731
    return dict(id=row.id, student=row.student_id, batch=row.batch_id, provider=row.provider, template=row.template,
                region=row.region, hours=row.hours, budget_paise=row.budget_paise, reason=row.reason, status=row.status,
                note=row.note, requested_at=stamp(row.requested_at), expires_at=stamp(row.expires_at),
                cleaned_at=stamp(row.cleaned_at), cleanup=row.cleanup)


def summary(db: Session) -> dict:
    return dict(providers=providers(), regions=regions(), max_hours=settings.LAB_CLOUD_MAX_HOURS,
                templates=[dict(key=k, **v) for k, v in TEMPLATES.items()])


def request(db: Session, user, student: Student, provider: str, template: str, region: str, hours: int, reason: str):
    state = next((p for p in providers() if p["key"] == provider), None)
    if not state or state["state"] != "ready":
        raise HTTPException(409, state["detail"] if state else "Unknown provider")
    if template not in TEMPLATES or region not in regions() or not 1 <= hours <= settings.LAB_CLOUD_MAX_HOURS:
        raise HTTPException(422, "Choose an approved template, region and number of hours")
    if db.scalar(select(LabCloudRequest.id).where(LabCloudRequest.student_id == student.id, LabCloudRequest.status.in_(OPEN))):
        raise HTTPException(409, "You already have an open cloud request")
    row = LabCloudRequest(id=uuid.uuid4().hex[:12], college_id=student.college_id, student_id=student.id, batch_id=student.batch_id,
                          provider=provider, template=template, region=region, hours=hours, reason=reason, status="pending",
                          budget_paise=hours * TEMPLATES[template]["budget_paise"], requested_at=now())
    db.add(row)
    record_audit(db, user, "lab.cloud_requested", "lab_cloud_request", row.id, {"template": template, "region": region, "hours": hours})
    staff = db.scalars(select(User.id).where(User.role.in_(("irep_admin", "super_admin")), User.is_active.is_(True)))
    notify_users(db, list(staff), "Cloud access request", f"{TEMPLATES[template]['name']} for {hours} h. Approval needed.",
                 title_ta="கிளவுட் அணுகல் கோரிக்கை", link="/admin/labs")
    return row


def find(db: Session, key: str, student: Student | None = None) -> LabCloudRequest:
    row = db.get(LabCloudRequest, key, with_for_update=True)
    if row is None or student and row.student_id != student.id:
        raise HTTPException(404, "Request not found")
    return row


def tell(db: Session, row: LabCloudRequest, title: str, title_ta: str, body: str):
    user_id = db.scalar(select(Student.user_id).where(Student.id == row.student_id))
    notify_user(db, user_id, title, body, title_ta=title_ta, link="/student/labs")


def decide(db: Session, user, row: LabCloudRequest, approve: bool, note: str):
    if row.status != "pending":
        raise HTTPException(409, "Already decided")
    if approve:
        if next(p for p in providers() if p["key"] == row.provider)["state"] != "ready":
            raise HTTPException(409, "The cloud account is not configured")
        limit, total = settings.LAB_CLOUD_MONTHLY_LIMIT_INR * 100, reserved(db) + row.budget_paise
        if total > limit:
            raise HTTPException(409, "This would exceed the monthly cloud spending limit")
        if total >= limit * 0.8:
            notify_user(db, user.sub, "Cloud spending limit nearly used", f"₹{total / 100:.0f} of ₹{limit / 100:.0f} is reserved this month.",
                        title_ta="கிளவுட் செலவு வரம்பு நெருங்குகிறது", link="/admin/labs")
    row.status, row.note = ("active" if approve else "denied"), note or None
    row.decided_by, row.decided_at = user.sub, now()
    if approve:
        row.expires_at = now() + datetime.timedelta(hours=row.hours)
    record_audit(db, user, "lab.cloud_approved" if approve else "lab.cloud_denied", "lab_cloud_request", row.id,
                 {"budget_paise": row.budget_paise, "hours": row.hours}, college_id=row.college_id)
    tell(db, row, "Cloud access approved" if approve else "Cloud access declined",
         "கிளவுட் அணுகல் அனுமதிக்கப்பட்டது" if approve else "கிளவுட் அணுகல் மறுக்கப்பட்டது",
         note or ("Open your Cloud lab and choose Connect." if approve else ""))


def end(db: Session, user, row: LabCloudRequest):
    if row.status not in ("pending", "active"):
        raise HTTPException(409, "Already ended")
    row.status = "cleaning" if row.status == "active" else "denied"
    row.expires_at = now()
    record_audit(db, user, "lab.cloud_ended", "lab_cloud_request", row.id, college_id=row.college_id)


def policy(row: LabCloudRequest) -> str:
    """What one student's credentials can do: only their own tagged server, or buckets with their own prefix."""
    here = {"aws:RequestedRegion": row.region}
    if row.template == "storage":
        arn = f"arn:aws:s3:::irep-{row.id}-*"
        rules = [dict(Action=["s3:CreateBucket", "s3:DeleteBucket", "s3:ListBucket", "s3:GetBucketLocation", "s3:PutBucketTagging",
                              "s3:PutBucketVersioning", "s3:GetBucketVersioning", "s3:PutLifecycleConfiguration"], Resource=arn),
                 dict(Action=["s3:PutObject", "s3:GetObject", "s3:DeleteObject", "s3:AbortMultipartUpload"], Resource=arn + "/*")]
    else:
        ec2 = "arn:aws:ec2:*:*:"
        tag = {"aws:RequestTag/irep-request": row.id}
        mine = {"aws:ResourceTag/irep-request": row.id}
        rules = [
            dict(Action=["ec2:Describe*"], Resource="*", Condition={"StringEquals": here}),
            dict(Action="ec2:RunInstances", Resource=ec2 + "instance/*",
                 Condition={"StringEquals": {**here, **tag, "ec2:InstanceType": list(SIZES)}}),
            dict(Action="ec2:RunInstances", Resource=ec2 + "volume/*",
                 Condition={"StringEquals": {**here, **tag}, "NumericLessThanEquals": {"ec2:VolumeSize": "10"}}),
            dict(Action="ec2:RunInstances", Resource=[ec2 + k for k in ("network-interface/*", "security-group/*", "subnet/*")]
                 + ["arn:aws:ec2:*::image/*"], Condition={"StringEquals": here}),
            dict(Action="ec2:CreateTags", Resource=[ec2 + "instance/*", ec2 + "volume/*"],
                 Condition={"StringEquals": {**tag, "ec2:CreateAction": "RunInstances"}}),
            dict(Action=["ec2:StartInstances", "ec2:StopInstances", "ec2:RebootInstances", "ec2:TerminateInstances"],
                 Resource=ec2 + "instance/*", Condition={"StringEquals": {**here, **mine}}),
        ]
    return json.dumps(dict(Version="2012-10-17", Statement=[dict(Effect="Allow", **r) for r in rules]), separators=(",", ":"))


def hosts(db: Session, student_id: str) -> list[str]:
    """Internet hosts a workspace may reach while its cloud request is active."""
    row = db.scalar(select(LabCloudRequest).filter_by(student_id=student_id, status="active"))
    if not row or row.expires_at <= now():
        return []
    s3 = f"s3.{row.region}.amazonaws.com"
    return [f"sts.{row.region}.amazonaws.com", s3, "*." + s3] if row.template == "storage" else [
        f"sts.{row.region}.amazonaws.com", f"ec2.{row.region}.amazonaws.com"]


def session(region: str, keys: dict | None = None):
    import boto3  # Only servers with a cloud account need it at run time.
    keys = keys or dict(aws_access_key_id=settings.LAB_CLOUD_AWS_ACCESS_KEY_ID,
                        aws_secret_access_key=settings.LAB_CLOUD_AWS_SECRET_ACCESS_KEY.get_secret_value())
    made = boto3.Session(region_name=region, **keys)
    return lambda name: made.client(name, endpoint_url=settings.LAB_CLOUD_AWS_ENDPOINT or None)


def assume(row: LabCloudRequest, name: str, seconds: int = 3600, limited: bool = True) -> dict:
    extra = dict(Policy=policy(row)) if limited else {}
    reply = session(row.region)("sts").assume_role(RoleArn=settings.LAB_CLOUD_AWS_ROLE_ARN, RoleSessionName=name,
                                                   DurationSeconds=seconds, **extra)["Credentials"]
    return dict(aws_access_key_id=reply["AccessKeyId"], aws_secret_access_key=reply["SecretAccessKey"],
                aws_session_token=reply["SessionToken"])


def lease(row: LabCloudRequest) -> int:
    """Seconds the next credentials may live: never past the end time. AWS allows 900 seconds at least."""
    left = int((row.expires_at - now()).total_seconds()) if row.status == "active" else 0
    if left < 900:
        raise HTTPException(409, "This cloud access has ended or ends within 15 minutes")
    return min(3600, left)


def remove_resources(row: LabCloudRequest) -> dict:
    """Delete everything this request made. Safe to repeat."""
    client = session(row.region, assume(row, "irep-cleanup", 900, limited=False))
    if row.template == "server":
        ec2 = client("ec2")
        found = [i["InstanceId"] for page in ec2.get_paginator("describe_instances").paginate(Filters=[
            dict(Name="tag:irep-request", Values=[row.id]),
            dict(Name="instance-state-name", Values=["pending", "running", "stopping", "stopped"])])
            for r in page["Reservations"] for i in r["Instances"]]
        if found:
            ec2.terminate_instances(InstanceIds=found)
        disks = [v["VolumeId"] for page in ec2.get_paginator("describe_volumes").paginate(Filters=[
            dict(Name="tag:irep-request", Values=[row.id])]) for v in page["Volumes"] if v["State"] == "available"]
        for disk in disks:
            ec2.delete_volume(VolumeId=disk)
        return dict(removed=found + disks)
    s3 = client("s3")
    removed = [b["Name"] for b in s3.list_buckets()["Buckets"] if b["Name"].startswith(f"irep-{row.id}-")]
    for bucket in removed:
        for page in s3.get_paginator("list_object_versions").paginate(Bucket=bucket):
            old = [dict(Key=o["Key"], VersionId=o["VersionId"]) for o in page.get("Versions", []) + page.get("DeleteMarkers", [])]
            if old:
                s3.delete_objects(Bucket=bucket, Delete=dict(Objects=old))
        s3.delete_bucket(Bucket=bucket)
    return dict(removed=removed)


def sweep(session_factory) -> dict:
    """End expired access and remove its resources. Repeats until nothing is left and no credentials are alive."""
    done = failed = 0
    with session_factory() as db:
        ids = list(db.scalars(select(LabCloudRequest.id).where(
            (LabCloudRequest.status == "cleaning") | ((LabCloudRequest.status == "active") & (LabCloudRequest.expires_at <= now())))))
    for key in ids:
        with session_factory() as db:
            row = db.get(LabCloudRequest, key)
            if row.status == "active":
                row.status = "cleaning"
                record_audit(db, None, "lab.cloud_expired", "lab_cloud_request", row.id, college_id=row.college_id)
                db.commit()
            try:
                result = remove_resources(row)  # Outside any open write.
            except Exception as exc:  # noqa: BLE001 - reported to staff and tried again on the next sweep
                log.warning("Cloud cleanup of %s failed: %s", key, type(exc).__name__)
                result, failed = dict(error=type(exc).__name__), failed + 1
            row.cleanup = dict(result, at=now().isoformat() + "Z", removed=((row.cleanup or {}).get("removed", []) + result.get("removed", []))[-50:])
            if not result.get("error") and not result["removed"] and (row.keys_until is None or row.keys_until <= now()):
                row.status, row.cleaned_at, done = "cleaned", now(), done + 1
                record_audit(db, None, "lab.cloud_cleaned", "lab_cloud_request", row.id, {"removed": row.cleanup["removed"]}, college_id=row.college_id)
                tell(db, row, "Cloud access ended", "கிளவுட் அணுகல் முடிந்தது", "Your cloud resources were removed.")
            db.commit()
    return dict(checked=len(ids), cleaned=done, failed=failed)


_last = 0.0


def _tick(session_factory) -> None:
    """Development only: production runs irep.labs.cloud_sweep every 5 minutes."""
    global _last
    if time.monotonic() - _last > 60:
        _last = time.monotonic()
        sweep(session_factory)


on_tick("labs.cloud_sweep", _tick)
