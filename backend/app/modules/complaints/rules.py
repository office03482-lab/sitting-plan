"""Pure business rules for the Complaint & Suggestion module."""

from __future__ import annotations

import base64
import binascii
import re
from datetime import datetime, timedelta
from typing import Any, Mapping
from uuid import UUID

from app.modules.complaints import config as cfg


def text(value: Any) -> str:
    return str(value or "").strip()


def is_uuid(value: Any) -> bool:
    try:
        UUID(text(value))
        return True
    except (TypeError, ValueError, AttributeError):
        return False


def normalize_role_key(value: Any) -> str:
    raw = text(value).lower()
    return cfg.LEGACY_ROLE_KEYS.get(raw, raw)


def normalize_ticket_type(value: Any) -> str:
    kind = text(value).lower()
    if kind not in cfg.TICKET_TYPES:
        raise ValueError("Choose complaint or suggestion")
    return kind


def normalize_category(ticket_type: str, value: Any) -> str:
    category = text(value).lower()
    if category not in cfg.CATEGORIES[ticket_type]:
        raise ValueError("Choose a valid category")
    return category


def normalize_priority(value: Any) -> str:
    priority = text(value).lower() or "medium"
    if priority not in cfg.PRIORITIES:
        raise ValueError("Choose a valid priority")
    return priority


def clean_title(value: Any) -> str:
    title = text(value)
    if not title:
        raise ValueError("Write a title")
    if len(title) > cfg.MAX_TITLE:
        raise ValueError(f"Title must be at most {cfg.MAX_TITLE} characters")
    return title


def clean_description(value: Any) -> str:
    body = text(value)
    if not body:
        raise ValueError("Write the details")
    if len(body) > cfg.MAX_DESCRIPTION:
        raise ValueError(f"Details must be at most {cfg.MAX_DESCRIPTION} characters")
    return body


def clean_message(value: Any) -> str:
    body = text(value)
    if not body:
        raise ValueError("Write a message")
    if len(body) > cfg.MAX_MESSAGE:
        raise ValueError(f"Message must be at most {cfg.MAX_MESSAGE} characters")
    return body


def clean_file_name(value: Any) -> str:
    raw = text(value).replace("\\", "/").split("/")[-1]
    cleaned = "".join(ch for ch in raw if ch.isprintable() and ch not in '"\r\n\t').strip()
    if not cleaned or cleaned in (".", ".."):
        cleaned = "attachment"
    return cleaned[: cfg.MAX_FILENAME]


def decode_attachment(file_name: Any, mime_type: Any, data_base64: Any) -> dict[str, Any]:
    name = clean_file_name(file_name)
    mime = text(mime_type).lower()
    if mime not in cfg.ALLOWED_MIME_TYPES:
        raise ValueError("This file type is not supported")
    raw = text(data_base64)
    if raw.startswith("data:") and "," in raw:
        raw = raw.split(",", 1)[1]
    compact = re.sub(r"\s+", "", raw)
    if not compact:
        raise ValueError("The attached file is empty")
    try:
        content = base64.b64decode(compact, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("The attached file could not be read") from exc
    if not content:
        raise ValueError("The attached file is empty")
    if len(content) > cfg.MAX_ATTACHMENT_BYTES:
        raise ValueError("Each attachment must be 2 MB or smaller")
    return {
        "file_name": name,
        "mime_type": mime,
        "size_bytes": len(content),
        "content_base64": base64.b64encode(content).decode("ascii"),
    }


def clean_attachments(items: Any) -> list[dict[str, Any]]:
    if items is None:
        return []
    if not isinstance(items, (list, tuple)):
        raise ValueError("Attachments must be a list")
    if len(items) > cfg.MAX_ATTACHMENTS:
        raise ValueError(f"Attach at most {cfg.MAX_ATTACHMENTS} files")
    cleaned: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, Mapping):
            raise ValueError("One of the attachments is not valid")
        cleaned.append(
            decode_attachment(
                item.get("file_name"),
                item.get("mime_type"),
                item.get("data_base64"),
            )
        )
    return cleaned


def allowed_next_statuses(ticket_type: str, status: str) -> list[str]:
    return list(cfg.TRANSITIONS.get(ticket_type, {}).get(status, ()))


def can_transition(ticket_type: str, current: str, target: str) -> bool:
    return target in cfg.TRANSITIONS.get(ticket_type, {}).get(current, ())


def is_active_status(ticket_type: str, status: str) -> bool:
    return status in cfg.ACTIVE_STATUSES.get(ticket_type, ())


def parse_datetime(value: Any) -> datetime | None:
    raw = text(value)
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError as exc:
        raise ValueError("Date is not valid") from exc
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=cfg.TIMEZONE)
    return parsed.astimezone(cfg.TIMEZONE)


def to_iso(value: datetime) -> str:
    return value.astimezone(cfg.TIMEZONE).isoformat()


def _parse_timestamp(value: Any) -> datetime | None:
    raw = text(value)
    if not raw:
        return None
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=cfg.TIMEZONE)
    return parsed.astimezone(cfg.TIMEZONE)


def is_overdue(ticket_type: str, status: str, created_at: Any, now: datetime) -> bool:
    if not is_active_status(ticket_type, status):
        return False
    created = _parse_timestamp(created_at)
    if created is None:
        return False
    hours = int(cfg.OVERDUE_HOURS.get(ticket_type, 72))
    return now - created > timedelta(hours=hours)


def overdue_cutoff(ticket_type: str, now: datetime) -> datetime:
    hours = int(cfg.OVERDUE_HOURS.get(ticket_type, 72))
    return now - timedelta(hours=hours)


def search_term(value: Any) -> str:
    raw = text(value)
    if not raw:
        return ""
    cleaned = re.sub(r"[^\w\s@.+\-]", " ", raw, flags=re.UNICODE)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:80]


def preview(value: Any, limit: int = 180) -> str:
    raw = re.sub(r"\s+", " ", text(value))
    if len(raw) <= limit:
        return raw
    return raw[: max(0, limit - 1)].rstrip() + "…"
