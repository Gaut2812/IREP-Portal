"""Constrain syllabus order and allow optional course-to-topic links."""
from alembic import op
import sqlalchemy as sa

revision = "0057_curriculum"
down_revision = "0056_credentials"
branch_labels = None
depends_on = None


def upgrade():
    db = op.get_bind()
    inspector = sa.inspect(db)
    for table, parent, index in (
        ("syllabus_modules", "program_id", "uq_syllabus_module_order"),
        ("syllabus_topics", "module_id", "uq_syllabus_topic_order"),
    ):
        if any(i["name"] == index for i in inspector.get_indexes(table)):
            continue
        # Only repair lists with collisions or invalid positions. Retain display order and IDs.
        entries = sa.table(table, sa.column("id"), sa.column(parent), sa.column("position"))
        scope = entries.c[parent]
        invalid = sa.select(scope).group_by(scope).having(sa.or_(
            sa.func.count() != sa.func.count(sa.distinct(entries.c.position)),
            sa.func.min(entries.c.position) < 1, sa.func.max(entries.c.position) > 9999))
        for key in db.scalars(invalid).all():
            ids = db.scalars(sa.select(entries.c.id).where(scope == key)
                             .order_by(entries.c.position, entries.c.id)).all()
            if len(ids) > 9999:
                raise RuntimeError("Syllabus list exceeds the supported order range")
            for pos, row_id in enumerate(ids, 1):
                db.execute(entries.update().where(entries.c.id == row_id).values(position=pos))
        op.create_index(index, table, [parent, "position"], unique=True)
    if not inspector.has_table("course_topics"):
        op.create_table("course_topics",
            sa.Column("course_id", sa.String(64), sa.ForeignKey("courses.id", ondelete="CASCADE"), primary_key=True),
            sa.Column("topic_id", sa.String(64), sa.ForeignKey("syllabus_topics.id"), nullable=False))


def downgrade():
    op.drop_table("course_topics")
    op.drop_index("uq_syllabus_topic_order", table_name="syllabus_topics")
    op.drop_index("uq_syllabus_module_order", table_name="syllabus_modules")
