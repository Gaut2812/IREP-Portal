"""Native employer and college-mediated recruitment."""
from alembic import op
import sqlalchemy as sa
revision="0042_native_recruitment"
down_revision="0041_student_applications"
branch_labels=None
depends_on=None

def common():
    return [sa.Column("id",sa.String(64),primary_key=True),sa.Column("college_id",sa.String(64),nullable=False),
            sa.Column("created_at",sa.DateTime(),nullable=False),sa.Column("updated_at",sa.DateTime(),nullable=False)]
def indexes(table,*fields):
    for field in ("college_id",*fields):
        op.create_index("ix_"+table+"_"+field,table,[field])
def upgrade():
    op.create_table("employer_profiles",*common(),
        sa.Column("user_id",sa.String(64),sa.ForeignKey("users.id"),nullable=True,unique=True),
        sa.Column("email",sa.String(255),nullable=False,unique=True),
        sa.Column("company",sa.String(160),nullable=False),sa.Column("representative",sa.String(160),nullable=False),
        sa.Column("evidence_ref",sa.String(255),nullable=False),sa.Column("status",sa.String(16),nullable=False),
        sa.Column("review_reason",sa.String(500),nullable=True),
        sa.CheckConstraint("status IN ('pending','verified','rejected','suspended')",name="ck_employer_profile_status"))
    indexes("employer_profiles","status")
    op.create_table("recruitment_profiles",*common(),
        sa.Column("student_id",sa.String(64),sa.ForeignKey("students.id"),nullable=False,unique=True),
        sa.Column("candidate_id",sa.String(64),nullable=False,unique=True),sa.Column("skills",sa.Text(),nullable=False),
        sa.Column("share_readiness",sa.Boolean(),nullable=False),sa.Column("shared_at",sa.DateTime(),nullable=False),
        sa.Column("revoked_at",sa.DateTime(),nullable=True))
    indexes("recruitment_profiles")
    op.create_table("recruitment_requests",*common(),
        sa.Column("employer_id",sa.String(64),sa.ForeignKey("employer_profiles.id"),nullable=False),
        sa.Column("student_id",sa.String(64),sa.ForeignKey("students.id"),nullable=False),
        sa.Column("candidate_id",sa.String(64),nullable=False),sa.Column("job_title",sa.String(160),nullable=False),
        sa.Column("message",sa.Text(),nullable=False),sa.Column("status",sa.String(16),nullable=False),
        sa.Column("forwarded_at",sa.DateTime(),nullable=True),sa.Column("responded_at",sa.DateTime(),nullable=True),
        sa.UniqueConstraint("employer_id","candidate_id",name="uq_recruitment_employer_candidate"),
        sa.CheckConstraint("status IN ('requested','forwarded','accepted','declined','rejected','withdrawn')",name="ck_recruitment_request_status"))
    indexes("recruitment_requests","employer_id","student_id","status")
    op.create_table("recruitment_shortlists",*common(),
        sa.Column("employer_id",sa.String(64),sa.ForeignKey("employer_profiles.id"),nullable=False),
        sa.Column("candidate_id",sa.String(64),nullable=False),
        sa.UniqueConstraint("employer_id","candidate_id",name="uq_recruitment_shortlist"))
    indexes("recruitment_shortlists","employer_id","candidate_id")
def downgrade():
    for table in ("recruitment_shortlists","recruitment_requests","recruitment_profiles","employer_profiles"):
        if op.get_bind().execute(sa.text("SELECT COUNT(*) FROM "+table)).scalar():
            raise RuntimeError("Refusing to discard recruitment records")
    for table in ("recruitment_shortlists","recruitment_requests","recruitment_profiles","employer_profiles"):
        op.drop_table(table)
