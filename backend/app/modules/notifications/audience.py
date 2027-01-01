"""Resolve a notification audience to concrete recipients (read-only lookups).

Sources (never modified): ``school_memberships`` (+ ``roles`` + ``profiles``),
``students``, ``academic.guardians`` and ``academic.student_guardians``.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

from fastapi import HTTPException

from app.modules.notifications import config as cfg
from app.modules.notifications import repository, rules
from app.services.supabase_admin import fetch_all
from app.utils.roles import effective_role_key

_RANK_MEMBER = 3
_RANK_STUDENT = 2
_RANK_PARENT = 1


def _text(value: Any) -> str:
    return str(value or "").strip()


def _is_uuid(value: Any) -> bool:
    try:
        UUID(_text(value))
        return True
    except (TypeError, ValueError, AttributeError):
        return False


def _role_of_membership(membership: dict[str, Any]) -> dict[str, Any]:
    data = membership.get("roles")
    if isinstance(data, list):
        return data[0] if data and isinstance(data[0], dict) else {}
    return data if isinstance(data, dict) else {}


def _profile_name(profile: dict[str, Any] | None, fallback: str = "") -> str:
    if profile:
        name = _text(profile.get("full_name")) or _text(profile.get("display_name"))
        if name:
            return name[:200]
    return _text(fallback)[:200]


def resolve_audience(client: Any, school_id: str, audience: dict[str, Any]) -> list[dict[str, str]]:
    scope = _text(audience.get("scope")) or "school"
    wanted_roles = {_text(item).lower() for item in (audience.get("roles") or []) if _text(item)}
    wanted_batches = {_text(item) for item in (audience.get("batch_ids") or []) if _text(item)}
    wanted_users = {_text(item) for item in (audience.get("profile_ids") or []) if _text(item)}

    if scope == "batches":
        rows = (
            client.table("batches")
            .select("id")
            .eq("school_id", school_id)
            .in_("id", sorted(wanted_batches))
            .execute()
            .data
            or []
        )
        known = {_text(row.get("id")) for row in rows}
        if wanted_batches - known:
            raise HTTPException(status_code=400, detail="One of the chosen batches does not belong to this school")

    entries: dict[str, dict[str, Any]] = {}

    def add(profile_id: Any, role_key: str, name: str, rank: int) -> None:
        pid = _text(profile_id)
        if not _is_uuid(pid):
            return
        entry = entries.get(pid)
        if entry is None:
            entry = {
                "roles": set(),
                "primary": role_key,
                "primary_rank": rank,
                "fallback_name": _text(name),
            }
            entries[pid] = entry
        else:
            if rank > entry["primary_rank"]:
                entry["primary"] = role_key
                entry["primary_rank"] = rank
            if name and not entry["fallback_name"]:
                entry["fallback_name"] = _text(name)
        if role_key:
            entry["roles"].add(role_key)

    memberships = fetch_all(
        client,
        "school_memberships",
        select="profile_id,is_active,status,roles(role_key,metadata,is_active)",
        filters={"school_id": school_id, "is_active": True, "status": "active"},
    )
    # A batch audience only reaches the students of those batches and their linked guardians.
    if scope != "batches":
        for membership in memberships:
            role = _role_of_membership(membership)
            if role and role.get("is_active") is False:
                continue
            metadata = role.get("metadata") if isinstance(role.get("metadata"), dict) else None
            role_key = effective_role_key(role.get("role_key"), metadata)
            if role_key and role_key != "platform_admin":
                add(membership.get("profile_id"), role_key, "", _RANK_MEMBER)

    students = fetch_all(
        client,
        "students",
        select="id,profile_id,full_name,batch_id",
        filters={"school_id": school_id, "is_active": True},
    )
    student_ids_in_scope: set[str] = set()
    for student in students:
        batch_id = _text(student.get("batch_id"))
        if scope == "batches" and batch_id not in wanted_batches:
            continue
        student_ids_in_scope.add(_text(student.get("id")))
        add(student.get("profile_id"), "student", _text(student.get("full_name")), _RANK_STUDENT)

    guardians = fetch_all(
        client,
        "guardians",
        select="id,profile_id,full_name",
        filters={"school_id": school_id, "is_active": True},
        schema="academic",
    )
    links = fetch_all(
        client,
        "student_guardians",
        select="guardian_id,student_id,can_receive_notifications",
        filters={"school_id": school_id},
        schema="academic",
    )
    allowed_guardians: set[str] = set()
    for link in links:
        if link.get("can_receive_notifications") is False:
            continue
        if scope == "batches" and _text(link.get("student_id")) not in student_ids_in_scope:
            continue
        allowed_guardians.add(_text(link.get("guardian_id")))
    for guardian in guardians:
        if _text(guardian.get("id")) not in allowed_guardians:
            continue
        add(guardian.get("profile_id"), "parent", _text(guardian.get("full_name")), _RANK_PARENT)

    profiles = {
        _text(profile.get("id")): profile
        for profile in repository.fetch_by_ids(
            client,
            "profiles",
            entries.keys(),
            select="id,full_name,display_name,email,is_active",
        )
    }

    recipients: list[dict[str, str]] = []
    for pid in sorted(entries):
        entry = entries[pid]
        profile = profiles.get(pid)
        if profile is not None and profile.get("is_active") is False:
            continue
        if scope == "roles" and not (entry["roles"] & wanted_roles):
            continue
        if scope == "users" and pid not in wanted_users:
            continue
        recipients.append(
            {
                "profile_id": pid,
                "role_key": entry["primary"] or "",
                "recipient_name": _profile_name(profile, entry["fallback_name"]),
            }
        )

    if scope == "users":
        found = {item["profile_id"] for item in recipients}
        if wanted_users - found:
            raise HTTPException(
                status_code=400,
                detail="One of the chosen users is not an active member of this school",
            )

    if len(recipients) > cfg.MAX_RECIPIENTS:
        raise HTTPException(
            status_code=400,
            detail=(
                f"This audience is too large ({len(recipients)} recipients). "
                f"Send it in smaller groups (limit {cfg.MAX_RECIPIENTS})."
            ),
        )

    return recipients
