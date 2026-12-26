"""Keep legacy submissions and comments on their original revision."""
import sqlalchemy as sa
from alembic import op

revision = "0060_code_reviews"
down_revision = "0059_project_workspace"
branch_labels = depends_on = None

columns = {
    "pull_requests": {"origin": sa.String(16), "submitted_at": sa.DateTime(), "head_sha": sa.String(64),
                      "check_results": sa.JSON(), "review_log": sa.JSON(), "drafts": sa.JSON()},
    "pull_request_files": {"source_text": sa.Text()},
    "pull_request_comments": {"side": sa.String(8)},
}


def upgrade():
    inspector = sa.inspect(op.get_bind())
    for table, fields in columns.items():
        existing = {column["name"] for column in inspector.get_columns(table)}
        if "revision" not in existing:
            op.add_column(table, sa.Column("revision", sa.Integer(), nullable=False, server_default="1"))
        for name, kind in fields.items():
            if name not in existing:
                op.add_column(table, sa.Column(name, kind))


def downgrade():
    for table, fields in columns.items():
        for name in [*fields, "revision"]:
            op.drop_column(table, name)
