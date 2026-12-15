"""Record the learner's chosen IREP training program.

Revision ID: 0050_application_program
Revises: 0049_lab_view_one_pending
"""
import sqlalchemy as sa
from alembic import op

revision = "0050_application_program"
down_revision = "0049_lab_view_one_pending"
branch_labels = None
depends_on = None


def upgrade():
    with op.batch_alter_table("student_applications") as batch:
        batch.add_column(sa.Column("program_id", sa.String(64), nullable=True))
        batch.create_foreign_key("fk_student_application_program", "training_programs", ["program_id"], ["id"])


def downgrade():
    with op.batch_alter_table("student_applications") as batch:
        batch.drop_constraint("fk_student_application_program", type_="foreignkey")
        batch.drop_column("program_id")
