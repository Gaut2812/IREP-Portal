"""V2 MCQ assessments and timed attempts."""
from alembic import op
import sqlalchemy as sa
revision = "0045_v2_assessments"
down_revision = "0044_v2_coding"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table("v2_assessments",
        sa.Column("id",sa.String(64),primary_key=True),
        sa.Column("batch_id",sa.String(64),sa.ForeignKey("v2_batches.id"),nullable=False),
        sa.Column("trainer_id",sa.String(64),sa.ForeignKey("users.id"),nullable=False),
        sa.Column("title",sa.String(160),nullable=False),
        sa.Column("description",sa.Text(),nullable=False),
        sa.Column("duration_minutes",sa.Integer(),nullable=False),
        sa.Column("questions",sa.JSON(),nullable=False),
        sa.Column("status",sa.String(16),nullable=False),
        sa.CheckConstraint("status IN ('draft','published')",name="ck_v2_assessment_status"),
        sa.CheckConstraint("duration_minutes BETWEEN 1 AND 180",name="ck_v2_assessment_duration"))
    op.create_index("ix_v2_assessments_batch_id","v2_assessments",["batch_id"])
    op.create_table("v2_assessment_attempts",
        sa.Column("id",sa.String(64),primary_key=True),
        sa.Column("test_id",sa.String(64),sa.ForeignKey("v2_assessments.id"),nullable=False),
        sa.Column("student_id",sa.String(64),sa.ForeignKey("users.id"),nullable=False),
        sa.Column("started_at",sa.DateTime(),nullable=False),
        sa.Column("deadline",sa.DateTime(),nullable=False),
        sa.Column("submitted_at",sa.DateTime(),nullable=True),
        sa.Column("answers",sa.JSON(),nullable=False),
        sa.Column("status",sa.String(16),nullable=False),
        sa.Column("score",sa.Integer(),nullable=True),
        sa.Column("max_score",sa.Integer(),nullable=False),
        sa.UniqueConstraint("test_id","student_id",name="uq_v2_assessment_attempt"),
        sa.CheckConstraint("status IN ('active','submitted','expired')",name="ck_v2_attempt_status"))
    op.create_index("ix_v2_assessment_attempts_test_id","v2_assessment_attempts",["test_id"])

def downgrade():
    op.drop_index("ix_v2_assessment_attempts_test_id",table_name="v2_assessment_attempts")
    op.drop_table("v2_assessment_attempts")
    op.drop_index("ix_v2_assessments_batch_id",table_name="v2_assessments")
    op.drop_table("v2_assessments")
