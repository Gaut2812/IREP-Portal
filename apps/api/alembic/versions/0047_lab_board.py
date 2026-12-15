"""Labs v1.5 Lab board: session events (socket), extra-time and multi-node requests, trainer test runs (preview sessions)

Revision ID: 0047_lab_board
Revises: 0046_project_task_submissions
Create Date: 2026-12-13 21:15:34.979931

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0047_lab_board'
down_revision: Union[str, None] = '0046_project_task_submissions'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table('lab_requests',
    sa.Column('id', sa.String(length=64), nullable=False),
    sa.Column('student_id', sa.String(length=64), nullable=False),
    sa.Column('type', sa.String(length=16), nullable=False),
    sa.Column('reason', sa.String(length=300), nullable=False),
    sa.Column('extra_min', sa.Integer(), nullable=True),
    sa.Column('status', sa.String(length=16), nullable=False),
    sa.Column('requested_at', sa.DateTime(), nullable=False),
    sa.Column('decided_by', sa.String(length=64), nullable=True),
    sa.Column('decided_at', sa.DateTime(), nullable=True),
    sa.Column('expires_at', sa.DateTime(), nullable=True),
    sa.Column('note', sa.String(length=300), nullable=True),
    sa.Column('college_id', sa.String(length=64), nullable=False),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.Column('updated_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['student_id'], ['students.id'], name='fk_lab_requests_student'),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('lab_requests', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_lab_requests_college_id'), ['college_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_lab_requests_status'), ['status'], unique=False)
        batch_op.create_index(batch_op.f('ix_lab_requests_student_id'), ['student_id'], unique=False)

    op.create_table('lab_session_events',
    sa.Column('id', sa.String(length=64), nullable=False),
    sa.Column('session_id', sa.String(length=64), nullable=False),
    sa.Column('type', sa.String(length=32), nullable=False),
    sa.Column('payload', sa.JSON(), nullable=False),
    sa.Column('at', sa.DateTime(), nullable=False),
    sa.Column('college_id', sa.String(length=64), nullable=False),
    sa.Column('created_at', sa.DateTime(), nullable=False),
    sa.Column('updated_at', sa.DateTime(), nullable=False),
    sa.ForeignKeyConstraint(['session_id'], ['lab_sessions.id'], name='fk_lab_session_events_session', ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    with op.batch_alter_table('lab_session_events', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_lab_session_events_at'), ['at'], unique=False)
        batch_op.create_index(batch_op.f('ix_lab_session_events_college_id'), ['college_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_lab_session_events_session_id'), ['session_id'], unique=False)

    with op.batch_alter_table('lab_sessions', schema=None) as batch_op:
        batch_op.add_column(sa.Column('trainer_id', sa.String(length=64), nullable=True))
        batch_op.alter_column('student_id',
               existing_type=sa.VARCHAR(length=64),
               nullable=True)
        batch_op.create_index(batch_op.f('ix_lab_sessions_trainer_id'), ['trainer_id'], unique=False)
        batch_op.create_foreign_key('fk_lab_sessions_trainer', 'trainers', ['trainer_id'], ['id'])



def downgrade() -> None:
    with op.batch_alter_table('lab_session_events', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_lab_session_events_session_id'))
        batch_op.drop_index(batch_op.f('ix_lab_session_events_college_id'))
        batch_op.drop_index(batch_op.f('ix_lab_session_events_at'))
    op.drop_table('lab_session_events')

    # trainers' test runs have no student; they are throwaway machines and cannot survive NOT NULL
    op.execute("DELETE FROM lab_sessions WHERE student_id IS NULL")
    with op.batch_alter_table('lab_sessions', schema=None) as batch_op:
        batch_op.drop_constraint('fk_lab_sessions_trainer', type_='foreignkey')
        batch_op.drop_index(batch_op.f('ix_lab_sessions_trainer_id'))
        batch_op.alter_column('student_id',
               existing_type=sa.VARCHAR(length=64),
               nullable=False)
        batch_op.drop_column('trainer_id')

    with op.batch_alter_table('lab_requests', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_lab_requests_student_id'))
        batch_op.drop_index(batch_op.f('ix_lab_requests_status'))
        batch_op.drop_index(batch_op.f('ix_lab_requests_college_id'))
    op.drop_table('lab_requests')
