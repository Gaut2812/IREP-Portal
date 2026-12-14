"""The college role may observe readiness and coordinate recruitment only."""
import pytest
from core.security import college_route_allowed
from core.config import settings

@pytest.mark.parametrize("method,path",[
    ("GET","/college/overview"),("GET","/college/readiness"),
    ("GET","/recruitment/college/requests"),("POST","/recruitment/college/requests/rq1/decision"),
    ("GET","/notifications"),("POST","/notifications/n1/read"),
    ("PUT","/notifications/preferences"),("POST","/support/tickets"),
])
def test_college_scope_allowed(method,path):
    assert college_route_allowed(method,settings.API_V1_PREFIX+path)

@pytest.mark.parametrize("method,path",[
    ("GET","/college/structure"),("POST","/college/batches"),
    ("POST","/college/batches/b1/trainers"),("DELETE","/college/batches/b1/trainers/t1"),
    ("POST","/college/students/invite"),("GET","/college/settings"),
    ("PUT","/college/settings"),("GET","/college/billing"),
    ("POST","/college/reports/generate"),("GET","/college/events"),
    ("GET","/college/messages"),("GET","/college/timetable"),
    ("GET","/trainer/batches"),("GET","/student/courses"),
    ("GET","/college/readiness-extra"),("POST","/college/readiness"),
    ("POST","/recruitment/employer/requests"),("POST","/recruitment/college/requests/rq1/decision/extra"),
])
def test_college_scope_denied(method,path):
    assert not college_route_allowed(method,settings.API_V1_PREFIX+path)
