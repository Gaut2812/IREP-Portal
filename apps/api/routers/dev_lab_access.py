"""Which lab environments a program or batch may use, and access to company cloud accounts."""
import datetime
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from core.database import get_db
from core.security import PLATFORM_TENANT, require_role
from core.tenant import get_student_for_user, get_trainer_for_user
from models.schema import Batch, College, LabCloudRequest, ReadinessConfig, TrainingProgram
from routers.dev_workspaces import admin, authenticated, identity
from services import lab_cloud, lab_environments, readiness
from services.audit import record_audit
from services.training_scope import assigned_batches
from services.workspace_provider import provider

router = APIRouter(dependencies=[Depends(authenticated)])
trainer = require_role(["trainer"])
student = require_role(["student"])


class Environments(BaseModel):
    environments: list[str] | None = Field(default=None, max_length=20)


@router.get("/environments")
def environments(user=Depends(require_role(["student", "trainer", "irep_admin"])), db: Session = Depends(get_db)):
    if user.role == "student":
        return {"environments": lab_environments.catalogue(lab_environments.allowed(db, get_student_for_user(user, db).batch_id))}
    everything = lab_environments.catalogue(lab_environments.ENVIRONMENTS)
    if user.role == "trainer":
        rows = db.scalars(assigned_batches(get_trainer_for_user(user, db)).order_by(Batch.name)).all()
        return {"environments": everything, "batches": lab_environments.batch_rules(db, rows)}
    programs, found = [], db.scalars(select(TrainingProgram).order_by(TrainingProgram.name)).all()
    known = lab_environments.rules(db, "program", [p.id for p in found])
    for p in found:
        row = known.get(("program", p.id))
        programs.append(dict(id=p.id, name=p.name, custom=row is not None,
                             environments=row.environments if row else list(lab_environments.ENVIRONMENTS)))
    return {"environments": everything, "programs": programs}


@router.put("/environments/batches/{key}")
def set_batch(key: str, body: Environments, user=Depends(trainer), db: Session = Depends(get_db)):
    batch = db.scalar(assigned_batches(get_trainer_for_user(user, db)).where(Batch.id == key))
    if not batch:
        raise HTTPException(404, "Batch unavailable")
    lab_environments.assign(db, user, "batch", key, batch.college_id, body.environments)
    db.commit()
    return {"environments": lab_environments.allowed(db, key)}


@router.put("/environments/programs/{key}")
def set_program(key: str, body: Environments, user=Depends(admin), db: Session = Depends(get_db)):
    if not db.get(TrainingProgram, key):
        raise HTTPException(404, "Program not found")
    lab_environments.assign(db, user, "program", key, PLATFORM_TENANT, body.environments)
    db.commit()
    return {"environments": body.environments or list(lab_environments.ENVIRONMENTS)}


class Weight(BaseModel):
    percent: int = Field(ge=0, le=30, description="Share of approved lab assignments in the readiness score. 0 switches it off.")


@router.get("/readiness")
def lab_weights(user=Depends(admin), db: Session = Depends(get_db)):
    """Off for every college until an administrator decides otherwise."""
    saved = dict(db.execute(select(ReadinessConfig.college_id, ReadinessConfig.weights)).all())
    rows = db.execute(select(College.id, College.name).where(College.id != PLATFORM_TENANT).order_by(College.name))
    return {"colleges": [dict(id=i, name=n, percent=round((saved.get(i) or {}).get(readiness.PRACTICALS, 0) * 100)) for i, n in rows]}


@router.put("/readiness/{college}")
def set_weight(college: str, body: Weight, user=Depends(admin), db: Session = Depends(get_db)):
    if college == PLATFORM_TENANT or not db.get(College, college):
        raise HTTPException(404, "College not found")
    cfg = readiness.set_lab_weight(db, user, college, body.percent / 100)
    db.commit()
    return {"percent": body.percent, "weights": cfg.weights, "version": cfg.version}


STARTERS = Path(__file__).parents[1] / "seed" / "lab_starters"


@router.get("/starters/{lab}", dependencies=[Depends(student)])
def starter(lab: Literal["linux", "net", "ops", "cloud", "sql", "ai", "ml", "tf", "gen"]):
    """The first files of a project in one of the machine labs."""
    root = STARTERS / lab
    return {"files": [dict(path=f.relative_to(root).as_posix(), text=f.read_text(encoding="utf8"))
                      for f in sorted(root.rglob("*")) if f.is_file()]}


class CloudRequest(BaseModel):
    provider: str = Field(max_length=16)
    template: str = Field(max_length=32)
    region: str = Field(max_length=32)
    hours: int
    reason: str = Field(min_length=5, max_length=300)


class Decision(BaseModel):
    approve: bool
    note: str = Field(default="", max_length=300)


class Target(BaseModel):
    project: str = Field(pattern=r"^[A-Za-z0-9_-]{1,100}$")
    session: str = Field(max_length=32)


@router.get("/cloud")
def cloud(user=Depends(require_role(["student", "irep_admin"])), db: Session = Depends(get_db)):
    query = select(LabCloudRequest).order_by(LabCloudRequest.requested_at.desc()).limit(200)
    if user.role == "student":
        rows = db.scalars(query.where(LabCloudRequest.student_id == get_student_for_user(user, db).id))
        return dict(lab_cloud.summary(db), requests=[lab_cloud.view(r) for r in rows])
    return dict(lab_cloud.summary(db), requests=[lab_cloud.view(r) for r in db.scalars(query)], reserved_paise=lab_cloud.reserved(db),
                limit_paise=lab_cloud.settings.LAB_CLOUD_MONTHLY_LIMIT_INR * 100)


@router.post("/cloud")
def ask(body: CloudRequest, user=Depends(student), db: Session = Depends(get_db)):
    st = get_student_for_user(user, db)
    if "cloud" not in lab_environments.allowed(db, st.batch_id):
        raise HTTPException(403, "The Cloud lab is not part of your training program")
    row = lab_cloud.request(db, user, st, **body.model_dump())
    db.commit()
    return lab_cloud.view(row)


@router.post("/cloud/{key}/decision")
def decide(key: str, body: Decision, user=Depends(admin), db: Session = Depends(get_db)):
    row = lab_cloud.find(db, key)
    lab_cloud.decide(db, user, row, body.approve, body.note)
    db.commit()
    return lab_cloud.view(row)


@router.post("/cloud/{key}/end")
def end(key: str, user=Depends(require_role(["student", "irep_admin"])), db: Session = Depends(get_db)):
    row = lab_cloud.find(db, key, get_student_for_user(user, db) if user.role == "student" else None)
    lab_cloud.end(db, user, row)
    db.commit()
    return lab_cloud.view(row)


@router.post("/cloud/{key}/connect")
def connect(key: str, body: Target, user=Depends(student), actor=Depends(identity), runtime=Depends(provider), db: Session = Depends(get_db)):
    """Put fresh temporary credentials into the student's running Cloud workspace. They are not returned or stored."""
    row = lab_cloud.find(db, key, get_student_for_user(user, db))
    seconds = lab_cloud.lease(row)
    row.keys_until = lab_cloud.now() + datetime.timedelta(seconds=seconds)
    record_audit(db, user, "lab.cloud_credentials", "lab_cloud_request", row.id, {"seconds": seconds})
    db.commit()  # The record comes first, and no transaction stays open during the calls below.
    try:
        keys = lab_cloud.assume(row, "irep-" + row.id, seconds)
    except Exception:  # noqa: BLE001 - never pass provider details on
        raise HTTPException(502, "The cloud provider refused the request. Tell your administrator.") from None
    runtime.request("cloud-keys", **actor, **body.model_dump(), keys=dict(keys, region=row.region))
    return {"seconds": seconds, "tag": row.id}
