"""V2 virtual lab assignments and preview usage."""
from alembic import op
import sqlalchemy as sa
revision="0047_v2_labs"
down_revision="0046_v2_classroom"
branch_labels=None
depends_on=None

def upgrade():
    op.create_table("v2_virtual_labs",
        sa.Column("id",sa.String(64),primary_key=True),
        sa.Column("batch_id",sa.String(64),sa.ForeignKey("v2_batches.id"),nullable=False),
        sa.Column("trainer_id",sa.String(64),sa.ForeignKey("users.id"),nullable=False),
        sa.Column("title",sa.String(160),nullable=False),
        sa.Column("instructions",sa.Text(),nullable=False),
        sa.Column("kind",sa.String(8),nullable=False),
        sa.Column("session_minutes",sa.Integer(),nullable=False),
        sa.Column("status",sa.String(16),nullable=False),
        sa.CheckConstraint("kind IN ('cpu','gpu')",name="ck_v2_lab_kind"),
        sa.CheckConstraint("session_minutes BETWEEN 5 AND 120",name="ck_v2_lab_duration"),
        sa.CheckConstraint("status IN ('draft','published')",name="ck_v2_lab_status"))
    op.create_index("ix_v2_virtual_labs_batch_id","v2_virtual_labs",["batch_id"])
    op.create_table("v2_lab_sessions",
        sa.Column("id",sa.String(64),primary_key=True),
        sa.Column("lab_id",sa.String(64),sa.ForeignKey("v2_virtual_labs.id"),nullable=False),
        sa.Column("student_id",sa.String(64),sa.ForeignKey("users.id"),nullable=False),
        sa.Column("started_at",sa.DateTime(),nullable=False),
        sa.Column("expires_at",sa.DateTime(),nullable=False),
        sa.Column("stopped_at",sa.DateTime(),nullable=True),
        sa.CheckConstraint("expires_at > started_at",name="ck_v2_lab_window"))
    op.create_index("ix_v2_lab_sessions_lab_id","v2_lab_sessions",["lab_id"])
    op.create_index("ix_v2_lab_sessions_student_id","v2_lab_sessions",["student_id"])

def downgrade():
    op.drop_index("ix_v2_lab_sessions_student_id",table_name="v2_lab_sessions")
    op.drop_index("ix_v2_lab_sessions_lab_id",table_name="v2_lab_sessions")
    op.drop_table("v2_lab_sessions")
    op.drop_index("ix_v2_virtual_labs_batch_id",table_name="v2_virtual_labs")
    op.drop_table("v2_virtual_labs")
