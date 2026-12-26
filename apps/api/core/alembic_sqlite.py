"""Reconcile additive migrations with tables created by SQLite development startup."""

import sqlalchemy as sa
from alembic import context, op


def _sqlite_inspector():
    if context.is_offline_mode():
        return None
    bind = op.get_bind()
    return sa.inspect(bind) if bind.dialect.name == "sqlite" else None


def create_table_or_validate_sqlite(name, *columns):
    """Create a simple table or validate the existing development copy before adopting it."""
    inspector = _sqlite_inspector()
    if inspector is None or not inspector.has_table(name):
        op.create_table(name, *columns)
        return

    dialect = inspector.bind.dialect
    expected_columns = {
        col.name: (col.type.compile(dialect), col.nullable, None) for col in columns
    }
    existing_columns = {
        col["name"]: (col["type"].compile(dialect), col["nullable"], col["default"])
        for col in inspector.get_columns(name)
    }
    expected_pk = [col.name for col in columns if col.primary_key]
    existing_pk = inspector.get_pk_constraint(name)["constrained_columns"]
    expected_fks = {
        ((col.name,), *fk.target_fullname.rsplit(".", 1), ())
        for col in columns
        for fk in col.foreign_keys
    }
    existing_fks = {
        (tuple(fk["constrained_columns"]), fk["referred_table"], fk["referred_columns"][0],
         tuple(sorted(fk["options"].items())))
        for fk in inspector.get_foreign_keys(name)
        if len(fk["referred_columns"]) == 1 and not fk["referred_schema"]
    }
    if (
        existing_columns != expected_columns
        or existing_pk != expected_pk
        or existing_fks != expected_fks
        or len(inspector.get_foreign_keys(name)) != len(expected_fks)
        or inspector.get_unique_constraints(name)
        or inspector.get_check_constraints(name)
    ):
        raise RuntimeError(f"Existing SQLite table {name} does not match its migration schema.")


def create_index_or_validate_sqlite(name, table, columns):
    inspector = _sqlite_inspector()
    if inspector is not None:
        for index in inspector.get_indexes(table):
            if index["name"] != name:
                continue
            if index["column_names"] != columns or index["unique"] or index["dialect_options"]:
                raise RuntimeError(f"Existing SQLite index {name} does not match its migration schema.")
            return
    op.create_index(name, table, columns)
