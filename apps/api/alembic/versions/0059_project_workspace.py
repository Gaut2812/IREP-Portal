"""Add planning metadata without rewriting existing assignments or evidence."""
from alembic import op
import sqlalchemy as sa

revision = "0059_project_workspace"
down_revision = "0058_assessment_management"
branch_labels = depends_on = None

columns = {
    "teams": {"batch_id": sa.String(64), "domain": sa.String(100), "tech_stack": sa.String(500),
              "project_type": sa.String(12), "starts_on": sa.Date(), "deadline": sa.Date(), "approved_at": sa.DateTime()},
    "sprints": {"name": sa.String(128), "starts_on": sa.Date(), "ends_on": sa.Date(), "milestones": sa.Text()},
}


def upgrade():
    # The development server can already have added fields via ensure_schema.
    inspector = sa.inspect(op.get_bind())
    for table, fields in columns.items():
        existing = {c["name"] for c in inspector.get_columns(table)}
        for name, kind in fields.items():
            if name not in existing:
                op.add_column(table, sa.Column(name, kind))
    if "priority" not in {c["name"] for c in inspector.get_columns("sprint_tasks")}:
        op.add_column("sprint_tasks", sa.Column("priority", sa.String(12), nullable=False, server_default="medium"))
    if inspector.has_table("project_drafts"):
        return
    op.create_table("project_drafts",
                    sa.Column("id", sa.String(64), primary_key=True),
                    sa.Column("college_id", sa.String(64), nullable=False, index=True),
                    sa.Column("trainer_id", sa.String(64), sa.ForeignKey("trainers.id"), nullable=False, index=True),
                    sa.Column("plan", sa.JSON(), nullable=False),
                    sa.Column("created_at", sa.DateTime(), nullable=False),
                    sa.Column("updated_at", sa.DateTime(), nullable=False))


def downgrade():
    op.drop_table("project_drafts")
    op.drop_column("sprint_tasks", "priority")
    for table, fields in columns.items():
        for name in fields:
            op.drop_column(table, name)
