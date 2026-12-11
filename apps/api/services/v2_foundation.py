"""V2 allocation foundation (not wired to legacy routes or startup).
Instantiate with existing metadata; call methods inside one transaction.
Actor IDs and verified-email signal must come from trusted server authentication.
"""
from sqlalchemy import (Table, Column, String, Integer, Boolean, ForeignKey,
                        CheckConstraint, UniqueConstraint, select, update, insert, func)


class PolicyError(ValueError):
    pass


class Foundation:
    def __init__(self, metadata):
        self.users = metadata.tables['users']
        self.colleges = metadata.tables['colleges']
        self.branches = metadata.tables['branches']
        self.aff = Table('v2_affiliations', metadata,
            Column('user_id', String(64), ForeignKey('users.id'), primary_key=True),
            Column('college_id', String(64), ForeignKey('colleges.id'), nullable=False),
            Column('branch_id', String(64), ForeignKey('branches.id'), nullable=False),
            Column('register_no', String(64), nullable=False),
            Column('program', String(64), nullable=False),
            Column('study_year', Integer, nullable=True),
            Column('evidence_ref', String(512), nullable=False),
            Column('status', String(16), nullable=False),
            UniqueConstraint('college_id', 'register_no', name='uq_v2_affiliation_register'),
            CheckConstraint("status IN ('pending','verified','correction','rejected')", name='ck_v2_affiliation_status'))
        self.batch = Table('v2_batches', metadata,
            Column('id', String(64), primary_key=True),
            Column('program', String(64), nullable=False),
            Column('capacity', Integer, nullable=False),
            Column('active', Boolean, nullable=False),
            CheckConstraint('capacity > 0', name='ck_v2_batch_capacity'))
        self.assignment = Table('v2_trainer_assignments', metadata,
            Column('batch_id', String(64), ForeignKey('v2_batches.id'), primary_key=True),
            Column('trainer_id', String(64), ForeignKey('users.id'), primary_key=True))
        self.enrollment = Table('v2_enrollments', metadata,
            Column('student_id', String(64), ForeignKey('v2_affiliations.user_id'), primary_key=True),
            Column('batch_id', String(64), ForeignKey('v2_batches.id'), nullable=False, index=True))

    @staticmethod
    def _row(conn, table, condition):
        return conn.execute(select(table).where(condition)).mappings().one_or_none()

    @staticmethod
    def _lock(conn, table, key, value):
        # An UPDATE obtains a row write lock on PostgreSQL and serializes SQLite writers.
        # Locking must be held through commit; caller must roll back on any error.
        if conn.execute(update(table).where(key == value).values({key.name: value})).rowcount != 1:
            raise PolicyError('Record not found')

    def _role(self, conn, actor, *roles):
        row = self._row(conn, self.users, self.users.c.id == actor)
        if not row or not row['is_active'] or row['role'] not in roles:
            raise PolicyError('Access denied')
        return row

    def _staff(self, conn, actor):
        return self._role(conn, actor, 'irep_admin', 'super_admin')

    def _affiliation(self, conn, student):
        row = self._row(conn, self.aff, self.aff.c.user_id == student)
        if not row or row['status'] != 'verified':
            raise PolicyError('Verified affiliation required')
        college = self._row(conn, self.colleges, self.colleges.c.id == row['college_id'])
        if not college or college['status'] != 'active':
            raise PolicyError('Active college required')
        return row

    def submit_affiliation(self, conn, actor, *, college_id, branch_id, register_no,
                           program, evidence_ref, email_verified, study_year=None):
        self._role(conn, actor, 'student')
        if email_verified is not True:
            raise PolicyError('Verified email required')
        register_no, program = register_no.strip().upper(), program.strip()
        if study_year is not None and (type(study_year) is not int or not 1 <= study_year <= 4):
            raise PolicyError('Invalid study year')
        if not register_no or len(register_no) > 64 or not program or len(program) > 64 or not evidence_ref or len(evidence_ref) > 512:
            raise PolicyError('Invalid affiliation fields')
        college = self._row(conn, self.colleges, self.colleges.c.id == college_id)
        branch = self._row(conn, self.branches, self.branches.c.id == branch_id)
        if not college or college['status'] != 'active' or not branch or branch['college_id'] != college_id:
            raise PolicyError('Invalid college or department')
        self._lock(conn, self.users, self.users.c.id, actor)
        old = self._row(conn, self.aff, self.aff.c.user_id == actor)
        fields = dict(college_id=college_id, branch_id=branch_id, register_no=register_no,
                      program=program, study_year=study_year, evidence_ref=evidence_ref, status='pending')
        if old:
            self._lock(conn, self.aff, self.aff.c.user_id, actor)
            old = self._row(conn, self.aff, self.aff.c.user_id == actor)
            if old['status'] not in ('correction', 'rejected'):
                raise PolicyError('Existing affiliation cannot be replaced')
            conn.execute(update(self.aff).where(self.aff.c.user_id == actor).values(**fields))
        else:
            conn.execute(insert(self.aff).values(user_id=actor, **fields))

    def review(self, conn, actor, student, decision):
        self._staff(conn, actor)
        if decision not in ('verified', 'correction', 'rejected'):
            raise PolicyError('Invalid decision')
        changed = conn.execute(update(self.aff).where(self.aff.c.user_id == student,
            self.aff.c.status == 'pending').values(status=decision)).rowcount
        if changed != 1:
            raise PolicyError('Only pending applications can be reviewed')

    def create_batch(self, conn, actor, batch_id, program, capacity):
        self._staff(conn, actor)
        if type(capacity) is not int or capacity < 1 or not program.strip() or len(program.strip()) > 64 or not batch_id or len(batch_id) > 64:
            raise PolicyError('Invalid batch')
        conn.execute(insert(self.batch).values(id=batch_id, program=program.strip(), capacity=capacity, active=True))

    def assign_trainer(self, conn, actor, batch_id, trainer):
        self._staff(conn, actor)
        self._role(conn, trainer, 'trainer')
        self._lock(conn, self.batch, self.batch.c.id, batch_id)
        if not self._row(conn, self.batch, self.batch.c.id == batch_id)['active']:
            raise PolicyError('Inactive batch')
        if not self._row(conn, self.assignment, (self.assignment.c.batch_id == batch_id) & (self.assignment.c.trainer_id == trainer)):
            conn.execute(insert(self.assignment).values(batch_id=batch_id, trainer_id=trainer))

    def allocate(self, conn, actor, student, batch_id, *, transfer=False):
        self._staff(conn, actor)
        self._role(conn, student, 'student')
        self._lock(conn, self.aff, self.aff.c.user_id, student)
        affiliation = self._affiliation(conn, student)
        old = self._row(conn, self.enrollment, self.enrollment.c.student_id == student)
        if old and old['batch_id'] != batch_id and not transfer:
            raise PolicyError('Explicit transfer required')
        # Stable lock order prevents deadlocks for opposite transfers.
        for bid in sorted({batch_id} | ({old['batch_id']} if old else set())):
            self._lock(conn, self.batch, self.batch.c.id, bid)
        batch = self._row(conn, self.batch, self.batch.c.id == batch_id)
        if not batch['active'] or batch['program'] != affiliation['program']:
            raise PolicyError('Batch inactive or program mismatch')
        trainer_count = conn.scalar(select(func.count()).select_from(self.assignment.join(self.users,
            self.assignment.c.trainer_id == self.users.c.id)).where(self.assignment.c.batch_id == batch_id,
            self.users.c.is_active.is_(True), self.users.c.role == 'trainer'))
        if not trainer_count:
            raise PolicyError('Active trainer required')
        if old and old['batch_id'] == batch_id:
            return 'unchanged'
        count = conn.scalar(select(func.count()).select_from(self.enrollment).where(self.enrollment.c.batch_id == batch_id))
        if count >= batch['capacity']:
            raise PolicyError('Batch full')
        if old:
            conn.execute(update(self.enrollment).where(self.enrollment.c.student_id == student).values(batch_id=batch_id))
            return 'transferred'
        conn.execute(insert(self.enrollment).values(student_id=student, batch_id=batch_id))
        return 'allocated'

    def student_access(self, conn, student, batch_id):
        try:
            self._role(conn, student, 'student')
            aff = self._affiliation(conn, student)
        except PolicyError:
            return False
        batch = self._row(conn, self.batch, self.batch.c.id == batch_id)
        return bool(batch and batch['active'] and batch['program'] == aff['program'] and self._row(conn, self.enrollment,
            (self.enrollment.c.student_id == student) & (self.enrollment.c.batch_id == batch_id)))

    def trainer_access(self, conn, trainer, batch_id):
        try:
            self._role(conn, trainer, 'trainer')
        except PolicyError:
            return False
        batch = self._row(conn, self.batch, self.batch.c.id == batch_id)
        return bool(batch and batch['active'] and self._row(conn, self.assignment,
            (self.assignment.c.batch_id == batch_id) & (self.assignment.c.trainer_id == trainer)))

    def college_readiness_access(self, conn, actor, student):
        try:
            college_user = self._role(conn, actor, 'college_admin', 'v2_college_viewer')
            self._role(conn, student, 'student')
            aff = self._affiliation(conn, student)
        except PolicyError:
            return False
        return college_user['college_id'] == aff['college_id']
