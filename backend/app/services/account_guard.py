"""Who may change whose account.

A login (Supabase user) is shared by every school it belongs to, and its password and
authenticator are global. So a school's office may change those only for accounts that
belong to that school alone; an account that also belongs to another school, or a platform
admin's account, is changed only by the platform admin. Staff who manage users through the
"Access control" permission (not school admins) may not hand out or touch admin roles,
and may not change their own role.
"""

from __future__ import annotations

from typing import Any

from fastapi import HTTPException, status

from app.models import User, UserRole
from app.services.bulk_action_requests import is_platform_admin_user
from app.services.supabase_admin import create_supabase_admin_client
from app.utils.roles import effective_role_of_row

ADMIN_ROLES = {"platform_admin", "school_admin"}


def actor_profile_id(user: User) -> str:
    return str(getattr(user, "profile_id", None) or getattr(user, "id", "") or "").strip()


def is_admin_actor(user: User) -> bool:
    """School admin or platform admin (not a staff member with the access-control permission)."""
    role_key = str(getattr(user, "role_key", "") or "").strip().lower()
    return getattr(user, "role", None) in (UserRole.ADMIN, "admin") or role_key in ADMIN_ROLES


def account_reach(profile_id: str, school_id: str, supabase=None) -> dict[str, bool]:
    """Whether the account belongs to another school too, and whether it is a platform admin."""
    supabase = supabase or create_supabase_admin_client()
    rows = list(
        supabase.table("school_memberships")
        .select("school_id,roles(role_key,metadata)")
        .eq("profile_id", profile_id)
        .execute()
        .data
        or []
    )
    other_school = any(str(row.get("school_id") or "") != str(school_id) for row in rows)
    platform_admin = False
    for row in rows:
        role = row.get("roles")
        role = role[0] if isinstance(role, list) and role else role
        if effective_role_of_row(role if isinstance(role, dict) else None) == "platform_admin":
            platform_admin = True
    return {"other_school": other_school, "platform_admin": platform_admin}


def assert_may_change_account(
    actor: User,
    profile_id: str,
    school_id: str,
    *,
    credentials: bool,
    supabase=None,
) -> None:
    """credentials=True: password, authenticator or global name; False: this school's role only."""
    if is_platform_admin_user(actor):
        return
    reach = account_reach(profile_id, school_id, supabase)
    if reach["platform_admin"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This is a platform admin's account. Only the platform admin can change it.",
        )
    if credentials and reach["other_school"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This login also belongs to another school, so its password, two-step sign-in and name are changed only by the platform admin.",
        )


def assert_may_manage_role(actor: User, *, target_profile_id: str | None, current_role: str | None, next_role: str | None) -> None:
    """A staff member with only the access-control permission cannot reach admin roles or their own role."""
    if is_admin_actor(actor):
        return
    if next_role in ADMIN_ROLES or (current_role in ADMIN_ROLES):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only a school admin can give, change or remove an admin role.")
    if target_profile_id and target_profile_id == actor_profile_id(actor):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You cannot change your own role or access.")


def assert_may_attach_existing(actor: User, existing_profile: dict[str, Any], school_id: str, supabase=None) -> None:
    """Adding a login whose email already has an account: only when it belongs to no other school."""
    if is_platform_admin_user(actor):
        return
    reach = account_reach(str(existing_profile.get("id") or ""), school_id, supabase)
    if reach["platform_admin"] or reach["other_school"]:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This email already has a login in another school. Use a different email, or ask the platform admin to add this person.",
        )
