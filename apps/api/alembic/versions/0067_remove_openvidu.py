"""Remove OpenVidu: its room members, its recording ids and per-class automatic recording

Live classes run on LiveKit only (decided 2026-12-22, OpenVidu removed 2026-12-26). Drops what only the
OpenVidu adapter used:
- live_meeting_members (personal OpenVidu room links)
- recordings.provider_recording_id (OpenVidu recording ids; LiveKit recordings use egress_id)
- sessions.record_class (OpenVidu automatic recording; LiveKit records only when the trainer presses Record)

Drops data: review before running on a database that ever used OpenVidu (rows recorded through OpenVidu
lose their provider id and cannot be played back).

Revision ID: 0067_remove_openvidu
Revises: 0066_live_recording
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = '0067_remove_openvidu'
down_revision: Union[str, None] = '0066_live_recording'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('live_meeting_members', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_live_meeting_members_user_id'))
        batch_op.drop_index(batch_op.f('ix_live_meeting_members_provider_member_id'))
        batch_op.drop_index(batch_op.f('ix_live_meeting_members_meeting_id'))
        batch_op.drop_index(batch_op.f('ix_live_meeting_members_college_id'))
    op.drop_table('live_meeting_members')

    # plain DROP COLUMN, not batch mode: rebuilding `sessions` would turn the inline foreign keys of 0050 into
    # table constraints, and 0050's own downgrade (plain DROP COLUMN of interview_id) would then fail on SQLite
    op.drop_index('ix_recordings_provider_recording_id', table_name='recordings')
    op.drop_column('recordings', 'provider_recording_id')
    op.drop_column('sessions', 'record_class')


def downgrade() -> None:
    op.add_column('sessions', sa.Column('record_class', sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column('recordings', sa.Column('provider_recording_id', sa.String(255)))
    op.create_index('ix_recordings_provider_recording_id', 'recordings', ['provider_recording_id'], unique=True)

    op.create_table('live_meeting_members',
    sa.Column('id', sa.String(length=64), nullable=False),
    sa.Column('meeting_id', sa.String(length=64), nullable=False),
    sa.Column('user_id', sa.String(length=64), nullable=False),
    sa.Column('provider_member_id', sa.String(length=64), nullable=False),
    sa.Column('role', sa.String(length=16), nullable=False),
    sa.Column('college_id', sa.String(length=64), nullable=False),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.Column('updated_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['meeting_id'], ['live_meetings.id'], name='fk_live_meeting_members_meeting_id_live_meetings'),
    sa.ForeignKeyConstraint(['user_id'], ['users.id'], name='fk_live_meeting_members_user_id_users'),
    sa.PrimaryKeyConstraint('id'),
    sa.UniqueConstraint('meeting_id', 'user_id', name='uq_live_meeting_members_meeting_user')
    )
    with op.batch_alter_table('live_meeting_members', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_live_meeting_members_college_id'), ['college_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_live_meeting_members_meeting_id'), ['meeting_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_live_meeting_members_provider_member_id'), ['provider_member_id'], unique=True)
        batch_op.create_index(batch_op.f('ix_live_meeting_members_user_id'), ['user_id'], unique=False)
