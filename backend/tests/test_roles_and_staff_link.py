"""A user's role is read one way everywhere, and a teacher login is tied to its teacher record."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.middleware import auth as auth_middleware
from app.models import UserRole
from app.routes import auth as auth_routes
from app.services import scope_engine
from app.utils.roles import effective_role_key, effective_role_of_row


# ---- the role rule ----

def test_a_managed_role_stands_for_the_role_chosen_for_it():
    assert effective_role_key("managed_abc", {"role_key": "teacher"}) == "teacher"
    assert effective_role_key("managed_abc", {"role_key": "school_admin"}) == "school_admin"
    assert effective_role_key("managed_abc", {"role_key": "parent"}) == "parent"
    assert effective_role_key("managed_abc", {"legacy_role": "admin"}) == "school_admin"
    assert effective_role_key("MANAGED_abc", {"role_key": "Teacher"}) == "teacher"
    assert effective_role_key("managed_abc", {}) == "viewer"
    assert effective_role_key("managed_abc", None) == "viewer"


def test_a_managed_role_never_stands_for_platform_admin():
    assert effective_role_key("managed_abc", {"role_key": "platform_admin"}) == "viewer"
    assert effective_role_key("managed_abc", {"role_key": "platform_admin", "legacy_role": "teacher"}) == "teacher"
    assert auth_routes._selected_role_from_supabase_role({"role_key": "managed_x", "metadata": {"role_key": "platform_admin"}}) == "viewer"


def test_a_system_role_is_its_own_key():
    assert effective_role_key("teacher", {"role_key": "school_admin"}) == "teacher"
    assert effective_role_key("platform_admin", None) == "platform_admin"
    assert effective_role_of_row({"role_key": "managed_x", "metadata": {"role_key": "teacher"}}) == "teacher"
    assert effective_role_of_row(None) == ""


def test_legacy_role_and_user_type_follow_the_effective_role():
    assert auth_middleware._map_supabase_role_to_legacy_role("teacher", {"legacy_role": "admin"}) == UserRole.TEACHER
    assert auth_middleware._map_supabase_role_to_legacy_role("school_admin") == UserRole.ADMIN
    assert auth_middleware._map_supabase_role_to_user_type("teacher", {"user_type": "non_teaching"}) == "teaching"
    assert auth_middleware._map_supabase_role_to_user_type("staff", {"user_type": "teaching"}) == "non_teaching"


def test_a_managed_teacher_gets_the_teachers_scope():
    teacher = SimpleNamespace(role_key=effective_role_key("managed_abc", {"role_key": "teacher"}), user_type="teaching")
    assert scope_engine._default_scope_for_permission(teacher, "timetable.view") == "assigned"


def test_access_control_makes_staff_logins_only():
    for role in ("school_admin", "teacher", "staff", "store_manager", "viewer"):
        assert auth_routes.validate_access_control_role(role) == role
    for role in ("platform_admin", "student", "parent"):
        with pytest.raises(HTTPException) as error:
            auth_routes.validate_access_control_role(role)
        assert error.value.status_code == 400


# ---- the teacher record a login belongs to ----

class _Query:
    """A tiny stand-in for the Supabase query builder over one in-memory table."""

    def __init__(self, table):
        self.table = table
        self.filters = []
        self.patch = None

    def select(self, *_):
        return self

    def update(self, patch):
        self.patch = patch
        return self

    def eq(self, column, value):
        self.filters.append(lambda row: str(row.get(column)) == str(value))
        return self

    @property
    def not_(self):
        query = self

        class _Not:
            def is_(self, column, _null):
                query.filters.append(lambda row: row.get(column) is not None)
                return query

        return _Not()

    def limit(self, *_):
        return self

    def execute(self):
        rows = [row for row in self.table if all(check(row) for check in self.filters)]
        if self.patch is not None:
            for row in rows:
                row.update(self.patch)
        return SimpleNamespace(data=[dict(row) for row in rows])


class _Client:
    def __init__(self, staff):
        self.staff = staff

    def table(self, name):
        assert name == "staff_members"
        return _Query(self.staff)


def _staff():
    return [
        {"id": "s1", "school_id": "sch", "full_name": "Kushal", "staff_type": "teaching", "profile_id": None, "is_active": True},
        {"id": "s2", "school_id": "sch", "full_name": "Ravi", "staff_type": "teaching", "profile_id": "p-ravi", "is_active": True},
        {"id": "s3", "school_id": "sch", "full_name": "Office", "staff_type": "non_teaching", "profile_id": None, "is_active": True},
        {"id": "s4", "school_id": "other", "full_name": "Kushal", "staff_type": "teaching", "profile_id": None, "is_active": True},
    ]


def test_a_teacher_login_links_to_a_free_teacher_record_of_its_school():
    client = _Client(_staff())
    row = auth_routes._check_staff_member_for_login("sch", "s1", role="teacher", profile_id=None, supabase=client)
    assert row["full_name"] == "Kushal"
    linked = auth_routes._link_staff_member("sch", "p-kushal", "s1", supabase=client)
    assert linked["profile_id"] == "p-kushal"
    assert auth_routes._staff_links_by_profile("sch", supabase=client)["p-kushal"]["id"] == "s1"


def test_a_teacher_login_cannot_take_another_logins_or_another_schools_record():
    client = _Client(_staff())
    with pytest.raises(HTTPException) as taken:
        auth_routes._check_staff_member_for_login("sch", "s2", role="teacher", profile_id="p-kushal", supabase=client)
    assert taken.value.status_code == 409
    with pytest.raises(HTTPException) as elsewhere:
        auth_routes._check_staff_member_for_login("sch", "s4", role="teacher", profile_id=None, supabase=client)
    assert elsewhere.value.status_code == 400
    with pytest.raises(HTTPException) as not_teacher:
        auth_routes._check_staff_member_for_login("sch", "s3", role="teacher", profile_id=None, supabase=client)
    assert not_teacher.value.status_code == 400
    # Its own record is fine when the login is edited.
    assert auth_routes._check_staff_member_for_login("sch", "s2", role="teacher", profile_id="p-ravi", supabase=client)["id"] == "s2"


def test_relinking_moves_the_link_and_an_empty_choice_removes_it():
    staff = _staff()
    client = _Client(staff)
    auth_routes._link_staff_member("sch", "p-ravi", "s1", supabase=client)
    assert {row["id"]: row["profile_id"] for row in staff if row["school_id"] == "sch"} == {"s1": "p-ravi", "s2": None, "s3": None}
    auth_routes._link_staff_member("sch", "p-ravi", None, supabase=client)
    assert all(row["profile_id"] is None for row in staff if row["school_id"] == "sch")


def test_the_scope_engine_finds_staff_by_login_link_never_by_name(monkeypatch):
    staff = _staff()
    staff[0]["email"] = "kushal@school.in"
    monkeypatch.setattr(scope_engine, "get_supabase_admin_client", lambda: _ClientWithIlike(staff))
    by_link = scope_engine._resolve_staff_member_uncached("sch", {"profile_id": "p-ravi", "email": "", "name": "Kushal"})
    assert by_link["id"] == "s2"
    by_name_only = scope_engine._resolve_staff_member_uncached("sch", {"profile_id": "p-none", "email": "", "name": "Kushal"})
    assert by_name_only is None
    by_email = scope_engine._resolve_staff_member_uncached("sch", {"profile_id": "p-none", "email": "KUSHAL@school.in", "name": ""})
    assert by_email["id"] == "s1"
    placeholder = scope_engine._resolve_staff_member_uncached("sch", {"profile_id": "p-none", "email": "kushal@local.app", "name": ""})
    assert placeholder is None


class _IlikeQuery(_Query):
    def ilike(self, column, value):
        self.filters.append(lambda row: str(row.get(column) or "").lower() == str(value).lower())
        return self


class _ClientWithIlike:
    def __init__(self, staff):
        self.staff = staff

    def table(self, _name):
        return _IlikeQuery(self.staff)
