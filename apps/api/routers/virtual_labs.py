"""The Virtual Labs: workspaces, projects, coding problems, assignments, access and cloud requests.

Mounted at /virtual-labs when services/workspace_provider.enabled() says so. Development keeps the earlier path /dev/labs too.
The presets of the fake lab agent are not here. They stay in dev_labs.py, which production never mounts."""
from fastapi import APIRouter

from routers import dev_lab_access, dev_lab_coding, dev_lab_projects, dev_workspaces

router = APIRouter(tags=["Virtual labs"])
router.include_router(dev_lab_projects.router)
router.include_router(dev_workspaces.router)
router.include_router(dev_lab_access.router)
router.include_router(dev_lab_coding.router)
