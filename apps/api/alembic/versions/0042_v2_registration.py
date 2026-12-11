"""Local V2 registration challenges and academic year."""
from alembic import op
import sqlalchemy as sa

revision = "0042_v2_registration"
down_revision = "0041_v2_foundation"
branch_labels = None
depends_on = None

def upgrade():
    op.add_column("v2_affiliations", sa.Column("study_year", sa.Integer(), nullable=True))
    op.create_table("v2_registration_challenges",
        sa.Column("email", sa.String(255), primary_key=True),
        sa.Column("token_hash", sa.String(64), nullable=False),
        sa.Column("password_hash", sa.String(255), nullable=False),
        sa.Column("details", sa.JSON(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False))

def downgrade():
    op.drop_table("v2_registration_challenges")
    with op.batch_alter_table("v2_affiliations") as batch:
        batch.drop_column("study_year")
