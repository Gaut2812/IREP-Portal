"""Synthetic V2 recruitment profiles and college requests."""
from alembic import op
import sqlalchemy as sa
revision="0048_v2_recruitment"
down_revision="0047_v2_labs"
branch_labels=None
depends_on=None

def upgrade():
    op.create_table("v2_employers",
        sa.Column("user_id",sa.String(64),sa.ForeignKey("users.id"),primary_key=True),
        sa.Column("company",sa.String(160),nullable=False),
        sa.Column("evidence_ref",sa.String(160),nullable=False),
        sa.Column("status",sa.String(16),nullable=False),
        sa.Column("review_reason",sa.String(500),nullable=True),
        sa.CheckConstraint("status IN ('pending','verified','rejected','suspended')",name="ck_v2_employer_status"))
    op.create_table("v2_recruitment_profiles",
        sa.Column("student_id",sa.String(64),sa.ForeignKey("users.id"),primary_key=True),
        sa.Column("candidate_id",sa.String(64),unique=True,nullable=False),
        sa.Column("college_id",sa.String(64),sa.ForeignKey("colleges.id"),nullable=False),
        sa.Column("skills",sa.Text(),nullable=False),
        sa.Column("shared_at",sa.DateTime(),nullable=True),
        sa.Column("revoked_at",sa.DateTime(),nullable=True))
    op.create_table("v2_recruitment_requests",
        sa.Column("id",sa.String(64),primary_key=True),
        sa.Column("employer_id",sa.String(64),sa.ForeignKey("v2_employers.user_id"),nullable=False),
        sa.Column("student_id",sa.String(64),sa.ForeignKey("users.id"),nullable=False),
        sa.Column("college_id",sa.String(64),sa.ForeignKey("colleges.id"),nullable=False),
        sa.Column("candidate_id",sa.String(64),nullable=False),
        sa.Column("job_title",sa.String(160),nullable=False),
        sa.Column("message",sa.Text(),nullable=False),
        sa.Column("status",sa.String(24),nullable=False),
        sa.Column("created_at",sa.DateTime(),nullable=False),
        sa.UniqueConstraint("employer_id","candidate_id",name="uq_v2_recruitment_request"),
        sa.CheckConstraint("status IN ('requested','withdrawn')",name="ck_v2_recruitment_status"))
    op.create_index("ix_v2_recruitment_requests_college_id","v2_recruitment_requests",["college_id"])

def downgrade():
    op.drop_index("ix_v2_recruitment_requests_college_id",table_name="v2_recruitment_requests")
    op.drop_table("v2_recruitment_requests")
    op.drop_table("v2_recruitment_profiles")
    op.drop_table("v2_employers")
