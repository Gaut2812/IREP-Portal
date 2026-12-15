"""Add platform programs without changing existing batch or affiliation rows."""

import sqlalchemy as sa
from alembic import op

revision = "0044_training_programs"
down_revision = "0043_trainer_courses"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "training_programs",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("name", sa.String(128), nullable=False, unique=True),
        sa.Column("track", sa.String(64), nullable=False),
    )
    op.create_table(
        "program_batches",
        sa.Column("batch_id", sa.String(64), sa.ForeignKey("batches.id"), primary_key=True),
        sa.Column("program_id", sa.String(64), sa.ForeignKey("training_programs.id"), nullable=False),
        sa.Column("capacity", sa.Integer(), nullable=False),
        sa.CheckConstraint("capacity > 0", name="ck_program_batch_capacity"),
    )
    op.create_index("ix_program_batches_program_id", "program_batches", ["program_id"])


def downgrade():
    if op.get_bind().execute(sa.text("SELECT COUNT(*) FROM training_programs")).scalar_one():
        raise RuntimeError("Training programs exist. Resolve their data before downgrade.")
    op.drop_table("program_batches")
    op.drop_table("training_programs")
