"""Preserve one register entry per student and class. Never discard conflicting marks."""
import sqlalchemy as sa
from alembic import op

revision = "0052_attendance_register"
down_revision = "0051_training_directory"
branch_labels = depends_on = None
INDEX = "uq_attendance_student_session"


def upgrade():
    conflicts = op.get_bind().execute(sa.text(
        "SELECT 1 FROM session_attendance GROUP BY student_id, session_id HAVING COUNT(*) > 1 LIMIT 1"
    )).first()
    if conflicts:
        raise RuntimeError("Duplicate attendance marks found. Reconcile them before upgrading. No marks were removed.")
    op.create_index(INDEX, "session_attendance", ["student_id", "session_id"], unique=True)


def downgrade():
    op.drop_index(INDEX, table_name="session_attendance")
