"""student profile photo and change requests

Revision ID: 0039_profile_requests
Revises: 0038_openvidu_members
Create Date: 2026-12-03 16:02:55.745972

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0039_profile_requests'
down_revision: Union[str, None] = '0038_openvidu_members'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('profile_change_requests',
    sa.Column('id', sa.String(length=64), nullable=False),
    sa.Column('student_id', sa.String(length=64), nullable=False),
    sa.Column('field', sa.String(length=32), nullable=False),
    sa.Column('current_value', sa.String(length=255), nullable=True),
    sa.Column('requested_value', sa.String(length=255), nullable=False),
    sa.Column('reason', sa.Text(), nullable=True),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('decision_note', sa.Text(), nullable=True),
    sa.Column('decided_by', sa.String(length=64), nullable=True),
    sa.Column('decided_at', sa.DateTime(), nullable=True),
    sa.Column('college_id', sa.String(length=64), nullable=False),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.Column('updated_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['student_id'], ['students.id'], name='fk_profile_change_requests_student_id_students'),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('profile_change_requests', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_profile_change_requests_college_id'), ['college_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_profile_change_requests_status'), ['status'], unique=False)
        batch_op.create_index(batch_op.f('ix_profile_change_requests_student_id'), ['student_id'], unique=False)

    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.add_column(sa.Column('avatar_key', sa.String(length=512), nullable=True))



def downgrade() -> None:
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.drop_column('avatar_key')

    with op.batch_alter_table('profile_change_requests', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_profile_change_requests_student_id'))
        batch_op.drop_index(batch_op.f('ix_profile_change_requests_status'))
        batch_op.drop_index(batch_op.f('ix_profile_change_requests_college_id'))

    op.drop_table('profile_change_requests')

