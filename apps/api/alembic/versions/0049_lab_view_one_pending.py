"""Lab board: at most one pending "Ask to view" per trainer and lab session

Two requests sent at the same moment both passed the API's check before either was saved, so a student could answer
one while the trainer's panel waited on the other. A partial unique index lets the database decide.

Revision ID: 0049_lab_view_one_pending
Revises: 0048_lab_tracks
Create Date: 2026-12-15
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = '0049_lab_view_one_pending'
down_revision: Union[str, None] = '0048_lab_tracks'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

PENDING = sa.text("status = 'pending'")


def upgrade() -> None:
    # Duplicates made before this index: keep the newest pending request of each pair, expire the rest.
    op.execute(sa.text("""
        UPDATE lab_views SET status = 'expired'
        WHERE status = 'pending' AND EXISTS (
            SELECT 1 FROM lab_views newer
            WHERE newer.session_id = lab_views.session_id AND newer.trainer_id = lab_views.trainer_id
              AND newer.status = 'pending'
              AND (newer.requested_at > lab_views.requested_at
                   OR (newer.requested_at = lab_views.requested_at AND newer.id > lab_views.id)))
    """))
    op.create_index('uq_lab_views_one_pending', 'lab_views', ['session_id', 'trainer_id'], unique=True,
                    sqlite_where=PENDING, postgresql_where=PENDING)


def downgrade() -> None:
    op.drop_index('uq_lab_views_one_pending', table_name='lab_views')
