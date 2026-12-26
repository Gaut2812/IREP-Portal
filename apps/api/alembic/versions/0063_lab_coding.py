"""Coding projects, coding problems and submissions, and the life cycle of lab assignments. Adds tables and columns only."""
import sqlalchemy as sa
from alembic import op

revision = "0063_lab_coding"
down_revision = "0062_lab_environments"
branch_labels = depends_on = None

COLUMNS = {
    "lab_practicals": [
        sa.Column("status", sa.String(16), nullable=False, server_default="open"),
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("revisions", sa.JSON()), sa.Column("student_ids", sa.JSON()), sa.Column("limits", sa.JSON())],
    "lab_practical_work": [sa.Column("reviewed_at", sa.DateTime()), sa.Column("revision", sa.Integer())],
}


def key(name, target, constraint, nullable=False):
    return sa.Column(name, sa.String(64), sa.ForeignKey(target, name=constraint), nullable=nullable, index=True)


def tenant():
    return [sa.Column("id", sa.String(64), primary_key=True), sa.Column("college_id", sa.String(64), nullable=False, index=True),
            sa.Column("created_at", sa.DateTime(), nullable=False), sa.Column("updated_at", sa.DateTime(), nullable=False)]


def upgrade():
    found = sa.inspect(op.get_bind())
    for table, columns in COLUMNS.items():
        there = {c["name"] for c in found.get_columns(table)}
        for column in columns:
            if column.name not in there:
                op.add_column(table, column)
    if found.has_table("lab_code_projects"):
        return  # A development start-up (core/db_init) already created the tables.
    op.create_table(
        "lab_code_projects", *tenant(),
        key("student_id", "students.id", "fk_lab_code_projects_student"),
        sa.Column("project", sa.String(100), nullable=False),
        sa.Column("meta", sa.JSON(), nullable=False),
        sa.Column("files", sa.JSON(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.UniqueConstraint("student_id", "project", name="uq_lab_code_projects_project"),
    )
    op.create_table(
        "lab_problems", *tenant(),
        key("batch_id", "batches.id", "fk_lab_problems_batch", nullable=True),
        key("author_id", "users.id", "fk_lab_problems_author", nullable=True),
        sa.Column("title", sa.String(128), nullable=False),
        sa.Column("difficulty", sa.String(16), nullable=False),
        *(sa.Column(name, sa.JSON(), nullable=False) for name in ("topics", "body", "samples", "hidden", "languages")),
        sa.Column("time_ms", sa.Integer(), nullable=False),
        sa.Column("memory_mb", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
    )
    op.create_table(
        "lab_problem_attempts", *tenant(),
        key("student_id", "students.id", "fk_lab_problem_attempts_student"),
        key("problem_id", "lab_problems.id", "fk_lab_problem_attempts_problem"),
        sa.Column("language", sa.String(16), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("verdict", sa.String(32), nullable=False),
        sa.Column("passed", sa.Integer(), nullable=False),
        sa.Column("total", sa.Integer(), nullable=False),
        sa.Column("time_ms", sa.Integer()),
        sa.Column("memory_kb", sa.Integer()),
        sa.Column("results", sa.JSON(), nullable=False),
    )


def downgrade():
    for table in ("lab_problem_attempts", "lab_problems", "lab_code_projects"):
        op.drop_table(table)
    for table, columns in COLUMNS.items():
        with op.batch_alter_table(table) as batch:
            for column in reversed(columns):
                batch.drop_column(column.name)
