"""Register V2 tables once on the application's shared metadata."""
from core.database import Base
import models.schema  # register referenced tables
from services.v2_foundation import Foundation

foundation = Foundation(Base.metadata)

from sqlalchemy import Table, Column, String, JSON, DateTime

registration_challenges = Table("v2_registration_challenges", Base.metadata,
    Column("email", String(255), primary_key=True),
    Column("token_hash", String(64), nullable=False),
    Column("password_hash", String(255), nullable=False),
    Column("details", JSON, nullable=False),
    Column("expires_at", DateTime, nullable=False))

from services.v2_courses import Courses

courses = Courses(foundation)

from services.v2_coding import Coding

coding = Coding(foundation)

from services.v2_assessments import Assessments

assessments = Assessments(foundation)

from services.v2_classroom import Classroom

classroom = Classroom(foundation)

from services.v2_labs import Labs

labs = Labs(foundation)

from services.v2_readiness import Readiness

readiness = Readiness(foundation, courses, coding, assessments, classroom)

from services.v2_recruitment import Recruitment

recruitment = Recruitment(foundation)

from services.v2_parents import Parents

parents = Parents(foundation, readiness)
