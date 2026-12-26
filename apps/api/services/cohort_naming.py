"""Canonical IREP cohort labels and references. Batch IDs never change."""
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from models.schema import Batch

AUTO_COHORT = "IREP Learning Group"
AUTO_NAMES = (AUTO_COHORT, "IREP Cohort")
YEAR = "2026-27"
# Reserved numbers match the six original demo groups. Keep these available
# even before a local operator runs the explicit rename command.
DEMO_NAMES = {
    "bat_it_s4_ita": ("IT-A", "col_demo_001", 1),
    "bat_aids_s5_aids": ("AI&DS", "col_demo_001", 2),
    "bat_cse_s5_csea": ("CSE-A", "col_demo_001", 3),
    "bat_cse_s5_cseb": ("CSE-B", "col_demo_001", 4),
    "bat_cyb_s5_cyber": ("Cyber", "col_demo_001", 5),
    "batch_fictional_foundations": ("DEMO-FND", "irep_platform", 6),
}
_PATTERN = re.compile(r"IREP (?:Learning Group|Cohort) (\d{2,})", re.IGNORECASE)


def cohort_name(number: int) -> str:
    return f"IREP Learning Group {number:02d}"


def cohort_number(name: str) -> int | None:
    match = _PATTERN.fullmatch(name)
    return int(match.group(1)) if match and int(match.group(1)) > 0 else None


def cohort_reference(name: str, academic_year: str) -> str | None:
    number = cohort_number(name)
    if number is None or not re.fullmatch(r"\d{4}-\d{2}", academic_year):
        return None
    return f"IREP-LG-{academic_year[:4]}-{number:03d}"


def group_label(batch: Batch) -> str:
    legacy = DEMO_NAMES.get(batch.id)
    if legacy and legacy[1] == batch.college_id and batch.academic_year == YEAR:
        if batch.short_name == legacy[0] or cohort_number(batch.short_name) == legacy[2]:
            return cohort_name(legacy[2])
    number = cohort_number(batch.short_name)
    return cohort_name(number) if number is not None else batch.name


def group_reference(batch: Batch) -> str:
    return cohort_reference(group_label(batch), batch.academic_year) or batch.id


def group_names(db: Session, scope) -> dict[str, str]:
    return {batch.id: group_label(batch) for batch in db.scalars(select(Batch).where(scope))}


def next_cohort_name(db: Session, academic_year: str) -> str:
    """Call under the reserved training-branch write lock."""
    numbers = [
        cohort_number(name)
        for name in db.scalars(select(Batch.short_name).where(Batch.academic_year == academic_year))
    ]
    floor = len(DEMO_NAMES) if academic_year == YEAR else 0
    return cohort_name(max([floor, *(n for n in numbers if n is not None)]) + 1)
