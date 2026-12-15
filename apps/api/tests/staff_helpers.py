"""Staff bearer and explicit college selection for management API tests."""
from core.security import PLATFORM_TENANT, create_access_token


def management(college_id="col_demo_001"):
    token = create_access_token({"sub": "usr_irep_staff_01", "role": "irep_admin", "college_id": PLATFORM_TENANT})
    return {"Authorization": f"Bearer {token}", "X-IREP-College": college_id}


OTHER_SCOPE = management("col_fictional_harbour")
