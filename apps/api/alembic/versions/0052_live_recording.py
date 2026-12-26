"""Live-class recording: LiveKit Egress id, where the file is, and when it expires

`recordings.egress_id` (unique) ties a recording to the recorder's job, so a repeated webhook or a retried
start never makes a second row; `storage` says whether the file is on local disk (seeded and older rows) or in
the recordings bucket; `started_at`, `started_by` (told when it fails), `error` and `expires_on` (RECORDING_RETENTION_DAYS) serve the sweeps.
New statuses (starting, recording, failed, expired) fit the existing String(16) column.

Revision ID: 0052_live_recording
Revises: 0051_live_moderation
Create Date: 2026-12-22
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = '0052_live_recording'
down_revision: Union[str, None] = '0051_live_moderation'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('recordings') as batch_op:
        batch_op.add_column(sa.Column('egress_id', sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column('storage', sa.String(length=8), nullable=False, server_default='local'))
        batch_op.add_column(sa.Column('started_at', sa.DateTime(), nullable=True))
        batch_op.add_column(sa.Column('started_by', sa.String(length=64), nullable=True))
        batch_op.add_column(sa.Column('error', sa.String(length=500), nullable=True))
        batch_op.add_column(sa.Column('expires_on', sa.Date(), nullable=True))
        batch_op.create_unique_constraint('uq_recordings_egress_id', ['egress_id'])


def downgrade() -> None:
    with op.batch_alter_table('recordings') as batch_op:
        batch_op.drop_constraint('uq_recordings_egress_id', type_='unique')
        batch_op.drop_column('expires_on')
        batch_op.drop_column('error')
        batch_op.drop_column('started_by')
        batch_op.drop_column('started_at')
        batch_op.drop_column('storage')
        batch_op.drop_column('egress_id')
