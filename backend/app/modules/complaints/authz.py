"""Authorization helpers for the Complaint & Suggestion module."""

from __future__ import annotations

from typing import Any, Mapping

from fastapi import HTTPException, status

from app.models import User, UserRole
from app.modules.complaints import config as cfg
from app.modules.complaints import rules


def actor_profile_id(actor: Mapping[str, Any] | None, user: Any = None) -> str:
    data = actor or {}
    candidates = [
        data.get("profile_id"),
        getattr(user, "profile_id", None),
        data.get("user_id"),
        getattr(user, "id", None),
    ]
    for candidate in candidates:
        value = str(candidate or "").strip()
        if value and value != "0":
            return value
    return ""


def actor_role_key(actor: Mapping[str, Any] | None, user: Any = None) -> str:
    data = actor or {}
    user_key = rules.normalize_role_key(getattr(user, "role_key", None))
    actor_key = rules.normalize_role_key(data.get("role"))
    if user_key:
        return user_key
    if actor_key:
        return actor_key
    legacy = getattr(getattr(user, "role", None), "value", getattr(user, "role", ""))
    return rules.normalize_role_key(legacy)


def actor_name(actor: Mapping[str, Any] | None, user: Any = None) -> str:
    data = actor or {}
    for candidate in (
        data.get("name"),
        getattr(user, "full_name", None),
        getattr(user, "username", None),
        data.get("username"),
        data.get("email"),
        getattr(user, "email", None),
    ):
        value = str(candidate or "").strip()
        if value:
            return value[:200]
    return "User"


def actor_email(actor: Mapping[str, Any] | None, user: Any = None) -> str:
    data = actor or {}
    return str(data.get("email") or getattr(user, "email", "") or "").strip()[:320]


def is_admin(user: Any, actor: Mapping[str, Any] | None = None) -> bool:
    role_key = actor_role_key(actor, user)
    if role_key in cfg.ADMIN_ROLE_KEYS:
        return True
    legacy_role = getattr(user, "role", None)
    return legacy_role == UserRole.ADMIN and role_key in ("", "admin", "school_admin", "platform_admin")


def is_staff_role(user: Any, actor: Mapping[str, Any] | None = None) -> bool:
    return actor_role_key(actor, user) in cfg.STAFF_ROLE_KEYS


def can_manage(user: Any, actor: Mapping[str, Any] | None = None) -> bool:
    return is_admin(user, actor)


def require_admin(user: Any, actor: Mapping[str, Any] | None = None) -> None:
    if not can_manage(user, actor):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only school administrators can manage complaints and suggestions",
        )


def require_profile(user: Any, actor: Mapping[str, Any] | None = None) -> str:
    profile_id = actor_profile_id(actor, user)
    if not profile_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account is not linked to a profile yet",
        )
    return profile_id


def actor_metadata(actor: Mapping[str, Any] | None, user: Any) -> dict[str, Any]:
    return {
        "actor_profile_id": actor_profile_id(actor, user) or None,
        "actor_name": actor_name(actor, user),
        "actor_role": actor_role_key(actor, user) or "user",
        "actor_email": actor_email(actor, user),
    }
