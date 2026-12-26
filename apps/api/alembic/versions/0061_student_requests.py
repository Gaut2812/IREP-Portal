"""Add individual schedule requests and retain student input separately from decisions."""
import sqlalchemy as sa
from alembic import op

revision = "0061_student_requests"
down_revision = "0060_code_reviews"
branch_labels = depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    for table, field, datatype in [("lab_approvals", "student_reason", sa.Text()),
                                    ("leave_requests", "session_id", sa.String(64))]:
        if field not in {c["name"] for c in inspector.get_columns(table)}:
            op.add_column(table, sa.Column(field, datatype))
    op.execute("UPDATE lab_approvals SET student_reason = reason WHERE status='pending' AND student_reason IS NULL")
    if not inspector.has_table("schedule_changes"):
        op.create_table(
            "schedule_changes",
            sa.Column("id", sa.String(64), primary_key=True),
            sa.Column("college_id", sa.String(64), nullable=False, index=True),
            sa.Column("student_id", sa.String(64), sa.ForeignKey("students.id"), nullable=False, index=True),
            sa.Column("trainer_id", sa.String(64), sa.ForeignKey("trainers.id"), nullable=False, index=True),
            sa.Column("batch_id", sa.String(64), nullable=False),
            sa.Column("kind", sa.String(32), nullable=False),
            sa.Column("target_id", sa.String(64), nullable=False),
            sa.Column("title", sa.String(512), nullable=False),
            sa.Column("original_at", sa.DateTime(), nullable=False),
            sa.Column("requested_for", sa.DateTime(), nullable=False),
            sa.Column("reason", sa.Text(), nullable=False),
            sa.Column("status", sa.String(16), nullable=False, index=True),
            sa.Column("decided_by", sa.String(64)),
            sa.Column("decision_note", sa.Text()),
            sa.Column("decided_at", sa.DateTime()),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
        )


def downgrade():
    op.drop_table("schedule_changes")
    op.drop_column("leave_requests", "session_id")
    op.drop_column("lab_approvals", "student_reason")
