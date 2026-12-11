"""Admin metrics and safe account-state policy for the local V2 preview."""
from sqlalchemy import select, func
from services.v2_foundation import PolicyError

MANAGED_ROLES=("trainer","v2_college_viewer","v2_parent_viewer")
def count(c,table,*conditions):
    return c.scalar(select(func.count()).select_from(table).where(*conditions))

def grouped(c,table,column,*conditions):
    return {str(k):v for k,v in c.execute(select(column,func.count()).select_from(table)
        .where(*conditions).group_by(column))}

def overview(c,f,admin,courses,coding,assessments,classroom,labs,recruitment,parents):
    f._staff(c,admin)
    active=f.users.c.is_active.is_(True)
    return {
        "active_accounts_by_role":grouped(c,f.users,f.users.c.role,active),
        "affiliations_by_status":grouped(c,f.aff,f.aff.c.status),
        "active_colleges":count(c,f.colleges,f.colleges.c.status=="active"),
        "active_batches":count(c,f.batch,f.batch.c.active.is_(True)),
        "allocated_students":count(c,f.enrollment),
        "reserved_seats":c.scalar(select(func.coalesce(func.sum(f.batch.c.capacity),0)).where(f.batch.c.active.is_(True))),
        "published_courses":count(c,courses.course,courses.course.c.status=="published"),
        "published_problems":count(c,coding.problem,coding.problem.c.status=="published"),
        "coding_submissions":grouped(c,coding.sub,coding.sub.c.status),
        "published_assessments":count(c,assessments.test,assessments.test.c.status=="published"),
        "assessment_attempts":count(c,assessments.attempt),
        "classroom_records":grouped(c,classroom.session,classroom.session.c.status),
        "published_labs":count(c,labs.lab,labs.lab.c.status=="published"),
        "preview_lab_sessions":count(c,labs.session),
        "employers_by_status":grouped(c,recruitment.employer,recruitment.employer.c.status),
        "recruitment_by_status":grouped(c,recruitment.request,recruitment.request.c.status),
        "unrevoked_parent_links":count(c,parents.link,parents.link.c.revoked_at.is_(None)),
    }

def check_account_state(c,f,admin,target,active):
    f._staff(c,admin)
    f._lock(c,f.users,f.users.c.id,target)
    row=f._row(c,f.users,f.users.c.id==target)
    if not row or row["role"] not in MANAGED_ROLES:
        raise PolicyError("This account requires a separate administration workflow")
    if not active and row["role"]=="trainer":
        assigned=c.scalar(select(func.count()).select_from(f.assignment.join(
            f.batch,f.batch.c.id==f.assignment.c.batch_id)).where(
                f.assignment.c.trainer_id==target,f.batch.c.active.is_(True)))
        if assigned:
            raise PolicyError("Trainer has active batch assignments; reassignment workflow required")
    return row
