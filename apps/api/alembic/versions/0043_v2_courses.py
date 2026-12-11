"""Add batch-scoped V2 courses and individual lesson progress."""
from alembic import op
import sqlalchemy as sa

revision = "0043_v2_courses"
down_revision = "0042_v2_registration"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table("v2_courses",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("batch_id", sa.String(64), sa.ForeignKey("v2_batches.id"), nullable=False),
        sa.Column("trainer_id", sa.String(64), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.CheckConstraint("status IN ('draft','published')", name="ck_v2_course_status"))
    op.create_index("ix_v2_courses_batch_id", "v2_courses", ["batch_id"])
    op.create_table("v2_course_modules",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("course_id", sa.String(64), sa.ForeignKey("v2_courses.id"), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.UniqueConstraint("course_id", "position", name="uq_v2_module_position"))
    op.create_table("v2_course_lessons",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("module_id", sa.String(64), sa.ForeignKey("v2_course_modules.id"), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.UniqueConstraint("module_id", "position", name="uq_v2_lesson_position"))
    op.create_table("v2_lesson_progress",
        sa.Column("student_id", sa.String(64), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("lesson_id", sa.String(64), sa.ForeignKey("v2_course_lessons.id"), primary_key=True),
        sa.Column("completed_at", sa.DateTime(), nullable=False))

def downgrade():
    op.drop_table("v2_lesson_progress")
    op.drop_table("v2_course_lessons")
    op.drop_table("v2_course_modules")
    op.drop_index("ix_v2_courses_batch_id", table_name="v2_courses")
    op.drop_table("v2_courses")
