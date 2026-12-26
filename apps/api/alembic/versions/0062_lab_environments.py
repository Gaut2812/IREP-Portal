"""Lab environment rules, saved practical assignments and company cloud requests. Adds tables only."""
import sqlalchemy as sa
from alembic import op

revision = "0062_lab_environments"
down_revision = "0061_student_requests"
branch_labels = depends_on = None


def key(name, target, constraint, **kw):
    return sa.Column(name, sa.String(64), sa.ForeignKey(target, name=constraint), nullable=False, **kw)


def tenant():
    return [sa.Column("id", sa.String(64), primary_key=True), sa.Column("college_id", sa.String(64), nullable=False, index=True),
            sa.Column("created_at", sa.DateTime(), nullable=False), sa.Column("updated_at", sa.DateTime(), nullable=False)]


def upgrade():
    if sa.inspect(op.get_bind()).has_table("lab_cloud_requests"):
        return  # A development start-up (core/db_init) already created the tables.
    op.create_table(
        "lab_environment_rules", *tenant(),
        sa.Column("scope", sa.String(16), nullable=False),
        sa.Column("scope_id", sa.String(64), nullable=False, index=True),
        sa.Column("environments", sa.JSON(), nullable=False),
        sa.Column("updated_by", sa.String(64), nullable=False),
        sa.UniqueConstraint("scope", "scope_id", name="uq_lab_environment_rules_scope"),
    )
    op.create_table(
        "lab_practicals", *tenant(),
        key("batch_id", "batches.id", "fk_lab_practicals_batch", index=True),
        key("trainer_user_id", "users.id", "fk_lab_practicals_trainer", index=True),
        sa.Column("due", sa.Date(), nullable=False),
        sa.Column("brief", sa.JSON(), nullable=False),
        sa.Column("checks", sa.JSON(), nullable=False),
        sa.Column("files_key", sa.String(255), nullable=False),
    )
    op.create_table(
        "lab_practical_work", *tenant(),
        key("practical_id", "lab_practicals.id", "fk_lab_practical_work_practical", index=True),
        key("student_id", "students.id", "fk_lab_practical_work_student", index=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("evidence", sa.JSON(), nullable=False),
        sa.Column("results", sa.JSON()),
        sa.Column("files_key", sa.String(255)),
        sa.Column("marks", sa.Integer()),
        sa.Column("feedback", sa.Text()),
        sa.Column("reviewed_by", sa.String(64)),
        sa.UniqueConstraint("practical_id", "student_id", "version", name="uq_lab_practical_work_version"),
    )
    op.create_table(
        "lab_cloud_requests", *tenant(),
        key("student_id", "students.id", "fk_lab_cloud_requests_student", index=True),
        sa.Column("batch_id", sa.String(64)),
        sa.Column("provider", sa.String(16), nullable=False),
        sa.Column("template", sa.String(32), nullable=False),
        sa.Column("region", sa.String(32), nullable=False),
        sa.Column("hours", sa.Integer(), nullable=False),
        sa.Column("budget_paise", sa.Integer(), nullable=False),
        sa.Column("reason", sa.String(300), nullable=False),
        sa.Column("status", sa.String(16), nullable=False, index=True),
        sa.Column("note", sa.String(300)),
        sa.Column("requested_at", sa.DateTime(), nullable=False),
        sa.Column("decided_by", sa.String(64)),
        sa.Column("decided_at", sa.DateTime()),
        sa.Column("expires_at", sa.DateTime()),
        sa.Column("keys_until", sa.DateTime()),
        sa.Column("cleaned_at", sa.DateTime()),
        sa.Column("cleanup", sa.JSON()),
    )


def downgrade():
    for table in ("lab_cloud_requests", "lab_practical_work", "lab_practicals", "lab_environment_rules"):
        op.drop_table(table)
