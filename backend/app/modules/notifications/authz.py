"""Authorization rules for the Notifications module.

Any authenticated user may use their own inbox, preferences and push subscription.
Managing campaigns, templates, audiences and audit logs needs a notification manager.
"""

from __future__ import annotations

from typing import Any, Mapping

from fastapi import HTTPException, status

from app.middleware.auth import user_has_permission
from app.models import User, UserRole
from app.utils.roles import normalize_role_key

MANAGER_PERMISSIONS: tuple[str, ...] = ("admin_office.access_control", "settings")


def _role_key(user: Any) -> str:
    return normalize_role_key(getattr(user, "role_key", ""))


def is_platform_admin(user: Any) -> bool:
    return _role_key(user) == "platform_admin"


def is_school_admin(user: Any) -> bool:
    return _role_key(user) == "school_admin" or getattr(user, "role", None) == UserRole.ADMIN


def can_manage_notifications(user: Any) -> bool:
    if user is None:
        return False
    if is_platform_admin(user) or is_school_admin(user):
        return True
    try:
        return any(user_has_permission(user, permission) for permission in MANAGER_PERMISSIONS)
    except Exception:  # noqa: BLE001 - a malformed user object is simply not a manager
        return False


def require_notification_manager(user: Any) -> None:
    if not can_manage_notifications(user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You do not have permission to manage notifications",
        )


def actor_profile_id(actor: Mapping[str, Any] | None) -> str:
    value = str((actor or {}).get("profile_id") or "").strip()
    return "" if value in ("", "0") else value


def actor_school_id(actor: Mapping[str, Any] | None) -> str:
    return str((actor or {}).get("school_id") or "").strip()


def actor_name(actor: Mapping[str, Any] | None, fallback: str = "User") -> str:
    value = str((actor or {}).get("name") or "").strip()
    return value or fallback
