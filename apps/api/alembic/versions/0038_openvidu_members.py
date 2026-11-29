"""OpenVidu Meet room members: one per person per class (personal link, attendance from webhooks)

Revision ID: 0038_openvidu_members
Revises: 0037_invitations
Create Date: 2026-11-29 13:36:53.460817

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0038_openvidu_members'
down_revision: Union[str, None] = '0037_invitations'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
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



def downgrade() -> None:
    with op.batch_alter_table('live_meeting_members', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_live_meeting_members_user_id'))
        batch_op.drop_index(batch_op.f('ix_live_meeting_members_provider_member_id'))
        batch_op.drop_index(batch_op.f('ix_live_meeting_members_meeting_id'))
        batch_op.drop_index(batch_op.f('ix_live_meeting_members_college_id'))

    op.drop_table('live_meeting_members')

