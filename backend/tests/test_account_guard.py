"""A school's office cannot take over logins of other schools or the platform admin,
and access-control staff cannot reach admin roles or their own role."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.models import UserRole
from app.services import account_guard as guard


class _Q:
    def __init__(self, rows):
        self.rows, self.filters = rows, {}

    def select(self, *_a):
        return self

    def eq(self, key, value):
        self.filters[key] = value
        return self

    def execute(self):
        class R:
            data = [r for r in self.rows if all(r.get(k) == v for k, v in self.filters.items())]
        return R()


class _Db:
    def __init__(self, rows):
        self.rows = rows

    def table(self, name):
        assert name == "school_memberships"
        return _Q(self.rows)


ROWS = [
    {"profile_id": "teacher-a", "school_id": "A", "roles": {"role_key": "teacher", "metadata": {}}},
    {"profile_id": "shared", "school_id": "A", "roles": {"role_key": "teacher", "metadata": {}}},
    {"profile_id": "shared", "school_id": "B", "roles": {"role_key": "school_admin", "metadata": {}}},
    {"profile_id": "boss", "school_id": "A", "roles": {"role_key": "platform_admin", "metadata": {}}},
]
DB = _Db(ROWS)

school_admin = SimpleNamespace(role=UserRole.ADMIN, role_key="school_admin", profile_id="admin-a", id="admin-a")
platform_admin = SimpleNamespace(role=UserRole.ADMIN, role_key="platform_admin", profile_id="boss", id="boss")
access_staff = SimpleNamespace(role=UserRole.TEACHER, role_key="teacher", profile_id="staff-a", id="staff-a")


def test_school_admin_manages_own_school_logins():
    guard.assert_may_change_account(school_admin, "teacher-a", "A", credentials=True, supabase=DB)


def test_login_shared_with_another_school_keeps_its_password_and_name():
    with pytest.raises(HTTPException) as err:
        guard.assert_may_change_account(school_admin, "shared", "A", credentials=True, supabase=DB)
    assert err.value.status_code == 403
    # Its role in this school is still this school's to change.
    guard.assert_may_change_account(school_admin, "shared", "A", credentials=False, supabase=DB)


def test_platform_admin_account_is_out_of_reach_of_a_school():
    for credentials in (True, False):
        with pytest.raises(HTTPException):
            guard.assert_may_change_account(school_admin, "boss", "A", credentials=credentials, supabase=DB)


def test_platform_admin_may_change_any_account():
    guard.assert_may_change_account(platform_admin, "shared", "A", credentials=True, supabase=DB)


def test_existing_login_of_another_school_is_not_taken_over():
    with pytest.raises(HTTPException) as err:
        guard.assert_may_attach_existing(school_admin, {"id": "shared"}, "A", DB)
    assert err.value.status_code == 409
    with pytest.raises(HTTPException):
        guard.assert_may_attach_existing(school_admin, {"id": "boss"}, "C", DB)
    # A login that only ever belonged to this school (removed, now added again) is fine.
    guard.assert_may_attach_existing(school_admin, {"id": "teacher-a"}, "A", DB)
    guard.assert_may_attach_existing(school_admin, {"id": "never-member"}, "A", DB)


def test_access_control_staff_cannot_reach_admin_roles_or_themselves():
    with pytest.raises(HTTPException):
        guard.assert_may_manage_role(access_staff, target_profile_id="teacher-a", current_role="teacher", next_role="school_admin")
    with pytest.raises(HTTPException):
        guard.assert_may_manage_role(access_staff, target_profile_id="admin-a", current_role="school_admin", next_role="teacher")
    with pytest.raises(HTTPException):
        guard.assert_may_manage_role(access_staff, target_profile_id="staff-a", current_role="teacher", next_role="teacher")
    guard.assert_may_manage_role(access_staff, target_profile_id="teacher-a", current_role="teacher", next_role="accountant")
    guard.assert_may_manage_role(school_admin, target_profile_id="teacher-a", current_role="teacher", next_role="school_admin")
