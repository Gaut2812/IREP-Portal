"""V2 batch coding problems and submissions."""
from alembic import op
import sqlalchemy as sa

revision = "0044_v2_coding"
down_revision = "0043_v2_courses"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table("v2_coding_problems",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("batch_id", sa.String(64), sa.ForeignKey("v2_batches.id"), nullable=False),
        sa.Column("trainer_id", sa.String(64), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("difficulty", sa.String(16), nullable=False),
        sa.Column("cases", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.CheckConstraint("status IN ('draft','published')", name="ck_v2_problem_status"))
    op.create_index("ix_v2_coding_problems_batch_id", "v2_coding_problems", ["batch_id"])
    op.create_table("v2_coding_submissions",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("problem_id", sa.String(64), sa.ForeignKey("v2_coding_problems.id"), nullable=False),
        sa.Column("student_id", sa.String(64), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("language", sa.String(16), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("status", sa.String(32), nullable=False),
        sa.Column("passed", sa.Integer(), nullable=True),
        sa.Column("total", sa.Integer(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False))
    op.create_index("ix_v2_coding_submissions_problem_id", "v2_coding_submissions", ["problem_id"])
    op.create_index("ix_v2_coding_submissions_student_id", "v2_coding_submissions", ["student_id"])

def downgrade():
    op.drop_index("ix_v2_coding_submissions_student_id", table_name="v2_coding_submissions")
    op.drop_index("ix_v2_coding_submissions_problem_id", table_name="v2_coding_submissions")
    op.drop_table("v2_coding_submissions")
    op.drop_index("ix_v2_coding_problems_batch_id", table_name="v2_coding_problems")
    op.drop_table("v2_coding_problems")
