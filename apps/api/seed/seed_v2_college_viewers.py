"""Add two fictional V2 college viewers without changing existing accounts."""
import getpass
from sqlalchemy import select
from core.database import SessionLocal
from core.security import get_password_hash
from models.schema import User, College
from routers.v2_foundation import preview_enabled

def main():
    if not preview_enabled():
        raise SystemExit("Requires the named V2 local preview database")
    with SessionLocal.begin() as db:
        pending=[]
        for suffix in ("a","b"):
            cid="v2_col_"+suffix
            uid="v2_college_"+suffix
            email=uid+"@example.invalid"
            college=db.get(College,cid)
            if not college or college.status!="active":
                raise SystemExit("Missing active demo college "+cid)
            existing=db.get(User,uid)
            if existing:
                if existing.role!="v2_college_viewer" or existing.college_id!=cid or existing.email!=email or not existing.is_active:
                    raise SystemExit("Conflicting demo account: "+uid)
                print("Already exists: "+email)
                continue
            if db.scalar(select(User.id).where(User.email==email)):
                raise SystemExit("Conflicting email: "+email)
            pending.append((uid,cid,email,suffix))
        for uid,cid,email,suffix in pending:
            password=getpass.getpass("Choose password for "+email+" (12-72 UTF-8 bytes): ")
            if not 12<=len(password.encode("utf-8"))<=72:
                raise SystemExit("Invalid password length; no new accounts saved")
            db.add(User(id=uid,college_id=cid,email=email,name="Demo College "+suffix.upper()+" Viewer",
                role="v2_college_viewer",hashed_password=get_password_hash(password),is_active=True,avatar_initials="CV"))
    print("V2 college viewers available. Existing accounts and learning data unchanged.")

if __name__=="__main__":
    main()
