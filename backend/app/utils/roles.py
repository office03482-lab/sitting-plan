"""One rule for reading a user's role.

Access Control gives every user their own role row (``role_key = managed_<id>``) so that
each user can carry their own set of permissions. The role the admin chose for them
(teacher, school admin, ...) is kept in that row's ``metadata.role_key``. Everything that
asks "is this user a teacher / school admin?" must read the role through
``effective_role_key`` -- the database does the same through ``roles.base_role_key``
(migration 20261226_073).

A managed role can stand for any school role (Portal Access also gives students and parents
managed roles), but never for platform admin: a school admin cannot make anyone a platform admin.
"""

from __future__ import annotations

from typing import Any, Mapping

MANAGED_ROLE_PREFIX = "managed_"

# The roles an admin may give a staff login in Access Control (one school).
SCHOOL_ASSIGNABLE_ROLES: tuple[str, ...] = ("school_admin", "teacher", "staff", "store_manager", "viewer")
# The roles a managed (per-user) role row may stand for. Never platform_admin.
MANAGED_ROLE_VALUES: tuple[str, ...] = SCHOOL_ASSIGNABLE_ROLES + ("student", "parent")

_LEGACY_TO_ROLE = {"admin": "school_admin", "teacher": "teacher", "store_manager": "store_manager", "viewer": "viewer"}


def normalize_role_key(value: Any) -> str:
    return str(value or "").strip().lower()


def is_managed_role_key(role_key: Any) -> bool:
    return normalize_role_key(role_key).startswith(MANAGED_ROLE_PREFIX)


def effective_role_key(role_key: Any, metadata: Mapping[str, Any] | None = None) -> str:
    """The role a role row stands for: its own key, or for a managed row the school role it was given."""
    raw = normalize_role_key(role_key)
    if not is_managed_role_key(raw):
        return raw
    if isinstance(metadata, Mapping):
        selected = normalize_role_key(metadata.get("role_key"))
        if selected in MANAGED_ROLE_VALUES:
            return selected
        legacy = _LEGACY_TO_ROLE.get(normalize_role_key(metadata.get("legacy_role")))
        if legacy:
            return legacy
    return "viewer"


def effective_role_of_row(role_row: Mapping[str, Any] | None) -> str:
    if not isinstance(role_row, Mapping):
        return ""
    metadata = role_row.get("metadata")
    return effective_role_key(role_row.get("role_key"), metadata if isinstance(metadata, Mapping) else None)
