"""Keep old credentials intact and require explicit recruitment opt-in."""
from alembic import op
import sqlalchemy as sa

revision = "0056_credentials"
down_revision = "0055_portfolio"
branch_labels = None
depends_on = None


def upgrade():
    inspector = sa.inspect(op.get_bind())
    for table, column in (
        ("certificates", sa.Column("expires_on", sa.Date())),
        ("certificates", sa.Column("review_log", sa.JSON())),
        ("recruitment_profiles", sa.Column("share_certificates", sa.Boolean(), nullable=False, server_default=sa.false())),
    ):
        if column.name not in {c["name"] for c in inspector.get_columns(table)}:
            op.add_column(table, column)


def downgrade():
    op.drop_column("recruitment_profiles", "share_certificates")
    op.drop_column("certificates", "review_log")
    op.drop_column("certificates", "expires_on")
