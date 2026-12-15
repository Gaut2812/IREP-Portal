"""Distinguish graded trainer assessments from repeatable practice tests."""

from alembic import op
import sqlalchemy as sa

revision = "0045_single_attempt_assessments"
down_revision = "0044_training_programs"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("practice_tests", sa.Column("single_attempt", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade():
    if op.get_bind().execute(sa.text("SELECT COUNT(*) FROM practice_tests WHERE single_attempt")).scalar_one():
        raise RuntimeError("Single-attempt assessments exist. Resolve their policies before downgrade.")
    with op.batch_alter_table("practice_tests") as batch:
        batch.drop_column("single_attempt")
