"""Pure business rules for the Notifications module.

No database or network access here. Functions either return normalized values or raise
``ValueError`` with a user-safe message; the service layer converts those into HTTP errors.
"""

from __future__ import annotations

import base64
import hashlib
from typing import Any, Mapping
from urllib.parse import urlparse
from uuid import UUID

from app.modules.notifications import config as cfg


def text(value: Any) -> str:
    return str(value or "").strip()


def normalize_category(value: Any) -> str:
    category = text(value).lower() or "general"
    if category not in cfg.CATEGORIES:
        raise ValueError("Choose a valid notification category")
    return category


def normalize_priority(value: Any) -> str:
    priority = text(value).lower() or "normal"
    if priority not in cfg.PRIORITIES:
        raise ValueError("Choose a valid notification priority")
    return priority


def clean_title(value: Any) -> str:
    title = text(value)[: cfg.MAX_TITLE]
    if not title:
        raise ValueError("Write a title")
    return title


def clean_body(value: Any) -> str:
    body = text(value)
    if not body:
        raise ValueError("Write a message")
    if len(body) > cfg.MAX_BODY:
        raise ValueError(f"Message must be at most {cfg.MAX_BODY} characters")
    return body


def clean_template_name(value: Any) -> str:
    name = text(value)
    if not name:
        raise ValueError("Write a template name")
    if len(name) > cfg.MAX_TEMPLATE_NAME:
        raise ValueError(f"Template name must be at most {cfg.MAX_TEMPLATE_NAME} characters")
    return name


def clean_action_url(value: Any) -> str | None:
    url = text(value)
    if not url:
        return None
    if len(url) > cfg.MAX_ACTION_URL:
        raise ValueError("Action link is too long")
    if any(ch.isspace() or ord(ch) < 32 for ch in url):
        raise ValueError("Action link is not valid")
    if url.startswith("/") and not url.startswith("//") and "\\" not in url:
        return url
    parsed = urlparse(url)
    if parsed.scheme == "https" and parsed.netloc:
        return url
    raise ValueError("Action link must be a relative path or an https link")


def _uuid_text(value: Any) -> str:
    raw = text(value)
    try:
        return str(UUID(raw))
    except (TypeError, ValueError, AttributeError) as exc:
        raise ValueError("One of the selected batches is not valid") from exc


def normalize_audience(raw: Mapping[str, Any] | None) -> dict[str, Any]:
    """Canonical audience object stored in ``notification_campaigns.audience``."""
    data = dict(raw or {})
    scope = text(data.get("scope")).lower() or "school"
    if scope not in cfg.AUDIENCE_SCOPES:
        raise ValueError("Choose a valid audience")
    roles = sorted({text(item).lower() for item in (data.get("roles") or []) if text(item)})
    batch_ids = sorted({_uuid_text(item) for item in (data.get("batch_ids") or []) if text(item)})
    profile_ids = sorted({text(item) for item in (data.get("profile_ids") or []) if text(item)})

    if scope == "roles":
        if not roles:
            raise ValueError("Choose at least one role")
        unknown = [role for role in roles if role not in cfg.TARGET_ROLES]
        if unknown:
            raise ValueError("One of the chosen roles is not valid")
        batch_ids = []
        profile_ids = []
    elif scope == "batches":
        if not batch_ids:
            raise ValueError("Choose at least one batch")
        roles = []
        profile_ids = []
    elif scope == "users":
        if not profile_ids:
            raise ValueError("Choose at least one user")
        if len(profile_ids) > cfg.MAX_AUDIENCE_USERS:
            raise ValueError("Too many users were selected for one notification")
        roles = []
        batch_ids = []
    else:
        roles = []
        batch_ids = []
        profile_ids = []

    return {
        "scope": scope,
        "roles": roles,
        "batch_ids": batch_ids,
        "profile_ids": profile_ids,
    }


def is_urgent(category: str, priority: str) -> bool:
    """Urgent notifications and emergency-category notices bypass preferences."""
    return priority == "urgent" or category == "emergency"


def resolve_channels(
    category: str,
    priority: str,
    preference: Mapping[str, Any] | None,
) -> tuple[bool, bool]:
    """Return (in_app_enabled, push_enabled) for one recipient."""
    if is_urgent(category, priority):
        return True, True
    prefs = preference if isinstance(preference, Mapping) else {}
    return bool(prefs.get("in_app_enabled", True)), bool(prefs.get("push_enabled", True))


def push_urgency(category: str, priority: str) -> str:
    return "high" if priority in ("high", "urgent") or category == "emergency" else "normal"


def build_push_payload(
    *,
    notification_id: str,
    recipient_id: str,
    title: str,
    body: str,
    category: str,
    priority: str,
    action_url: str | None,
) -> dict[str, Any]:
    url = action_url or "/notifications"
    return {
        "title": title,
        "body": body,
        "tag": f"notification-{notification_id}",
        "requireInteraction": priority == "urgent" or category == "emergency",
        "data": {
            "notification_id": notification_id,
            "recipient_id": recipient_id,
            "url": url,
            "category": category,
            "priority": priority,
        },
    }


def b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def b64url_decode(value: Any) -> bytes:
    raw = text(value)
    if not raw:
        raise ValueError("Missing key value")
    padded = raw + "=" * (-len(raw) % 4)
    try:
        return base64.urlsafe_b64decode(padded.encode("ascii"))
    except Exception as exc:  # noqa: BLE001 - any decoding failure is the same input error
        raise ValueError("Invalid key encoding") from exc


def validate_push_endpoint(value: Any) -> str:
    endpoint = text(value)
    if not endpoint:
        raise ValueError("Missing push endpoint")
    if len(endpoint) > cfg.PUSH_ENDPOINT_MAX_LENGTH:
        raise ValueError("Push endpoint is too long")
    parsed = urlparse(endpoint)
    if parsed.scheme != "https":
        raise ValueError("Push endpoint must use https")
    if parsed.username or parsed.password:
        raise ValueError("Push endpoint must not contain credentials")
    host = (parsed.hostname or "").lower()
    if not host:
        raise ValueError("Push endpoint is not valid")
    try:
        port = parsed.port
    except ValueError as exc:
        raise ValueError("Push endpoint is not valid") from exc
    if port not in (None, 443):
        raise ValueError("Push endpoint must use the standard https port")
    allowed = host in cfg.PUSH_ALLOWED_HOSTS or any(
        host.endswith(suffix) for suffix in cfg.PUSH_ALLOWED_HOST_SUFFIXES
    )
    if not allowed:
        raise ValueError("This push service is not supported")
    return endpoint


def validate_p256dh(value: Any) -> str:
    raw = text(value)
    decoded = b64url_decode(raw)
    if len(decoded) != 65 or decoded[0] != 0x04:
        raise ValueError("Push subscription key is not valid")
    return raw


def validate_auth_secret(value: Any) -> str:
    raw = text(value)
    decoded = b64url_decode(raw)
    if len(decoded) != 16:
        raise ValueError("Push subscription secret is not valid")
    return raw


def endpoint_hash(endpoint: str) -> str:
    return hashlib.sha256(text(endpoint).encode("utf-8")).hexdigest()


def normalize_id_list(values: Any) -> list[str]:
    if not isinstance(values, (list, tuple, set)):
        return []
    return sorted({text(item) for item in values if text(item)})


_EVENT_DEFAULTS: dict[str, dict[str, str]] = {
    "fee.reminder": {
        "category": "fees",
        "priority": "high",
        "title": "Fee payment reminder",
        "lead": "A fee payment is due.",
    },
    "attendance.absent": {
        "category": "attendance",
        "priority": "normal",
        "title": "Attendance alert",
        "lead": "A student has been marked absent.",
    },
    "exam.published": {
        "category": "exams",
        "priority": "normal",
        "title": "Exam results published",
        "lead": "Exam results are now available.",
    },
    "meeting.scheduled": {
        "category": "events",
        "priority": "normal",
        "title": "Meeting scheduled",
        "lead": "A meeting has been scheduled.",
    },
}

_EVENT_DETAILS: dict[str, tuple[tuple[str, str], ...]] = {
    "fee.reminder": (
        ("student_name", "Student"),
        ("amount", "Amount"),
        ("due_date", "Due date"),
    ),
    "attendance.absent": (
        ("student_name", "Student"),
        ("date", "Date"),
        ("batch_name", "Batch"),
    ),
    "exam.published": (
        ("exam_name", "Exam"),
        ("student_name", "Student"),
    ),
    "meeting.scheduled": (
        ("meeting_title", "Meeting"),
        ("date", "Date"),
        ("time", "Time"),
        ("venue", "Venue"),
    ),
}


def build_event_content(event_type: str, payload: Mapping[str, Any] | None) -> dict[str, Any]:
    kind = text(event_type).lower()
    defaults = _EVENT_DEFAULTS.get(kind)
    if not defaults:
        raise ValueError("Unknown notification event type")
    data = payload if isinstance(payload, Mapping) else {}
    title = text(data.get("title")) or defaults["title"]
    body = text(data.get("body"))
    if not body:
        parts = [defaults["lead"]]
        for key, label in _EVENT_DETAILS[kind]:
            value = text(data.get(key))
            if value:
                parts.append(f"{label}: {value}.")
        body = " ".join(parts)
    return {
        "title": clean_title(title),
        "body": clean_body(body),
        "category": normalize_category(data.get("category") or defaults["category"]),
        "priority": normalize_priority(data.get("priority") or defaults["priority"]),
        "action_url": clean_action_url(data.get("action_url")),
    }


def event_audience(payload: Mapping[str, Any] | None) -> dict[str, Any]:
    """Audience for an event: ``payload.audience`` or ``payload.profile_ids`` as a users scope."""
    data = payload if isinstance(payload, Mapping) else {}
    audience = data.get("audience")
    if isinstance(audience, Mapping):
        return normalize_audience(audience)
    profile_ids = data.get("profile_ids")
    if isinstance(profile_ids, (list, tuple, set)) and any(text(item) for item in profile_ids):
        return normalize_audience({"scope": "users", "profile_ids": list(profile_ids)})
    raise ValueError("An event needs an audience or at least one profile id")
