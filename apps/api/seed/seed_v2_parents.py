"""Create two local fictional parent viewers without modifying existing data."""
import getpass
from sqlalchemy import select
from core.database import SessionLocal
from core.security import get_password_hash
from models.schema import User
from routers.v2_foundation import preview_enabled

def main():
    if not preview_enabled():
        raise SystemExit("Requires the named V2 local preview database")
    with SessionLocal.begin() as db:
        for suffix in ("a","b"):
            uid="v2_parent_"+suffix
            email=uid+"@example.invalid"
            old=db.get(User,uid)
            if old:
                if old.role!="v2_parent_viewer" or old.email!=email or not old.is_active:
                    raise SystemExit("Conflicting account "+uid)
                print("Already exists: "+email)
                continue
            if db.scalar(select(User.id).where(User.email==email)):
                raise SystemExit("Conflicting email "+email)
            password=getpass.getpass("Choose password for "+email+" (12-72 UTF-8 bytes): ")
            if not 12<=len(password.encode("utf-8"))<=72:
                raise SystemExit("Invalid password length")
            db.add(User(id=uid,college_id="irep_platform",email=email,name="Demo Parent "+suffix.upper(),
                role="v2_parent_viewer",hashed_password=get_password_hash(password),is_active=True,avatar_initials="PA"))
    print("Demo parents created. No student is linked automatically.")

if __name__=="__main__":
    main()
