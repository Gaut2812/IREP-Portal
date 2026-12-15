"""Native student application intake, without replacing original users or students."""
from alembic import op
import sqlalchemy as sa

revision = "0041_student_applications"
down_revision = "0040_lab_assessments"
branch_labels = None
depends_on = None

def upgrade():
    op.create_table("student_applications",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("college_id", sa.String(64), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("email", sa.String(255), nullable=False),
        sa.Column("register_no", sa.String(64), nullable=False),
        sa.Column("branch_id", sa.String(64), sa.ForeignKey("branches.id"), nullable=False),
        sa.Column("semester", sa.Integer(), nullable=False),
        sa.Column("date_of_birth", sa.Date(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("reviewed_by", sa.String(64), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("review_reason", sa.String(500), nullable=True),
        sa.Column("student_id", sa.String(64), sa.ForeignKey("students.id"), nullable=True, unique=True),
        sa.UniqueConstraint("email", name="uq_student_application_email"),
        sa.UniqueConstraint("register_no", name="uq_student_application_register"),
        sa.CheckConstraint("status IN ('pending','verified','rejected','allocated')", name="ck_student_application_status"),
        sa.CheckConstraint("semester BETWEEN 2 AND 7", name="ck_student_application_semester"))
    op.create_index("ix_student_applications_college_id", "student_applications", ["college_id"])
    op.create_index("ix_student_applications_status", "student_applications", ["status"])

def downgrade():
    if op.get_bind().execute(sa.text("SELECT COUNT(*) FROM student_applications")).scalar():
        raise RuntimeError("Refusing to discard existing student applications")
    op.drop_table("student_applications")
