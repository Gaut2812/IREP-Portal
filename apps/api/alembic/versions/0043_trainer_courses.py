"""Add scoped trainer author and native batch to existing Course table."""
from alembic import op
import sqlalchemy as sa
revision="0043_trainer_courses"
down_revision="0042_native_recruitment"
branch_labels=None
depends_on=None

def upgrade():
    with op.batch_alter_table("courses") as b:
        b.add_column(sa.Column("batch_id",sa.String(64),nullable=True))
        b.add_column(sa.Column("author_trainer_id",sa.String(64),nullable=True))
        b.create_foreign_key("fk_course_batch","batches",["batch_id"],["id"])
        b.create_foreign_key("fk_course_trainer","trainers",["author_trainer_id"],["id"])
        b.create_index("ix_courses_batch_id",["batch_id"])
        b.create_index("ix_courses_author_trainer_id",["author_trainer_id"])
        b.create_check_constraint("ck_course_training_scope","(batch_id IS NULL AND author_trainer_id IS NULL) OR (batch_id IS NOT NULL AND author_trainer_id IS NOT NULL)")

def downgrade():
    if op.get_bind().execute(sa.text("SELECT COUNT(*) FROM courses WHERE batch_id IS NOT NULL OR author_trainer_id IS NOT NULL")).scalar():
        raise RuntimeError("Cannot downgrade with trainer courses")
    with op.batch_alter_table("courses") as b:
        b.drop_constraint("ck_course_training_scope",type_="check")
        b.drop_index("ix_courses_author_trainer_id")
        b.drop_index("ix_courses_batch_id")
        b.drop_constraint("fk_course_trainer",type_="foreignkey")
        b.drop_constraint("fk_course_batch",type_="foreignkey")
        b.drop_column("author_trainer_id")
        b.drop_column("batch_id")
