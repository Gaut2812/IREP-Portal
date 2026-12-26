"""Optional planning dates, program descriptions and applicant preference."""
import sqlalchemy as sa
from alembic import op

revision = "0051_training_directory"
down_revision = "0050_trainer_workflows"
branch_labels = depends_on = None


def upgrade():
    for table in ("training_programs", "program_batches"):
        op.add_column(table, sa.Column("start_date", sa.Date()))
        op.add_column(table, sa.Column("end_date", sa.Date()))
    op.add_column("training_programs", sa.Column("description", sa.Text()))
    # SQLite supports an inline nullable reference without rebuilding the intake table.
    if op.get_bind().dialect.name == "sqlite":
        op.execute("ALTER TABLE student_applications ADD COLUMN program_id VARCHAR(64) "
                   "CONSTRAINT fk_application_program REFERENCES training_programs(id)")
    else:
        op.add_column("student_applications", sa.Column("program_id", sa.String(64),
                      sa.ForeignKey("training_programs.id", name="fk_application_program")))


def downgrade():
    if op.get_bind().dialect.name != "sqlite":
        op.drop_constraint("fk_application_program", "student_applications", type_="foreignkey")
    op.drop_column("student_applications", "program_id")
    op.drop_column("training_programs", "description")
    for table in ("training_programs", "program_batches"):
        op.drop_column(table, "end_date")
        op.drop_column(table, "start_date")
