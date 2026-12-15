import pytest
from core.config import settings
from core.security import employer_notification_route_allowed

@pytest.mark.parametrize("method,route",[
 ("GET","/notifications"),("GET","/notifications/unread-count"),("GET","/notifications/preferences"),
 ("POST","/notifications/read-all"),("POST","/notifications/n1/read"),("PUT","/notifications/preferences")
])
def test_employer_notification_scope_allowed(method,route):
    assert employer_notification_route_allowed(method,settings.API_V1_PREFIX+route)

@pytest.mark.parametrize("method,route",[
 ("GET","/college/readiness"),("GET","/notifications-admin"),("DELETE","/notifications/n1"),
 ("POST","/notifications"),("POST","/notifications/n1/read/extra"),("PUT","/notifications/n1"),
 ("GET","/trainer/dashboard")
])
def test_employer_notification_scope_denied(method,route):
    assert not employer_notification_route_allowed(method,settings.API_V1_PREFIX+route)
