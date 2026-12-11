"""Extend recruitment workflow without dropping existing requests."""
from alembic import op
import sqlalchemy as sa

revision="0049_v2_recruit_flow"
down_revision="0048_v2_recruitment"
branch_labels=None
depends_on=None

def upgrade():
    with op.batch_alter_table("v2_recruitment_requests") as b:
        b.drop_constraint("ck_v2_recruitment_status",type_="check")
        b.create_check_constraint("ck_v2_recruitment_status",
            "status IN ('requested','forwarded','accepted','declined','rejected','withdrawn')")
        b.add_column(sa.Column("forwarded_at",sa.DateTime(),nullable=True))
        b.add_column(sa.Column("responded_at",sa.DateTime(),nullable=True))

def downgrade():
    conn=op.get_bind()
    if conn.execute(sa.text("SELECT COUNT(*) FROM v2_recruitment_requests WHERE status NOT IN ('requested','withdrawn') OR forwarded_at IS NOT NULL OR responded_at IS NOT NULL")).scalar():
        raise RuntimeError("Cannot downgrade: recruitment workflow records exist")
    with op.batch_alter_table("v2_recruitment_requests") as b:
        b.drop_constraint("ck_v2_recruitment_status",type_="check")
        b.create_check_constraint("ck_v2_recruitment_status","status IN ('requested','withdrawn')")
        b.drop_column("responded_at")
        b.drop_column("forwarded_at")
