from __future__ import annotations

from types import SimpleNamespace
from typing import Any


from app.services import route_retrofit


SCHOOL_ID = "11111111-1111-1111-1111-111111111111"
PROFILE_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"


def _user(*, role_key: str = "teacher", permissions: list[str] | None = None, user_type: str = "teaching", role: Any = None):
    return SimpleNamespace(
        id=1,
        role=role,
        role_key=role_key,
        permissions=permissions or [],
        user_type=user_type,
        school_id=SCHOOL_ID,
        email="user@example.com",
        username="user",
    )


def _allow_result() -> SimpleNamespace:
    return SimpleNamespace(allowed=True, code="ALLOWED", message="ok", details={}, checks={})


def _deny_result(code: str, *, http_status: int = 403, message: str = "denied") -> SimpleNamespace:
    return SimpleNamespace(allowed=False, code=code, message=message, details={}, checks={}, http_status=http_status)


def test_prepare_route_retrofit_maps_subscription_and_limit_errors(monkeypatch):
    monkeypatch.setattr(route_retrofit.settings, "enable_retrofit_tests", True, raising=False)

    monkeypatch.setattr(route_retrofit.entitlement_engine, "combine_all", lambda *args, **kwargs: _deny_result("PLAN_EXPIRED", http_status=402, message="expired"))
    try:
        route_retrofit.prepare_route_retrofit(
            flag_name="tests",
            user=_user(),
            actor={"profile_id": PROFILE_ID},
            permission_key="online_tests.manage",
            school_id=SCHOOL_ID,
            resource_key="tests_used",
            delta=1,
        )
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 402
        assert exc.detail["code"] == "SUBSCRIPTION_EXPIRED"
    else:
        raise AssertionError("Expected subscription failure")

    monkeypatch.setattr(route_retrofit.entitlement_engine, "combine_all", lambda *args, **kwargs: _deny_result("LIMIT_EXCEEDED", message="limit"))
    try:
        route_retrofit.prepare_route_retrofit(
            flag_name="tests",
            user=_user(),
            actor={"profile_id": PROFILE_ID},
            permission_key="online_tests.manage",
            school_id=SCHOOL_ID,
            resource_key="tests_used",
            delta=1,
        )
    except Exception as exc:
        assert getattr(exc, "status_code", None) == 403
        assert exc.detail["code"] == "PLAN_LIMIT_REACHED"
    else:
        raise AssertionError("Expected entitlement limit failure")


def test_prepare_route_retrofit_preserves_permission_and_scope_denials(monkeypatch):
    monkeypatch.setattr(route_retrofit.settings, "enable_retrofit_lms", True, raising=False)

    monkeypatch.setattr(route_retrofit.entitlement_engine, "combine_all", lambda *args, **kwargs: _deny_result("PERMISSION_DENIED", message="permission"))
    try:
        route_retrofit.prepare_route_retrofit(
            flag_name="lms",
            user=_user(),
            actor={"profile_id": PROFILE_ID},
            permission_key="lms.manage",
            school_id=SCHOOL_ID,
            resource_key="lms_usage",
            delta=1,
        )
    except Exception as exc:
        assert exc.detail["code"] == "PERMISSION_DENIED"
    else:
        raise AssertionError("Expected permission denial")

    monkeypatch.setattr(route_retrofit.entitlement_engine, "combine_all", lambda *args, **kwargs: _deny_result("SCOPE_DENIED", message="scope"))
    try:
        route_retrofit.prepare_route_retrofit(
            flag_name="lms",
            user=_user(),
            actor={"profile_id": PROFILE_ID},
            permission_key="lms.manage",
            school_id=SCHOOL_ID,
            resource_key="lms_usage",
            delta=1,
        )
    except Exception as exc:
        assert exc.detail["code"] == "SCOPE_DENIED"
    else:
        raise AssertionError("Expected scope denial")


def test_platform_admin_bypass_skips_subscription_entitlement(monkeypatch):
    monkeypatch.setattr(route_retrofit.settings, "enable_retrofit_tests", True, raising=False)
    calls = {"combine": 0}

    monkeypatch.setattr(
        route_retrofit.entitlement_engine,
        "combine_all",
        lambda *args, **kwargs: calls.__setitem__("combine", calls["combine"] + 1) or _allow_result(),
    )

    reservation = route_retrofit.prepare_route_retrofit(
        flag_name="tests",
        user=_user(role_key="platform_admin"),
        actor={"profile_id": PROFILE_ID},
        permission_key="online_tests.manage",
        school_id=SCHOOL_ID,
        resource_key="tests_used",
    )

    assert reservation.enabled is True
    assert reservation.bypassed is True
    assert calls["combine"] == 0


def test_commit_route_retrofit_updates_usage(monkeypatch):
    usage_calls: list[tuple[str, str, Any]] = []

    monkeypatch.setattr(
        route_retrofit.usage_counter_service,
        "increment",
        lambda school_id, resource_key, delta=1: usage_calls.append((school_id, resource_key, delta)),
    )

    reservation = route_retrofit.RetrofitReservation(
        enabled=True,
        school_id=SCHOOL_ID,
        profile_id=PROFILE_ID,
        resource_key="tests_used",
        delta=2,
        reason="online_tests.create",
    )
    route_retrofit.commit_route_retrofit(reservation)

    assert usage_calls == [(SCHOOL_ID, "tests_used", 2)]
