"""What a request may claim about itself: never its role or school, never someone else's account."""

from types import SimpleNamespace

from app.middleware import auth as auth_middleware
from app.utils import auth as auth_utils


class _Response:
    def __init__(self, body):
        self.body = body

    def raise_for_status(self):
        return None

    def json(self):
        return self.body


def test_a_supabase_user_cannot_give_itself_a_role_or_school_through_user_metadata(monkeypatch):
    monkeypatch.setattr(auth_utils.settings, "supabase_jwt_secret", None, raising=False)
    monkeypatch.setattr(auth_utils.settings, "supabase_url", "https://example.supabase.co", raising=False)
    monkeypatch.setattr(auth_utils.settings, "supabase_anon_key", "anon", raising=False)
    monkeypatch.setattr(
        auth_utils.httpx,
        "get",
        lambda *args, **kwargs: _Response(
            {
                "id": "11111111-1111-1111-1111-111111111111",
                "email": "student@example.com",
                "app_metadata": {"provider": "email"},
                "user_metadata": {"role": "platform_admin", "school_id": "other-school", "active_school_id": "other-school"},
            }
        ),
    )
    payload = auth_utils.decode_token("not-a-local-jwt.but.a.supabase.token")
    assert payload["_token_source"] == "supabase"
    assert payload["role"] == "authenticated"
    assert payload["school_id"] == "" and payload["active_school_id"] == "" and payload["current_school_id"] == ""


def test_a_local_token_is_marked_local():
    token = auth_utils.create_access_token({"sub": "7", "email": "admin@example.com"})
    assert auth_utils.decode_token(token)["_token_source"] == "local"


class _NoLocalDb:
    """A session that fails the test if anyone looks a Supabase login up among local users."""

    def query(self, *_args, **_kwargs):
        raise AssertionError("a Supabase token must not be matched to a local user")


def test_a_supabase_login_is_never_matched_to_a_local_user_and_its_school_comes_from_its_membership(monkeypatch):
    principal = {
        "profile_id": "p-1",
        "membership_id": "m-1",
        "school_id": "own-school",
        "email": "admin@example.com",
        "full_name": "Teacher",
        "username": "teacher",
        "is_active": True,
        "role_key": "teacher",
        "role": auth_middleware.UserRole.TEACHER,
        "user_type": "teaching",
        "permissions": ["timetable.view"],
        "role_metadata": {},
        "scope_assignments": {},
        "auth_source": "supabase",
    }
    monkeypatch.setattr(auth_middleware, "_fetch_supabase_principal", lambda payload: dict(principal))
    request = SimpleNamespace(state=SimpleNamespace())
    payload = {
        "_token_source": "supabase",
        "aal": "aal2",  # signed in with the authenticator code (staff need it)
        "sub": "p-1",
        "email": "admin@example.com",
        "role": "platform_admin",
        "school_id": "other-school",
    }
    resolved = auth_middleware._resolve_request_principal(request, payload, _NoLocalDb())
    actor = resolved["actor"]
    assert actor["school_id"] == "own-school"
    assert actor["role"] == "teacher"
