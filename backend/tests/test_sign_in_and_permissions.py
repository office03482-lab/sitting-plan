"""Login and permission rules: the server's own sign-in, and a permission part never opening its module."""
from __future__ import annotations

from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
import pytest

from app.database import get_db
from app.middleware.auth import user_has_permission
from app.models import UserRole
from app.routes import account_security, edupay
from app.services import supabase_account_security
from app.services.scope_engine import PermissionScopeContext

SCHOOL_A = "11111111-1111-1111-1111-111111111111"


# ---------------------------------------------------------------- find_login_email

class _FakeQuery:
    def __init__(self, table: str, store: dict):
        self.table = table
        self.store = store
        self.filters: list = []

    def select(self, *_a, **_k):
        return self

    def or_(self, expr):
        self.filters.append(("or", expr))
        return self

    def eq(self, column, value):
        self.filters.append((column, value))
        return self

    def in_(self, column, values):
        self.filters.append((column, tuple(values)))
        return self

    def limit(self, *_a, **_k):
        return self

    def execute(self):
        self.store.setdefault("calls", []).append((self.table, list(self.filters)))
        return SimpleNamespace(data=self.store.get(self.table, []))


def _fake_tables(monkeypatch, store):
    monkeypatch.setattr(supabase_account_security, "_public_table", lambda table, supabase=None: _FakeQuery(table, store))


def test_email_is_used_as_it_is(monkeypatch):
    _fake_tables(monkeypatch, {})
    assert supabase_account_security.find_login_email("Kushal@School.in") == "kushal@school.in"


def test_username_without_a_school_link_is_found_across_schools_when_unique(monkeypatch):
    store = {"profiles": [{"id": "p1", "email": "kushal@x.in", "display_name": "kushal", "metadata": {}}]}
    _fake_tables(monkeypatch, store)
    assert supabase_account_security.find_login_email("kushal") == "kushal@x.in"
    assert not [t for t, _ in store["calls"] if t == "school_memberships"]


def test_username_with_filter_characters_is_refused(monkeypatch):
    store: dict = {}
    _fake_tables(monkeypatch, store)
    assert supabase_account_security.find_login_email("a,b", school_id=SCHOOL_A) is None
    assert "calls" not in store


def test_username_must_belong_to_an_active_member_of_the_school(monkeypatch):
    store = {
        "profiles": [{"id": "p1", "email": "s1@school.local", "display_name": "student01", "metadata": {}}],
        "school_memberships": [],
    }
    _fake_tables(monkeypatch, store)
    assert supabase_account_security.find_login_email("student01", school_id=SCHOOL_A) is None

    store["school_memberships"] = [{"profile_id": "p1"}]
    assert supabase_account_security.find_login_email("STUDENT01", school_id=SCHOOL_A) == "s1@school.local"
    membership_filters = [f for t, f in store["calls"] if t == "school_memberships"][-1]
    assert ("school_id", SCHOOL_A) in membership_filters


def test_two_people_with_one_username_get_no_email(monkeypatch):
    store = {
        "profiles": [
            {"id": "p1", "email": "a@x.in", "display_name": "ravi", "metadata": {}},
            {"id": "p2", "email": "b@x.in", "display_name": "x", "metadata": {"portal_access": {"username": "ravi"}}},
        ],
        "school_memberships": [{"profile_id": "p1"}, {"profile_id": "p2"}],
    }
    _fake_tables(monkeypatch, store)
    assert supabase_account_security.find_login_email("ravi", school_id=SCHOOL_A) is None


# ---------------------------------------------------------------- POST /sign-in

@pytest.fixture()
def sign_in_client(monkeypatch):
    app = FastAPI()
    app.include_router(account_security.router)
    app.dependency_overrides[get_db] = lambda: SimpleNamespace(commit=lambda: None)
    events: dict = {"failures": 0, "resets": 0}
    monkeypatch.setattr(account_security, "assert_not_rate_limited", lambda *a, **k: None)
    monkeypatch.setattr(account_security, "register_failure", lambda *a, **k: events.__setitem__("failures", events["failures"] + 1))
    monkeypatch.setattr(account_security, "reset_failures", lambda *a, **k: events.__setitem__("resets", events["resets"] + 1))
    monkeypatch.setattr(account_security, "record_auth_event", lambda *a, **k: None)
    monkeypatch.setattr(account_security, "resolve_public_school_id", lambda **k: SCHOOL_A)
    monkeypatch.setattr(account_security.settings, "supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(account_security, "_account_role", lambda body: "teacher")
    monkeypatch.setattr(account_security, "role_needs_two_step", lambda role: False)
    monkeypatch.setattr(two_step, "end_session", lambda token: None)
    return TestClient(app), events


def test_sign_in_unknown_name_and_wrong_password_look_the_same(sign_in_client, monkeypatch):
    client, events = sign_in_client
    monkeypatch.setattr(account_security, "find_login_email", lambda *a, **k: None)
    unknown = client.post("/api/account-security/sign-in", json={"identifier": "nobody", "password": "x"})

    monkeypatch.setattr(account_security, "find_login_email", lambda *a, **k: "kushal@school.in")
    monkeypatch.setattr(account_security.httpx, "post", lambda *a, **k: SimpleNamespace(status_code=400, json=lambda: {}))
    wrong = client.post("/api/account-security/sign-in", json={"identifier": "kushal", "password": "x"})

    assert unknown.status_code == wrong.status_code == 401
    assert unknown.json() == wrong.json()
    assert events["failures"] == 2


def test_sign_in_returns_the_session_and_never_the_email(sign_in_client, monkeypatch):
    client, events = sign_in_client
    seen: dict = {}

    def fake_find(identifier, *, school_id=None, portal_intent=None):
        seen.update(identifier=identifier, school_id=school_id)
        return "kushal@school.in"

    monkeypatch.setattr(account_security, "find_login_email", fake_find)
    monkeypatch.setattr(
        account_security.httpx,
        "post",
        lambda *a, **k: SimpleNamespace(status_code=200, json=lambda: {"access_token": "a", "refresh_token": "r", "expires_in": 3600}),
    )
    response = client.post("/api/account-security/sign-in", json={"identifier": "Kushal", "password": "x", "school_hint": "demo"})
    assert response.status_code == 200
    assert response.json()["access_token"] == "a"
    assert "kushal@school.in" not in response.text
    assert seen == {"identifier": "kushal", "school_id": SCHOOL_A}
    assert events["resets"] == 1


# ---------------------------------------------------------------- permission rule

def _user(permissions: str, role_key: str = "teacher"):
    return SimpleNamespace(role=UserRole.VIEWER, role_key=role_key, permissions=permissions, user_type="staff", metadata={})


def test_a_permission_part_never_opens_its_module():
    user = _user("edupay.parent_portal")
    assert user_has_permission(user, "edupay.parent_portal")
    assert not user_has_permission(user, "edupay")
    assert not user_has_permission(user, "edupay.payments")


def test_a_module_permission_opens_its_parts():
    user = _user("timetable")
    assert user_has_permission(user, "timetable.view")
    assert user_has_permission(user, "timetable")
    assert not user_has_permission(user, "timetable_extra")


# ---------------------------------------------------------------- EduPay parent portal

def _parent_scope(student_ids, scope="self"):
    return PermissionScopeContext(
        user=_user("edupay.parent_portal", role_key="parent"),
        permission_key="edupay.parent_portal",
        scope=scope,
        role_key="parent",
        school_id=SCHOOL_A,
        student_ids=list(student_ids),
    )


def _call_parent_portal(monkeypatch, scope, parent_id=None):
    monkeypatch.setattr(edupay, "ensure_supabase_school_exists", lambda school_id: None)
    monkeypatch.setattr(edupay, "build_scope_context", lambda **k: scope)
    monkeypatch.setattr(edupay, "get_supabase_edupay_parent_portal", lambda school_id, pid: {"student_id": pid})
    return edupay.get_parent_portal(
        tenant=SimpleNamespace(school_id=SCHOOL_A),
        parent_id=parent_id,
        actor={"profile_id": "parent-1"},
        user=scope.user,
    )


def test_parent_sees_their_own_child_by_default(monkeypatch):
    assert _call_parent_portal(monkeypatch, _parent_scope(["kid-1"])) == {"student_id": "kid-1"}


def test_parent_cannot_open_another_students_fees(monkeypatch):
    with pytest.raises(HTTPException) as exc:
        _call_parent_portal(monkeypatch, _parent_scope(["kid-1"]), parent_id="someone-else")
    assert exc.value.status_code == 403


def test_parent_with_no_linked_child_gets_no_one_elses_data(monkeypatch):
    with pytest.raises(HTTPException) as exc:
        _call_parent_portal(monkeypatch, _parent_scope([]))
    assert exc.value.status_code == 404


# ---------------------------------------------------------------- two-step sign-in (TOTP)

from app.middleware import auth as auth_middleware  # noqa: E402
from app.services import two_step  # noqa: E402


def test_only_students_and_parents_skip_the_code(monkeypatch):
    monkeypatch.setattr(auth_middleware.settings, "staff_two_step_required", True)
    assert not auth_middleware.role_needs_two_step("student")
    assert not auth_middleware.role_needs_two_step("parent")
    for role in ("teacher", "school_admin", "platform_admin", "accountant", ""):
        assert auth_middleware.role_needs_two_step(role), role


def test_staff_password_step_returns_a_ticket_not_a_session(sign_in_client, monkeypatch):
    client, _ = sign_in_client
    monkeypatch.setattr(account_security, "role_needs_two_step", lambda role: True)
    monkeypatch.setattr(account_security, "find_login_email", lambda *a, **k: "kushal@school.in")
    monkeypatch.setattr(
        account_security.httpx,
        "post",
        lambda *a, **k: SimpleNamespace(status_code=200, json=lambda: {"access_token": "aal1-token", "refresh_token": "r1", "user": {"id": "u1"}}),
    )
    monkeypatch.setattr(two_step, "start", lambda token, account_label: {"factor_id": "f1", "setup": {"qr_code": "data:x", "secret": "ABC", "account": account_label}})
    response = client.post("/api/account-security/sign-in", json={"identifier": "kushal@school.in", "password": "x"})
    body = response.json()
    assert response.status_code == 200
    assert body["two_step"] is True and body["setup"]["secret"] == "ABC"
    assert "aal1-token" not in response.text and "r1" not in response.text
    assert two_step.read_ticket(body["ticket"])["factor_id"] == "f1"


def test_wrong_code_is_refused_and_counted(sign_in_client, monkeypatch):
    client, events = sign_in_client
    ticket = two_step.make_ticket({"access_token": "aal1", "factor_id": "f1", "identifier": "kushal"})
    monkeypatch.setattr(two_step, "verify", lambda token, factor, code: None)
    response = client.post("/api/account-security/sign-in/verify-code", json={"ticket": ticket, "code": "123456"})
    assert response.status_code == 401
    assert events["failures"] == 1


def test_right_code_returns_the_verified_session(sign_in_client, monkeypatch):
    client, _ = sign_in_client
    ticket = two_step.make_ticket({"access_token": "aal1", "factor_id": "f1", "identifier": "kushal"})
    seen = {}
    monkeypatch.setattr(two_step, "verify", lambda token, factor, code: seen.update(token=token, factor=factor, code=code) or {"access_token": "aal2", "refresh_token": "r2"})
    response = client.post("/api/account-security/sign-in/verify-code", json={"ticket": ticket, "code": "654321"})
    assert response.status_code == 200
    assert response.json()["access_token"] == "aal2"
    assert seen == {"token": "aal1", "factor": "f1", "code": "654321"}


def test_a_forged_ticket_is_refused(sign_in_client):
    client, _ = sign_in_client
    response = client.post("/api/account-security/sign-in/verify-code", json={"ticket": "not-a-ticket", "code": "123456"})
    assert response.status_code == 401


def _principal_for(monkeypatch, role_key):
    monkeypatch.setattr(auth_middleware.settings, "staff_two_step_required", True)
    monkeypatch.setattr(
        auth_middleware,
        "_fetch_supabase_principal",
        lambda payload: {"profile_id": "u1", "email": "a@b.in", "role_key": role_key, "school_id": SCHOOL_A, "membership_id": "m1", "auth_source": "supabase"},
    )
    monkeypatch.setattr(auth_middleware, "_build_synthetic_user_from_supabase", lambda principal: SimpleNamespace(id="u1", role=UserRole.VIEWER, role_key=role_key, email="a@b.in", username="a", full_name="A", profile_id="u1", is_active=True))


def _resolve(payload):
    request = SimpleNamespace(state=SimpleNamespace())
    return auth_middleware._resolve_request_principal(request, payload, db=None)


def test_staff_token_without_the_code_is_refused_on_every_request(monkeypatch):
    _principal_for(monkeypatch, "teacher")
    with pytest.raises(auth_middleware.TwoStepRequired):
        _resolve({"sub": "u1", "_token_source": "supabase", "aal": "aal1"})


def test_staff_token_with_the_code_and_student_token_pass(monkeypatch):
    _principal_for(monkeypatch, "teacher")
    assert _resolve({"sub": "u1", "_token_source": "supabase", "aal": "aal2"})["user"].id == "u1"
    _principal_for(monkeypatch, "student")
    assert _resolve({"sub": "u1", "_token_source": "supabase", "aal": "aal1"})["user"].id == "u1"


# ---------------------------------------------------------------- code-only sign-in (staff and admins)

class _PhoneQuery(_FakeQuery):
    def ilike(self, column, value):
        self.filters.append((column, value))
        return self


def test_mobile_number_finds_the_profile_by_its_last_ten_digits(monkeypatch):
    store = {"profiles": [{"id": "p1", "email": "admin@x.in", "phone": "+91 98765-43210"}], "staff_members": []}
    monkeypatch.setattr(supabase_account_security, "_public_table", lambda table, supabase=None: _PhoneQuery(table, store))
    assert supabase_account_security.find_login_email("9876543210") == "admin@x.in"
    assert supabase_account_security.find_login_email("+919876543210") == "admin@x.in"
    phone_filters = [f for t, fs in store["calls"] if t == "profiles" for f in fs if f[0] == "phone"]
    assert phone_filters and all(not str(v).startswith("%") for _, v in phone_filters)


def test_mobile_number_on_the_staff_record_finds_the_staff_login(monkeypatch):
    store = {
        "profiles": [{"id": "p9", "email": "kushal@x.in", "phone": None}],
        "staff_members": [{"profile_id": "p9", "phone": "9876500000", "is_active": True}],
    }
    calls = {"n": 0}

    class Q(_PhoneQuery):
        def execute(self):
            # the first profiles query (by phone) finds nothing; the second (by id) finds the staff login
            if self.table == "profiles" and any(f[0] == "phone" for f in self.filters):
                return SimpleNamespace(data=[])
            return super().execute()

    monkeypatch.setattr(supabase_account_security, "_public_table", lambda table, supabase=None: Q(table, store))
    assert supabase_account_security.find_login_email("98765 00000") == "kushal@x.in"


# ---------------------------------------------------------------- each login page admits only its own accounts

@pytest.mark.parametrize(
    "role,portal,allowed",
    [
        ("platform_admin", "platform_admin", True),
        ("school_admin", "platform_admin", True),
        ("platform_admin", "school_erp", False),
        ("school_admin", "school_erp", False),
        ("teacher", "school_erp", True),
        ("teacher", "platform_admin", False),
        ("student", "school_erp", False),
        ("student", "student_portal", True),
        ("parent", "student_portal", False),
        ("parent", "parent_portal", True),
        (None, "school_erp", False),
    ],
)
def test_password_sign_in_is_refused_on_the_wrong_page(sign_in_client, monkeypatch, role, portal, allowed):
    client, _ = sign_in_client
    monkeypatch.setattr(account_security, "_account_role", lambda body: role)
    monkeypatch.setattr(account_security, "find_login_email", lambda *a, **k: "x@x.in")
    monkeypatch.setattr(
        account_security.httpx,
        "post",
        lambda *a, **k: SimpleNamespace(status_code=200, json=lambda: {"access_token": "a", "refresh_token": "r", "user": {"id": "u1"}}),
    )
    response = client.post("/api/account-security/sign-in", json={"identifier": "x@x.in", "password": "p", "portal_intent": portal})
    assert (response.status_code == 200) is allowed, response.text
    if not allowed:
        assert response.status_code in (401, 403) and "access_token" not in response.text
        if role in ("platform_admin", "school_admin"):
            # never a hint that a separate admin login exists
            assert response.status_code == 401 and response.json()["detail"] == account_security.WRONG_SIGN_IN


def test_a_school_admin_runs_in_the_school_after_the_admin_page():
    assert account_security.app_portal_for_role("school_admin") == "school_erp"
    assert account_security.app_portal_for_role("platform_admin") == "platform_admin"


# ---------------------------------------------------------------- staff: mobile number + authenticator code

@pytest.fixture()
def code_client(sign_in_client, monkeypatch):
    client, events = sign_in_client
    monkeypatch.setattr(account_security.settings, "supabase_service_role_key", "service")
    monkeypatch.setattr(account_security, "find_login_email", lambda *a, **k: "kushal@x.in")
    ended = []
    monkeypatch.setattr(two_step, "end_session", lambda token: ended.append(token))
    monkeypatch.setattr(two_step, "password_free_session", lambda email: {"access_token": "aal1", "user": {"id": "u1", "email": email}})
    monkeypatch.setattr(two_step, "totp_factors", lambda token: [{"id": "f1", "status": "verified"}])
    return client, events, ended


def test_staff_mobile_and_code_give_the_verified_session(code_client, monkeypatch):
    client, events, ended = code_client
    monkeypatch.setattr(account_security, "_account_role", lambda body: "teacher")
    monkeypatch.setattr(two_step, "verify", lambda token, factor, code: {"access_token": "aal2", "refresh_token": "r2"} if code == "111111" else None)
    ok = client.post("/api/account-security/sign-in/staff-code", json={"mobile": "9876543210", "code": "111111"})
    assert ok.status_code == 200 and ok.json()["access_token"] == "aal2" and ok.json()["portal"] == "school_erp"
    bad = client.post("/api/account-security/sign-in/staff-code", json={"mobile": "9876543210", "code": "222222"})
    assert bad.status_code == 401 and events["failures"] == 1
    assert ended == ["aal1"]


@pytest.mark.parametrize("role", ["platform_admin", "school_admin", "student", "parent", None])
def test_admins_students_and_parents_cannot_use_the_staff_code_login(code_client, monkeypatch, role):
    client, _, ended = code_client
    monkeypatch.setattr(account_security, "_account_role", lambda body: role)
    monkeypatch.setattr(two_step, "verify", lambda *a: {"access_token": "aal2", "refresh_token": "r2"})
    response = client.post("/api/account-security/sign-in/staff-code", json={"mobile": "9876543210", "code": "111111"})
    assert response.status_code == 401 and "aal2" not in response.text
    assert ended == ["aal1"]


def test_staff_code_login_asks_for_setup_first(code_client, monkeypatch):
    client, _, _ = code_client
    monkeypatch.setattr(account_security, "_account_role", lambda body: "teacher")
    monkeypatch.setattr(two_step, "totp_factors", lambda token: [])
    response = client.post("/api/account-security/sign-in/staff-code", json={"mobile": "9876543210", "code": "111111"})
    assert response.status_code == 409 and "First time" in response.json()["detail"]


def test_staff_code_login_takes_only_a_mobile_number(code_client):
    client, _, _ = code_client
    response = client.post("/api/account-security/sign-in/staff-code", json={"mobile": "admin@x.in", "code": "111111"})
    assert response.status_code == 422


# ---------------------------------------------------------------- hidden admin login (/a/<ADMIN_LOGIN_KEY>)

def test_admin_sign_in_needs_the_hidden_key(sign_in_client, monkeypatch):
    client, events = sign_in_client
    monkeypatch.setattr(account_security.settings, "admin_login_key", "k" * 40)
    monkeypatch.setattr(account_security, "_account_role", lambda body: "platform_admin")
    monkeypatch.setattr(account_security, "find_login_email", lambda *a, **k: "admin@x.in")
    posted = []
    monkeypatch.setattr(
        account_security.httpx,
        "post",
        lambda *a, **k: posted.append(1) or SimpleNamespace(status_code=200, json=lambda: {"access_token": "a", "refresh_token": "r", "user": {"id": "u1"}}),
    )
    for key in (None, "", "wrong"):
        response = client.post("/api/account-security/sign-in", json={"identifier": "admin@x.in", "password": "p", "portal_intent": "platform_admin", "admin_key": key})
        assert response.status_code == 401 and response.json()["detail"] == account_security.WRONG_SIGN_IN
    assert posted == []  # the password is not even tried without the key
    ok = client.post("/api/account-security/sign-in", json={"identifier": "admin@x.in", "password": "p", "portal_intent": "platform_admin", "admin_key": "k" * 40})
    assert ok.status_code == 200


def test_admin_gate_answers_like_a_missing_page(sign_in_client, monkeypatch):
    client, _ = sign_in_client
    monkeypatch.setattr(account_security.settings, "admin_login_key", "k" * 40)
    monkeypatch.setattr(account_security, "assert_not_rate_limited", lambda *a, **k: None)
    assert client.post("/api/account-security/admin-gate", json={"key": "nope"}).status_code == 404
    assert client.post("/api/account-security/admin-gate", json={"key": "k" * 40}).json() == {"ok": True}
