"""Live classes: removal that holds, and no REC badge unless something is recorded

`live_meetings.removed_user_ids` lists who the trainer removed; join refuses them until the trainer lets them
back in. `is_recording` used to default to true, so every LiveKit class showed REC although nothing records yet:
existing LiveKit rows are set to false (the seeded in-portal demo class keeps its value).

Revision ID: 0051_live_moderation
Revises: 0050_live_attendance
Create Date: 2026-12-22
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = '0051_live_moderation'
down_revision: Union[str, None] = '0050_live_attendance'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('live_meetings') as batch_op:
        batch_op.add_column(sa.Column('removed_user_ids', sa.JSON(), nullable=False, server_default=sa.text("'[]'")))  # existing rows
    op.execute(sa.text("UPDATE live_meetings SET is_recording = :off WHERE provider = 'livekit'").bindparams(off=False))


def downgrade() -> None:
    with op.batch_alter_table('live_meetings') as batch_op:
        batch_op.drop_column('removed_user_ids')
