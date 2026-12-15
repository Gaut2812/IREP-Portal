"""Add deadlines and submission history to existing sprint tasks."""

from alembic import op
import sqlalchemy as sa

revision = "0046_project_task_submissions"
down_revision = "0045_single_attempt_assessments"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("sprint_tasks", sa.Column("due_on", sa.Date(), nullable=True))
    op.add_column("sprint_tasks", sa.Column("work_submissions", sa.JSON(), nullable=True))


def downgrade():
    populated = op.get_bind().execute(sa.text(
        "SELECT COUNT(*) FROM sprint_tasks WHERE due_on IS NOT NULL OR work_submissions IS NOT NULL"
    )).scalar_one()
    if populated:
        raise RuntimeError("Project deadlines or submissions exist. Preserve their history before downgrade.")
    with op.batch_alter_table("sprint_tasks") as batch:
        batch.drop_column("work_submissions")
        batch.drop_column("due_on")
