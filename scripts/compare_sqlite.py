"""Read-only preflight for a backup against a freshly migrated reference.

Exit 0 means matching revision and schema plus clean SQLite checks. Exit 1
requires review. Never stamp a database on the basis of a matching schema.
Run against offline SQLite backup files, never a running application's DB.
"""
import argparse
from contextlib import closing
from pathlib import Path
import sqlite3
import sys


def inspect(path: Path):
    # Each argument must exist. Do not follow DATABASE_URL or import the app.
    with closing(sqlite3.connect(path.resolve(strict=True).as_uri() + "?mode=ro", uri=True)) as db:
        db.execute("PRAGMA query_only = ON")
        db.execute("PRAGMA trusted_schema = OFF")
        db.execute("BEGIN")
        tables, objects = {}, {}
        for kind, name, sql in db.execute(
            "SELECT type, name, sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'"
        ):
            # Include CHECKs, partial index predicates, collations and triggers.
            # Conservative SQL comparison may flag harmless formatting changes.
            objects[kind, name] = sql
            if kind == "table":
                tables[name] = {row[1]: row[2:] for row in db.execute(
                    "SELECT * FROM pragma_table_xinfo(?)", (name,)
                )}
        revisions = []
        if "version_num" in tables.get("alembic_version", {}):
            revisions = sorted(row[0] for row in db.execute("SELECT version_num FROM alembic_version"))
        integrity = db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        violations = sum(1 for _ in db.execute("PRAGMA foreign_key_check"))
        return objects, tables, revisions, integrity, violations


def compare(reference: Path, backup: Path) -> bool:
    if reference.samefile(backup):
        raise ValueError("Reference and backup must be different files")
    expected, columns, head, clean, violations = inspect(reference)
    if len(head) != 1 or not head[0] or not clean or violations:
        raise ValueError("Expected a clean reference with one recorded migration head")
    actual, found, history, clean, violations = inspect(backup)
    print("Reference revision", head[0])
    print("Backup revision", history or "MISSING")
    print("Integrity", "ok" if clean else "failed", "Foreign key violations", violations)
    for kind, name in sorted(expected.keys() - actual.keys()):
        print("Missing", kind, name)
    for kind, name in sorted(actual.keys() - expected.keys()):
        print("Additional", kind, name)
    for key in sorted(expected.keys() & actual.keys()):
        if expected[key] != actual[key]:
            print("Changed definition", *key)
    for name in sorted(columns.keys() & found.keys()):
        old, new = found[name], columns[name]
        for field in sorted(new.keys() - old.keys()):
            print("Missing column", name, field)
        for field in sorted(old.keys() - new.keys()):
            print("Additional column", name, field)
        for field in sorted(new.keys() & old.keys()):
            if new[field] != old[field]:
                print("Changed column", name, field)
    return clean and violations == 0 and history == head and expected == actual and columns == found


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path, help="Disposable database built by alembic upgrade head")
    parser.add_argument("backup", type=Path, help="Consistent offline copy for review")
    args = parser.parse_args()
    try:
        matches = compare(args.reference, args.backup)
    except (OSError, ValueError, sqlite3.Error) as exc:
        sys.exit(f"Preflight failed. {exc}")
    if not matches:
        sys.exit("Review required. Do not stamp or migrate the original.")
    print("Schema and revision match. Data and application behavior still require rehearsal.")
