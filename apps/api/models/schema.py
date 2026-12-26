import datetime
from typing import Optional, List
from sqlalchemy import LargeBinary, String, Integer, Float, Boolean, Text, DateTime, Date, ForeignKey, JSON, UniqueConstraint, CheckConstraint, Index, false, text
from sqlalchemy.orm import Mapped, mapped_column, relationship
from core.database import Base, TenantModel

class College(TenantModel):
    __tablename__ = "colleges"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    code: Mapped[str] = mapped_column(String(64), unique=True)
    logo_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    chat_retention_days: Mapped[int] = mapped_column(Integer, default=365)
    # Screen 45 (IREP staff): onboarding state and feature switches
    city: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    state: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="active")   # onboarding, active, suspended
    features: Mapped[dict] = mapped_column(JSON, default=dict)


class MouTerm(TenantModel):
    """One version of a college's MoU (screen 45). At most one is active."""
    __tablename__ = "mou_terms"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    starts_on: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    ends_on: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    students_cap: Mapped[int] = mapped_column(Integer, nullable=False)
    lab_hours_per_student: Mapped[int] = mapped_column(Integer, default=40)
    ai_calls_per_day: Mapped[int] = mapped_column(Integer, default=30)
    storage_gb: Mapped[int] = mapped_column(Integer, default=50)
    fee_per_student_inr: Mapped[int] = mapped_column(Integer, default=0)
    # S16 billing: overage rates agreed in the MoU (0 = not charged)
    lab_overage_inr_per_hour: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    storage_overage_inr_per_gb: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)   # draft, active, superseded
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

class User(TenantModel):
    __tablename__ = "users"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    email: Mapped[str] = mapped_column(String(255), index=True, unique=True, nullable=False)   # one account per email (sign-in looks it up)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), index=True, nullable=False) # student, trainer, college_admin, parent, super_admin
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    phone: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    avatar_initials: Mapped[str] = mapped_column(String(8), default="IR")
    language_pref: Mapped[str] = mapped_column(String(8), default="en") # en or ta
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    failed_logins: Mapped[int] = mapped_column(Integer, default=0)
    locked_until: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    avatar_key: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)   # profile photo (storage key), else initials

class Student(TenantModel):
    __tablename__ = "students"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"))
    register_no: Mapped[str] = mapped_column(String(64), index=True, nullable=False)
    branch: Mapped[str] = mapped_column(String(64), default="AI & DS")
    semester: Mapped[int] = mapped_column(Integer, default=5)
    batch_name: Mapped[str] = mapped_column(String(64), default="AI & DS · Sem 5 Batch")
    readiness_score: Mapped[int] = mapped_column(Integer, default=74)
    readiness_band: Mapped[str] = mapped_column(String(32), default="Nearly Ready") # Placement Ready, Nearly Ready, Needs Support
    readiness_delta: Mapped[int] = mapped_column(Integer, default=6)
    problems_solved: Mapped[int] = mapped_column(Integer, default=286)
    attendance_pct: Mapped[int] = mapped_column(Integer, default=92)
    streak_days: Mapped[int] = mapped_column(Integer, default=19)
    # S0 cohort structure
    branch_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("branches.id"), nullable=True, index=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("batches.id"), nullable=True, index=True)
    # S16 DPDP: under 18 -> optional purposes need verifiable parental consent (services/consent.py)
    date_of_birth: Mapped[Optional[datetime.date]] = mapped_column(Date, nullable=True)
    track: Mapped[str] = mapped_column(String(64), default="AI & Data Science")
    academic_year: Mapped[str] = mapped_column(String(16), default="2026-27")

class Trainer(TenantModel):
    __tablename__ = "trainers"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"))
    designation: Mapped[str] = mapped_column(String(128), default="Senior Technical Trainer")
    specialization: Mapped[str] = mapped_column(String(128), default="AI & Cloud Systems")
    teams_upn: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)   # licensed Teams organizer account

class ParentStudent(TenantModel):
    __tablename__ = "parent_student"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    parent_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"))
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"))
    relationship: Mapped[str] = mapped_column(String(32), default="Father")

# Screen 08 & 13: Live Sessions and Attendance
class SessionItem(TenantModel):
    __tablename__ = "sessions"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    track: Mapped[str] = mapped_column(String(64), default="AI & DS")
    trainer_name: Mapped[str] = mapped_column(String(128), default="Arun Kumar")
    scheduled_start: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    scheduled_end: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    duration_min: Mapped[int] = mapped_column(Integer, default=60)
    session_type: Mapped[str] = mapped_column(String(32), default="Live") # Live, In-lab / Hybrid
    status: Mapped[str] = mapped_column(String(32), default="Upcoming") # Attended, Missed, Upcoming, Scheduled, In Progress
    recording_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    recording_duration: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    has_lab_preload: Mapped[bool] = mapped_column(Boolean, default=False)
    lab_name: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("batches.id"), nullable=True, index=True)
    week_no: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Screens 05/06: room booking and substitutes
    room: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    substitute_trainer_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("trainers.id"), nullable=True)
    # Labs track S13: a read-only spectate link the trainer posts for this class (e.g. a JupyterHub share)
    spectate_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    spectate_label: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    syllabus_topic_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("syllabus_topics.id", name="fk_session_syllabus_topic"), index=True)
    interview_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("interviews.id", name="fk_session_interview"), unique=True, index=True)
    record_class: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")

class SessionAttendance(TenantModel):
    __tablename__ = "session_attendance"
    __table_args__ = (Index("uq_attendance_student_session", "student_id", "session_id", unique=True),)
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id"))
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"))
    minutes_present: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(32), default="Present") # Present, Absent, Partial
    marked_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=datetime.datetime.utcnow)
    source: Mapped[str] = mapped_column(String(16), default="auto")   # auto (75% rule), qr, manual
    overridden_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    override_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

# Screen 24: Coding Lab
class CodingProblem(TenantModel):
    __tablename__ = "coding_problems"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    slug: Mapped[Optional[str]] = mapped_column(String(128), index=True, nullable=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    difficulty: Mapped[str] = mapped_column(String(32), default="Medium", index=True)
    topic: Mapped[str] = mapped_column(String(64), default="Union-Find", index=True)
    company_tags: Mapped[str] = mapped_column(String(255), default="Product cos.")
    week_info: Mapped[str] = mapped_column(String(128), default="Week 8 · Pattern drill · 3 of 6 solved")
    statement: Mapped[str] = mapped_column(Text, nullable=False)
    example_input: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    example_output: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    constraints: Mapped[str] = mapped_column(Text, nullable=False)
    time_limit_ms: Mapped[int] = mapped_column(Integer, default=2000)
    memory_limit_mb: Mapped[int] = mapped_column(Integer, default=256)
    starter_codes: Mapped[dict] = mapped_column(JSON, default=dict)
    starter_code: Mapped[str] = mapped_column(Text, default="")
    trainer_notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    trainer_author: Mapped[str] = mapped_column(String(128), default="Arun K.")
    # Screen 22 (L13): published to batches (None = every batch); the platform tenant holds the IREP bank (L37)
    status: Mapped[str] = mapped_column(String(16), default="published", server_default="published", index=True)  # draft, published
    batch_ids: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    # function: a LeetCode-style method; the judge adds a driver (services/code_harness.py), tests run in Python.
    # stdio: a program that reads stdin and prints the answer, in any language.
    io_mode: Mapped[str] = mapped_column(String(16), default="stdio", server_default="stdio")
    supported_languages: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    starts_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    due_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    published_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    source_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)   # bank item it was imported from

    # Relationships
    test_cases: Mapped[List["TestCase"]] = relationship(
        "TestCase", back_populates="problem", cascade="all, delete-orphan", order_by="TestCase.test_order"
    )
    submissions: Mapped[List["CodingSubmission"]] = relationship(
        "CodingSubmission", back_populates="problem", cascade="all, delete-orphan"
    )

class TestCase(TenantModel):
    __tablename__ = "test_cases"
    __test__ = False
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    problem_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("coding_problems.id", ondelete="CASCADE"), index=True, nullable=False
    )
    test_order: Mapped[int] = mapped_column(Integer, default=1)
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False, index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    input_data: Mapped[str] = mapped_column(Text, nullable=False)
    expected_output: Mapped[str] = mapped_column(Text, nullable=False)
    explanation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Relationships
    problem: Mapped["CodingProblem"] = relationship("CodingProblem", back_populates="test_cases")
    submission_results: Mapped[List["SubmissionResult"]] = relationship(
        "SubmissionResult", back_populates="test_case", cascade="all, delete-orphan"
    )

class CodingSubmission(TenantModel):
    __tablename__ = "coding_submissions"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    problem_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("coding_problems.id", ondelete="CASCADE"), index=True, nullable=False
    )
    student_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("students.id", ondelete="CASCADE"), index=True, nullable=False
    )
    language: Mapped[str] = mapped_column(String(32), default="python")
    code: Mapped[str] = mapped_column(Text, nullable=False)
    runtime_ms: Mapped[Optional[int]] = mapped_column(Integer, nullable=True, default=42)
    memory_mb: Mapped[Optional[float]] = mapped_column(Float, nullable=True, default=16.1)
    status: Mapped[str] = mapped_column(String(32), default="Pending", index=True)
    tests_passed: Mapped[int] = mapped_column(Integer, default=0)
    tests_total: Mapped[int] = mapped_column(Integer, default=0)
    hints_used: Mapped[int] = mapped_column(Integer, default=0)
    trainer_feedback: Mapped[Optional[str]] = mapped_column(Text)
    error_message: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Relationships
    problem: Mapped["CodingProblem"] = relationship("CodingProblem", back_populates="submissions")
    student: Mapped["Student"] = relationship("Student")
    results: Mapped[List["SubmissionResult"]] = relationship(
        "SubmissionResult", back_populates="submission", cascade="all, delete-orphan"
    )

class SubmissionResult(TenantModel):
    __tablename__ = "submission_results"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    submission_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("coding_submissions.id", ondelete="CASCADE"), index=True, nullable=False
    )
    test_case_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("test_cases.id", ondelete="CASCADE"), index=True, nullable=False
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    runtime_ms: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    memory_mb: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    actual_output: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    error_output: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Relationships
    submission: Mapped["CodingSubmission"] = relationship("CodingSubmission", back_populates="results")
    test_case: Mapped["TestCase"] = relationship("TestCase", back_populates="submission_results")

class CodingHintUsage(TenantModel):
    __tablename__ = "coding_hint_usages"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    problem_id: Mapped[str] = mapped_column(String(64), ForeignKey("coding_problems.id", ondelete="CASCADE"))
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", ondelete="CASCADE"))
    hint_number: Mapped[int] = mapped_column(Integer, default=1)
    hint_text: Mapped[str] = mapped_column(Text)

# Screen 23: Practice Tests
class PracticeTest(TenantModel):
    __tablename__ = "practice_tests"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str] = mapped_column(String(128), default="Service Company Pattern · Aptitude")
    duration_min: Mapped[int] = mapped_column(Integer, default=30)
    total_questions: Mapped[int] = mapped_column(Integer, default=30)
    sections_json: Mapped[dict] = mapped_column(JSON, default=dict)
    # Screen 22 (L13): published to batches (None = every batch); the platform tenant holds the IREP bank (L37)
    status: Mapped[str] = mapped_column(String(16), default="published", server_default="published", index=True)  # draft, published
    batch_ids: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)
    due_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    published_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    source_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)   # bank item it was imported from
    single_attempt: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    starts_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    marks_per_question: Mapped[int] = mapped_column(Integer, default=1, server_default="1")

class PracticeQuestion(TenantModel):
    __tablename__ = "practice_questions"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    test_id: Mapped[str] = mapped_column(String(64), ForeignKey("practice_tests.id"))
    question_number: Mapped[int] = mapped_column(Integer, nullable=False)
    section_name: Mapped[str] = mapped_column(String(64), default="Quantitative")
    topic: Mapped[str] = mapped_column(String(64), default="Time & Work")
    question_text: Mapped[str] = mapped_column(Text, nullable=False)
    difficulty: Mapped[Optional[str]] = mapped_column(String(16))
    option_a: Mapped[str] = mapped_column(String(255))
    option_b: Mapped[str] = mapped_column(String(255))
    option_c: Mapped[str] = mapped_column(String(255))
    option_d: Mapped[str] = mapped_column(String(255))
    correct_option: Mapped[str] = mapped_column(String(8), default="B")
    explanation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

class TestAttempt(TenantModel):
    __tablename__ = "test_attempts"
    __test__ = False

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    test_id: Mapped[str] = mapped_column(String(64), ForeignKey("practice_tests.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    status: Mapped[str] = mapped_column(String(32), default="in_progress") # in_progress, submitted, expired
    started_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=datetime.datetime.utcnow)
    ends_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    submitted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    score: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    total_questions: Mapped[int] = mapped_column(Integer, default=30)
    accuracy_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    time_taken_sec: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    trainer_feedback: Mapped[Optional[str]] = mapped_column(Text)
    feedback_by: Mapped[Optional[str]] = mapped_column(String(255))
    # A lost connection pauses the clock: the server credits the gap since the last heartbeat (capped), see
    # routers/student.py _credit_pause. paused_seconds is the total credited so far.
    last_seen_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    paused_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

class AttemptAnswer(TenantModel):
    __tablename__ = "attempt_answers"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    attempt_id: Mapped[str] = mapped_column(String(64), ForeignKey("test_attempts.id"), index=True)
    question_id: Mapped[str] = mapped_column(String(64), ForeignKey("practice_questions.id"))
    question_number: Mapped[int] = mapped_column(Integer, nullable=False)
    selected_option: Mapped[Optional[str]] = mapped_column(String(8), nullable=True)
    is_marked_for_review: Mapped[bool] = mapped_column(Boolean, default=False)
    is_correct: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    saved_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=datetime.datetime.utcnow)

class ProctorEvent(TenantModel):
    __tablename__ = "proctor_events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    attempt_id: Mapped[str] = mapped_column(String(64), ForeignKey("test_attempts.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"))
    event_type: Mapped[str] = mapped_column(String(64), nullable=False) # tab_switch, fullscreen_exit, copy_paste_attempt
    details: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    timestamp: Mapped[datetime.datetime] = mapped_column(DateTime, default=datetime.datetime.utcnow)

class TopicScore(TenantModel):
    __tablename__ = "topic_scores"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    attempt_id: Mapped[str] = mapped_column(String(64), ForeignKey("test_attempts.id"), index=True)
    section_name: Mapped[str] = mapped_column(String(64), nullable=False)
    topic: Mapped[str] = mapped_column(String(64), nullable=False)
    score: Mapped[int] = mapped_column(Integer, default=0)
    total: Mapped[int] = mapped_column(Integer, default=0)
    accuracy_pct: Mapped[float] = mapped_column(Float, default=0.0)
    status_band: Mapped[str] = mapped_column(String(32), default="Good") # Strong, Good, Needs Support

# Screen 29: Virtual Labs
class VirtualLabItem(TenantModel):
    __tablename__ = "virtual_labs"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    category: Mapped[str] = mapped_column(String(64), default="Software Engineering")
    description: Mapped[str] = mapped_column(Text, nullable=False)
    eligibility_chip: Mapped[str] = mapped_column(String(64), default="Sem 2+")
    status_chip: Mapped[str] = mapped_column(String(64), default="Ready")
    tag_color: Mapped[str] = mapped_column(String(32), default="green")
    footer_text: Mapped[str] = mapped_column(String(128))
    requires_approval: Mapped[bool] = mapped_column(Boolean, default=False)
    is_active_session: Mapped[bool] = mapped_column(Boolean, default=False)
    active_filename: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    active_minutes: Mapped[int] = mapped_column(Integer, default=0)
    # S-29 entitlement & metering
    min_semester: Mapped[int] = mapped_column(Integer, default=2)
    allowed_tracks: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)     # None = every track
    session_minutes: Mapped[int] = mapped_column(Integer, default=120)
    meter: Mapped[str] = mapped_column(String(16), default="lab_minutes")          # lab_minutes | cloud_credits
    icon: Mapped[str] = mapped_column(String(16), default="terminal")
    image: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)       # container image for the docker adapter
    # Labs track (S9+): one launcher for server labs, browser labs with signed beacons, external sandboxes
    runtime: Mapped[str] = mapped_column(String(16), default="server", server_default="server")   # server, browser, external
    profile: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)      # JupyterHub profile slug (server labs)
    browser_kit: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)  # sql, python (browser labs)
    external_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)  # e.g. AWS Academy Learner Lab
    network: Mapped[str] = mapped_column(String(32), default="none")              # none | isolated (cyber range)
    default_file: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

# Screen 30: Sprint Board
class SprintTask(TenantModel):
    __tablename__ = "sprint_tasks"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(String(64), default="proj_clinic_01")
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    tag: Mapped[str] = mapped_column(String(64), default="Feature")
    tag_type: Mapped[str] = mapped_column(String(32), default="feature") # feature, ai, backend, frontend, qa, devops
    column_name: Mapped[str] = mapped_column(String(32), default="todo") # todo, in_progress, code_review, done
    assignee_initials: Mapped[str] = mapped_column(String(8), default="PR")
    assignee_name: Mapped[str] = mapped_column(String(64), default="Priya R")
    story_points: Mapped[int] = mapped_column(Integer, default=3)
    pr_number: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    # S-30 board structure
    team_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    sprint_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    assignee_student_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    created_by_student_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)   # None: the trainer or the seed
    due_on: Mapped[Optional[datetime.date]] = mapped_column(Date, nullable=True)
    priority: Mapped[str] = mapped_column(String(12), default="medium", server_default="medium")
    work_submissions: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)

# Screen 36: Mock Interviews
class MockInterview(TenantModel):
    __tablename__ = "mock_interviews"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"))
    round_title: Mapped[str] = mapped_column(String(128), default="Mock Interview #2 – Technical")
    interview_date: Mapped[str] = mapped_column(String(64), default="Oct 8 · 40 min")
    interviewer_name: Mapped[str] = mapped_column(String(128), default="Arun K.")
    overall_score: Mapped[float] = mapped_column(Float, default=3.8)
    service_chip: Mapped[str] = mapped_column(String(64), default="Hire-ready for service roles")
    product_chip: Mapped[str] = mapped_column(String(64), default="Improve for product roles")
    problem_solving: Mapped[int] = mapped_column(Integer, default=4)
    coding_correctness: Mapped[int] = mapped_column(Integer, default=4)
    thinking_aloud: Mapped[int] = mapped_column(Integer, default=3)
    core_cs: Mapped[int] = mapped_column(Integer, default=4)
    project_explanation: Mapped[int] = mapped_column(Integer, default=4)
    communication: Mapped[int] = mapped_column(Integer, default=3)
    feedback_text: Mapped[str] = mapped_column(Text)
    recording_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)

# Screen 34 & 35: Discussion Groups & Trainer Message Hub
class DiscussionGroup(TenantModel):
    __tablename__ = "discussion_groups"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    unread_badge: Mapped[int] = mapped_column(Integer, default=0)
    is_locked_announcement: Mapped[bool] = mapped_column(Boolean, default=False)
    moderators: Mapped[str] = mapped_column(String(255), default="Arun K. and Meena S.")
    members_count: Mapped[int] = mapped_column(Integer, default=42)
    online_count: Mapped[int] = mapped_column(Integer, default=18)
    pinned_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    kind: Mapped[str] = mapped_column(String(32), default="batch")   # batch, track_doubts, daily_dsa, team, announcements, gd
    icon: Mapped[str] = mapped_column(String(16), default="users")
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)

class GroupMessage(TenantModel):
    __tablename__ = "group_messages"
    reply_to_id: Mapped[Optional[str]] = mapped_column(String(64))
    attachment_name: Mapped[Optional[str]] = mapped_column(String(160))
    attachment_data: Mapped[Optional[bytes]] = mapped_column(LargeBinary, deferred=True)
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    group_id: Mapped[str] = mapped_column(String(64), ForeignKey("discussion_groups.id"))
    sender_name: Mapped[str] = mapped_column(String(128), nullable=False)
    sender_role: Mapped[str] = mapped_column(String(32), default="Student")
    sender_initials: Mapped[str] = mapped_column(String(8), default="SN")
    message_text: Mapped[str] = mapped_column(Text, nullable=False)
    code_snippet: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_marked_as_answer: Mapped[bool] = mapped_column(Boolean, default=False)
    reactions_count: Mapped[int] = mapped_column(Integer, default=0)
    timestamp_str: Mapped[str] = mapped_column(String(32), default="10:32 AM")
    sender_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    is_removed: Mapped[bool] = mapped_column(Boolean, default=False)
    # the sender may edit (within EDIT_WINDOW_MIN) or delete their own message; moderators still see the original
    edited_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    deleted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    original_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    removed_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

class TrainerDirectThread(TenantModel):
    __tablename__ = "trainer_direct_threads"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    contact_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    student_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)   # the child a parent thread is about
    trainer_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"))
    contact_name: Mapped[str] = mapped_column(String(128), nullable=False) # e.g. Mr. Ramesh K
    contact_category: Mapped[str] = mapped_column(String(32), default="Parents") # Parents, College, Groups
    contact_role_chip: Mapped[str] = mapped_column(String(128), default="Parent · Priya R")
    avatar_initials: Mapped[str] = mapped_column(String(8), default="RK")
    pref_language: Mapped[str] = mapped_column(String(32), default="Prefers Tamil")
    unread_badge: Mapped[int] = mapped_column(Integer, default=0)
    last_message_preview: Mapped[str] = mapped_column(String(255), default="")
    last_message_time: Mapped[str] = mapped_column(String(32), default="10:45 AM")

class DirectMessage(TenantModel):
    __tablename__ = "direct_messages"
    reply_to_id: Mapped[Optional[str]] = mapped_column(String(64))
    attachment_name: Mapped[Optional[str]] = mapped_column(String(160))
    attachment_data: Mapped[Optional[bytes]] = mapped_column(LargeBinary, deferred=True)
    code_snippet: Mapped[Optional[str]] = mapped_column(Text)
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    thread_id: Mapped[str] = mapped_column(String(64), ForeignKey("trainer_direct_threads.id"))
    is_incoming: Mapped[bool] = mapped_column(Boolean, default=True)
    sender_name: Mapped[str] = mapped_column(String(128))
    text_en: Mapped[str] = mapped_column(Text, nullable=False)
    text_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    timestamp_str: Mapped[str] = mapped_column(String(32), default="10:45 AM")
    sender_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    original_lang: Mapped[str] = mapped_column(String(8), default="en")
    read_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    # the sender may edit (within DM_EDIT_WINDOW_MIN) or delete for everyone; first_text is kept for audit
    edited_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    deleted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    first_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


# Screen 35: translation cache + broadcasts
class TranslationCache(TenantModel):
    __tablename__ = "translations_cache"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)   # sha256(src|dst|text)
    src: Mapped[str] = mapped_column(String(8), nullable=False)
    dst: Mapped[str] = mapped_column(String(8), nullable=False)
    source_text: Mapped[str] = mapped_column(Text, nullable=False)
    translated_text: Mapped[str] = mapped_column(Text, nullable=False)
    engine: Mapped[str] = mapped_column(String(32), default="fake")


class Broadcast(TenantModel):
    __tablename__ = "broadcasts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    author_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"))
    audience: Mapped[str] = mapped_column(String(16), nullable=False)        # students | parents | both
    batch_ids: Mapped[str] = mapped_column(Text, default="[]")               # JSON list
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)
    delivery: Mapped[str] = mapped_column(Text, default="{}")                # JSON delivery report
    # S14: college announcements (41, L30) and fan-out at scale through the outbox, 500 per chunk
    author_role: Mapped[str] = mapped_column(String(16), default="trainer", server_default="trainer")   # trainer, college
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    body_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="done", server_default="done")              # sending, done
    recipients_total: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    delivered: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    chunks_total: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    chunks_done: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class Survey(TenantModel):
    """Screen 02 (college settings) creates it, screen 40 (parent) answers it: link L26."""
    __tablename__ = "surveys"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title_en: Mapped[str] = mapped_column(String(255), nullable=False)
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    questions: Mapped[list] = mapped_column(JSON, default=list)       # [{id, kind: rating|choice|text, text_en, text_ta, options_en, options_ta, required}]
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)   # draft, published, closed
    published_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    closes_on: Mapped[Optional[datetime.date]] = mapped_column(Date, nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class SurveyResponse(TenantModel):
    __tablename__ = "survey_responses"
    __table_args__ = (UniqueConstraint("survey_id", "parent_user_id", name="uq_survey_response"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    survey_id: Mapped[str] = mapped_column(String(64), ForeignKey("surveys.id", name="fk_response_survey"), index=True)
    parent_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id", name="fk_response_parent"), index=True)
    answers: Mapped[dict] = mapped_column(JSON, default=dict)          # {question_id: value}

# Screen 15: Parent View Monthly Cards
class ParentMonthlyRecord(TenantModel):
    __tablename__ = "parent_monthly_records"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"))
    month_name: Mapped[str] = mapped_column(String(32), default="October")
    area: Mapped[str] = mapped_column(String(64)) # Coding, Aptitude test, Project, Communication
    prev_month_val: Mapped[str] = mapped_column(String(64))
    curr_month_val: Mapped[str] = mapped_column(String(64))
    status_text: Mapped[str] = mapped_column(String(64))
    status_color: Mapped[str] = mapped_column(String(32), default="green") # green, amber, blue

# Screen 32: Student Portfolio Projects
class StudentProject(TenantModel):
    __tablename__ = "student_projects"
    __table_args__ = (Index("uq_portfolio_team", "student_id", "source_team_id", unique=True),)
    source_team_id: Mapped[Optional[str]] = mapped_column(String(64))
    portfolio_details: Mapped[Optional[dict]] = mapped_column(JSON)
    review_log: Mapped[Optional[list]] = mapped_column(JSON)
    review_state: Mapped[Optional[str]] = mapped_column(String(20))
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"))
    title: Mapped[str] = mapped_column(String(128), nullable=False)
    tagline: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    category: Mapped[str] = mapped_column(String(64), default="machine_learning") # machine_learning, fullstack, iot, cloud
    description: Mapped[str] = mapped_column(Text, nullable=False)
    parent_summary: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    role_description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    team_size: Mapped[int] = mapped_column(Integer, default=1)
    team_name: Mapped[str] = mapped_column(String(64), default="")
    tech_stack: Mapped[str] = mapped_column(Text, default="[]") # JSON list of strings
    github_url: Mapped[str] = mapped_column(String(255), nullable=False)
    live_demo_url: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    status: Mapped[str] = mapped_column(String(32), default="deployed") # deployed, completed, in_progress, review
    is_featured: Mapped[bool] = mapped_column(Boolean, default=False)
    trainer_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    trainer_name: Mapped[str] = mapped_column(String(128), default="")
    trainer_feedback: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    score_percent: Mapped[int] = mapped_column(Integer, default=0)



class PortfolioProfile(TenantModel):
    __tablename__ = "portfolio_profiles"
    student_id: Mapped[str] = mapped_column(ForeignKey("students.id"), primary_key=True)
    bio: Mapped[Optional[str]] = mapped_column(Text)
    github: Mapped[Optional[str]] = mapped_column(String(255))
    linkedin: Mapped[Optional[str]] = mapped_column(String(255))
    skills: Mapped[Optional[list]] = mapped_column(JSON)
    share_token: Mapped[Optional[str]] = mapped_column(String(64), unique=True)
    share_consent_id: Mapped[Optional[str]] = mapped_column(String(64))
    shared_projects: Mapped[Optional[list]] = mapped_column(JSON)


class PortfolioImage(TenantModel):
    __tablename__ = "portfolio_images"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("student_projects.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(16))
    mime: Mapped[str] = mapped_column(String(32))
    content: Mapped[bytes] = mapped_column(LargeBinary, deferred=True)


# Screen 32: Verified Skills & Badges
class StudentSkill(TenantModel):
    __tablename__ = "student_skills"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"))
    skill_name: Mapped[str] = mapped_column(String(64), nullable=False)
    category: Mapped[str] = mapped_column(String(32), default="Core CS")
    level: Mapped[str] = mapped_column(String(32), default="Gold") # Gold, Silver, Advanced, Proficient
    problems_solved: Mapped[int] = mapped_column(Integer, default=0)
    verified_by: Mapped[str] = mapped_column(String(128), default="")

# Screen 33: Parent Project Demo Day Event
class ProjectDemoEvent(TenantModel):
    __tablename__ = "project_demo_events"
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(128), nullable=False)
    event_date: Mapped[str] = mapped_column(String(64), nullable=False)
    venue: Mapped[str] = mapped_column(String(128), default="Auditorium A & Live Stream")
    description: Mapped[str] = mapped_column(Text, nullable=False)
    rsvp_status: Mapped[str] = mapped_column(String(32), default="none") # none, attending, declined
    guest_count: Mapped[int] = mapped_column(Integer, default=1)

# Screen 31: Trainer Code Reviews (Pull Requests)
class PullRequest(TenantModel):
    __tablename__ = "pull_requests"
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    origin: Mapped[Optional[str]] = mapped_column(String(16))
    submitted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime)
    head_sha: Mapped[Optional[str]] = mapped_column(String(64))
    check_results: Mapped[Optional[dict]] = mapped_column(JSON)
    review_log: Mapped[Optional[list]] = mapped_column(JSON)
    drafts: Mapped[Optional[dict]] = mapped_column(JSON)
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    pr_number: Mapped[str] = mapped_column(String(32), nullable=False) # e.g. "#39", "#41"
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    project_id: Mapped[str] = mapped_column(String(64), default="proj_clinic_02")
    project_name: Mapped[str] = mapped_column(String(128), default="Clinic Appointment System")
    team_name: Mapped[str] = mapped_column(String(64), default="Team Phoenix")
    task_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("sprint_tasks.id"), nullable=True)
    author_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"))
    author_name: Mapped[str] = mapped_column(String(128), default="Priya R")
    author_initials: Mapped[str] = mapped_column(String(8), default="PR")
    source_branch: Mapped[str] = mapped_column(String(64), default="feat/booking-tests")
    target_branch: Mapped[str] = mapped_column(String(64), default="main")
    status: Mapped[str] = mapped_column(String(32), default="pending") # pending, approved, changes_requested
    story_points: Mapped[int] = mapped_column(Integer, default=3)
    automated_checks_passed: Mapped[bool] = mapped_column(Boolean, default=False)
    automated_checks_summary: Mapped[str] = mapped_column(String(255), default="")
    diff_summary: Mapped[str] = mapped_column(String(128), default="")
    review_feedback: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    code_quality_score: Mapped[Optional[int]] = mapped_column(Integer)
    test_coverage_score: Mapped[Optional[int]] = mapped_column(Integer)
    modularity_score: Mapped[Optional[int]] = mapped_column(Integer)
    reviewed_by: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    reviewed_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=datetime.datetime.utcnow)

class PullRequestFile(TenantModel):
    __tablename__ = "pull_request_files"
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    source_text: Mapped[Optional[str]] = mapped_column(Text)
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    pr_id: Mapped[str] = mapped_column(String(64), ForeignKey("pull_requests.id"))
    filename: Mapped[str] = mapped_column(String(255), nullable=False)
    change_type: Mapped[str] = mapped_column(String(32), default="modified") # modified, added, deleted
    additions: Mapped[int] = mapped_column(Integer, default=0)
    deletions: Mapped[int] = mapped_column(Integer, default=0)
    diff_content: Mapped[str] = mapped_column(Text, nullable=False)

class PullRequestComment(TenantModel):
    __tablename__ = "pull_request_comments"
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    side: Mapped[Optional[str]] = mapped_column(String(8))
    
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    pr_id: Mapped[str] = mapped_column(String(64), ForeignKey("pull_requests.id"))
    file_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    line_number: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    author_name: Mapped[str] = mapped_column(String(128), default="Arun Kumar")
    author_role: Mapped[str] = mapped_column(String(32), default="Trainer")
    comment_text: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=datetime.datetime.utcnow)




# ---------------------------------------------------------------------------
# S0 Foundation: college structure, cohort, governance
# ---------------------------------------------------------------------------
from sqlalchemy import UniqueConstraint, Date


class Branch(TenantModel):
    __tablename__ = "branches"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)      # CSE, IT, AI & DS, Cybersecurity
    code: Mapped[str] = mapped_column(String(32), nullable=False)       # CSE, IT, AIDS, CYB
    track: Mapped[str] = mapped_column(String(64), default="Software Engineering")
    hod_name: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)


class Batch(TenantModel):
    __tablename__ = "batches"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    branch_id: Mapped[str] = mapped_column(String(64), ForeignKey("branches.id"), index=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)      # CSE-A · Sem 5
    short_name: Mapped[str] = mapped_column(String(32), nullable=False) # CSE-A
    semester: Mapped[int] = mapped_column(Integer, default=5, index=True)
    academic_year: Mapped[str] = mapped_column(String(16), default="2026-27")
    track: Mapped[str] = mapped_column(String(64), default="Software Engineering")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)


class BatchTrainer(TenantModel):
    __tablename__ = "batch_trainers"
    __table_args__ = (UniqueConstraint("batch_id", "trainer_id", name="uq_batch_trainer"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    batch_id: Mapped[str] = mapped_column(String(64), ForeignKey("batches.id"), index=True)
    trainer_id: Mapped[str] = mapped_column(String(64), ForeignKey("trainers.id"), index=True)
    role: Mapped[str] = mapped_column(String(32), default="primary")   # primary, substitute


class TrainingProgram(Base):
    __tablename__ = "training_programs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), unique=True)
    track: Mapped[str] = mapped_column(String(64))
    description: Mapped[Optional[str]] = mapped_column(Text)
    start_date: Mapped[Optional[datetime.date]] = mapped_column(Date)
    end_date: Mapped[Optional[datetime.date]] = mapped_column(Date)


class ProgramBatch(Base):
    __tablename__ = "program_batches"
    __table_args__ = (CheckConstraint("capacity > 0", name="ck_program_batch_capacity"),)

    batch_id: Mapped[str] = mapped_column(ForeignKey("batches.id"), primary_key=True)
    program_id: Mapped[str] = mapped_column(ForeignKey("training_programs.id"), index=True)
    capacity: Mapped[int] = mapped_column(Integer)
    start_date: Mapped[Optional[datetime.date]] = mapped_column(Date)
    end_date: Mapped[Optional[datetime.date]] = mapped_column(Date)


class SyllabusModule(Base):
    __tablename__ = "syllabus_modules"
    __table_args__ = (Index("uq_syllabus_module_order", "program_id", "position", unique=True),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    program_id: Mapped[str] = mapped_column(ForeignKey("training_programs.id"), index=True)
    title: Mapped[str] = mapped_column(String(160))
    position: Mapped[int] = mapped_column(Integer)


class SyllabusTopic(Base):
    __tablename__ = "syllabus_topics"
    __table_args__ = (Index("uq_syllabus_topic_order", "module_id", "position", unique=True),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    module_id: Mapped[str] = mapped_column(ForeignKey("syllabus_modules.id"), index=True)
    title: Mapped[str] = mapped_column(String(160))
    position: Mapped[int] = mapped_column(Integer)


class Certificate(TenantModel):
    __tablename__ = "certificates"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    issuer: Mapped[str] = mapped_column(String(128), default="IREP")
    cert_type: Mapped[str] = mapped_column(String(32), default="course")   # course, external, exam
    status: Mapped[str] = mapped_column(String(32), default="earned", index=True)  # earned, scheduled, pending_proof, rejected, revoked
    issued_on: Mapped[Optional[datetime.date]] = mapped_column(Date, nullable=True, index=True)
    exam_date: Mapped[Optional[datetime.date]] = mapped_column(Date, nullable=True)
    expires_on: Mapped[Optional[datetime.date]] = mapped_column(Date)
    review_log: Mapped[Optional[list]] = mapped_column(JSON)
    verify_code: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    proof_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    # S11 (26 ↔ 43, L10): external proof, verified only after trainer approval (release rule 5.1.4)
    credential_id: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)     # the issuer's id or verify link
    proof_key: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)         # services/storage key, never a public URL
    proof_filename: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    proof_submitted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    decision_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    voucher_code: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)      # an IREP-funded exam voucher (28 counts them)


class Internship(TenantModel):
    __tablename__ = "internships"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    company: Mapped[str] = mapped_column(String(128), nullable=False)
    role_title: Mapped[str] = mapped_column(String(128), default="Software Intern")
    status: Mapped[str] = mapped_column(String(32), default="secured")  # secured, offered, completed
    semester: Mapped[int] = mapped_column(Integer, default=6)
    secured_on: Mapped[Optional[datetime.date]] = mapped_column(Date, nullable=True)


class Invitation(TenantModel):
    """Phase 5: one invitation per invited account. Local mode keeps only the SHA-256 of a one-time set-password token
    (48 h); Keycloak mode has no token (Keycloak emails its own link)."""
    __tablename__ = "invitations"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id", name="fk_invitations_user_id_users"), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    provider: Mapped[str] = mapped_column(String(16), default="local", server_default="local")   # local | keycloak
    token_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, unique=True, index=True)
    expires_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    send_seq: Mapped[int] = mapped_column(Integer, default=1, server_default="1")       # bumped by each resend
    emailed_seq: Mapped[int] = mapped_column(Integer, default=0, server_default="0")    # the last send the mailer finished
    last_sent_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    accepted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    revoked_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    invited_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    invited_by_name: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)


class AuditLog(TenantModel):
    """Append-only audit trail for sensitive actions (P04)."""
    __tablename__ = "audit_log"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    actor_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    actor_role: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)   # login.success, rsvp.save, ...
    entity_type: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    entity_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    detail: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    ip_address: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class Course(TenantModel):
    """Screen 46: library course (platform tenant). Students read published ones (screen 11)."""
    __tablename__ = "courses"
    __table_args__ = (CheckConstraint("(batch_id IS NULL AND author_trainer_id IS NULL) OR (batch_id IS NOT NULL AND author_trainer_id IS NOT NULL)", name="ck_course_training_scope"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title_en: Mapped[str] = mapped_column(String(255), nullable=False)
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    track: Mapped[str] = mapped_column(String(64), default="All", index=True)        # a track name, or "All"
    semester: Mapped[int] = mapped_column(Integer, nullable=False, index=True)
    skill_key: Mapped[str] = mapped_column(String(32), nullable=False)              # dashboard skill bar it feeds (L33)
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)    # draft, published
    published_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    description_en: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    description_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    thumbnail_key: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)     # services/storage keys, served signed
    intro_video_key: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("batches.id", name="fk_course_batch"), nullable=True,index=True)
    author_trainer_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("trainers.id", name="fk_course_trainer"), nullable=True,index=True)


class CourseTopic(Base):
    """Optional link from a group-owned library resource to a program topic."""
    __tablename__ = "course_topics"

    course_id: Mapped[str] = mapped_column(ForeignKey("courses.id", ondelete="CASCADE"), primary_key=True)
    topic_id: Mapped[str] = mapped_column(ForeignKey("syllabus_topics.id"))


class Lesson(TenantModel):
    __tablename__ = "lessons"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    course_id: Mapped[str] = mapped_column(String(64), ForeignKey("courses.id", name="fk_lesson_course"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=1)
    title_en: Mapped[str] = mapped_column(String(255), nullable=False)
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    body_en: Mapped[str] = mapped_column(Text, default="")
    body_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    duration_min: Mapped[int] = mapped_column(Integer, default=20)
    video_key: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)


class LessonProgress(TenantModel):
    """A student's completed lesson (student's own college)."""
    __tablename__ = "lesson_progress"
    __table_args__ = (UniqueConstraint("student_id", "lesson_id", name="uq_lesson_progress"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_progress_student"), index=True)
    lesson_id: Mapped[str] = mapped_column(String(64), ForeignKey("lessons.id", name="fk_progress_lesson"), index=True)
    completed_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False, default=datetime.datetime.utcnow)


class NotificationTemplate(TenantModel):
    """Screen 46 -> 44 (L37): Tamil and English text for a notification key, with {placeholders}."""
    __tablename__ = "notification_templates"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    key: Mapped[str] = mapped_column(String(64), unique=True, nullable=False)
    title_en: Mapped[str] = mapped_column(String(255), nullable=False)
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    body_en: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    body_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class ScheduleChange(TenantModel):
    """An individual request for a change to a dated, assigned item."""
    __tablename__ = "schedule_changes"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(ForeignKey("students.id"), index=True)
    batch_id: Mapped[str] = mapped_column(String(64))
    trainer_id: Mapped[str] = mapped_column(ForeignKey("trainers.id"), index=True)
    kind: Mapped[str] = mapped_column(String(32))
    target_id: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(512))
    original_at: Mapped[datetime.datetime] = mapped_column(DateTime)
    requested_for: Mapped[datetime.datetime] = mapped_column(DateTime)
    reason: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    decision_note: Mapped[Optional[str]] = mapped_column(Text)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64))
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime)


class LeaveRequest(TenantModel):
    """Screens 10 -> 43 (link L09): a parent's leave request; changes attendance only when a trainer approves it."""
    __tablename__ = "leave_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_leave_student"), index=True)
    requested_by: Mapped[str] = mapped_column(String(64), ForeignKey("users.id", name="fk_leave_requested_by"))
    session_id: Mapped[Optional[str]] = mapped_column(String(64))
    start_date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    end_date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)   # pending, approved, denied
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decision_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class ScheduleChangeRequest(TenantModel):
    """Screens 05 -> 06 (link L11): a trainer's proposed schedule change, approved by the college."""
    __tablename__ = "schedule_change_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)                    # new, reschedule, cancel, substitute
    batch_id: Mapped[str] = mapped_column(String(64), ForeignKey("batches.id"), index=True)
    session_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("sessions.id"), nullable=True)
    proposed_title: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    syllabus_topic_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("syllabus_topics.id", name="fk_schedule_syllabus_topic"))
    proposed_start: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    proposed_end: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    proposed_room: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    substitute_trainer_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("trainers.id"), nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    requested_by_trainer_id: Mapped[str] = mapped_column(String(64), ForeignKey("trainers.id"))
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)  # pending, approved, rejected
    clashes: Mapped[list] = mapped_column(JSON, default=list)
    decision_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class TrainerNote(TenantModel):
    """Screen 04: private trainer note on a student (trainers of the student's batch only, §5.4)."""
    __tablename__ = "trainer_notes"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    author_trainer_id: Mapped[str] = mapped_column(String(64), ForeignKey("trainers.id"), index=True)
    text: Mapped[str] = mapped_column(Text, nullable=False)


class RosterChangeRequest(TenantModel):
    """Screen 04 -> 03 (link L24 up): a trainer asks the college to move or remove a student."""
    __tablename__ = "roster_change_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    from_batch_id: Mapped[str] = mapped_column(String(64), ForeignKey("batches.id"))
    to_batch_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("batches.id"), nullable=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)                    # move, remove
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    requested_by_trainer_id: Mapped[str] = mapped_column(String(64), ForeignKey("trainers.id"))
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)     # open, approved, rejected
    decision_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class NotificationPreference(TenantModel):
    """Screen 44: per-user delivery preferences. In-app is always on; language
    lives on users.language_pref (one source of truth)."""
    __tablename__ = "notification_preferences"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"), unique=True, index=True)
    email_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    sms_enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    push_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    quiet_start_hour: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)   # local hour 0-23, e.g. 21
    quiet_end_hour: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)     # e.g. 7 (wraps midnight)


class ConsentRecord(TenantModel):
    """Screen 48: one row per consent decision (append-only; a withdrawal is a
    new row). The current state is the latest row per (student, purpose)."""
    __tablename__ = "consent_records"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    subject_student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    granted_by_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"))
    purpose: Mapped[str] = mapped_column(String(32), nullable=False, index=True)   # services/consent.PURPOSES
    status: Mapped[str] = mapped_column(String(16), nullable=False)                # granted, withdrawn, requested (a minor asked)
    method: Mapped[str] = mapped_column(String(24), nullable=False)                # otp_parent, paper_form_upload, in_app
    evidence_ref: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    notice_version: Mapped[Optional[str]] = mapped_column(String(16), nullable=True)      # the notice the person saw (S16)
    verified_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)  # parent's OTP sign-in (identity check)
    recorded_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False, default=datetime.datetime.utcnow, index=True)


class DataRequest(TenantModel):
    """Screen 48 / link L27: a college admin's export or deletion request for one student."""
    __tablename__ = "data_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)                  # export, deletion
    subject_student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    requested_by: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"))
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="received", index=True)  # received, in_progress, completed, rejected
    due_on: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    result_ref: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)  # storage key of the export file
    result_summary: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)
    decision_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class ProfileChangeRequest(TenantModel):
    """Student settings: a student asks to change their email, college name or department; it applies
    only after a college admin approves it (the student cannot change tenant, class lists or sign-in alone)."""
    __tablename__ = "profile_change_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_profile_change_requests_student_id_students"), index=True)
    field: Mapped[str] = mapped_column(String(32), nullable=False)                 # email, college_name, department
    current_value: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    requested_value: Mapped[str] = mapped_column(String(255), nullable=False)     # department: the branch id
    reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending", index=True)  # pending, approved, rejected, cancelled
    decision_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class OutboxEvent(TenantModel):
    """Transactional outbox (Master Plan S1): written in the same transaction
    as the state change; side effects (SMS, email, push, fan-out) run in the
    worker after commit. See services/outbox.py."""
    __tablename__ = "outbox_events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    event_type: Mapped[str] = mapped_column(String(64), nullable=False, index=True)  # notification.deliver, audit.<action>, ...
    entity_type: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    entity_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    payload: Mapped[dict] = mapped_column(JSON, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending", index=True)  # pending, done, failed
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    available_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False, default=datetime.datetime.utcnow, index=True)
    processed_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    last_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class OtpAttempt(TenantModel):
    __tablename__ = "otp_attempts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    phone_hash: Mapped[str] = mapped_column(String(128), index=True, nullable=False)
    otp_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    expires_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    verify_attempts: Mapped[int] = mapped_column(Integer, default=0)
    consumed: Mapped[bool] = mapped_column(Boolean, default=False)


class Notification(TenantModel):
    __tablename__ = "notifications"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"), index=True)
    kind: Mapped[str] = mapped_column(String(64), default="info")  # info, approval, message, event, report, reminder
    title_en: Mapped[str] = mapped_column(String(255), nullable=False)
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    body_en: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    body_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    link: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    channel: Mapped[str] = mapped_column(String(32), default="in_app")  # in_app, sms, email
    delivery_status: Mapped[str] = mapped_column(String(32), default="delivered")
    read_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


# ---------------------------------------------------------------------------
# Screen 12: readiness snapshots, skill scores, badges, events
# ---------------------------------------------------------------------------

class ReadinessConfig(TenantModel):
    """Per-college weights (sum to 1.0) and band thresholds (P09)."""
    __tablename__ = "readiness_config"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    weights: Mapped[dict] = mapped_column(JSON, default=dict)        # {"dsa": 0.25, ...}
    band_ready_min: Mapped[int] = mapped_column(Integer, default=75)
    band_nearly_min: Mapped[int] = mapped_column(Integer, default=60)
    version: Mapped[int] = mapped_column(Integer, default=1)


class SkillScore(TenantModel):
    __tablename__ = "skill_scores"
    __table_args__ = (UniqueConstraint("student_id", "skill_key", name="uq_skill_score_student_skill"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    skill_key: Mapped[str] = mapped_column(String(32), nullable=False)   # dsa, aptitude, cloud, track, future_skills, communication
    label_en: Mapped[str] = mapped_column(String(128), nullable=False)
    label_ta: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    percentage: Mapped[int] = mapped_column(Integer, default=0)
    color: Mapped[str] = mapped_column(String(16), default="teal")
    sort_order: Mapped[int] = mapped_column(Integer, default=0)


class ReadinessSnapshot(TenantModel):
    __tablename__ = "readiness_snapshots"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    snapshot_date: Mapped[datetime.date] = mapped_column(Date, index=True)
    score: Mapped[int] = mapped_column(Integer, default=0)
    band: Mapped[str] = mapped_column(String(32), default="Needs Support")
    delta: Mapped[int] = mapped_column(Integer, default=0)
    breakdown: Mapped[dict] = mapped_column(JSON, default=dict)      # [{"key","label","value","weight","contribution"}]
    config_version: Mapped[int] = mapped_column(Integer, default=1)


class Badge(TenantModel):
    __tablename__ = "badges"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name_en: Mapped[str] = mapped_column(String(128), nullable=False)
    name_ta: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    description_en: Mapped[str] = mapped_column(String(255), nullable=False)
    description_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    icon: Mapped[str] = mapped_column(String(16), default="star")   # emoji or icon key
    rule: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)


class StudentBadge(TenantModel):
    __tablename__ = "student_badges"
    __table_args__ = (UniqueConstraint("student_id", "badge_id", name="uq_student_badge"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    badge_id: Mapped[str] = mapped_column(String(64), ForeignKey("badges.id"), index=True)
    earned_on: Mapped[datetime.date] = mapped_column(Date)


class Event(TenantModel):
    """Calendar events shared by screens 12, 15, 17, 19, 42."""
    __tablename__ = "events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title_en: Mapped[str] = mapped_column(String(255), nullable=False)
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    kind: Mapped[str] = mapped_column(String(32), default="event", index=True)  # test, interview, exam, drive, demo_day, meeting, guest
    starts_at: Mapped[datetime.datetime] = mapped_column(DateTime, index=True)
    ends_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    audience: Mapped[str] = mapped_column(String(32), default="students")  # students, parents, all, college
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    student_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)  # personal items (own exam/interview)
    location: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    description_en: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    description_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    rsvp_enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    rsvp_deadline: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)   # replies close (else at the start)
    created_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    # Screen 42: draft -> published -> cancelled; rows from before S7 are published
    status: Mapped[str] = mapped_column(String(16), default="published", server_default="published", index=True)
    published_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


# ---------------------------------------------------------------------------
# Screen 13/14: at-risk flags and rule configuration
# ---------------------------------------------------------------------------

class RulesConfig(TenantModel):
    __tablename__ = "rules_config"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    score_below: Mapped[int] = mapped_column(Integer, default=60)
    attendance_below: Mapped[int] = mapped_column(Integer, default=75)
    missed_sessions: Mapped[int] = mapped_column(Integer, default=3)
    project_delay_days: Mapped[int] = mapped_column(Integer, default=7)
    quiet_hours_start: Mapped[int] = mapped_column(Integer, default=21)   # parent alerts are held between 21:00 and 08:00
    quiet_hours_end: Mapped[int] = mapped_column(Integer, default=8)


class AtRiskFlag(TenantModel):
    __tablename__ = "at_risk_flags"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    reason_key: Mapped[str] = mapped_column(String(32), nullable=False, index=True)   # low_score, low_attendance, missed_sessions, project_delay
    reason_text: Mapped[str] = mapped_column(String(255), nullable=False)
    severity: Mapped[str] = mapped_column(String(16), default="medium")                # low, medium, high
    suggested_action: Mapped[str] = mapped_column(String(32), default="mentor")        # parent_call, extra_saturday, mentor
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)        # open, in_progress, resolved
    parent_notified: Mapped[bool] = mapped_column(Boolean, default=False)
    parent_notified_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    mentor_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)   # a trainer of the college
    mentor_assigned_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    resolution_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    resolved_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    resolved_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    flagged_on: Mapped[datetime.date] = mapped_column(Date, default=datetime.date.today)


class FlagAction(TenantModel):
    __tablename__ = "flag_actions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    flag_id: Mapped[str] = mapped_column(String(64), ForeignKey("at_risk_flags.id"), index=True)
    action_type: Mapped[str] = mapped_column(String(32), nullable=False)   # parent_call, extra_saturday, mentor, note, resolve
    note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    actor_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    actor_name: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)


# ---------------------------------------------------------------------------
# Screen 19/20: MoU report runs
# ---------------------------------------------------------------------------

class ReportRun(TenantModel):
    __tablename__ = "report_runs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title_en: Mapped[str] = mapped_column(String(255), nullable=False)
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    report_type: Mapped[str] = mapped_column(String(32), default="progress")   # progress, performance, readiness
    period_label: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    generated_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=datetime.datetime.utcnow)
    data_as_of: Mapped[datetime.date] = mapped_column(Date, default=datetime.date.today)
    file_path: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)   # relative to the API static dir
    file_size_kb: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(32), default="ready")   # queued, running, ready, failed
    generated_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


# ---------------------------------------------------------------------------
# Screen 15/16/17: parent monthly cards and RSVPs
# ---------------------------------------------------------------------------

class MonthlyCard(TenantModel):
    """One parent progress card per student per month. Released to parents only
    when status is approved or sent (trainer approval, Screen 21)."""
    __tablename__ = "monthly_cards"
    __table_args__ = (UniqueConstraint("student_id", "year", "month", name="uq_monthly_card_student_month"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    month: Mapped[int] = mapped_column(Integer, nullable=False)
    rows: Mapped[list] = mapped_column(JSON, default=list)   # [{area_en, area_ta, prev, curr, status_en, status_ta, color}]
    how_to_help_en: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    how_to_help_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    trainer_remark_en: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    trainer_remark_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    trainer_name: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)   # draft, approved, sent
    approved_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    approved_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    sent_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    pdf_path: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)


class Rsvp(TenantModel):
    __tablename__ = "rsvps"
    __table_args__ = (UniqueConstraint("event_id", "parent_user_id", name="uq_rsvp_event_parent"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    event_id: Mapped[str] = mapped_column(String(64), ForeignKey("events.id"), index=True)
    parent_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"), index=True)
    student_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="yes")   # yes, no, maybe
    guests: Mapped[int] = mapped_column(Integer, default=1)
    reason: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)   # optional, when not attending


# ---------------------------------------------------------------------------
# Screen 25: AI Study Buddy (the student's own chat; trainers see counts only, L21)
# ---------------------------------------------------------------------------

class StudyBuddyMessage(TenantModel):
    __tablename__ = "study_buddy_messages"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_buddy_student"), index=True)
    role: Mapped[str] = mapped_column(String(16), nullable=False)                 # user, assistant
    content: Mapped[str] = mapped_column(Text, nullable=False)                    # stored as sent to the model (redacted)
    topic: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)       # e.g. a coding problem id
    lang: Mapped[str] = mapped_column(String(8), default="en")
    provider: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)    # fake, anthropic
    conversation_id: Mapped[Optional[str]] = mapped_column(
        String(64), ForeignKey("buddy_conversations.id", name="fk_buddy_msg_conversation"), nullable=True, index=True)  # None: before conversations
    feedback: Mapped[Optional[str]] = mapped_column(String(8), nullable=True)     # up, down (assistant answers only)


class BuddyConversation(TenantModel):
    """A saved Study Buddy chat: its title, the course it is about (optional) and its mode."""
    __tablename__ = "buddy_conversations"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_buddy_conv_student"), index=True)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    course_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)   # a library course (platform tenant)
    mode: Mapped[str] = mapped_column(String(16), default="tutor", server_default="tutor")   # tutor, practice


# ---------------------------------------------------------------------------
# Screen 49: support desk (links L39 report-a-problem, L28 replies)
# ---------------------------------------------------------------------------

class SupportTicket(TenantModel):
    """A report-a-problem ticket. college_id is the requester's college; IREP staff see all."""
    __tablename__ = "support_tickets"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    requester_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id", name="fk_ticket_requester"), index=True)
    requester_name: Mapped[str] = mapped_column(String(128), nullable=False)
    requester_role: Mapped[str] = mapped_column(String(32), nullable=False)
    subject: Mapped[str] = mapped_column(String(255), nullable=False)
    category: Mapped[str] = mapped_column(String(16), default="question")         # bug, question, access, data
    page_path: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)    # the screen it was reported from
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)     # open, answered, closed
    last_activity_at: Mapped[datetime.datetime] = mapped_column(DateTime, default=datetime.datetime.utcnow, index=True)


class SupportMessage(TenantModel):
    __tablename__ = "support_messages"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    ticket_id: Mapped[str] = mapped_column(String(64), ForeignKey("support_tickets.id", name="fk_support_msg_ticket"), index=True)
    author_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    author_name: Mapped[str] = mapped_column(String(128), nullable=False)
    is_staff: Mapped[bool] = mapped_column(Boolean, default=False)
    body: Mapped[str] = mapped_column(Text, nullable=False)


# ---------------------------------------------------------------------------
# Screen 08: recordings, reminders, recording views
# ---------------------------------------------------------------------------

class Recording(TenantModel):
    __tablename__ = "recordings"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("sessions.id"), nullable=True, index=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str] = mapped_column(String(512), nullable=False)       # object-storage key; served via signed URL
    duration_min: Mapped[int] = mapped_column(Integer, default=60)
    chapters: Mapped[list] = mapped_column(JSON, default=list)                  # [{"at_sec": 0, "title": "..."}]
    has_transcript: Mapped[bool] = mapped_column(Boolean, default=False)
    has_summary: Mapped[bool] = mapped_column(Boolean, default=False)
    recorded_on: Mapped[Optional[datetime.date]] = mapped_column(Date, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="ready")           # processing, ready, over_quota
    size_mb: Mapped[int] = mapped_column(Integer, default=0, server_default="0")  # counts against the MoU storage_gb (L36)
    provider_recording_id: Mapped[Optional[str]] = mapped_column(String(255), unique=True, index=True)
    description: Mapped[Optional[str]] = mapped_column(Text)
    duration_seconds: Mapped[Optional[int]] = mapped_column(Integer)
    published_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime)


class SessionReminder(TenantModel):
    __tablename__ = "reminders"
    __table_args__ = (UniqueConstraint("user_id", "session_id", name="uq_reminder_user_session"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"), index=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id"), index=True)
    channel: Mapped[str] = mapped_column(String(16), default="in_app")
    remind_at: Mapped[datetime.datetime] = mapped_column(DateTime)
    delivered: Mapped[bool] = mapped_column(Boolean, default=False)


class RecordingView(TenantModel):
    __tablename__ = "recording_views"
    __table_args__ = (UniqueConstraint("student_id", "recording_id", name="uq_recording_view"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    recording_id: Mapped[str] = mapped_column(String(64), ForeignKey("recordings.id"), index=True)
    watched_seconds: Mapped[int] = mapped_column(Integer, default=0)
    completed: Mapped[bool] = mapped_column(Boolean, default=False)


# ---------------------------------------------------------------------------
# Screen 07: live classroom (meetings, join events, polls, Q&A)
# ---------------------------------------------------------------------------

class LiveMeeting(TenantModel):
    __tablename__ = "live_meetings"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id"), unique=True, index=True)
    provider: Mapped[str] = mapped_column(String(16), default="fake")            # fake, bbb, teams, livekit, openvidu
    external_meeting_id: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    started_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    ended_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    is_recording: Mapped[bool] = mapped_column(Boolean, default=True)
    sharing_user_name: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    shared_file: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    shared_source: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    shared_code: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    flow_title: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    flow_steps: Mapped[list] = mapped_column(JSON, default=list)
    finalized: Mapped[bool] = mapped_column(Boolean, default=False)
    spotlight_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)   # the trainer puts one person on the main stage
    # Microsoft Teams (LIVE_CLASS_ADAPTER=teams): Graph calendar event with a Teams meeting
    join_url: Mapped[Optional[str]] = mapped_column(String(1024), nullable=True)
    organizer_upn: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    graph_event_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    graph_online_meeting_id: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    attendance_pulled_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    unmatched_attendees: Mapped[list] = mapped_column(JSON, default=list)   # Teams names the trainer must confirm
    # LiveKit: users.id of students the trainer allowed to share their screen in this class
    share_grants: Mapped[list] = mapped_column(JSON, default=list)


class JoinEvent(TenantModel):
    __tablename__ = "join_events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"), index=True)
    event: Mapped[str] = mapped_column(String(16), nullable=False)               # joined, left
    at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False, index=True)
    source: Mapped[str] = mapped_column(String(16), default="portal")            # portal, webhook, click, teams, livekit, openvidu
    external_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)  # provider webhook id (LiveKit retries)

    __table_args__ = (UniqueConstraint("external_id", name="uq_join_events_external_id"),)


class LiveMeetingMember(TenantModel):
    """OpenVidu Meet: one room member per person per class. The member's personal link (fixed name, own secret) is
    fetched from OpenVidu at each join and never stored; webhooks name the member (participantIdentity == member id)."""
    __tablename__ = "live_meeting_members"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    meeting_id: Mapped[str] = mapped_column(String(64), ForeignKey("live_meetings.id", name="fk_live_meeting_members_meeting_id_live_meetings"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id", name="fk_live_meeting_members_user_id_users"), index=True)
    provider_member_id: Mapped[str] = mapped_column(String(64), nullable=False, unique=True, index=True)
    role: Mapped[str] = mapped_column(String(16), nullable=False)          # moderator (trainer) or speaker (student)

    __table_args__ = (UniqueConstraint("meeting_id", "user_id", name="uq_live_meeting_members_meeting_user"),)


class LivePoll(TenantModel):
    __tablename__ = "live_polls"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id"), index=True)
    question: Mapped[str] = mapped_column(Text, nullable=False)
    options: Mapped[list] = mapped_column(JSON, default=list)                    # [{"key":"a","text":"...","color":"red"}]
    is_open: Mapped[bool] = mapped_column(Boolean, default=True)
    created_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class LivePollVote(TenantModel):
    __tablename__ = "live_poll_votes"
    __table_args__ = (UniqueConstraint("poll_id", "user_id", name="uq_poll_vote_user"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    poll_id: Mapped[str] = mapped_column(String(64), ForeignKey("live_polls.id"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    option_key: Mapped[str] = mapped_column(String(8), nullable=False)


class QaQuestion(TenantModel):
    __tablename__ = "qa_questions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id"), index=True)
    author_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    author_name: Mapped[str] = mapped_column(String(128), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    answered_at_sec: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    is_hidden: Mapped[bool] = mapped_column(Boolean, default=False)


class QaUpvote(TenantModel):
    __tablename__ = "qa_upvotes"
    __table_args__ = (UniqueConstraint("question_id", "user_id", name="uq_qa_upvote_user"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    question_id: Mapped[str] = mapped_column(String(64), ForeignKey("qa_questions.id"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)


# ---------------------------------------------------------------------------
# Screen 29: virtual labs (sessions, approvals, usage ledger)
# ---------------------------------------------------------------------------

class LabSession(TenantModel):
    __tablename__ = "lab_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    lab_id: Mapped[str] = mapped_column(String(64), ForeignKey("virtual_labs.id"), index=True)
    # NULL only for a trainer's test run of an assessment (mode "preview"), which belongs to trainer_id
    student_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("students.id"), index=True, nullable=True)
    trainer_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("trainers.id", name="fk_lab_sessions_trainer"),
                                                      index=True, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="running", index=True)   # starting, running, stopped, expired
    provider: Mapped[str] = mapped_column(String(16), default="fake")
    container_ref: Mapped[Optional[str]] = mapped_column(String(128), nullable=True)
    workspace_file: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    started_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    expires_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    last_active_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    stopped_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    stop_reason: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)   # user, expired, idle, trainer
    # S13 metering (server labs, cAdvisor): cumulative CPU, peak memory, last sample
    cpu_seconds: Mapped[float] = mapped_column(Float, default=0, server_default="0")
    mem_peak_mb: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    metered_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    # Labs v1.6 (docs/labs/LABS_FRONTEND_PLAN.md §11.3): practice, assessment or trainer preview
    mode: Mapped[str] = mapped_column(String(16), default="practice", server_default="practice", index=True)
    attempt_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    idempotency_key: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    extended_min: Mapped[int] = mapped_column(Integer, default=0, server_default="0")


class LabExercise(TenantModel):
    """S13 grading checkers: a lab exercise checked against an expected result kept on the server."""
    __tablename__ = "lab_exercises"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    lab_id: Mapped[str] = mapped_column(String(64), ForeignKey("virtual_labs.id", name="fk_exercise_lab"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=1)
    title_en: Mapped[str] = mapped_column(String(255), nullable=False)
    title_ta: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    prompt_en: Mapped[str] = mapped_column(Text, nullable=False)
    prompt_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    setup: Mapped[Optional[str]] = mapped_column(Text, nullable=True)          # SQL run first (sql) or starter code (python)
    expected: Mapped[list] = mapped_column(JSON, default=list)                 # sql: rows; python: output lines. Never sent to clients
    ordered: Mapped[bool] = mapped_column(Boolean, default=False)              # sql: row order matters
    points: Mapped[int] = mapped_column(Integer, default=10)


class LabExerciseResult(TenantModel):
    __tablename__ = "lab_exercise_results"
    __table_args__ = (UniqueConstraint("student_id", "exercise_id", name="uq_exercise_result"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_exres_student"), index=True)
    exercise_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_exercises.id", name="fk_exres_exercise"), index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    passed: Mapped[bool] = mapped_column(Boolean, default=False)
    passed_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class LabApproval(TenantModel):
    __tablename__ = "lab_approvals"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    lab_id: Mapped[str] = mapped_column(String(64), ForeignKey("virtual_labs.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)  # pending, approved, denied
    student_reason: Mapped[Optional[str]] = mapped_column(Text)
    aup_accepted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


# ---------------------------------------------------------------------------
# Screens 29 and 50: trainer-set lab assessments (Linux, Docker & K8s), labs plan v1.6 §11.3.
# Check params, scripts and the setup script never leave the server for students.
# ---------------------------------------------------------------------------

class LabAssessment(TenantModel):
    __tablename__ = "lab_assessments"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)                    # linux | docker_k8s
    created_by: Mapped[str] = mapped_column(String(64), ForeignKey("trainers.id", name="fk_lab_assessments_created_by_trainers"), index=True)
    brief_md: Mapped[str] = mapped_column(Text, default="")
    setup_script: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    opens_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    closes_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    time_limit_min: Mapped[int] = mapped_column(Integer, default=60)
    self_checks_allowed: Mapped[int] = mapped_column(Integer, default=3)
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)     # draft, scheduled, open, closed
    version: Mapped[int] = mapped_column(Integer, default=1)
    last_test_run_ok: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)


class LabAssessmentBatch(TenantModel):
    __tablename__ = "lab_assessment_batches"
    __table_args__ = (UniqueConstraint("assessment_id", "batch_id", name="uq_lab_assessment_batch"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    assessment_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_assessments.id", name="fk_lab_assessment_batches_assessment"), index=True)
    batch_id: Mapped[str] = mapped_column(String(64), ForeignKey("batches.id", name="fk_lab_assessment_batches_batch"), index=True)


class LabAssessmentTask(TenantModel):
    __tablename__ = "lab_assessment_tasks"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    assessment_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_assessments.id", name="fk_lab_assessment_tasks_assessment"), index=True)
    ordinal: Mapped[int] = mapped_column(Integer, default=1)
    text_md: Mapped[str] = mapped_column(Text, nullable=False)
    points: Mapped[int] = mapped_column(Integer, default=10)
    check_type: Mapped[str] = mapped_column(String(32), nullable=False)
    check_params: Mapped[dict] = mapped_column(JSON, default=dict)
    check_script: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    timeout_sec: Mapped[int] = mapped_column(Integer, default=10)
    fail_message: Mapped[str] = mapped_column(String(512), default="")


class LabAssessmentAttempt(TenantModel):
    __tablename__ = "lab_assessment_attempts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    assessment_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_assessments.id", name="fk_lab_attempts_assessment"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_lab_attempts_student"), index=True)
    session_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    started_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    deadline_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    extended_min: Mapped[int] = mapped_column(Integer, default=0)
    outage_min: Mapped[int] = mapped_column(Integer, default=0)
    self_checks_used: Mapped[int] = mapped_column(Integer, default=0)
    state: Mapped[str] = mapped_column(String(16), default="in_progress", index=True)   # in_progress, interrupted, submitted, graded
    interrupted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    resolution: Mapped[Optional[str]] = mapped_column(String(24), nullable=True)        # retry | grade_last_check
    retry_granted_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class LabSelfCheck(TenantModel):
    __tablename__ = "lab_self_checks"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    attempt_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_assessment_attempts.id", name="fk_lab_self_checks_attempt"), index=True)
    checked_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)


class LabSubmission(TenantModel):
    __tablename__ = "lab_submissions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    attempt_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_assessment_attempts.id", name="fk_lab_submissions_attempt"), index=True, unique=True)
    submitted_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    auto: Mapped[bool] = mapped_column(Boolean, default=False)
    score: Mapped[int] = mapped_column(Integer, default=0)
    total_points: Mapped[int] = mapped_column(Integer, default=0)
    feedback: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    overridden_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    override_reason: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    files_key: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)        # services/storage key


class LabTaskResult(TenantModel):
    __tablename__ = "lab_task_results"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    self_check_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("lab_self_checks.id", name="fk_lab_task_results_self_check"), nullable=True, index=True)
    submission_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("lab_submissions.id", name="fk_lab_task_results_submission"), nullable=True, index=True)
    task_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_assessment_tasks.id", name="fk_lab_task_results_task"), index=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False)                     # pass, fail, error, not_checked
    message: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    points: Mapped[int] = mapped_column(Integer, default=0)


class LabView(TenantModel):
    """A trainer's read-only view of a student's lab (rule 6). Only the fact of the view is kept."""
    __tablename__ = "lab_views"
    # One open "Ask to view" per trainer and lab: two requests sent together both pass the API's check before either
    # is saved, so the database decides (services/labs_board.create_view_request returns the request that won).
    __table_args__ = (Index("uq_lab_views_one_pending", "session_id", "trainer_id", unique=True,
                            sqlite_where=text("status = 'pending'"), postgresql_where=text("status = 'pending'")),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_sessions.id", name="fk_lab_views_session"), index=True)
    trainer_id: Mapped[str] = mapped_column(String(64), ForeignKey("trainers.id", name="fk_lab_views_trainer"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_lab_views_student"), index=True)
    mode: Mapped[str] = mapped_column(String(16), nullable=False)                       # class | assessment | requested
    status: Mapped[str] = mapped_column(String(16), default="active", index=True)      # pending, declined, expired, active, ended
    note: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    requested_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    accepted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    started_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    ended_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class LabSessionEvent(TenantModel):
    """What happened to a lab session that its events socket tells the student (labs.ws.md §1): trainer messages,
    extensions, views, broadcasts, submits. The socket reads new rows, so any API process can write them."""
    __tablename__ = "lab_session_events"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_sessions.id", name="fk_lab_session_events_session",
                                                                       ondelete="CASCADE"), index=True)
    type: Mapped[str] = mapped_column(String(32), nullable=False)
    payload: Mapped[dict] = mapped_column(JSON, default=dict)
    at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False, index=True)


class LabRequest(TenantModel):
    """A student's request for more weekly practice time or a multi-node cluster (screen 50, Requests).
    Cyber Range access stays in lab_approvals (L08)."""
    __tablename__ = "lab_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_lab_requests_student"), index=True)
    type: Mapped[str] = mapped_column(String(16), nullable=False)                      # extra_time | multi_node
    reason: Mapped[str] = mapped_column(String(300), nullable=False)
    extra_min: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)           # asked for, then granted
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)     # pending, approved, denied
    requested_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    expires_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    note: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)


class UsageLedger(TenantModel):
    """Metered usage per student (P17): lab minutes, cloud credits, AI calls."""
    __tablename__ = "usage_ledger"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    kind: Mapped[str] = mapped_column(String(32), index=True)          # lab_minutes, cloud_credits, ai_calls
    amount: Mapped[float] = mapped_column(Float, default=0)
    period: Mapped[str] = mapped_column(String(7), index=True)         # YYYY-MM
    ref_type: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    ref_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


# ---------------------------------------------------------------------------
# Screen 30: sprint board (teams, sprints, change requests, stand-ups, builds)
# ---------------------------------------------------------------------------

class ProjectDraft(TenantModel):
    __tablename__ = "project_drafts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    trainer_id: Mapped[str] = mapped_column(String(64), ForeignKey("trainers.id"), index=True)
    plan: Mapped[dict] = mapped_column(JSON)


class Team(TenantModel):
    __tablename__ = "teams"

    batch_id: Mapped[Optional[str]] = mapped_column(String(64))
    domain: Mapped[Optional[str]] = mapped_column(String(100))
    tech_stack: Mapped[Optional[str]] = mapped_column(String(500))
    project_type: Mapped[Optional[str]] = mapped_column(String(12))
    starts_on: Mapped[Optional[datetime.date]] = mapped_column(Date)
    deadline: Mapped[Optional[datetime.date]] = mapped_column(Date)
    approved_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(128), nullable=False)
    project_title: Mapped[str] = mapped_column(String(255), nullable=False)
    project_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)      # student_projects id shown in portfolios
    client_name: Mapped[str] = mapped_column(String(128), default="Trainer")
    repo_full_name: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)  # owner/repo linked through the GitHub App
    trainer_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("trainers.id"), nullable=True)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)   # what the team builds (shown on the board)
    goals: Mapped[Optional[str]] = mapped_column(Text, nullable=True)         # one goal per line


class TeamMember(TenantModel):
    __tablename__ = "team_members"
    __table_args__ = (UniqueConstraint("team_id", "student_id", name="uq_team_member"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    team_id: Mapped[str] = mapped_column(String(64), ForeignKey("teams.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    role: Mapped[str] = mapped_column(String(32), default="developer")   # lead, developer, qa


class Sprint(TenantModel):
    __tablename__ = "sprints"

    name: Mapped[Optional[str]] = mapped_column(String(128))
    starts_on: Mapped[Optional[datetime.date]] = mapped_column(Date)
    ends_on: Mapped[Optional[datetime.date]] = mapped_column(Date)
    milestones: Mapped[Optional[str]] = mapped_column(Text)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    team_id: Mapped[str] = mapped_column(String(64), ForeignKey("teams.id"), index=True)
    number: Mapped[int] = mapped_column(Integer, default=1)
    total_sprints: Mapped[int] = mapped_column(Integer, default=3)
    ends_week: Mapped[int] = mapped_column(Integer, default=8)
    status: Mapped[str] = mapped_column(String(16), default="active")    # planned, active, closed
    velocity: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)   # points completed when closed
    goal: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class ChangeRequest(TenantModel):
    __tablename__ = "change_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    team_id: Mapped[str] = mapped_column(String(64), ForeignKey("teams.id"), index=True)
    sprint_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("sprints.id"), nullable=True)
    code: Mapped[str] = mapped_column(String(16), nullable=False)        # CR-04
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(16), default="open")      # open, accepted, done
    task_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    raised_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class Standup(TenantModel):
    __tablename__ = "standups"
    __table_args__ = (UniqueConstraint("sprint_id", "student_id", "standup_date", name="uq_standup_day"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    sprint_id: Mapped[str] = mapped_column(String(64), ForeignKey("sprints.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    standup_date: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    yesterday: Mapped[str] = mapped_column(Text, nullable=False)
    today: Mapped[str] = mapped_column(Text, nullable=False)
    blockers: Mapped[Optional[str]] = mapped_column(Text, nullable=True)


class BuildRun(TenantModel):
    __tablename__ = "build_runs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    team_id: Mapped[str] = mapped_column(String(64), ForeignKey("teams.id"), index=True)
    run_number: Mapped[int] = mapped_column(Integer, default=1)
    workflow: Mapped[str] = mapped_column(String(128), default="CI")
    status: Mapped[str] = mapped_column(String(16), default="passing")   # passing, failing, running
    environment: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)   # staging, production
    url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    finished_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


# ---------------------------------------------------------------------------
# Screen 36/37: mock interviews (slots, bookings, rubric scores, comments)
# ---------------------------------------------------------------------------

class RubricConfig(TenantModel):
    __tablename__ = "rubric_config"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    round_type: Mapped[str] = mapped_column(String(32), default="technical")
    criteria: Mapped[list] = mapped_column(JSON, default=list)        # [{"key","label_en","label_ta"}]
    max_score: Mapped[int] = mapped_column(Integer, default=5)
    service_ready_min: Mapped[float] = mapped_column(Float, default=3.5)
    product_ready_min: Mapped[float] = mapped_column(Float, default=4.2)


class InterviewSlot(TenantModel):
    __tablename__ = "interview_slots"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    trainer_id: Mapped[str] = mapped_column(String(64), ForeignKey("trainers.id"), index=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    round_type: Mapped[str] = mapped_column(String(32), default="technical")    # technical, hr, ai_coding
    starts_at: Mapped[datetime.datetime] = mapped_column(DateTime, index=True)
    duration_min: Mapped[int] = mapped_column(Integer, default=40)
    status: Mapped[str] = mapped_column(String(16), default="open")              # open, booked, cancelled
    eligible_student_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("students.id", name="fk_slot_eligible_student"))
    allow_recording: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    # Screen 38 (L17): set when a mock drive's interview round created this slot
    drive_round_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("drive_rounds.id", name="fk_slot_drive_round"),
                                                          nullable=True, index=True)


class InterviewBooking(TenantModel):
    """One booking per slot, enforced by the database (no double booking)."""
    __tablename__ = "interview_bookings"
    __table_args__ = (UniqueConstraint("slot_id", name="uq_booking_slot"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    slot_id: Mapped[str] = mapped_column(String(64), ForeignKey("interview_slots.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    interview_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class Interview(TenantModel):
    __tablename__ = "interviews"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    trainer_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("trainers.id"), nullable=True)
    slot_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    round_number: Mapped[int] = mapped_column(Integer, default=1)
    round_type: Mapped[str] = mapped_column(String(32), default="technical")
    scheduled_at: Mapped[datetime.datetime] = mapped_column(DateTime)
    duration_min: Mapped[int] = mapped_column(Integer, default=40)
    status: Mapped[str] = mapped_column(String(16), default="scheduled", index=True)   # scheduled, completed, submitted, cancelled
    overall_score: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    feedback_en: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    feedback_ta: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    recording_key: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)
    recording_started_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    submitted_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    reminder_sent_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime)
    recording_consent_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime)


class InterviewRubricScore(TenantModel):
    __tablename__ = "rubric_scores"
    __table_args__ = (UniqueConstraint("interview_id", "criterion_key", name="uq_rubric_score"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    interview_id: Mapped[str] = mapped_column(String(64), ForeignKey("interviews.id"), index=True)
    criterion_key: Mapped[str] = mapped_column(String(32), nullable=False)
    score: Mapped[int] = mapped_column(Integer, default=0)


class InterviewComment(TenantModel):
    __tablename__ = "interview_comments"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    interview_id: Mapped[str] = mapped_column(String(64), ForeignKey("interviews.id"), index=True)
    at_seconds: Mapped[int] = mapped_column(Integer, default=0)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    author_name: Mapped[str] = mapped_column(String(128), default="Trainer")


# ---------------------------------------------------------------------------
# Screen 34/35: group membership, reactions, reports, moderation
# ---------------------------------------------------------------------------

class GroupMember(TenantModel):
    __tablename__ = "group_members"
    __table_args__ = (UniqueConstraint("group_id", "user_id", name="uq_group_member"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    group_id: Mapped[str] = mapped_column(String(64), ForeignKey("discussion_groups.id"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id"), index=True)
    role: Mapped[str] = mapped_column(String(16), default="member")       # member, moderator
    last_read_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    last_seen_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    muted_until: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class MessageReaction(TenantModel):
    __tablename__ = "reactions"
    __table_args__ = (UniqueConstraint("message_id", "user_id", name="uq_reaction_user"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    message_id: Mapped[str] = mapped_column(String(64), ForeignKey("group_messages.id"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), index=True)
    emoji: Mapped[str] = mapped_column(String(8), default="👍")


class MessageReport(TenantModel):
    __tablename__ = "reports"
    __table_args__ = (UniqueConstraint("message_id", "reporter_user_id", name="uq_report_once"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    message_id: Mapped[str] = mapped_column(String(64), ForeignKey("group_messages.id"), index=True)
    group_id: Mapped[str] = mapped_column(String(64), index=True)
    reporter_user_id: Mapped[str] = mapped_column(String(64), index=True)
    reason: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="open", index=True)   # open, kept, removed


class ModerationTerm(TenantModel):
    """Screen 34 (S10): a college's own words. block = the post is refused; flag = it posts and goes to the L18 queue."""
    __tablename__ = "moderation_terms"
    __table_args__ = (UniqueConstraint("college_id", "term", name="uq_moderation_term"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    term: Mapped[str] = mapped_column(String(64), nullable=False)
    action: Mapped[str] = mapped_column(String(8), default="flag")      # block, flag
    created_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class ModerationAction(TenantModel):
    __tablename__ = "moderation_actions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    report_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    message_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    target_user_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    action: Mapped[str] = mapped_column(String(16), nullable=False)               # remove, keep, mute
    reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    actor_user_id: Mapped[str] = mapped_column(String(64), nullable=False)


class SupportSession(TenantModel):
    """A logged support session: the super admin opens a time-boxed window, with a reason, during which
    IREP support works on one college's account. Opening and ending are audited (docs/PERMISSIONS.md)."""
    __tablename__ = "support_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    staff_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id", name="fk_support_sessions_staff"), nullable=False)
    opened_by: Mapped[str] = mapped_column(String(64), ForeignKey("users.id", name="fk_support_sessions_opened_by"), nullable=False)
    ticket_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    opened_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    expires_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    ended_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    ended_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class MockDrive(TenantModel):
    """Screen 38: a company-pattern mock drive. Created with its event (42, kind "drive", L29)."""
    __tablename__ = "mock_drives"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    event_id: Mapped[str] = mapped_column(String(64), ForeignKey("events.id", name="fk_drive_event"), unique=True, index=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True, index=True)
    company_pattern: Mapped[str] = mapped_column(String(255), default="")
    status: Mapped[str] = mapped_column(String(24), default="draft")     # draft, published, results_published
    published_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    results_published_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    created_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)


class DriveRound(TenantModel):
    """One round of a mock drive: a practice test (22/46) or interview slots on 37 (L17)."""
    __tablename__ = "drive_rounds"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    drive_id: Mapped[str] = mapped_column(String(64), ForeignKey("mock_drives.id", name="fk_round_drive"), index=True)
    round_no: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)          # test, interview
    test_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("practice_tests.id", name="fk_round_test"), nullable=True)
    round_type: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)   # technical, hr, ai_coding
    trainer_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("trainers.id", name="fk_round_trainer"), nullable=True)
    starts_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    duration_min: Mapped[int] = mapped_column(Integer, default=40)
    slot_count: Mapped[int] = mapped_column(Integer, default=0)
    cutoff: Mapped[float] = mapped_column(Float, default=0)               # test: percent; interview: overall score


class Invoice(TenantModel):
    """S16 billing (screen 47): one monthly invoice per college. Amounts in paise (integers)."""
    __tablename__ = "invoices"
    __table_args__ = (UniqueConstraint("college_id", "period", "status_key", name="uq_invoice_period"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    period: Mapped[str] = mapped_column(String(7), index=True)                    # YYYY-MM
    number: Mapped[Optional[str]] = mapped_column(String(32), unique=True, nullable=True)   # IREP/2026-27/0001 on issue
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)    # draft, issued, paid, void
    # "live" for draft/issued/paid (one per college and period), the invoice id once void (frees the period)
    status_key: Mapped[str] = mapped_column(String(64), default="live")
    mou_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    students: Mapped[int] = mapped_column(Integer, default=0)
    subtotal_paise: Mapped[int] = mapped_column(Integer, default=0)
    credit_paise: Mapped[int] = mapped_column(Integer, default=0)
    gst_pct: Mapped[float] = mapped_column(Float, default=18.0)
    gst_paise: Mapped[int] = mapped_column(Integer, default=0)
    total_paise: Mapped[int] = mapped_column(Integer, default=0)
    usage: Mapped[dict] = mapped_column(JSON, default=dict)                        # lab minutes, AI calls, MB vs quota
    issued_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    due_on: Mapped[Optional[datetime.date]] = mapped_column(Date, nullable=True)
    paid_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    payment_ref: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    void_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    pdf_key: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)


class InvoiceLine(TenantModel):
    __tablename__ = "invoice_lines"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    invoice_id: Mapped[str] = mapped_column(String(64), ForeignKey("invoices.id", name="fk_line_invoice"), index=True)
    position: Mapped[int] = mapped_column(Integer, default=0)
    kind: Mapped[str] = mapped_column(String(24), nullable=False)               # seats, lab_overage, storage_overage, credit
    label_en: Mapped[str] = mapped_column(String(255), nullable=False)
    label_ta: Mapped[str] = mapped_column(String(255), nullable=False)
    quantity: Mapped[float] = mapped_column(Float, default=0)
    unit_paise: Mapped[int] = mapped_column(Integer, default=0)
    amount_paise: Mapped[int] = mapped_column(Integer, default=0)
    credit_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("billing_credits.id", name="fk_line_credit"), nullable=True)


class BillingCredit(TenantModel):
    """A credit for a college (goodwill, prepayment, correction), used by the next invoice(s)."""
    __tablename__ = "billing_credits"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    amount_paise: Mapped[int] = mapped_column(Integer, nullable=False)
    used_paise: Mapped[int] = mapped_column(Integer, default=0)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    created_by: Mapped[str] = mapped_column(String(64), nullable=False)


# ---------------------------------------------------------------------------
# Live classroom controls (Phase 3, C3.9)
# ---------------------------------------------------------------------------

class LiveChatMessage(TenantModel):
    """In-class chat; the trainer can pin a message to the top."""
    __tablename__ = "live_chat_messages"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id", name="fk_live_chat_session"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False)
    author_name: Mapped[str] = mapped_column(String(128), nullable=False)
    author_role: Mapped[str] = mapped_column(String(16), nullable=False)     # trainer, student
    text: Mapped[str] = mapped_column(Text, nullable=False)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())


class LiveHand(TenantModel):
    """A raised hand, in the order raised; lowered by the student or the trainer (the row is removed)."""
    __tablename__ = "live_hands"
    __table_args__ = (UniqueConstraint("session_id", "user_id", name="uq_live_hand"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id", name="fk_live_hand_session"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False)
    raised_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)


class LiveReaction(TenantModel):
    """A short-lived emoji reaction (shown for a few seconds)."""
    __tablename__ = "live_reactions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    session_id: Mapped[str] = mapped_column(String(64), ForeignKey("sessions.id", name="fk_live_reaction_session"), index=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False)
    emoji: Mapped[str] = mapped_column(String(8), nullable=False)


class StudentApplication(TenantModel):
    """Self-registration intake. Only staff verification and allocation create a native account."""
    __tablename__ = "student_applications"
    __table_args__ = (
        UniqueConstraint("email", name="uq_student_application_email"),
        UniqueConstraint("register_no", name="uq_student_application_register"),
        CheckConstraint("status IN ('pending','verified','rejected','allocated')", name="ck_student_application_status"),
        CheckConstraint("semester BETWEEN 2 AND 7", name="ck_student_application_semester"),
    )
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    email: Mapped[str] = mapped_column(String(255), nullable=False)
    register_no: Mapped[str] = mapped_column(String(64), nullable=False)
    branch_id: Mapped[str] = mapped_column(String(64), ForeignKey("branches.id"), nullable=False)
    semester: Mapped[int] = mapped_column(Integer, nullable=False)
    date_of_birth: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending", index=True)
    reviewed_by: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("users.id"), nullable=True)
    review_reason: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    student_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("students.id"), unique=True, nullable=True)
    program_id: Mapped[Optional[str]] = mapped_column(ForeignKey("training_programs.id", name="fk_application_program"))


class EmployerProfile(TenantModel):
    __tablename__ = "employer_profiles"
    __table_args__ = (CheckConstraint("status IN ('pending','verified','rejected','suspended')", name="ck_employer_profile_status"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("users.id"), unique=True, nullable=True)
    email: Mapped[str] = mapped_column(String(255), nullable=False, unique=True)
    company: Mapped[str] = mapped_column(String(160), nullable=False)
    representative: Mapped[str] = mapped_column(String(160), nullable=False)
    evidence_ref: Mapped[str] = mapped_column(String(255), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)
    review_reason: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)

class RecruitmentProfile(TenantModel):
    """A student's current opt-in. Rotate the pseudonym when consent is renewed."""
    __tablename__ = "recruitment_profiles"
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), unique=True)
    candidate_id: Mapped[str] = mapped_column(String(64), unique=True)
    skills: Mapped[str] = mapped_column(Text, nullable=False)
    share_readiness: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    share_certificates: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0", nullable=False)
    shared_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    revoked_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)

class RecruitmentRequest(TenantModel):
    __tablename__ = "recruitment_requests"
    __table_args__ = (
        UniqueConstraint("employer_id","candidate_id",name="uq_recruitment_employer_candidate"),
        CheckConstraint("status IN ('requested','forwarded','accepted','declined','rejected','withdrawn')",name="ck_recruitment_request_status"),
    )
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    employer_id: Mapped[str] = mapped_column(String(64), ForeignKey("employer_profiles.id"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id"), index=True)
    candidate_id: Mapped[str] = mapped_column(String(64), nullable=False)
    job_title: Mapped[str] = mapped_column(String(160), nullable=False)
    message: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="requested", index=True)
    forwarded_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    responded_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)

class RecruitmentShortlist(TenantModel):
    __tablename__ = "recruitment_shortlists"
    __table_args__ = (UniqueConstraint("employer_id","candidate_id",name="uq_recruitment_shortlist"),)
    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    employer_id: Mapped[str] = mapped_column(String(64), ForeignKey("employer_profiles.id"), index=True)
    candidate_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)


# ------------------------------------------------------------------ Real-world labs: project tracks
# docs/labs/REAL_WORLD_LABS_SPEC.md (v1.6) F4 and section 0.1. Tracks are seeded per college from
# seed/tracks/<slug>/track.yaml (R1: no rows shared between colleges). Student-owned rows take students.id (R2).

class LabTrack(TenantModel):
    __tablename__ = "lab_tracks"
    __table_args__ = (UniqueConstraint("college_id", "slug", name="uq_lab_tracks_college_slug"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    slug: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(64), nullable=False)                     # Backend, SysAdmin/SRE, Data Analyst...
    level: Mapped[str] = mapped_column(String(16), nullable=False)                    # beginner | intermediate | advanced
    brief_md: Mapped[str] = mapped_column(Text, default="")
    est_hours: Mapped[int] = mapped_column(Integer, default=8)
    audience: Mapped[list] = mapped_column(JSON, default=list)                        # Student.track values; empty = everyone
    min_semester: Mapped[int] = mapped_column(Integer, default=2)
    requires: Mapped[list] = mapped_column(JSON, default=list)                        # [{"track": slug, "milestone": n?}]
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)     # draft | published | retired
    version: Mapped[int] = mapped_column(Integer, default=1)
    source: Mapped[str] = mapped_column(String(16), default="seed")                   # seed | trainer
    created_by: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("trainers.id", name="fk_lab_tracks_created_by_trainers"), nullable=True)


class LabTrackMilestone(TenantModel):
    __tablename__ = "lab_track_milestones"
    __table_args__ = (UniqueConstraint("track_id", "ordinal", name="uq_lab_track_milestones_ordinal"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    track_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_tracks.id", name="fk_lab_track_milestones_track"), index=True)
    ordinal: Mapped[int] = mapped_column(Integer, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    lab_kind: Mapped[str] = mapped_column(String(16), nullable=False)                 # LabKind (+ fullstack, spec R/C9)
    brief_md: Mapped[str] = mapped_column(Text, default="")
    setup_script: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    starter_ref: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)    # template repo path or git ref
    est_minutes: Mapped[int] = mapped_column(Integer, default=60)


class LabMilestoneTask(TenantModel):
    __tablename__ = "lab_milestone_tasks"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    milestone_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_track_milestones.id", name="fk_lab_milestone_tasks_milestone"), index=True)
    ordinal: Mapped[int] = mapped_column(Integer, default=1)
    text_md: Mapped[str] = mapped_column(Text, nullable=False)
    points: Mapped[int] = mapped_column(Integer, default=10)
    check_type: Mapped[str] = mapped_column(String(32), nullable=False)
    check_params: Mapped[dict] = mapped_column(JSON, default=dict)
    check_script: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    timeout_sec: Mapped[int] = mapped_column(Integer, default=20)
    fail_message: Mapped[str] = mapped_column(String(512), default="")
    hints: Mapped[list] = mapped_column(JSON, default=list)                           # ["hint 1", "hint 2"], revealed in order


class LabTrackEnrolment(TenantModel):
    __tablename__ = "lab_track_enrolments"
    __table_args__ = (UniqueConstraint("track_id", "student_id", name="uq_lab_track_enrolments_student"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    track_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_tracks.id", name="fk_lab_track_enrolments_track"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_lab_track_enrolments_student"), index=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("batches.id", name="fk_lab_track_enrolments_batch"), nullable=True, index=True)
    state: Mapped[str] = mapped_column(String(16), default="provisioning")           # provisioning | active | completed
    repo_url: Mapped[Optional[str]] = mapped_column(String(512), nullable=True)       # set by the forge.fork_template handler
    started_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    completed_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class LabMilestoneProgress(TenantModel):
    __tablename__ = "lab_milestone_progress"
    __table_args__ = (UniqueConstraint("enrolment_id", "milestone_id", name="uq_lab_milestone_progress"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    enrolment_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_track_enrolments.id", name="fk_lab_milestone_progress_enrolment"), index=True)
    milestone_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_track_milestones.id", name="fk_lab_milestone_progress_milestone"), index=True)
    state: Mapped[str] = mapped_column(String(16), default="locked")                 # locked | available | completed
    best_score: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    hints_revealed: Mapped[dict] = mapped_column(JSON, default=dict)                  # {task_id: count}
    last_checked_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    completed_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)


class LabEnvironmentRule(TenantModel):
    """Which lab environments a training program or one batch may open. Without a rule every environment is open."""
    __tablename__ = "lab_environment_rules"
    __table_args__ = (UniqueConstraint("scope", "scope_id", name="uq_lab_environment_rules_scope"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    scope: Mapped[str] = mapped_column(String(16), nullable=False)                    # program | batch (batch wins)
    scope_id: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    environments: Mapped[list] = mapped_column(JSON, default=list)                    # keys of services/lab_environments.py
    updated_by: Mapped[str] = mapped_column(String(64), nullable=False)


class LabPractical(TenantModel):
    """A trainer's practical assignment for one batch, done in a student workspace."""
    __tablename__ = "lab_practicals"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    batch_id: Mapped[str] = mapped_column(String(64), ForeignKey("batches.id", name="fk_lab_practicals_batch"), index=True)
    trainer_user_id: Mapped[str] = mapped_column(String(64), ForeignKey("users.id", name="fk_lab_practicals_trainer"), index=True)
    due: Mapped[datetime.date] = mapped_column(Date, nullable=False)
    brief: Mapped[dict] = mapped_column(JSON, default=dict)                           # title, lab, tech, runtime, instructions...
    checks: Mapped[list] = mapped_column(JSON, default=list)                          # [{name, command, expected}], trainers only
    files_key: Mapped[str] = mapped_column(String(255), nullable=False)               # starter files in storage
    status: Mapped[str] = mapped_column(String(16), default="open", server_default="open")      # open | closed | archived
    revision: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    revisions: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)            # earlier texts: [{revision, at, by, due, brief, checks}]
    student_ids: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)          # only these students; None = the whole batch
    limits: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)               # {cpu, ram, minutes} for its workspaces


class LabPracticalWork(TenantModel):
    """Version 0 marks the start, every submission adds a version."""
    __tablename__ = "lab_practical_work"
    __table_args__ = (UniqueConstraint("practical_id", "student_id", "version", name="uq_lab_practical_work_version"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    practical_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_practicals.id", name="fk_lab_practical_work_practical"), index=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_lab_practical_work_student"), index=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    status: Mapped[str] = mapped_column(String(24), nullable=False)
    evidence: Mapped[dict] = mapped_column(JSON, default=dict)                        # project, name, description, outcomes
    results: Mapped[Optional[list]] = mapped_column(JSON, nullable=True)              # what the checks printed; None = not run
    files_key: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    marks: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    feedback: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    reviewed_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    reviewed_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    revision: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)           # of the assignment, when it was submitted


class LabCodeProject(TenantModel):
    """A student's coding or SQL practice project. The browser keeps a copy, this row is the original."""
    __tablename__ = "lab_code_projects"
    __table_args__ = (UniqueConstraint("student_id", "project", name="uq_lab_code_projects_project"),)

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_lab_code_projects_student"), index=True)
    project: Mapped[str] = mapped_column(String(100), nullable=False)                 # id chosen by the browser
    meta: Mapped[dict] = mapped_column(JSON, default=dict)                            # name, lab, mode, tech, archived...
    files: Mapped[list] = mapped_column(JSON, default=list)                           # [{path, text, folder?}]
    size: Mapped[int] = mapped_column(Integer, default=0)
    version: Mapped[int] = mapped_column(Integer, default=1)                          # a save must name the version it started from


class LabProblem(TenantModel):
    """A coding problem. Platform problems have no batch. Hidden tests never leave the server."""
    __tablename__ = "lab_problems"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("batches.id", name="fk_lab_problems_batch"), nullable=True, index=True)
    author_id: Mapped[Optional[str]] = mapped_column(String(64), ForeignKey("users.id", name="fk_lab_problems_author"), nullable=True, index=True)
    title: Mapped[str] = mapped_column(String(128), nullable=False)
    difficulty: Mapped[str] = mapped_column(String(16), nullable=False)               # Easy | Medium | Hard
    topics: Mapped[list] = mapped_column(JSON, default=list)
    body: Mapped[dict] = mapped_column(JSON, default=dict)                            # description, input, output, constraints, starters
    samples: Mapped[list] = mapped_column(JSON, default=list)                         # [{stdin, expected, note?}], shown to students
    hidden: Mapped[list] = mapped_column(JSON, default=list)                          # [{stdin, expected}], trainers only
    languages: Mapped[list] = mapped_column(JSON, default=list)
    time_ms: Mapped[int] = mapped_column(Integer, default=2000)
    memory_mb: Mapped[int] = mapped_column(Integer, default=256)
    status: Mapped[str] = mapped_column(String(16), default="published")              # draft | published | archived


class LabProblemAttempt(TenantModel):
    """One submission of a solution, with its verdict."""
    __tablename__ = "lab_problem_attempts"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_lab_problem_attempts_student"), index=True)
    problem_id: Mapped[str] = mapped_column(String(64), ForeignKey("lab_problems.id", name="fk_lab_problem_attempts_problem"), index=True)
    language: Mapped[str] = mapped_column(String(16), nullable=False)
    source: Mapped[str] = mapped_column(Text, nullable=False)
    verdict: Mapped[str] = mapped_column(String(32), nullable=False)
    passed: Mapped[int] = mapped_column(Integer, default=0)
    total: Mapped[int] = mapped_column(Integer, default=0)
    time_ms: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)            # the slowest test
    memory_kb: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    results: Mapped[list] = mapped_column(JSON, default=list)                         # what the student may see of each test


class LabCloudRequest(TenantModel):
    """Time-limited use of a company cloud account. Nothing is created before an administrator approves."""
    __tablename__ = "lab_cloud_requests"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    student_id: Mapped[str] = mapped_column(String(64), ForeignKey("students.id", name="fk_lab_cloud_requests_student"), index=True)
    batch_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    provider: Mapped[str] = mapped_column(String(16), nullable=False)
    template: Mapped[str] = mapped_column(String(32), nullable=False)
    region: Mapped[str] = mapped_column(String(32), nullable=False)
    hours: Mapped[int] = mapped_column(Integer, nullable=False)
    budget_paise: Mapped[int] = mapped_column(Integer, nullable=False)                # reserved against the monthly limit
    reason: Mapped[str] = mapped_column(String(300), nullable=False)
    status: Mapped[str] = mapped_column(String(16), default="pending", index=True)   # pending, denied, active, cleaning, cleaned
    note: Mapped[Optional[str]] = mapped_column(String(300), nullable=True)
    requested_at: Mapped[datetime.datetime] = mapped_column(DateTime, nullable=False)
    decided_by: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    decided_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    expires_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    keys_until: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)   # last issued credentials end here
    cleaned_at: Mapped[Optional[datetime.datetime]] = mapped_column(DateTime, nullable=True)
    cleanup: Mapped[Optional[dict]] = mapped_column(JSON, nullable=True)              # last sweep: removed, left, error
