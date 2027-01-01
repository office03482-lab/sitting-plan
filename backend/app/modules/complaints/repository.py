"""Thin Supabase data-access helpers for the Complaint & Suggestion module.

Every function takes an explicit client (defaulting to the admin client) and only
writes to the dedicated ``public.complaint_*`` tables. Existing school, student and
guardian tables are only read for identity and child-link validation.
"""

from __future__ import annotations

import json
from typing import Any, Iterable, Mapping, Sequence

from app.services.supabase_admin import get_supabase_admin_client


def _client(client: Any = None):
    return client if client is not None else get_supabase_admin_client()


def chunks(items: Sequence[Any], size: int = 200) -> Iterable[Sequence[Any]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


def _fetch_all_rows(build_query: Any, page_size: int = 1000) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    start = 0
    while True:
        page = list(build_query().order("id").range(start, start + page_size - 1).execute().data or [])
        rows.extend(dict(row) for row in page)
        if len(page) < page_size:
            return rows
        start += page_size


def _json_object(value: Any) -> dict[str, Any]:
    if isinstance(value, dict):
        return value
    if isinstance(value, str):
        try:
            parsed = json.loads(value)
        except (TypeError, ValueError):
            return {}
        return dict(parsed) if isinstance(parsed, dict) else {}
    return {}


def _json_list(value: Any) -> list[Any]:
    return list(value) if isinstance(value, list) else []


def fetch_by_ids(
    client: Any,
    table_name: str,
    ids: Iterable[Any],
    *,
    select: str = "*",
    chunk_size: int = 200,
) -> list[dict[str, Any]]:
    unique = sorted({str(item or "").strip() for item in ids if str(item or "").strip()})
    rows: list[dict[str, Any]] = []
    for batch in chunks(unique, chunk_size):
        data = _client(client).table(table_name).select(select).in_("id", list(batch)).execute().data or []
        rows.extend(dict(row) for row in data)
    return rows


# ── tickets ───────────────────────────────────────────────────────────────────

def get_ticket(client: Any, school_id: str, ticket_id: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("complaint_tickets")
        .select("*")
        .eq("school_id", school_id)
        .eq("id", ticket_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def insert_ticket(client: Any, row: Mapping[str, Any]) -> dict[str, Any]:
    created = _client(client).table("complaint_tickets").insert(dict(row)).execute().data or []
    if not created:
        raise RuntimeError("Could not save the ticket")
    return dict(created[0])


def update_ticket(
    client: Any,
    school_id: str,
    ticket_id: str,
    changes: Mapping[str, Any],
    *,
    expected_status: str | None = None,
) -> dict[str, Any] | None:
    query = (
        _client(client)
        .table("complaint_tickets")
        .update(dict(changes))
        .eq("school_id", school_id)
        .eq("id", ticket_id)
    )
    if expected_status is not None:
        query = query.eq("status", expected_status)
    updated = query.execute().data or []
    return dict(updated[0]) if updated else None


def list_tickets(
    client: Any,
    school_id: str,
    *,
    filters: Mapping[str, Any] | None = None,
    limit: int = 20,
    offset: int = 0,
) -> list[dict[str, Any]]:
    query = (
        _client(client)
        .table("complaint_tickets")
        .select("*")
        .eq("school_id", school_id)
    )
    active = dict(filters or {})
    for field in ("ticket_type", "status", "category", "priority", "submitted_by_role", "submitted_by_profile_id"):
        value = str(active.get(field) or "").strip()
        if value:
            query = query.eq(field, value)
    assigned_to = str(active.get("assigned_to_profile_id") or "").strip()
    if assigned_to:
        query = query.eq("assigned_to_profile_id", assigned_to)
    if active.get("unassigned_only"):
        query = query.is_("assigned_to_profile_id", "null")
    term = str(active.get("search") or "").strip()
    if term:
        pattern = f"*{term}*"
        query = query.or_(
            f"reference_no.ilike.{pattern},title.ilike.{pattern},description.ilike.{pattern},"
            f"submitted_by_name.ilike.{pattern},submitted_by_email.ilike.{pattern}"
        )
    date_from = str(active.get("date_from") or "").strip()
    if date_from:
        query = query.gte("created_at", date_from)
    date_to = str(active.get("date_to") or "").strip()
    if date_to:
        query = query.lte("created_at", date_to)
    if active.get("overdue"):
        complaint_cutoff = str(active.get("complaint_cutoff") or "")
        suggestion_cutoff = str(active.get("suggestion_cutoff") or "")
        if complaint_cutoff and suggestion_cutoff:
            query = query.or_(
                f"and(ticket_type.eq.complaint,status.in.(open,in_progress),created_at.lt.{complaint_cutoff}),"
                f"and(ticket_type.eq.suggestion,status.in.(submitted,under_review),created_at.lt.{suggestion_cutoff})"
            )
    rows = (
        query.order("last_activity_at", desc=True)
        .order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


def list_summary_rows(client: Any, school_id: str, limit: int = 5000) -> list[dict[str, Any]]:
    rows = (
        _client(client)
        .table("complaint_tickets")
        .select("ticket_type,status,priority,created_at,assigned_to_profile_id")
        .eq("school_id", school_id)
        .order("created_at", desc=True)
        .limit(limit)
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


def list_active_assigned(client: Any, school_id: str, statuses: Sequence[str]) -> list[dict[str, Any]]:
    rows = (
        _client(client)
        .table("complaint_tickets")
        .select("id,ticket_type,status,reference_no,assigned_to_profile_id")
        .eq("school_id", school_id)
        .in_("status", list(statuses))
        .not_.is_("assigned_to_profile_id", "null")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


def list_tickets_assigned_to(client: Any, school_id: str, profile_id: str) -> list[dict[str, Any]]:
    rows = (
        _client(client)
        .table("complaint_tickets")
        .select("*")
        .eq("school_id", school_id)
        .eq("assigned_to_profile_id", profile_id)
        .order("last_activity_at", desc=True)
        .order("created_at", desc=True)
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


# ── messages, attachments, history ────────────────────────────────────────────

def list_messages(client: Any, school_id: str, ticket_id: str) -> list[dict[str, Any]]:
    rows = (
        _client(client)
        .table("complaint_messages")
        .select("*")
        .eq("school_id", school_id)
        .eq("ticket_id", ticket_id)
        .order("created_at")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


def insert_message(client: Any, row: Mapping[str, Any]) -> dict[str, Any]:
    created = _client(client).table("complaint_messages").insert(dict(row)).execute().data or []
    if not created:
        raise RuntimeError("Could not save the message")
    return dict(created[0])


def list_attachment_metadata(client: Any, school_id: str, ticket_id: str) -> list[dict[str, Any]]:
    rows = (
        _client(client)
        .table("complaint_attachments")
        .select("id,ticket_id,message_id,school_id,uploaded_by_profile_id,file_name,mime_type,size_bytes,created_at")
        .eq("school_id", school_id)
        .eq("ticket_id", ticket_id)
        .order("created_at")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


def insert_attachments(client: Any, rows: list[Mapping[str, Any]]) -> list[dict[str, Any]]:
    saved: list[dict[str, Any]] = []
    for batch in chunks(rows, 50):
        data = (
            _client(client)
            .table("complaint_attachments")
            .insert([dict(row) for row in batch])
            .execute()
            .data
            or []
        )
        saved.extend(dict(row) for row in data)
    return saved


def get_attachment(client: Any, school_id: str, attachment_id: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("complaint_attachments")
        .select("*")
        .eq("school_id", school_id)
        .eq("id", attachment_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def count_attachments(client: Any, school_id: str, ticket_id: str) -> int:
    result = (
        _client(client)
        .table("complaint_attachments")
        .select("id", count="exact")
        .eq("school_id", school_id)
        .eq("ticket_id", ticket_id)
        .limit(1)
        .execute()
    )
    return int(getattr(result, "count", 0) or 0)


def insert_history(client: Any, row: Mapping[str, Any]) -> dict[str, Any]:
    created = _client(client).table("complaint_history").insert(dict(row)).execute().data or []
    if not created:
        raise RuntimeError("Could not save the ticket history")
    return dict(created[0])


def list_history(client: Any, school_id: str, ticket_id: str) -> list[dict[str, Any]]:
    rows = (
        _client(client)
        .table("complaint_history")
        .select("*")
        .eq("school_id", school_id)
        .eq("ticket_id", ticket_id)
        .order("created_at")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


def insert_audit(client: Any, row: Mapping[str, Any]) -> None:
    _client(client).table("complaint_audit_logs").insert(dict(row)).execute()


# ── staff permissions ────────────────────────────────────────────────────────

def get_staff_permission(client: Any, school_id: str, profile_id: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("complaint_staff_permissions")
        .select("*")
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def list_staff_permissions(client: Any, school_id: str) -> list[dict[str, Any]]:
    rows = (
        _client(client)
        .table("complaint_staff_permissions")
        .select("*")
        .eq("school_id", school_id)
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


def upsert_staff_permission(client: Any, row: Mapping[str, Any]) -> dict[str, Any]:
    data = (
        _client(client)
        .table("complaint_staff_permissions")
        .upsert(dict(row), on_conflict="school_id,profile_id")
        .execute()
        .data
        or []
    )
    if not data:
        raise RuntimeError("Could not save the staff permission")
    return dict(data[0])


def update_staff_permission(
    client: Any,
    school_id: str,
    profile_id: str,
    changes: Mapping[str, Any],
) -> dict[str, Any] | None:
    data = (
        _client(client)
        .table("complaint_staff_permissions")
        .update(dict(changes))
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .execute()
        .data
        or []
    )
    return dict(data[0]) if data else None


# ── school memberships, profiles and linked children (read-only) ──────────────

def list_school_memberships(client: Any, school_id: str) -> list[dict[str, Any]]:
    rows = (
        _client(client)
        .table("school_memberships")
        .select("profile_id,is_active,status,roles(role_key,metadata,is_active)")
        .eq("school_id", school_id)
        .eq("is_active", True)
        .eq("status", "active")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in rows]


def get_membership(client: Any, school_id: str, profile_id: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("school_memberships")
        .select("profile_id,is_active,status,roles(role_key,metadata,is_active)")
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("is_active", True)
        .eq("status", "active")
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def list_profiles(client: Any, ids: Iterable[str]) -> list[dict[str, Any]]:
    return fetch_by_ids(
        client,
        "profiles",
        ids,
        select="id,full_name,display_name,email,is_active",
    )


def _child_option(row: Mapping[str, Any]) -> dict[str, str]:
    return {"id": str(row.get("id")), "full_name": str(row.get("full_name") or "Student")}


def _list_guardian_children(client: Any, school_id: str, guardian_ids: Sequence[str]) -> list[dict[str, str]]:
    student_ids: set[str] = set()
    for batch in chunks(sorted(guardian_ids), 100):
        links = (
            _client(client)
            .schema("academic")
            .table("student_guardians")
            .select("student_id")
            .eq("school_id", school_id)
            .in_("guardian_id", list(batch))
            .execute()
            .data
            or []
        )
        for link in links:
            student_id = str(link.get("student_id") or "").strip()
            if student_id:
                student_ids.add(student_id)
    if not student_ids:
        return []
    students = fetch_by_ids(
        client,
        "students",
        sorted(student_ids),
        select="id,profile_id,full_name,school_id,is_active",
    )
    by_id = {str(row.get("id")): row for row in students}
    children: list[dict[str, str]] = []
    for student_id in sorted(student_ids):
        row = by_id.get(student_id)
        if not row:
            continue
        if str(row.get("school_id") or "") != str(school_id):
            continue
        if row.get("is_active") is False:
            continue
        children.append(_child_option(row))
    return children


def _list_metadata_children(
    client: Any,
    school_id: str,
    profile_id: str,
    email: str,
) -> list[dict[str, str]]:
    profile = str(profile_id or "").strip()
    wanted_email = str(email or "").strip().lower()
    if not profile and not wanted_email:
        return []
    rows = _fetch_all_rows(
        lambda: _client(client)
        .table("students")
        .select("id,profile_id,full_name,school_id,is_active,metadata")
        .eq("school_id", school_id)
        .eq("is_active", True)
    )
    children: list[dict[str, str]] = []
    for row in rows:
        if str(row.get("school_id") or "") != str(school_id):
            continue
        if row.get("is_active") is False:
            continue
        metadata = _json_object(row.get("metadata"))
        candidate_ids = {
            str(metadata.get(key) or "").strip()
            for key in ("parent_profile_id", "guardian_profile_id")
        }
        for key in ("parent_profile_ids", "guardian_profile_ids"):
            candidate_ids.update(str(item or "").strip() for item in _json_list(metadata.get(key)))
        candidate_ids.discard("")
        candidate_emails = {
            str(metadata.get(key) or "").strip().lower()
            for key in ("parent_email", "guardian_email")
        }
        for key in ("parent_emails", "guardian_emails"):
            candidate_emails.update(str(item or "").strip().lower() for item in _json_list(metadata.get(key)))
        candidate_emails.discard("")
        if (profile and profile in candidate_ids) or (wanted_email and wanted_email in candidate_emails):
            children.append(_child_option(row))
    return children


def list_parent_children(
    client: Any,
    school_id: str,
    parent_profile_id: str,
    email: str = "",
) -> list[dict[str, str]]:
    profile = str(parent_profile_id or "").strip()
    wanted_email = str(email or "").strip().lower()
    if not profile and not wanted_email:
        return []
    guardians = _fetch_all_rows(
        lambda: _client(client)
        .schema("academic")
        .table("guardians")
        .select("id,profile_id,email")
        .eq("school_id", school_id)
        .eq("is_active", True)
    )
    guardian_ids: set[str] = set()
    for guardian in guardians:
        guardian_id = str(guardian.get("id") or "").strip()
        if not guardian_id:
            continue
        if profile and str(guardian.get("profile_id") or "").strip() == profile:
            guardian_ids.add(guardian_id)
        elif wanted_email and str(guardian.get("email") or "").strip().lower() == wanted_email:
            guardian_ids.add(guardian_id)
    if guardian_ids:
        children = _list_guardian_children(client, school_id, sorted(guardian_ids))
        if children:
            return children
    return _list_metadata_children(client, school_id, profile, wanted_email)


def get_own_student(client: Any, school_id: str, profile_id: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("students")
        .select("id,profile_id,full_name,school_id,is_active")
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("is_active", True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def get_school_student(client: Any, school_id: str, student_id: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("students")
        .select("id,profile_id,full_name,school_id,is_active")
        .eq("school_id", school_id)
        .eq("id", student_id)
        .eq("is_active", True)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def parent_is_linked_to_student(
    client: Any,
    school_id: str,
    parent_profile_id: str,
    student_id: str,
    email: str = "",
) -> bool:
    children = list_parent_children(client, school_id, parent_profile_id, email=email)
    return any(str(child.get("id")) == str(student_id) for child in children)
