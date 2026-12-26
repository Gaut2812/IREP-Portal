"""Store trainer comments on the specific graded attempt."""
import sqlalchemy as sa
from alembic import op

revision = "0053_test_feedback"
down_revision = "0052_attendance_register"
branch_labels = depends_on = None
depends_on = None


def upgrade():
    # A local development startup may already have synced these nullable columns.
    existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("test_attempts")}
    if "trainer_feedback" not in existing:
        op.add_column("test_attempts", sa.Column("trainer_feedback", sa.Text(), nullable=True))
    if "feedback_by" not in existing:
        op.add_column("test_attempts", sa.Column("feedback_by", sa.String(255), nullable=True))


def downgrade():
    op.drop_column("test_attempts", "feedback_by")
    op.drop_column("test_attempts", "trainer_feedback")
