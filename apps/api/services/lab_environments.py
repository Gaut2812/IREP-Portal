"""The ten lab environments, and who may open them.

A program rule (set by IREP staff) or a batch rule (set by the batch's trainer) narrows the list. The batch rule wins.
The API checks this again when a workspace starts, so hiding a card in the browser is not the protection.
"""
import datetime
import uuid

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from models.schema import Batch, LabEnvironmentRule, LabPractical, ProgramBatch, Student
from services.audit import record_audit

# key: (name, labs in the web client, workspace images)
ENVIRONMENTS = {
    "programming": ("Programming", ("py", "java", "cpp", "dsa"), ("python", "notebook", "web", "java", "cpp")),
    "web": ("Web Development", ("full", "web"), ("web",)),
    "data": ("Data Science", ("data", "analytics"), ("notebook", "python")),
    "ai": ("AI and Machine Learning", ("ai", "ml", "gen"), ("notebook", "torch", "tensorflow", "web")),
    "deep": ("Deep Learning and GPU", ("deep",), ("torch", "tensorflow", "notebook")),
    "sql": ("Database and SQL", ("sql",), ("python", "database")),
    "linux": ("Linux Administration", ("linux",), ("linux",)),
    "cloud": ("Cloud Computing", ("cloud",), ("cloud",)),
    "devops": ("DevOps", ("ops",), ("devops",)),
    "network": ("Networking", ("net",), ("network",)),
}
LAB_ENVIRONMENT = {lab: key for key, (_, labs, _) in ENVIRONMENTS.items() for lab in labs}


def rule(db: Session, scope: str, scope_id: str | None):
    return db.scalar(select(LabEnvironmentRule).filter_by(scope=scope, scope_id=scope_id)) if scope_id else None


def rules(db: Session, scope: str, ids) -> dict:
    return {(r.scope, r.scope_id): r for r in db.scalars(select(LabEnvironmentRule).where(LabEnvironmentRule.scope == scope, LabEnvironmentRule.scope_id.in_(list(ids))))}


def allowed(db: Session, batch_id: str | None) -> list[str]:
    program = db.scalar(select(ProgramBatch.program_id).where(ProgramBatch.batch_id == batch_id)) if batch_id else None
    row = rule(db, "batch", batch_id) or rule(db, "program", program)
    return [k for k in ENVIRONMENTS if row is None or k in row.environments]


def catalogue(keys) -> list[dict]:
    return [dict(key=k, name=ENVIRONMENTS[k][0], labs=ENVIRONMENTS[k][1], profiles=ENVIRONMENTS[k][2]) for k in keys]


def require(db: Session, student: Student, lab: str | None, profile: str, assignment: str | None):
    """Refuse an environment the student's program does not include. A trainer's assignment opens its own lab."""
    keys = set(allowed(db, student.batch_id))
    if assignment:
        practical = db.get(LabPractical, assignment)
        if practical and practical.batch_id == student.batch_id:
            keys.add(LAB_ENVIRONMENT.get(practical.brief.get("lab")))
    key = LAB_ENVIRONMENT.get(lab)
    fits = profile in ENVIRONMENTS[key][2] if key in keys else False
    if lab is None:  # Older clients send no lab.
        fits = any(profile in ENVIRONMENTS[k][2] for k in keys if k)
    if not fits:
        raise HTTPException(403, "This lab is not part of your training program. Ask your trainer.")


def assign(db: Session, user, scope: str, scope_id: str, college_id: str, environments: list[str] | None):
    """None removes the rule."""
    row = rule(db, scope, scope_id)
    if environments is None:
        if row:
            db.delete(row)
    else:
        if not environments or set(environments) - set(ENVIRONMENTS):
            raise HTTPException(422, "Choose at least one known environment")
        if row is None:
            row = LabEnvironmentRule(id="ler_" + uuid.uuid4().hex[:20], college_id=college_id, scope=scope, scope_id=scope_id)
            db.add(row)
        row.environments = [k for k in ENVIRONMENTS if k in environments]
        row.updated_by, row.updated_at = user.sub, datetime.datetime.utcnow()
    record_audit(db, user, "lab.environments_set", scope, scope_id, {"environments": environments}, college_id=college_id)


def batch_rules(db: Session, batches: list[Batch]) -> list[dict]:
    """Two queries, however many batches there are."""
    ids = [b.id for b in batches]
    program = dict(db.execute(select(ProgramBatch.batch_id, ProgramBatch.program_id).where(ProgramBatch.batch_id.in_(ids))).all())
    known = rules(db, "batch", ids) | rules(db, "program", program.values())
    out = []
    for b in batches:
        own = known.get(("batch", b.id))
        row = own or known.get(("program", program.get(b.id)))
        out.append(dict(id=b.id, name=b.name, environments=[k for k in ENVIRONMENTS if row is None or k in row.environments], custom=own is not None))
    return out
