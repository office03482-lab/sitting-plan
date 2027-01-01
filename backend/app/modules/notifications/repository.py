"""Thin Supabase data-access helpers for the Notifications module.

Every function takes an explicit client (defaulting to the admin client) and only touches
the dedicated ``public.notification_*`` tables.
"""

from __future__ import annotations

from typing import Any, Iterable, Mapping, Sequence

from app.services.supabase_admin import get_supabase_admin_client


def _client(client: Any = None):
    return client if client is not None else get_supabase_admin_client()


def chunks(items: Sequence[Any], size: int = 200) -> Iterable[Sequence[Any]]:
    for start in range(0, len(items), size):
        yield items[start : start + size]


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


# ── campaigns ─────────────────────────────────────────────────────────────────

def get_campaign(client: Any, school_id: str, campaign_id: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("notification_campaigns")
        .select("*")
        .eq("school_id", school_id)
        .eq("id", campaign_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def list_campaigns(
    client: Any,
    school_id: str,
    *,
    status_filter: str | None = None,
    limit: int = 20,
    offset: int = 0,
) -> list[dict[str, Any]]:
    query = (
        _client(client)
        .table("notification_campaigns")
        .select("*")
        .eq("school_id", school_id)
    )
    if status_filter:
        query = query.eq("status", status_filter)
    data = (
        query.order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
        .data
        or []
    )
    return [dict(row) for row in data]


def insert_campaign(client: Any, row: dict[str, Any]) -> dict[str, Any]:
    created = _client(client).table("notification_campaigns").insert(row).execute().data or []
    if not created:
        raise RuntimeError("Could not save the notification campaign")
    return dict(created[0])


def update_campaign(
    client: Any,
    school_id: str,
    campaign_id: str,
    changes: Mapping[str, Any],
    *,
    expected_status: str | None = None,
) -> dict[str, Any] | None:
    query = (
        _client(client)
        .table("notification_campaigns")
        .update(dict(changes))
        .eq("school_id", school_id)
        .eq("id", campaign_id)
    )
    if expected_status is not None:
        query = query.eq("status", expected_status)
    updated = query.execute().data or []
    return dict(updated[0]) if updated else None


def list_due_campaigns(client: Any, now_iso: str, limit: int) -> list[dict[str, Any]]:
    data = (
        _client(client)
        .table("notification_campaigns")
        .select("*")
        .eq("status", "scheduled")
        .lte("scheduled_for", now_iso)
        .order("scheduled_for")
        .limit(limit)
        .execute()
        .data
        or []
    )
    return [dict(row) for row in data]


# ── recipients ────────────────────────────────────────────────────────────────

def upsert_recipients(client: Any, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    saved: list[dict[str, Any]] = []
    for batch in chunks(rows, 400):
        data = (
            _client(client)
            .table("notification_recipients")
            .upsert(list(batch), on_conflict="notification_id,profile_id")
            .execute()
            .data
            or []
        )
        saved.extend(dict(row) for row in data)
    return saved


def set_recipients_visible(client: Any, notification_id: str, visible: bool = True) -> None:
    (
        _client(client)
        .table("notification_recipients")
        .update({"is_visible": bool(visible)})
        .eq("notification_id", notification_id)
        .execute()
    )


def get_recipient(
    client: Any,
    school_id: str,
    profile_id: str,
    recipient_id: str,
) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("notification_recipients")
        .select("*")
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("id", recipient_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def list_inbox(
    client: Any,
    school_id: str,
    profile_id: str,
    *,
    limit: int = 20,
    before: str | None = None,
    unread_only: bool = False,
) -> list[dict[str, Any]]:
    query = (
        _client(client)
        .table("notification_recipients")
        .select(
            "id,notification_id,school_id,profile_id,category,in_app_enabled,push_enabled,"
            "is_read,read_at,created_at,"
            "notification_campaigns(title,body,priority,action_url,published_at,created_by_name)"
        )
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("is_visible", True)
        .eq("in_app_enabled", True)
    )
    if unread_only:
        query = query.eq("is_read", False)
    if before:
        query = query.lt("created_at", before)
    data = query.order("created_at", desc=True).limit(limit).execute().data or []
    return [dict(row) for row in data]


def unread_count(client: Any, school_id: str, profile_id: str) -> int:
    result = (
        _client(client)
        .table("notification_recipients")
        .select("id", count="exact")
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("is_visible", True)
        .eq("in_app_enabled", True)
        .eq("is_read", False)
        .limit(1)
        .execute()
    )
    return int(getattr(result, "count", 0) or 0)


def mark_recipient_read(
    client: Any,
    school_id: str,
    profile_id: str,
    recipient_id: str,
    changes: Mapping[str, Any],
) -> dict[str, Any] | None:
    updated = (
        _client(client)
        .table("notification_recipients")
        .update(dict(changes))
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("id", recipient_id)
        .eq("is_visible", True)
        .execute()
        .data
        or []
    )
    return dict(updated[0]) if updated else None


def mark_all_recipients_read(
    client: Any,
    school_id: str,
    profile_id: str,
    changes: Mapping[str, Any],
) -> int:
    updated = (
        _client(client)
        .table("notification_recipients")
        .update(dict(changes))
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("is_visible", True)
        .eq("in_app_enabled", True)
        .eq("is_read", False)
        .execute()
        .data
        or []
    )
    return len(updated)


# ── preferences ───────────────────────────────────────────────────────────────

def list_preferences(client: Any, school_id: str, profile_id: str) -> list[dict[str, Any]]:
    data = (
        _client(client)
        .table("notification_preferences")
        .select("*")
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .execute()
        .data
        or []
    )
    return [dict(row) for row in data]


def list_preferences_for_profiles(
    client: Any,
    school_id: str,
    category: str,
    profile_ids: Iterable[str],
) -> list[dict[str, Any]]:
    unique = sorted({str(item or "").strip() for item in profile_ids if str(item or "").strip()})
    rows: list[dict[str, Any]] = []
    for batch in chunks(unique, 200):
        data = (
            _client(client)
            .table("notification_preferences")
            .select("profile_id,category,in_app_enabled,push_enabled")
            .eq("school_id", school_id)
            .eq("category", category)
            .in_("profile_id", list(batch))
            .execute()
            .data
            or []
        )
        rows.extend(dict(row) for row in data)
    return rows


def upsert_preferences(client: Any, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    if not rows:
        return []
    data = (
        _client(client)
        .table("notification_preferences")
        .upsert(rows, on_conflict="school_id,profile_id,category")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in data]


# ── push subscriptions ────────────────────────────────────────────────────────

def list_active_subscriptions_for_profiles(
    client: Any,
    school_id: str,
    profile_ids: Iterable[str],
) -> list[dict[str, Any]]:
    unique = sorted({str(item or "").strip() for item in profile_ids if str(item or "").strip()})
    rows: list[dict[str, Any]] = []
    for batch in chunks(unique, 100):
        data = (
            _client(client)
            .table("notification_push_subscriptions")
            .select(
                "id,school_id,profile_id,endpoint,endpoint_hash,p256dh,auth,is_active,"
                "failure_count,created_at"
            )
            .eq("school_id", school_id)
            .eq("is_active", True)
            .in_("profile_id", list(batch))
            .execute()
            .data
            or []
        )
        rows.extend(dict(row) for row in data)
    return rows


def list_active_subscriptions_for_user(
    client: Any,
    school_id: str,
    profile_id: str,
) -> list[dict[str, Any]]:
    data = (
        _client(client)
        .table("notification_push_subscriptions")
        .select("id,endpoint_hash,created_at,is_active")
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("is_active", True)
        .order("created_at")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in data]


def upsert_push_subscription(client: Any, row: dict[str, Any]) -> dict[str, Any]:
    data = (
        _client(client)
        .table("notification_push_subscriptions")
        .upsert(row, on_conflict="endpoint_hash")
        .execute()
        .data
        or []
    )
    return dict(data[0]) if data else {}


def update_push_subscription(client: Any, subscription_id: str, changes: Mapping[str, Any]) -> None:
    (
        _client(client)
        .table("notification_push_subscriptions")
        .update(dict(changes))
        .eq("id", subscription_id)
        .execute()
    )


def find_own_subscription(
    client: Any,
    school_id: str,
    profile_id: str,
    endpoint_hash_value: str,
) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("notification_push_subscriptions")
        .select("id,is_active")
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("endpoint_hash", endpoint_hash_value)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def deactivate_own_subscription(
    client: Any,
    school_id: str,
    profile_id: str,
    endpoint_hash_value: str,
) -> bool:
    updated = (
        _client(client)
        .table("notification_push_subscriptions")
        .update({"is_active": False})
        .eq("school_id", school_id)
        .eq("profile_id", profile_id)
        .eq("endpoint_hash", endpoint_hash_value)
        .eq("is_active", True)
        .execute()
        .data
        or []
    )
    return bool(updated)


# ── delivery logs ─────────────────────────────────────────────────────────────

def upsert_delivery_logs(client: Any, rows: list[dict[str, Any]]) -> None:
    for batch in chunks(rows, 400):
        (
            _client(client)
            .table("notification_delivery_logs")
            .upsert(list(batch), on_conflict="recipient_id,channel")
            .execute()
        )


def list_queued_logs(
    client: Any,
    *,
    school_id: str | None = None,
    notification_id: str | None = None,
    limit: int = 200,
) -> list[dict[str, Any]]:
    query = (
        _client(client)
        .table("notification_delivery_logs")
        .select("*")
        .eq("channel", "web_push")
        .eq("status", "queued")
    )
    if school_id:
        query = query.eq("school_id", school_id)
    if notification_id:
        query = query.eq("notification_id", notification_id)
    data = query.order("created_at").limit(limit).execute().data or []
    return [dict(row) for row in data]


def update_delivery_log(client: Any, log_id: str, changes: Mapping[str, Any]) -> None:
    (
        _client(client)
        .table("notification_delivery_logs")
        .update(dict(changes))
        .eq("id", log_id)
        .execute()
    )


def reset_failed_push_logs(client: Any, notification_id: str) -> None:
    (
        _client(client)
        .table("notification_delivery_logs")
        .update({"status": "queued", "error": None})
        .eq("notification_id", notification_id)
        .eq("channel", "web_push")
        .eq("status", "failed")
        .execute()
    )


def count_delivery_logs(
    client: Any,
    notification_id: str,
    *,
    channel: str = "web_push",
    status: str = "sent",
) -> int:
    result = (
        _client(client)
        .table("notification_delivery_logs")
        .select("id", count="exact")
        .eq("notification_id", notification_id)
        .eq("channel", channel)
        .eq("status", status)
        .limit(1)
        .execute()
    )
    return int(getattr(result, "count", 0) or 0)


# ── events ────────────────────────────────────────────────────────────────────

def get_event(client: Any, school_id: str, idempotency_key: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("notification_events")
        .select("*")
        .eq("school_id", school_id)
        .eq("idempotency_key", idempotency_key)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def insert_event(client: Any, row: dict[str, Any]) -> dict[str, Any]:
    created = _client(client).table("notification_events").insert(row).execute().data or []
    if not created:
        raise RuntimeError("Could not store the notification event")
    return dict(created[0])


def update_event(client: Any, event_id: str, changes: Mapping[str, Any]) -> None:
    (
        _client(client)
        .table("notification_events")
        .update(dict(changes))
        .eq("id", event_id)
        .execute()
    )


# ── templates ─────────────────────────────────────────────────────────────────

def list_templates(client: Any, school_id: str) -> list[dict[str, Any]]:
    data = (
        _client(client)
        .table("notification_templates")
        .select("*")
        .eq("school_id", school_id)
        .order("name")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in data]


def get_template(client: Any, school_id: str, template_id: str) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("notification_templates")
        .select("*")
        .eq("school_id", school_id)
        .eq("id", template_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def insert_template(client: Any, row: dict[str, Any]) -> dict[str, Any]:
    created = _client(client).table("notification_templates").insert(row).execute().data or []
    if not created:
        raise RuntimeError("Could not save the notification template")
    return dict(created[0])


def update_template(
    client: Any,
    school_id: str,
    template_id: str,
    changes: Mapping[str, Any],
) -> dict[str, Any] | None:
    updated = (
        _client(client)
        .table("notification_templates")
        .update(dict(changes))
        .eq("school_id", school_id)
        .eq("id", template_id)
        .execute()
        .data
        or []
    )
    return dict(updated[0]) if updated else None


# ── audit ─────────────────────────────────────────────────────────────────────

def insert_audit(client: Any, row: dict[str, Any]) -> None:
    _client(client).table("notification_audit_logs").insert(row).execute()


def list_audit_logs(
    client: Any,
    school_id: str,
    *,
    action: str | None = None,
    limit: int = 50,
    offset: int = 0,
) -> list[dict[str, Any]]:
    query = (
        _client(client)
        .table("notification_audit_logs")
        .select("*")
        .eq("school_id", school_id)
    )
    if action:
        query = query.eq("action", action)
    data = (
        query.order("created_at", desc=True)
        .range(offset, offset + limit - 1)
        .execute()
        .data
        or []
    )
    return [dict(row) for row in data]


# ── push settings ─────────────────────────────────────────────────────────────

def get_push_settings(client: Any) -> dict[str, Any] | None:
    rows = (
        _client(client)
        .table("notification_push_settings")
        .select("*")
        .eq("id", "default")
        .limit(1)
        .execute()
        .data
        or []
    )
    return dict(rows[0]) if rows else None


def insert_push_settings(client: Any, row: dict[str, Any]) -> None:
    _client(client).table("notification_push_settings").insert(row).execute()


# ── audience options ──────────────────────────────────────────────────────────

def list_active_batches(client: Any, school_id: str) -> list[dict[str, Any]]:
    data = (
        _client(client)
        .table("batches")
        .select("id,name,batch_code,class_name,section")
        .eq("school_id", school_id)
        .eq("is_active", True)
        .order("name")
        .execute()
        .data
        or []
    )
    return [dict(row) for row in data]
