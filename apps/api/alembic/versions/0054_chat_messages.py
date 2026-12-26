"""Conversation-scoped replies and private, message-owned attachments."""
from alembic import op
import sqlalchemy as sa

revision = "0054_chat_messages"
down_revision = "0053_test_feedback"
branch_labels = None
depends_on = None


def columns(table):
    yield sa.Column("reply_to_id", sa.String(64))
    yield sa.Column("attachment_name", sa.String(160))
    yield sa.Column("attachment_data", sa.LargeBinary())
    if table == "direct_messages":
        yield sa.Column("code_snippet", sa.Text())


def upgrade():
    for table in ("group_messages", "direct_messages"):
        existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}
        for col in columns(table):
            if col.name not in existing:
                op.add_column(table, col)


def downgrade():
    for table in ("group_messages", "direct_messages"):
        for col in columns(table):
            op.drop_column(table, col.name)
