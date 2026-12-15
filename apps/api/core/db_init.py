"""Development-time schema sync.

Production uses Alembic migrations only. In development (SQLite) the app
also tolerates a database created by an older create_all(): it creates any
missing tables and adds any missing columns so a `git pull` never leaves the
local database behind. Column drops/renames are never attempted here.
"""
from sqlalchemy import inspect, text
from sqlalchemy.engine import Engine

from core.database import Base


def _default_clause(column) -> str:
    default = column.default
    if default is None or not getattr(default, "is_scalar", False):
        return ""
    val = default.arg
    if isinstance(val, bool):
        return f" DEFAULT {1 if val else 0}"
    if isinstance(val, (int, float)):
        return f" DEFAULT {val}"
    if isinstance(val, str):
        escaped = val.replace("'", "''")
        return f" DEFAULT '{escaped}'"
    return ""


def ensure_schema(engine: Engine) -> dict:
    """Create missing tables and add missing columns. Returns a summary."""
    import models.schema  # noqa: F401  (registers all models on Base)

    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    Base.metadata.create_all(engine)
    added = {"tables": [], "columns": []}
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in existing_tables:
                added["tables"].append(table.name)
                continue
            existing_cols = {c["name"] for c in inspector.get_columns(table.name)}
            for column in table.columns:
                if column.name in existing_cols:
                    continue
                coltype = column.type.compile(dialect=engine.dialect)
                ddl = f'ALTER TABLE "{table.name}" ADD COLUMN "{column.name}" {coltype}' + _default_clause(column)
                conn.execute(text(ddl))
                added["columns"].append(f"{table.name}.{column.name}")
    for table_name, column_name, coltype in _relaxed_columns(engine, existing_tables):
        _drop_not_null(engine, table_name, column_name, coltype)
        added["columns"].append(f"{table_name}.{column_name} (now nullable)")
    return added


def _relaxed_columns(engine: Engine, existing_tables: set) -> list:
    """Columns the models made nullable that an older database still holds NOT NULL (e.g. lab_sessions.student_id,
    NULL for a trainer's test run). Only this direction is synced: making a column NOT NULL could lose data."""
    inspector = inspect(engine)
    out = []
    for table in Base.metadata.sorted_tables:
        if table.name not in existing_tables:
            continue
        for col in inspector.get_columns(table.name):
            model_col = table.columns.get(col["name"])
            if model_col is not None and model_col.nullable and not model_col.primary_key and not col["nullable"]:
                out.append((table.name, col["name"], col["type"]))
    return out


def _drop_not_null(engine: Engine, table_name: str, column_name: str, coltype) -> None:
    if engine.dialect.name != "sqlite":
        with engine.begin() as conn:
            conn.execute(text(f'ALTER TABLE "{table_name}" ALTER COLUMN "{column_name}" DROP NOT NULL'))
        return
    # SQLite cannot alter a column: Alembic's batch mode rebuilds the table (rows kept). Foreign keys are off
    # while the table is swapped, as in alembic/env.py, and checked before the commit.
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext
    with engine.connect() as conn:
        conn.exec_driver_sql("PRAGMA foreign_keys=OFF")
        conn.commit()                                    # the PRAGMA only works outside a transaction
        try:
            with conn.begin():
                ops = Operations(MigrationContext.configure(conn))
                with ops.batch_alter_table(table_name, recreate="always") as batch:
                    batch.alter_column(column_name, existing_type=coltype, nullable=True)
                bad = conn.exec_driver_sql("PRAGMA foreign_key_check").fetchall()
                if bad:
                    raise RuntimeError(f"foreign key check failed after rebuilding {table_name}: {bad[:3]}")
        finally:
            conn.exec_driver_sql("PRAGMA foreign_keys=ON")
            conn.commit()
