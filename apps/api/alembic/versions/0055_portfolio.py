"""Portfolio profile, evidence and explicit consent-bound sharing."""
from alembic import op
import sqlalchemy as sa

revision = "0055_portfolio"
down_revision = "0054_chat_messages"
branch_labels = None
depends_on = None


def tenant_columns():
    return [sa.Column("college_id", sa.String(64), nullable=False, index=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False)]


def upgrade():
    inspector = sa.inspect(op.get_bind())
    existing = {c["name"] for c in inspector.get_columns("student_projects")}
    for name, kind in [("source_team_id", sa.String(64)), ("portfolio_details", sa.JSON()),
                       ("review_log", sa.JSON()), ("review_state", sa.String(20))]:
        if name not in existing:
            op.add_column("student_projects", sa.Column(name, kind))
    indexes = inspector.get_indexes("student_projects") + inspector.get_unique_constraints("student_projects")
    if not any(i["name"] == "uq_portfolio_team" for i in indexes):
        op.create_index("uq_portfolio_team", "student_projects", ["student_id", "source_team_id"], unique=True)
    if not inspector.has_table("portfolio_profiles"):
        op.create_table("portfolio_profiles",
            sa.Column("student_id", sa.String(64), sa.ForeignKey("students.id"), primary_key=True),
            sa.Column("bio", sa.Text()), sa.Column("github", sa.String(255)),
            sa.Column("linkedin", sa.String(255)), sa.Column("skills", sa.JSON()),
            sa.Column("share_token", sa.String(64), unique=True), sa.Column("share_consent_id", sa.String(64)),
            sa.Column("shared_projects", sa.JSON()), *tenant_columns())
    if not inspector.has_table("portfolio_images"):
        op.create_table("portfolio_images",
            sa.Column("id", sa.String(64), primary_key=True),
            sa.Column("project_id", sa.String(64), sa.ForeignKey("student_projects.id", ondelete="CASCADE"), nullable=False, index=True),
            sa.Column("kind", sa.String(16), nullable=False), sa.Column("mime", sa.String(32), nullable=False),
            sa.Column("content", sa.LargeBinary(), nullable=False), *tenant_columns())


def downgrade():
    op.drop_table("portfolio_images")
    op.drop_table("portfolio_profiles")
    op.drop_index("uq_portfolio_team", table_name="student_projects")
    for col in ("source_team_id", "portfolio_details", "review_log", "review_state"):
        op.drop_column("student_projects", col)
