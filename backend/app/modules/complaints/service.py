"""Complaint & Suggestion service: submission, conversation, assignment, status and privacy."""

from __future__ import annotations

import base64
import logging
from datetime import datetime, timezone
from typing import Any, Mapping

from fastapi import HTTPException

from app.modules.complaints import authz
from app.modules.complaints import config as cfg
from app.modules.complaints import repository, rules
from app.modules.notifications import service as notification_service
from app.utils.roles import effective_role_key

logger = logging.getLogger(__name__)

_STAFF_ROLE_LABELS = {
    "teacher": "Teacher",
    "staff": "Staff",
    "store_manager": "Store manager",
    "viewer": "Staff",
}

_STATUS_LABELS: dict[str, str] = {
    "open": "Open",
    "in_progress": "In Progress",
    "resolved": "Resolved",
    "closed": "Closed",
    "submitted": "Submitted",
    "under_review": "Under Review",
    "accepted": "Accepted",
    "rejected": "Rejected",
    "implemented": "Implemented",
}

_KIND_LABELS = {"complaint": "complaint", "suggestion": "suggestion"}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _now_iso() -> str:
    return rules.to_iso(_now())


def _bad(message: Any) -> HTTPException:
    return HTTPException(status_code=400, detail=str(message))


def _not_found() -> HTTPException:
    return HTTPException(status_code=404, detail="Complaint or suggestion not found")


def _ticket_or_404(client: Any, school_id: str, ticket_id: str) -> dict[str, Any]:
    if not rules.is_uuid(ticket_id):
        raise _not_found()
    ticket = repository.get_ticket(client, school_id, ticket_id)
    if not ticket:
        raise _not_found()
    return ticket


def _membership_role(row: Mapping[str, Any] | None) -> str:
    if not isinstance(row, Mapping):
        return ""
    role = row.get("roles")
    if isinstance(role, list):
        role = role[0] if role and isinstance(role[0], Mapping) else {}
    if not isinstance(role, Mapping):
        return ""
    if role.get("is_active") is False:
        return ""
    metadata = role.get("metadata") if isinstance(role.get("metadata"), Mapping) else None
    return effective_role_key(role.get("role_key"), metadata)


def _profile_name(profile: Mapping[str, Any] | None, fallback: str = "") -> str:
    if isinstance(profile, Mapping):
        name = rules.text(profile.get("full_name")) or rules.text(profile.get("display_name"))
        if name:
            return name[:200]
    return rules.text(fallback)[:200] or "User"


def _profiles_map(client: Any, ids: list[str]) -> dict[str, dict[str, Any]]:
    if not ids:
        return {}
    return {str(row.get("id")): row for row in repository.list_profiles(client, ids)}


# ── serialization ─────────────────────────────────────────────────────────────

def serialize_ticket(row: Mapping[str, Any], *, now: datetime | None = None) -> dict[str, Any]:
    data = dict(row)
    ticket_type = str(data.get("ticket_type") or "complaint")
    status = str(data.get("status") or cfg.INITIAL_STATUS.get(ticket_type, "open"))
    current = now or _now()
    return {
        "id": data.get("id"),
        "school_id": data.get("school_id"),
        "ticket_type": ticket_type,
        "reference_no": data.get("reference_no") or "",
        "title": data.get("title") or "",
        "description": data.get("description") or "",
        "category": data.get("category") or "other",
        "priority": data.get("priority") or "medium",
        "status": status,
        "status_label": _STATUS_LABELS.get(status, status),
        "allowed_next_statuses": rules.allowed_next_statuses(ticket_type, status),
        "submitted_by_profile_id": data.get("submitted_by_profile_id") or "",
        "submitted_by_name": data.get("submitted_by_name") or "",
        "submitted_by_role": data.get("submitted_by_role") or "",
        "submitted_by_email": data.get("submitted_by_email") or "",
        "student_id": data.get("student_id"),
        "student_name": data.get("student_name") or "",
        "assigned_to_profile_id": data.get("assigned_to_profile_id"),
        "assigned_to_name": data.get("assigned_to_name") or "",
        "assigned_by_profile_id": data.get("assigned_by_profile_id"),
        "assigned_at": data.get("assigned_at"),
        "last_activity_at": data.get("last_activity_at") or data.get("created_at"),
        "resolved_at": data.get("resolved_at"),
        "closed_at": data.get("closed_at"),
        "created_at": data.get("created_at"),
        "updated_at": data.get("updated_at"),
        "is_overdue": rules.is_overdue(ticket_type, status, data.get("created_at"), current),
        "is_active": rules.is_active_status(ticket_type, status),
    }


def serialize_message(row: Mapping[str, Any], attachments: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    data = dict(row)
    return {
        "id": data.get("id"),
        "ticket_id": data.get("ticket_id"),
        "author_profile_id": data.get("author_profile_id") or "",
        "author_name": data.get("author_name") or "",
        "author_role": data.get("author_role") or "",
        "author_type": data.get("author_type") or "submitter",
        "body": data.get("body") or "",
        "created_at": data.get("created_at"),
        "attachments": attachments or [],
    }


def serialize_attachment(row: Mapping[str, Any]) -> dict[str, Any]:
    data = dict(row)
    return {
        "id": data.get("id"),
        "ticket_id": data.get("ticket_id"),
        "message_id": data.get("message_id"),
        "file_name": data.get("file_name") or "attachment",
        "mime_type": data.get("mime_type") or "application/octet-stream",
        "size_bytes": int(data.get("size_bytes") or 0),
        "created_at": data.get("created_at"),
        "download_url": f"/api/complaints/attachments/{data.get('id')}",
    }


def serialize_history(row: Mapping[str, Any]) -> dict[str, Any]:
    data = dict(row)
    return {
        "id": data.get("id"),
        "ticket_id": data.get("ticket_id"),
        "actor_profile_id": data.get("actor_profile_id"),
        "actor_name": data.get("actor_name") or "",
        "actor_role": data.get("actor_role") or "",
        "action": data.get("action") or "",
        "from_status": data.get("from_status"),
        "to_status": data.get("to_status"),
        "metadata": data.get("metadata") if isinstance(data.get("metadata"), Mapping) else {},
        "created_at": data.get("created_at"),
    }


def serialize_permission(row: Mapping[str, Any] | None, profile_id: str) -> dict[str, Any]:
    data = dict(row or {})
    active = bool(data.get("can_handle")) and not data.get("revoked_at")
    return {
        "profile_id": profile_id,
        "can_handle": active,
        "permission_active": active,
        "granted_by_name": data.get("granted_by_name") or "",
        "granted_at": data.get("granted_at"),
        "revoked_by_name": data.get("revoked_by_name") or "",
        "revoked_at": data.get("revoked_at"),
        "updated_at": data.get("updated_at"),
    }


def _build_detail(client: Any, ticket: Mapping[str, Any], now: datetime | None = None) -> dict[str, Any]:
    ticket_id = str(ticket.get("id") or "")
    school_id = str(ticket.get("school_id") or "")
    attachment_rows = [
        serialize_attachment(row)
        for row in repository.list_attachment_metadata(client, school_id, ticket_id)
    ]
    by_message: dict[str, list[dict[str, Any]]] = {}
    for attachment in attachment_rows:
        message_id = str(attachment.get("message_id") or "")
        if message_id:
            by_message.setdefault(message_id, []).append(attachment)
    messages = [
        serialize_message(row, by_message.get(str(row.get("id")), []))
        for row in repository.list_messages(client, school_id, ticket_id)
    ]
    history = [
        serialize_history(row)
        for row in repository.list_history(client, school_id, ticket_id)
    ]
    result = serialize_ticket(ticket, now=now)
    result["messages"] = messages
    result["attachments"] = attachment_rows
    result["history"] = history
    return result


# ── audit and notifications ───────────────────────────────────────────────────

def _audit(
    client: Any,
    school_id: str,
    actor: Mapping[str, Any] | None,
    user: Any,
    action: str,
    target_type: str | None = None,
    target_id: str | None = None,
    metadata: Mapping[str, Any] | None = None,
) -> None:
    try:
        info = authz.actor_metadata(actor, user)
        repository.insert_audit(
            client,
            {
                "school_id": school_id,
                "actor_profile_id": info["actor_profile_id"],
                "actor_name": info["actor_name"],
                "actor_role": info["actor_role"],
                "action": action,
                "target_type": target_type,
                "target_id": str(target_id) if target_id else None,
                "metadata": dict(metadata or {}),
            },
        )
    except Exception:  # noqa: BLE001 - audit must never block the user action
        logger.warning("complaints.audit_write_failed", extra={"action": action})


def _history(
    client: Any,
    ticket: Mapping[str, Any],
    actor: Mapping[str, Any] | None,
    user: Any,
    action: str,
    *,
    from_status: str | None = None,
    to_status: str | None = None,
    metadata: Mapping[str, Any] | None = None,
    now: str | None = None,
) -> None:
    info = authz.actor_metadata(actor, user)
    repository.insert_history(
        client,
        {
            "ticket_id": str(ticket.get("id")),
            "school_id": str(ticket.get("school_id")),
            "actor_profile_id": info["actor_profile_id"],
            "actor_name": info["actor_name"],
            "actor_role": info["actor_role"],
            "action": action,
            "from_status": from_status,
            "to_status": to_status,
            "metadata": dict(metadata or {}),
            "created_at": now or _now_iso(),
        },
    )


def _notify(
    client: Any,
    school_id: str,
    profile_ids: list[str] | set[str],
    *,
    title: str,
    body: str,
    action_url: str,
    priority: str = "normal",
    actor_profile_id: str = "",
    actor_name: str = "Complaint Desk",
) -> None:
    ids = sorted(
        {
            str(item).strip()
            for item in profile_ids
            if rules.is_uuid(item) and str(item).strip() != actor_profile_id
        }
    )
    if not ids:
        return
    try:
        actor = {"profile_id": actor_profile_id, "name": actor_name or "Complaint Desk"}
        campaign = notification_service.create_campaign(
            school_id,
            {
                "title": title[:160],
                "body": body[:5000],
                "category": "general",
                "priority": priority if priority in ("normal", "high") else "normal",
                "audience": {"scope": "users", "profile_ids": ids},
                "action_url": action_url,
            },
            actor=actor,
            client=client,
        )
        notification_service.publish_campaign(
            school_id,
            str(campaign["id"]),
            actor=actor,
            client=client,
        )
    except Exception as exc:  # noqa: BLE001 - notification failure must not undo the action
        logger.warning("complaints.notify_failed", extra={"error_type": type(exc).__name__})


def _admin_profile_ids(client: Any, school_id: str) -> list[str]:
    ids: list[str] = []
    for membership in repository.list_school_memberships(client, school_id):
        role_key = _membership_role(membership)
        if role_key in cfg.ADMIN_ROLE_KEYS:
            profile_id = rules.text(membership.get("profile_id"))
            if rules.is_uuid(profile_id):
                ids.append(profile_id)
    return sorted(set(ids))


def _notify_admins(
    client: Any,
    school_id: str,
    *,
    title: str,
    body: str,
    action_url: str,
    priority: str = "normal",
    actor_profile_id: str,
) -> None:
    _notify(
        client,
        school_id,
        _admin_profile_ids(client, school_id),
        title=title,
        body=body,
        action_url=action_url,
        priority=priority,
        actor_profile_id=actor_profile_id,
    )


# ── student / child validation ────────────────────────────────────────────────

def _resolve_student_link(
    client: Any,
    school_id: str,
    role_key: str,
    profile_id: str,
    raw_student_id: Any,
    email: str = "",
) -> tuple[str | None, str]:
    student_id = rules.text(raw_student_id)
    if role_key == "parent":
        if not student_id:
            return None, ""
        if not rules.is_uuid(student_id):
            raise _bad("Choose a valid child")
        linked = repository.parent_is_linked_to_student(
            client, school_id, profile_id, student_id, email=email
        )
        if not linked:
            raise HTTPException(
                status_code=403,
                detail="You can only select a child linked to your parent account",
            )
        student = repository.get_school_student(client, school_id, student_id)
        if not student:
            raise _bad("The selected child is not an active student of this school")
        return str(student.get("id")), rules.text(student.get("full_name"))[:200]
    if role_key == "student":
        own = repository.get_own_student(client, school_id, profile_id)
        if not own:
            if student_id:
                raise HTTPException(status_code=403, detail="Your student profile could not be verified")
            return None, ""
        own_id = str(own.get("id"))
        if student_id and student_id != own_id:
            raise HTTPException(status_code=403, detail="You can only submit for your own student account")
        return own_id, rules.text(own.get("full_name"))[:200]
    if student_id:
        raise _bad("A student can only be linked from a student or parent account")
    return None, ""


# ── ownership / access ────────────────────────────────────────────────────────

def _staff_permission_active(client: Any, school_id: str, profile_id: str) -> bool:
    permission = repository.get_staff_permission(client, school_id, profile_id)
    return bool(permission and permission.get("can_handle") and not permission.get("revoked_at"))


def _staff_member_active(client: Any, school_id: str, profile_id: str) -> bool:
    membership = repository.get_membership(client, school_id, profile_id)
    return _membership_role(membership) in cfg.STAFF_ROLE_KEYS


def _staff_can_access(client: Any, school_id: str, profile_id: str, ticket: Mapping[str, Any]) -> bool:
    if str(ticket.get("assigned_to_profile_id") or "") != str(profile_id):
        return False
    if not _staff_member_active(client, school_id, profile_id):
        return False
    return _staff_permission_active(client, school_id, profile_id)


def _get_accessible_ticket(
    client: Any,
    school_id: str,
    ticket_id: str,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
) -> dict[str, Any]:
    ticket = _ticket_or_404(client, school_id, ticket_id)
    profile_id = authz.actor_profile_id(actor, user)
    if authz.can_manage(user, actor):
        return ticket
    if profile_id and str(ticket.get("submitted_by_profile_id") or "") == profile_id:
        return ticket
    if profile_id and _staff_can_access(client, school_id, profile_id, ticket):
        return ticket
    raise _not_found()


# ── ticket creation ───────────────────────────────────────────────────────────

def create_ticket(
    school_id: str,
    payload: Mapping[str, Any],
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    try:
        kind = rules.normalize_ticket_type(payload.get("ticket_type"))
        title = rules.clean_title(payload.get("title"))
        description = rules.clean_description(payload.get("description"))
        category = rules.normalize_category(kind, payload.get("category"))
        priority = rules.normalize_priority(payload.get("priority"))
        attachments = rules.clean_attachments(payload.get("attachments"))
    except ValueError as exc:
        raise _bad(exc)

    profile_id = authz.require_profile(user, actor)
    role_key = authz.actor_role_key(actor, user) or "user"
    student_id, student_name = _resolve_student_link(
        client,
        school_id,
        role_key,
        profile_id,
        payload.get("student_id"),
        email=authz.actor_email(actor, user),
    )
    now = _now_iso()
    created = repository.insert_ticket(
        client,
        {
            "school_id": school_id,
            "ticket_type": kind,
            "title": title,
            "description": description,
            "category": category,
            "priority": priority,
            "status": cfg.INITIAL_STATUS[kind],
            "submitted_by_profile_id": profile_id,
            "submitted_by_name": authz.actor_name(actor, user),
            "submitted_by_role": role_key,
            "submitted_by_email": authz.actor_email(actor, user),
            "student_id": student_id,
            "student_name": student_name,
            "last_activity_at": now,
        },
    )
    ticket_id = str(created.get("id") or "")
    _history(
        client,
        created,
        actor,
        user,
        "ticket.created",
        to_status=cfg.INITIAL_STATUS[kind],
        metadata={
            "ticket_type": kind,
            "category": category,
            "priority": priority,
            "attachments": len(attachments),
        },
        now=now,
    )
    if attachments:
        repository.insert_attachments(
            client,
            [
                {
                    "ticket_id": ticket_id,
                    "message_id": None,
                    "school_id": school_id,
                    "uploaded_by_profile_id": profile_id,
                    "file_name": item["file_name"],
                    "mime_type": item["mime_type"],
                    "size_bytes": item["size_bytes"],
                    "content_base64": item["content_base64"],
                    "created_at": now,
                }
                for item in attachments
            ],
        )

    reference = str(created.get("reference_no") or "your ticket")
    _notify_admins(
        client,
        school_id,
        title=f"New {kind}: {reference}",
        body=(
            f"{authz.actor_name(actor, user)} ({_STAFF_ROLE_LABELS.get(role_key, role_key)}) submitted "
            f"a {kind}: {title}. {rules.preview(description, 240)}"
        ),
        action_url=f"/complaints/admin?ticket={ticket_id}",
        priority="high" if priority in ("high", "urgent") else "normal",
        actor_profile_id=profile_id,
    )
    _audit(
        client,
        school_id,
        actor,
        user,
        f"{kind}.submitted",
        kind,
        ticket_id,
        {"reference_no": reference, "category": category, "priority": priority},
    )
    return _build_detail(client, created)


# ── lists and detail ──────────────────────────────────────────────────────────

def _list_filters(ticket_type: Any, status: Any) -> tuple[str | None, str | None]:
    kind = rules.text(ticket_type).lower() or None
    if kind and kind not in cfg.TICKET_TYPES:
        raise _bad("Choose a valid ticket type")
    status_value = rules.text(status).lower() or None
    if status_value:
        allowed = (
            cfg.STATUSES_BY_TYPE[kind]
            if kind
            else cfg.COMPLAINT_STATUSES + cfg.SUGGESTION_STATUSES
        )
        if status_value not in allowed:
            raise _bad(
                "Choose a valid status for this ticket type"
                if kind
                else "Choose a valid status"
            )
    return kind, status_value


def list_my_tickets(
    school_id: str,
    profile_id: str,
    *,
    ticket_type: str | None = None,
    status: str | None = None,
    search: str | None = None,
    limit: int = 20,
    offset: int = 0,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    profile = rules.text(profile_id)
    if not profile:
        raise HTTPException(status_code=403, detail="Your account is not linked to a profile yet")
    kind, status_value = _list_filters(ticket_type, status)
    limit = max(1, min(int(limit or 20), cfg.MAX_LIST_LIMIT))
    offset = max(0, int(offset or 0))
    rows = repository.list_tickets(
        client,
        school_id,
        filters={
            "submitted_by_profile_id": profile,
            "ticket_type": kind or "",
            "status": status_value or "",
            "search": rules.search_term(search),
        },
        limit=limit + 1,
        offset=offset,
    )
    has_more = len(rows) > limit
    rows = rows[:limit]
    now = _now()
    return {
        "items": [serialize_ticket(row, now=now) for row in rows],
        "limit": limit,
        "offset": offset,
        "has_more": has_more,
    }


def _summary(rows: list[Mapping[str, Any]], now: datetime) -> dict[str, Any]:
    statuses = list(cfg.COMPLAINT_STATUSES + cfg.SUGGESTION_STATUSES)
    summary: dict[str, Any] = {status: 0 for status in statuses}
    summary.update(
        {
            "total": len(rows),
            "complaints": 0,
            "suggestions": 0,
            "unassigned": 0,
            "overdue": 0,
        }
    )
    for row in rows:
        status = str(row.get("status") or "")
        kind = str(row.get("ticket_type") or "")
        if status in summary:
            summary[status] += 1
        if kind == "complaint":
            summary["complaints"] += 1
        elif kind == "suggestion":
            summary["suggestions"] += 1
        if not row.get("assigned_to_profile_id") and rules.is_active_status(kind, status):
            summary["unassigned"] += 1
        if rules.is_overdue(kind, status, row.get("created_at"), now):
            summary["overdue"] += 1
    return summary


def list_admin_tickets(
    school_id: str,
    *,
    ticket_type: str | None = None,
    status: str | None = None,
    category: str | None = None,
    priority: str | None = None,
    role: str | None = None,
    assigned_to: str | None = None,
    unassigned: bool = False,
    overdue: bool = False,
    search: str | None = None,
    date_from: str | None = None,
    date_to: str | None = None,
    limit: int = 20,
    offset: int = 0,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    kind, status_value = _list_filters(ticket_type, status)
    priority_value = rules.text(priority).lower() or None
    if priority_value and priority_value not in cfg.PRIORITIES:
        raise _bad("Choose a valid priority")
    category_value = rules.text(category).lower() or None
    if category_value:
        allowed_categories = (
            cfg.CATEGORIES[kind] if kind else tuple(sorted({c for values in cfg.CATEGORIES.values() for c in values}))
        )
        if category_value not in allowed_categories:
            raise _bad("Choose a valid category")
    try:
        date_from_iso = rules.to_iso(rules.parse_datetime(date_from)) if rules.text(date_from) else ""
        date_to_iso = rules.to_iso(rules.parse_datetime(date_to)) if rules.text(date_to) else ""
    except ValueError as exc:
        raise _bad(exc)
    now = _now()
    limit = max(1, min(int(limit or 20), cfg.MAX_LIST_LIMIT))
    offset = max(0, int(offset or 0))
    assigned_value = rules.text(assigned_to)
    filters: dict[str, Any] = {
        "ticket_type": kind or "",
        "status": status_value or "",
        "category": category_value or "",
        "priority": priority_value or "",
        "submitted_by_role": rules.normalize_role_key(role) if rules.text(role) else "",
        "assigned_to_profile_id": assigned_value if assigned_value and assigned_value.lower() != "unassigned" else "",
        "unassigned_only": bool(unassigned or (assigned_value and assigned_value.lower() == "unassigned")),
        "overdue": bool(overdue),
        "complaint_cutoff": rules.to_iso(rules.overdue_cutoff("complaint", now)),
        "suggestion_cutoff": rules.to_iso(rules.overdue_cutoff("suggestion", now)),
        "search": rules.search_term(search),
        "date_from": date_from_iso,
        "date_to": date_to_iso,
    }
    rows = repository.list_tickets(client, school_id, filters=filters, limit=limit + 1, offset=offset)
    has_more = len(rows) > limit
    rows = rows[:limit]
    summary_rows = repository.list_summary_rows(client, school_id)
    return {
        "items": [serialize_ticket(row, now=now) for row in rows],
        "summary": _summary(summary_rows, now),
        "limit": limit,
        "offset": offset,
        "has_more": has_more,
    }


def list_assigned_tickets(
    school_id: str,
    profile_id: str,
    *,
    ticket_type: str | None = None,
    status: str | None = None,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    profile = rules.text(profile_id)
    if not profile:
        raise HTTPException(status_code=403, detail="Your account is not linked to a profile yet")
    if not (_staff_member_active(client, school_id, profile) and _staff_permission_active(client, school_id, profile)):
        raise HTTPException(status_code=403, detail="Complaint handling permission is required")
    kind, status_value = _list_filters(ticket_type, status)
    rows = repository.list_tickets_assigned_to(client, school_id, profile)
    now = _now()
    items = []
    for row in rows:
        if kind and str(row.get("ticket_type") or "") != kind:
            continue
        if status_value and str(row.get("status") or "") != status_value:
            continue
        items.append(serialize_ticket(row, now=now))
    return {"items": items}


def get_ticket_detail(
    school_id: str,
    ticket_id: str,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    ticket = _get_accessible_ticket(client, school_id, ticket_id, actor=actor, user=user)
    return _build_detail(client, ticket)


# ── replies ───────────────────────────────────────────────────────────────────

def add_message(
    school_id: str,
    ticket_id: str,
    payload: Mapping[str, Any],
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    ticket = _get_accessible_ticket(client, school_id, ticket_id, actor=actor, user=user)
    try:
        body = rules.clean_message(payload.get("body"))
        attachments = rules.clean_attachments(payload.get("attachments"))
    except ValueError as exc:
        raise _bad(exc)
    profile_id = authz.require_profile(user, actor)
    existing_attachments = repository.count_attachments(client, school_id, ticket_id)
    if existing_attachments + len(attachments) > cfg.MAX_ATTACHMENTS:
        raise _bad(f"A ticket can have at most {cfg.MAX_ATTACHMENTS} attachments")

    is_owner = str(ticket.get("submitted_by_profile_id") or "") == profile_id
    is_admin_flag = authz.can_manage(user, actor)
    if is_owner:
        author_type = "submitter"
    elif is_admin_flag:
        author_type = "admin"
    elif _staff_can_access(client, school_id, profile_id, ticket):
        author_type = "staff"
    else:
        raise _not_found()

    now = _now_iso()
    kind = str(ticket.get("ticket_type") or "complaint")
    old_status = str(ticket.get("status") or cfg.INITIAL_STATUS[kind])
    new_status = old_status
    if author_type in ("admin", "staff"):
        if kind == "complaint" and old_status == "open":
            new_status = "in_progress"
        elif kind == "suggestion" and old_status == "submitted":
            new_status = "under_review"

    changes: dict[str, Any] = {"last_activity_at": now}
    if new_status != old_status:
        changes["status"] = new_status
    updated = repository.update_ticket(
        client, school_id, ticket_id, changes, expected_status=old_status
    )
    if not updated:
        raise HTTPException(status_code=409, detail="This ticket changed in the meantime. Please refresh.")

    message = repository.insert_message(
        client,
        {
            "ticket_id": ticket_id,
            "school_id": school_id,
            "author_profile_id": profile_id,
            "author_name": authz.actor_name(actor, user),
            "author_role": authz.actor_role_key(actor, user) or "user",
            "author_type": author_type,
            "body": body,
            "created_at": now,
        },
    )
    saved_attachments: list[dict[str, Any]] = []
    if attachments:
        saved_attachments = repository.insert_attachments(
            client,
            [
                {
                    "ticket_id": ticket_id,
                    "message_id": str(message.get("id")),
                    "school_id": school_id,
                    "uploaded_by_profile_id": profile_id,
                    "file_name": item["file_name"],
                    "mime_type": item["mime_type"],
                    "size_bytes": item["size_bytes"],
                    "content_base64": item["content_base64"],
                    "created_at": now,
                }
                for item in attachments
            ],
        )
    _history(
        client,
        updated,
        actor,
        user,
        "message.added",
        metadata={
            "message_id": str(message.get("id")),
            "author_type": author_type,
            "attachments": len(attachments),
            "body_preview": rules.preview(body, 200),
        },
        now=now,
    )
    if new_status != old_status:
        _history(
            client,
            updated,
            actor,
            user,
            "status_changed",
            from_status=old_status,
            to_status=new_status,
            metadata={"automatic": True, "reason": "first_reply"},
            now=now,
        )

    reference = str(updated.get("reference_no") or ticket.get("reference_no") or "ticket")
    preview = rules.preview(body, 200)
    action_profile = profile_id
    actor_name = authz.actor_name(actor, user)
    if author_type == "submitter":
        _notify(
            client,
            school_id,
            _admin_profile_ids(client, school_id),
            title=f"New reply on {reference}",
            body=f"{actor_name}: {preview}",
            action_url=f"/complaints/admin?ticket={ticket_id}",
            priority="high" if str(updated.get("priority") or "") in ("high", "urgent") else "normal",
            actor_profile_id=action_profile,
            actor_name=actor_name,
        )
        assigned = rules.text(updated.get("assigned_to_profile_id"))
        if assigned:
            _notify(
                client,
                school_id,
                [assigned],
                title=f"New reply on {reference}",
                body=f"{actor_name}: {preview}",
                action_url=f"/complaints/staff?ticket={ticket_id}",
                priority="normal",
                actor_profile_id=action_profile,
                actor_name=actor_name,
            )
    elif author_type == "staff":
        submitter = rules.text(updated.get("submitted_by_profile_id"))
        _notify(
            client,
            school_id,
            [submitter],
            title=f"Support replied on {reference}",
            body=f"{actor_name}: {preview}",
            action_url=f"/complaints?ticket={ticket_id}",
            priority="high" if str(updated.get("priority") or "") in ("high", "urgent") else "normal",
            actor_profile_id=action_profile,
            actor_name=actor_name,
        )
        _notify(
            client,
            school_id,
            _admin_profile_ids(client, school_id),
            title=f"Staff reply on {reference}",
            body=f"{actor_name}: {preview}",
            action_url=f"/complaints/admin?ticket={ticket_id}",
            priority="normal",
            actor_profile_id=action_profile,
            actor_name=actor_name,
        )
    else:
        submitter = rules.text(updated.get("submitted_by_profile_id"))
        _notify(
            client,
            school_id,
            [submitter],
            title=f"School replied on {reference}",
            body=f"{actor_name}: {preview}",
            action_url=f"/complaints?ticket={ticket_id}",
            priority="high" if str(updated.get("priority") or "") in ("high", "urgent") else "normal",
            actor_profile_id=action_profile,
            actor_name=actor_name,
        )
        assigned = rules.text(updated.get("assigned_to_profile_id"))
        if assigned:
            _notify(
                client,
                school_id,
                [assigned],
                title=f"Admin reply on {reference}",
                body=f"{actor_name}: {preview}",
                action_url=f"/complaints/staff?ticket={ticket_id}",
                priority="normal",
                actor_profile_id=action_profile,
                actor_name=actor_name,
            )

    attachment_meta = [
        serialize_attachment(row)
        for row in (saved_attachments or [])
    ]
    return {
        "message": serialize_message(message, attachment_meta),
        "ticket": serialize_ticket(updated),
    }


# ── admin status / assignment ─────────────────────────────────────────────────

def update_status(
    school_id: str,
    ticket_id: str,
    target_status: Any,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    ticket = _ticket_or_404(client, school_id, ticket_id)
    kind = str(ticket.get("ticket_type") or "complaint")
    current = str(ticket.get("status") or cfg.INITIAL_STATUS[kind])
    target = rules.text(target_status).lower()
    if target not in cfg.STATUSES_BY_TYPE[kind]:
        raise _bad("Choose a valid status for this ticket")
    if target == current:
        return _build_detail(client, ticket)
    if not rules.can_transition(kind, current, target):
        raise HTTPException(
            status_code=409,
            detail=f"A {kind} cannot move from {_STATUS_LABELS.get(current, current)} to {_STATUS_LABELS.get(target, target)}",
        )
    now = _now_iso()
    changes: dict[str, Any] = {
        "status": target,
        "last_activity_at": now,
    }
    if target in ("resolved", "implemented"):
        changes["resolved_at"] = ticket.get("resolved_at") or now
    elif target in ("open", "in_progress", "submitted", "under_review"):
        changes["resolved_at"] = None
    if target == "closed":
        changes["closed_at"] = now
    updated = repository.update_ticket(client, school_id, ticket_id, changes, expected_status=current)
    if not updated:
        raise HTTPException(status_code=409, detail="This ticket changed in the meantime. Please refresh.")
    _history(
        client,
        updated,
        actor,
        user,
        "status_changed",
        from_status=current,
        to_status=target,
        now=now,
    )
    label = _STATUS_LABELS.get(target, target)
    reference = str(updated.get("reference_no") or "your ticket")
    actor_profile = authz.actor_profile_id(actor, user)
    actor_name = authz.actor_name(actor, user)
    submitter = rules.text(updated.get("submitted_by_profile_id"))
    _notify(
        client,
        school_id,
        [submitter],
        title=f"Update on {reference}: {label}",
        body=f"Your {kind} is now {label}.",
        action_url=f"/complaints?ticket={ticket_id}",
        priority="high" if target in ("resolved", "rejected") else "normal",
        actor_profile_id=actor_profile,
        actor_name=actor_name,
    )
    assigned = rules.text(updated.get("assigned_to_profile_id"))
    if assigned:
        _notify(
            client,
            school_id,
            [assigned],
            title=f"Status update on {reference}: {label}",
            body=f"{actor_name} moved this {kind} to {label}.",
            action_url=f"/complaints/staff?ticket={ticket_id}",
            priority="normal",
            actor_profile_id=actor_profile,
            actor_name=actor_name,
        )
    _audit(
        client,
        school_id,
        actor,
        user,
        "ticket.status_changed",
        kind,
        ticket_id,
        {"from": current, "to": target, "reference_no": reference},
    )
    return _build_detail(client, updated)


def _auto_assignment_status(kind: str, current: str) -> str:
    if kind == "complaint" and current == "open":
        return "in_progress"
    if kind == "suggestion" and current == "submitted":
        return "under_review"
    return current


def _assign(
    client: Any,
    school_id: str,
    ticket: Mapping[str, Any],
    *,
    assignee_profile_id: str,
    assignee_name: str,
    assignee_role: str,
    actor: Mapping[str, Any] | None,
    user: Any,
    action: str,
    actor_profile_id: str,
    actor_name: str,
) -> dict[str, Any]:
    kind = str(ticket.get("ticket_type") or "complaint")
    current = str(ticket.get("status") or cfg.INITIAL_STATUS[kind])
    target = _auto_assignment_status(kind, current)
    now = _now_iso()
    changes: dict[str, Any] = {
        "assigned_to_profile_id": assignee_profile_id,
        "assigned_to_name": assignee_name,
        "assigned_by_profile_id": actor_profile_id or None,
        "assigned_at": now,
        "last_activity_at": now,
    }
    if target != current:
        changes["status"] = target
    updated = repository.update_ticket(
        client, school_id, str(ticket.get("id")), changes, expected_status=current
    )
    if not updated:
        raise HTTPException(status_code=409, detail="This ticket changed in the meantime. Please refresh.")
    _history(
        client,
        updated,
        actor,
        user,
        action,
        metadata={
            "previous_assignee_profile_id": ticket.get("assigned_to_profile_id"),
            "previous_assignee_name": ticket.get("assigned_to_name") or "",
            "assignee_profile_id": assignee_profile_id,
            "assignee_name": assignee_name,
            "assignee_role": assignee_role,
        },
        now=now,
    )
    if target != current:
        _history(
            client,
            updated,
            actor,
            user,
            "status_changed",
            from_status=current,
            to_status=target,
            metadata={"automatic": True, "reason": action},
            now=now,
        )
    return updated


def assign_ticket(
    school_id: str,
    ticket_id: str,
    staff_profile_id: Any,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    ticket = _ticket_or_404(client, school_id, ticket_id)
    assignee_id = rules.text(staff_profile_id)
    if not assignee_id:
        raise _bad("Choose a staff member")
    membership = repository.get_membership(client, school_id, assignee_id)
    role_key = _membership_role(membership)
    if role_key not in cfg.STAFF_ROLE_KEYS:
        raise _bad("Choose an active staff member of this school")
    profiles = _profiles_map(client, [assignee_id])
    assignee_name = _profile_name(profiles.get(assignee_id), assignee_id)
    actor_profile = authz.actor_profile_id(actor, user)
    actor_name = authz.actor_name(actor, user)
    now = _now_iso()

    permission = repository.get_staff_permission(client, school_id, assignee_id)
    if not (permission and permission.get("can_handle") and not permission.get("revoked_at")):
        repository.upsert_staff_permission(
            client,
            {
                "school_id": school_id,
                "profile_id": assignee_id,
                "can_handle": True,
                "granted_by_profile_id": actor_profile or None,
                "granted_by_name": actor_name,
                "granted_at": now,
                "revoked_by_profile_id": None,
                "revoked_by_name": "",
                "revoked_at": None,
            },
        )
        _audit(
            client,
            school_id,
            actor,
            user,
            "staff_permission.granted",
            "staff",
            assignee_id,
            {"reason": "assigned_ticket", "ticket_id": ticket_id},
        )

    updated = _assign(
        client,
        school_id,
        ticket,
        assignee_profile_id=assignee_id,
        assignee_name=assignee_name,
        assignee_role=role_key,
        actor=actor,
        user=user,
        action="ticket.assigned",
        actor_profile_id=actor_profile,
        actor_name=actor_name,
    )
    kind = str(updated.get("ticket_type") or "complaint")
    reference = str(updated.get("reference_no") or "ticket")
    _notify(
        client,
        school_id,
        [assignee_id],
        title=f"New {kind} assigned: {reference}",
        body=f"{authz.actor_name(actor, user)} assigned this {kind}: {updated.get('title')}. {rules.preview(updated.get('description'), 200)}",
        action_url=f"/complaints/staff?ticket={ticket_id}",
        priority="high" if str(updated.get("priority") or "") in ("high", "urgent") else "normal",
        actor_profile_id=actor_profile,
        actor_name=actor_name,
    )
    _notify(
        client,
        school_id,
        [rules.text(updated.get("submitted_by_profile_id"))],
        title=f"Your {kind} is being handled",
        body=f"{assignee_name} is now handling {reference}. You can follow updates in your complaint box.",
        action_url=f"/complaints?ticket={ticket_id}",
        priority="normal",
        actor_profile_id=actor_profile,
        actor_name=actor_name,
    )
    _audit(
        client,
        school_id,
        actor,
        user,
        "ticket.assigned",
        kind,
        ticket_id,
        {"assignee_profile_id": assignee_id, "reference_no": reference},
    )
    return _build_detail(client, updated)


def unassign_ticket(
    school_id: str,
    ticket_id: str,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    ticket = _ticket_or_404(client, school_id, ticket_id)
    if not ticket.get("assigned_to_profile_id"):
        return _build_detail(client, ticket)
    now = _now_iso()
    old_profile = str(ticket.get("assigned_to_profile_id") or "")
    old_name = str(ticket.get("assigned_to_name") or "")
    updated = repository.update_ticket(
        client,
        school_id,
        ticket_id,
        {
            "assigned_to_profile_id": None,
            "assigned_to_name": "",
            "assigned_by_profile_id": None,
            "assigned_at": None,
            "last_activity_at": now,
        },
        expected_status=str(ticket.get("status") or ""),
    )
    if not updated:
        raise HTTPException(status_code=409, detail="This ticket changed in the meantime. Please refresh.")
    _history(
        client,
        updated,
        actor,
        user,
        "ticket.unassigned",
        metadata={
            "previous_assignee_profile_id": old_profile,
            "previous_assignee_name": old_name,
        },
        now=now,
    )
    _audit(
        client,
        school_id,
        actor,
        user,
        "ticket.unassigned",
        str(updated.get("ticket_type") or "complaint"),
        ticket_id,
        {"previous_assignee_profile_id": old_profile},
    )
    return _build_detail(client, updated)


def take_over_ticket(
    school_id: str,
    ticket_id: str,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    ticket = _ticket_or_404(client, school_id, ticket_id)
    actor_profile = authz.require_profile(user, actor)
    actor_name = authz.actor_name(actor, user)
    if (
        str(ticket.get("assigned_to_profile_id") or "") == actor_profile
        and str(ticket.get("assigned_to_name") or "") == actor_name
    ):
        return _build_detail(client, ticket)
    updated = _assign(
        client,
        school_id,
        ticket,
        assignee_profile_id=actor_profile,
        assignee_name=actor_name,
        assignee_role=authz.actor_role_key(actor, user) or "school_admin",
        actor=actor,
        user=user,
        action="ticket.taken_over",
        actor_profile_id=actor_profile,
        actor_name=actor_name,
    )
    kind = str(updated.get("ticket_type") or "complaint")
    reference = str(updated.get("reference_no") or "ticket")
    _notify(
        client,
        school_id,
        [rules.text(updated.get("submitted_by_profile_id"))],
        title=f"Your {kind} is now being handled by {actor_name}",
        body=f"{actor_name} has taken over {reference}. You can follow updates in your complaint box.",
        action_url=f"/complaints?ticket={ticket_id}",
        priority="normal",
        actor_profile_id=actor_profile,
        actor_name=actor_name,
    )
    _audit(
        client,
        school_id,
        actor,
        user,
        "ticket.taken_over",
        kind,
        ticket_id,
        {"assignee_profile_id": actor_profile, "reference_no": reference},
    )
    return _build_detail(client, updated)


# ── staff permissions ─────────────────────────────────────────────────────────

def _active_statuses_union() -> list[str]:
    return list(cfg.COMPLAINT_STATUSES[:2] + cfg.SUGGESTION_STATUSES[:2])


def list_staff(school_id: str, *, client: Any = None) -> dict[str, Any]:
    client = repository._client(client)
    memberships = repository.list_school_memberships(client, school_id)
    permissions = {
        str(row.get("profile_id")): row for row in repository.list_staff_permissions(client, school_id)
    }
    active_assigned = repository.list_active_assigned(client, school_id, _active_statuses_union())
    counts: dict[str, int] = {}
    for row in active_assigned:
        profile_id = str(row.get("assigned_to_profile_id") or "")
        if profile_id:
            counts[profile_id] = counts.get(profile_id, 0) + 1
    eligible: list[tuple[str, str]] = []
    for membership in memberships:
        role_key = _membership_role(membership)
        if role_key not in cfg.STAFF_ROLE_KEYS:
            continue
        profile_id = rules.text(membership.get("profile_id"))
        if profile_id:
            eligible.append((profile_id, role_key))
    profiles = _profiles_map(client, [item[0] for item in eligible])
    items: list[dict[str, Any]] = []
    for profile_id, role_key in eligible:
        profile = profiles.get(profile_id)
        permission = serialize_permission(permissions.get(profile_id), profile_id)
        items.append(
            {
                "profile_id": profile_id,
                "name": _profile_name(profile, profile_id),
                "email": rules.text((profile or {}).get("email")),
                "role_key": role_key,
                "role_label": _STAFF_ROLE_LABELS.get(role_key, role_key),
                **permission,
                "active_assigned_count": counts.get(profile_id, 0),
            }
        )
    items.sort(key=lambda item: (item["name"] or "").lower())
    return {"items": items}


def set_staff_permission(
    school_id: str,
    profile_id: str,
    can_handle: bool,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    target_id = rules.text(profile_id)
    if not target_id:
        raise _bad("Choose a staff member")
    membership = repository.get_membership(client, school_id, target_id)
    role_key = _membership_role(membership)
    if role_key not in cfg.STAFF_ROLE_KEYS:
        raise _bad("Choose an active staff member of this school")
    actor_profile = authz.actor_profile_id(actor, user)
    actor_name = authz.actor_name(actor, user)
    now = _now_iso()
    existing = repository.get_staff_permission(client, school_id, target_id)

    if can_handle:
        saved = repository.upsert_staff_permission(
            client,
            {
                "school_id": school_id,
                "profile_id": target_id,
                "can_handle": True,
                "granted_by_profile_id": actor_profile or None,
                "granted_by_name": actor_name,
                "granted_at": now,
                "revoked_by_profile_id": None,
                "revoked_by_name": "",
                "revoked_at": None,
            },
        )
        _audit(
            client,
            school_id,
            actor,
            user,
            "staff_permission.granted",
            "staff",
            target_id,
            {"role_key": role_key},
        )
        return {
            "permission": serialize_permission(saved, target_id),
            "unassigned_count": 0,
        }

    if existing:
        saved = repository.update_staff_permission(
            client,
            school_id,
            target_id,
            {
                "can_handle": False,
                "revoked_by_profile_id": actor_profile or None,
                "revoked_by_name": actor_name,
                "revoked_at": now,
            },
        ) or {**existing, "can_handle": False, "revoked_at": now}
    else:
        saved = repository.upsert_staff_permission(
            client,
            {
                "school_id": school_id,
                "profile_id": target_id,
                "can_handle": False,
                "granted_by_profile_id": None,
                "granted_by_name": "",
                "granted_at": None,
                "revoked_by_profile_id": actor_profile or None,
                "revoked_by_name": actor_name,
                "revoked_at": now,
            },
        )
    unassigned = 0
    for ticket in repository.list_active_assigned(client, school_id, _active_statuses_union()):
        if str(ticket.get("assigned_to_profile_id") or "") != target_id:
            continue
        updated = repository.update_ticket(
            client,
            school_id,
            str(ticket.get("id")),
            {
                "assigned_to_profile_id": None,
                "assigned_to_name": "",
                "assigned_by_profile_id": None,
                "assigned_at": None,
                "last_activity_at": now,
            },
            expected_status=str(ticket.get("status") or ""),
        )
        if not updated:
            continue
        unassigned += 1
        _history(
            client,
            updated,
            actor,
            user,
            "ticket.unassigned",
            metadata={
                "reason": "staff_permission_revoked",
                "previous_assignee_profile_id": target_id,
            },
            now=now,
        )
    _audit(
        client,
        school_id,
        actor,
        user,
        "staff_permission.revoked",
        "staff",
        target_id,
        {"role_key": role_key, "unassigned_tickets": unassigned},
    )
    return {
        "permission": serialize_permission(saved, target_id),
        "unassigned_count": unassigned,
    }


# ── attachments ───────────────────────────────────────────────────────────────

def get_attachment_file(
    school_id: str,
    attachment_id: str,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    if not rules.is_uuid(attachment_id):
        raise HTTPException(status_code=404, detail="Attachment not found")
    attachment = repository.get_attachment(client, school_id, attachment_id)
    if not attachment:
        raise HTTPException(status_code=404, detail="Attachment not found")
    ticket = _get_accessible_ticket(
        client,
        school_id,
        str(attachment.get("ticket_id") or ""),
        actor=actor,
        user=user,
    )
    if not ticket:
        raise HTTPException(status_code=404, detail="Attachment not found")
    try:
        content = base64.b64decode(str(attachment.get("content_base64") or ""), validate=True)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=500, detail="Attachment could not be read") from exc
    return {
        "file_name": rules.clean_file_name(attachment.get("file_name")),
        "mime_type": str(attachment.get("mime_type") or "application/octet-stream"),
        "content": content,
    }


# ── metadata ──────────────────────────────────────────────────────────────────

def get_meta(
    school_id: str,
    *,
    actor: Mapping[str, Any] | None,
    user: Any,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    profile_id = authz.actor_profile_id(actor, user)
    role_key = authz.actor_role_key(actor, user)
    children: list[dict[str, str]] = []
    if profile_id and role_key == "parent":
        try:
            children = repository.list_parent_children(
                client,
                school_id,
                profile_id,
                email=authz.actor_email(actor, user),
            )
        except Exception:  # noqa: BLE001
            children = []
    elif profile_id and role_key == "student":
        try:
            own = repository.get_own_student(client, school_id, profile_id)
            if own:
                children = [{"id": str(own.get("id")), "full_name": rules.text(own.get("full_name")) or "Student"}]
        except Exception:  # noqa: BLE001
            children = []
    staff_permission = False
    if profile_id and role_key in cfg.STAFF_ROLE_KEYS:
        try:
            staff_permission = _staff_permission_active(client, school_id, profile_id) and _staff_member_active(
                client, school_id, profile_id
            )
        except Exception:  # noqa: BLE001
            staff_permission = False
    return {
        "ticket_types": list(cfg.TICKET_TYPES),
        "initial_status": dict(cfg.INITIAL_STATUS),
        "statuses_by_type": {key: list(value) for key, value in cfg.STATUSES_BY_TYPE.items()},
        "transitions": {
            kind: {status: list(targets) for status, targets in value.items()}
            for kind, value in cfg.TRANSITIONS.items()
        },
        "categories_by_type": {key: list(value) for key, value in cfg.CATEGORIES.items()},
        "priorities": list(cfg.PRIORITIES),
        "children": children,
        "can_manage": authz.can_manage(user, actor),
        "staff_permission_active": staff_permission,
        "role_key": role_key,
        "profile_id": profile_id,
        "max_attachments": cfg.MAX_ATTACHMENTS,
        "max_attachment_bytes": cfg.MAX_ATTACHMENT_BYTES,
        "allowed_mime_types": list(cfg.ALLOWED_MIME_TYPES),
        "overdue_hours": dict(cfg.OVERDUE_HOURS),
    }
