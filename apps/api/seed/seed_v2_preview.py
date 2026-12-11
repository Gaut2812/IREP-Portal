"""Synthetic Phase 1B preview data. Refuses every database except the named local SQLite DB."""
from core.database import SessionLocal
from core.security import get_password_hash
from models.schema import College, Branch, User
from models.v2 import foundation
from routers.v2_foundation import preview_enabled
from sqlalchemy import select
import getpass

def main():
    if not preview_enabled():
        raise SystemExit("Set development/local auth, IREP_V2_PREVIEW=1 and SQLite irep_v2_phase1.db")
    password = getpass.getpass("Choose a local demo password (12-72 UTF-8 bytes): ")
    if not 12 <= len(password.encode("utf-8")) <= 72:
        raise SystemExit("Invalid password length")
    with SessionLocal.begin() as db:
        if db.scalar(select(User.id).limit(1)):
            raise SystemExit("Preview database already contains users; seed refused.")
        for suffix in ("a", "b"):
            db.add(College(id="v2_col_"+suffix, college_id="v2_col_"+suffix, name="Demo College "+suffix.upper(), code="V2"+suffix, status="active"))
        db.flush()
        for suffix in ("a","b"):
            db.add(Branch(id="v2_dept_"+suffix, college_id="v2_col_"+suffix, name="AI and Data Science", code="AIDS"))
        hashed = get_password_hash(password)
        for uid, role, cid in [("v2_admin","irep_admin","irep_platform"), ("v2_trainer","trainer","v2_col_a"),
                                ("v2_student_a","student","v2_col_a"), ("v2_student_b","student","v2_col_b")]:
            db.add(User(id=uid, college_id=cid, role=role, name=uid, email=uid+"@example.invalid",
                        hashed_password=hashed, is_active=True, avatar_initials="V2"))
        db.flush()
        for suffix in ("a","b"):
            foundation.submit_affiliation(db.connection(), "v2_student_"+suffix, college_id="v2_col_"+suffix,
                branch_id="v2_dept_"+suffix, register_no="DEMO001", program="AI and Data Science",
                evidence_ref="synthetic-preview-only", email_verified=True)
    print("Created four fictional accounts with your chosen local password.")

if __name__ == "__main__":
    main()
