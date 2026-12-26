"""Rename the six known demo cohorts without moving learners or resetting data.

Run from apps/api using the original local venv and .env. Dry run by default.
Stop the API and back up the original database before applying.
"""
import argparse

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from core.database import SessionLocal
from models.schema import Batch, College, Student
from seed.repair_demo_profiles import local_demo_database
from services.cohort_naming import DEMO_NAMES, YEAR, cohort_name, cohort_number, cohort_reference


def rename_demo_cohorts(db: Session, *, apply: bool = False) -> list[dict]:
    college = db.get(College, "col_demo_001")
    if college is None or college.code != "DEC":
        raise RuntimeError("Original demo college identity not found; no changes made")
    plan = []
    for batch_id, (old, owner, number) in DEMO_NAMES.items():
        batch = db.get(Batch, batch_id)
        if batch is None:
            continue
        new = cohort_name(number)
        if (batch.college_id != owner or batch.academic_year != YEAR
                or (batch.short_name != old and cohort_number(batch.short_name) != number)):
            raise RuntimeError(f"Unexpected cohort identity for {batch_id}; no changes made")
        conflict = db.scalar(select(Batch.id).where(
            Batch.id != batch_id, Batch.academic_year == YEAR,
            func.lower(Batch.short_name) == new.lower(),
        ).limit(1))
        if conflict:
            raise RuntimeError(f"Reference already belongs to {conflict}; no changes made")
        students = list(db.scalars(select(Student).where(Student.batch_id == batch_id)))
        changed = batch.short_name != new or batch.name != new or any(s.batch_name != new for s in students)
        plan.append((batch, students, new, changed))
    result = []
    for batch, students, new, changed in plan:
        result.append({"id": batch.id, "from": batch.short_name, "to": new,
                       "reference": cohort_reference(new, YEAR), "students": len(students), "changed": changed})
        if apply and changed:
            batch.name = batch.short_name = new
            for student in students:
                student.batch_name = new
    if apply:
        db.flush()
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", help="Apply the reviewed names to the original local demo database")
    args = parser.parse_args()
    local_demo_database()
    with SessionLocal.begin() as db:
        rows = rename_demo_cohorts(db, apply=args.apply)
        for row in rows:
            print(f"{row['from']} -> {row['to']} ({row['reference']}) | {row['students']} students")
        print(f"{'Applied' if args.apply else 'Dry run'}: {sum(row['changed'] for row in rows)} cohort(s) to rename; {len(DEMO_NAMES) - len(rows)} absent.")
        if not args.apply:
            print("No data changed. Back up and stop the API, then rerun with --apply.")


if __name__ == "__main__":
    main()
