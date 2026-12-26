"""Live classes: pair LiveKit join and leave events per connection

A student whose network drops gets a new LiveKit connection; the old connection's late "left" event used to
close the student's presence. Each event now keeps the connection's participant sid. Old rows keep a null sid
and are paired per user, as before.

Revision ID: 0050_live_attendance
Revises: 0049_lab_view_one_pending
Create Date: 2026-12-22
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = '0050_live_attendance'
down_revision: Union[str, None] = '0049_lab_view_one_pending'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.add_column('join_events', sa.Column('participant_sid', sa.String(length=64), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('join_events') as batch:
        batch.drop_column('participant_sid')
