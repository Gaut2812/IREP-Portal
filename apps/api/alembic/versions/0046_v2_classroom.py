"""V2 classroom schedules and attendance snapshots."""
from alembic import op
import sqlalchemy as sa
revision="0046_v2_classroom"
down_revision="0045_v2_assessments"
branch_labels=None
depends_on=None

def upgrade():
    op.create_table("v2_live_sessions",
        sa.Column("id",sa.String(64),primary_key=True),
        sa.Column("batch_id",sa.String(64),sa.ForeignKey("v2_batches.id"),nullable=False),
        sa.Column("trainer_id",sa.String(64),sa.ForeignKey("users.id"),nullable=False),
        sa.Column("title",sa.String(160),nullable=False),
        sa.Column("agenda",sa.Text(),nullable=False),
        sa.Column("starts_at",sa.DateTime(),nullable=False),
        sa.Column("ends_at",sa.DateTime(),nullable=False),
        sa.Column("status",sa.String(16),nullable=False),
        sa.Column("started_at",sa.DateTime(),nullable=True),
        sa.Column("ended_at",sa.DateTime(),nullable=True),
        sa.CheckConstraint("status IN ('scheduled','live','ended','cancelled')",name="ck_v2_live_status"),
        sa.CheckConstraint("ends_at > starts_at",name="ck_v2_live_window"))
    op.create_index("ix_v2_live_sessions_batch_id","v2_live_sessions",["batch_id"])
    op.create_table("v2_live_roster",
        sa.Column("session_id",sa.String(64),sa.ForeignKey("v2_live_sessions.id"),primary_key=True),
        sa.Column("student_id",sa.String(64),sa.ForeignKey("users.id"),primary_key=True),
        sa.Column("first_join_at",sa.DateTime(),nullable=True),
        sa.Column("last_join_at",sa.DateTime(),nullable=True),
        sa.Column("attendance",sa.String(16),nullable=True),
        sa.Column("reason",sa.String(500),nullable=True),
        sa.Column("marked_at",sa.DateTime(),nullable=True),
        sa.CheckConstraint("attendance IN ('Present','Absent','Excused')",name="ck_v2_live_attendance"))

def downgrade():
    op.drop_table("v2_live_roster")
    op.drop_index("ix_v2_live_sessions_batch_id",table_name="v2_live_sessions")
    op.drop_table("v2_live_sessions")
