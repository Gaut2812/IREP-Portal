"""V2 identity and allocation tables, additive; no legacy data changes."""
from alembic import op
import sqlalchemy as sa

revision = "0041_v2_foundation"
down_revision = "0040_lab_assessments"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table("v2_affiliations",
        sa.Column("user_id", sa.String(64), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("college_id", sa.String(64), sa.ForeignKey("colleges.id"), nullable=False),
        sa.Column("branch_id", sa.String(64), sa.ForeignKey("branches.id"), nullable=False),
        sa.Column("register_no", sa.String(64), nullable=False),
        sa.Column("program", sa.String(64), nullable=False),
        sa.Column("evidence_ref", sa.String(512), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.UniqueConstraint("college_id", "register_no", name="uq_v2_affiliation_register"),
        sa.CheckConstraint("status IN ('pending','verified','correction','rejected')", name="ck_v2_affiliation_status"))
    op.create_table("v2_batches",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("program", sa.String(64), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.Column("active", sa.Boolean(), nullable=False),
        sa.CheckConstraint("capacity > 0", name="ck_v2_batch_capacity"))
    op.create_table("v2_trainer_assignments",
        sa.Column("batch_id", sa.String(64), sa.ForeignKey("v2_batches.id"), primary_key=True),
        sa.Column("trainer_id", sa.String(64), sa.ForeignKey("users.id"), primary_key=True))
    op.create_table("v2_enrollments",
        sa.Column("student_id", sa.String(64), sa.ForeignKey("v2_affiliations.user_id"), primary_key=True),
        sa.Column("batch_id", sa.String(64), sa.ForeignKey("v2_batches.id"), nullable=False))
    op.create_index("ix_v2_enrollments_batch_id", "v2_enrollments", ["batch_id"])

def downgrade():
    op.drop_index("ix_v2_enrollments_batch_id", table_name="v2_enrollments")
    op.drop_table("v2_enrollments")
    op.drop_table("v2_trainer_assignments")
    op.drop_table("v2_batches")
    op.drop_table("v2_affiliations")
