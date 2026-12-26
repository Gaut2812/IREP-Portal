"""Add program syllabus, recording metadata and private interview scheduling.

Revision ID: 0050_trainer_workflows
Revises: 0049_lab_view_one_pending
"""
from alembic import op
import sqlalchemy as sa

revision = "0050_trainer_workflows"
down_revision = "0049_lab_view_one_pending"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "syllabus_modules",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("program_id", sa.String(64), sa.ForeignKey("training_programs.id"), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
    )
    op.create_index("ix_syllabus_modules_program_id", "syllabus_modules", ["program_id"])
    op.create_table(
        "syllabus_topics",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("module_id", sa.String(64), sa.ForeignKey("syllabus_modules.id"), nullable=False),
        sa.Column("title", sa.String(160), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
    )
    op.create_index("ix_syllabus_topics_module_id", "syllabus_topics", ["module_id"])
    for table, column, target, constraint in (
        ("sessions", "syllabus_topic_id", "syllabus_topics.id", "fk_session_syllabus_topic"),
        ("sessions", "interview_id", "interviews.id", "fk_session_interview"),
        ("schedule_change_requests", "syllabus_topic_id", "syllabus_topics.id", "fk_schedule_syllabus_topic"),
        ("interview_slots", "eligible_student_id", "students.id", "fk_slot_eligible_student"),
    ):
        op.add_column(table, sa.Column(column, sa.String(64), sa.ForeignKey(target, name=constraint)),
                      inline_references=True)
    op.create_index("ix_sessions_syllabus_topic_id", "sessions", ["syllabus_topic_id"])
    op.create_index("ix_sessions_interview_id", "sessions", ["interview_id"], unique=True)
    op.add_column("sessions", sa.Column("record_class", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("recordings", sa.Column("provider_recording_id", sa.String(255)))
    op.create_index("ix_recordings_provider_recording_id", "recordings", ["provider_recording_id"], unique=True)
    op.add_column("recordings", sa.Column("description", sa.Text()))
    op.add_column("recordings", sa.Column("duration_seconds", sa.Integer()))
    op.add_column("recordings", sa.Column("published_at", sa.DateTime()))
    op.add_column("interview_slots", sa.Column("allow_recording", sa.Boolean(), nullable=False, server_default=sa.false()))
    op.add_column("interviews", sa.Column("reminder_sent_at", sa.DateTime()))
    op.add_column("interviews", sa.Column("recording_consent_at", sa.DateTime()))


def downgrade():
    for table, columns, indexes in (
        ("interviews", ("recording_consent_at", "reminder_sent_at"), ()),
        ("interview_slots", ("allow_recording", "eligible_student_id"), ()),
        ("recordings", ("published_at", "duration_seconds", "description", "provider_recording_id"),
         ("ix_recordings_provider_recording_id",)),
        ("schedule_change_requests", ("syllabus_topic_id",), ()),
        ("sessions", ("record_class", "interview_id", "syllabus_topic_id"),
         ("ix_sessions_interview_id", "ix_sessions_syllabus_topic_id")),
    ):
        for index in indexes:
            op.drop_index(index, table_name=table)
        for column in columns:
            op.drop_column(table, column)
    op.drop_table("syllabus_topics")
    op.drop_table("syllabus_modules")
