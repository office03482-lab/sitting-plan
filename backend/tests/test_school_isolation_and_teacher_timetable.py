"""Every login sees only its own school; teachers only read the timetable."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.services import supabase_account_security as sec
from app.services import supabase_context as ctx

OWN = "11111111-1111-1111-1111-111111111111"
OTHER = "22222222-2222-2222-2222-222222222222"
REQUEST = SimpleNamespace(url=SimpleNamespace(path="/api/timetable"), method="GET")


@pytest.mark.parametrize("role", ["teacher", "student", "parent", "staff"])
def test_another_schools_id_in_the_request_is_ignored(monkeypatch, role):
    monkeypatch.setattr(ctx, "_validate_school_membership", lambda *_a: pytest.fail("not needed"))
    actor = {"role": role, "role_key": role, "school_id": OWN, "user_id": "u1"}
    assert ctx._role_aware_resolve_school_id(REQUEST, actor, OTHER) == OWN


def test_without_own_school_another_school_needs_a_membership(monkeypatch):
    monkeypatch.setattr(ctx, "_resolve_school_id_from_actor_claims", lambda _actor: "")
    monkeypatch.setattr(ctx, "_validate_school_membership", lambda _actor, _school: False)
    with pytest.raises(HTTPException) as err:
        ctx._role_aware_resolve_school_id(REQUEST, {"role": "teacher", "user_id": "u1"}, OTHER)
    assert err.value.status_code in (401, 403)


@pytest.mark.parametrize("template", ["teacher", "class_teacher"])
def test_teacher_templates_only_read_the_timetable(template):
    permissions = sec.PORTAL_PERMISSION_TEMPLATES[template]["permissions"]
    assert "timetable.view" in permissions
    assert "timetable" not in permissions
    assert "timetable.manage" not in permissions
