"""Assessment availability, execution settings and trainer feedback."""
from alembic import op
import sqlalchemy as sa

revision = "0058_assessment_management"
down_revision = "0057_curriculum"
branch_labels = depends_on = None


def upgrade():
    for table in ("practice_tests", "coding_problems"):
        op.add_column(table, sa.Column("starts_at", sa.DateTime()))
    op.add_column("coding_problems", sa.Column("supported_languages", sa.JSON()))
    op.add_column("coding_submissions", sa.Column("trainer_feedback", sa.Text()))
    op.add_column("practice_questions", sa.Column("difficulty", sa.String(16)))
    op.add_column("practice_tests", sa.Column("marks_per_question", sa.Integer(), nullable=False, server_default="1"))


def downgrade():
    op.drop_column("practice_tests", "marks_per_question")
    op.drop_column("practice_questions", "difficulty")
    op.drop_column("coding_submissions", "trainer_feedback")
    op.drop_column("coding_problems", "supported_languages")
    for table in ("practice_tests", "coding_problems"):
        op.drop_column(table, "starts_at")
