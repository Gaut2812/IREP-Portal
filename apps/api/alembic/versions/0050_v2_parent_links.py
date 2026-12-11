"""V2 voluntary parent links and short-lived codes."""
from alembic import op
import sqlalchemy as sa
revision="0050_v2_parent_links"
down_revision="0049_v2_recruit_flow"
branch_labels=None
depends_on=None

def upgrade():
    op.create_table("v2_parent_link_codes",
        sa.Column("parent_id",sa.String(64),sa.ForeignKey("users.id"),primary_key=True),
        sa.Column("token_hash",sa.String(64),nullable=False,unique=True),
        sa.Column("expires_at",sa.DateTime(),nullable=False))
    op.create_table("v2_parent_links",
        sa.Column("parent_id",sa.String(64),sa.ForeignKey("users.id"),primary_key=True),
        sa.Column("student_id",sa.String(64),sa.ForeignKey("users.id"),primary_key=True),
        sa.Column("college_id",sa.String(64),sa.ForeignKey("colleges.id"),nullable=False),
        sa.Column("granted_at",sa.DateTime(),nullable=False),
        sa.Column("revoked_at",sa.DateTime(),nullable=True))

def downgrade():
    op.drop_table("v2_parent_links")
    op.drop_table("v2_parent_link_codes")
