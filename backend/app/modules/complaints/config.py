"""Module-local configuration for the Complaint & Suggestion module."""

from __future__ import annotations

import os
from datetime import timezone

TICKET_TYPES: tuple[str, ...] = ("complaint", "suggestion")

COMPLAINT_STATUSES: tuple[str, ...] = ("open", "in_progress", "resolved", "closed")
SUGGESTION_STATUSES: tuple[str, ...] = (
    "submitted",
    "under_review",
    "accepted",
    "rejected",
    "implemented",
)
STATUSES_BY_TYPE: dict[str, tuple[str, ...]] = {
    "complaint": COMPLAINT_STATUSES,
    "suggestion": SUGGESTION_STATUSES,
}
INITIAL_STATUS: dict[str, str] = {"complaint": "open", "suggestion": "submitted"}

TRANSITIONS: dict[str, dict[str, tuple[str, ...]]] = {
    "complaint": {
        "open": ("in_progress", "resolved", "closed"),
        "in_progress": ("open", "resolved", "closed"),
        "resolved": ("in_progress", "closed"),
        "closed": (),
    },
    "suggestion": {
        "submitted": ("under_review", "rejected"),
        "under_review": ("accepted", "rejected", "submitted"),
        "accepted": ("implemented",),
        "rejected": (),
        "implemented": (),
    },
}

ACTIVE_STATUSES: dict[str, tuple[str, ...]] = {
    "complaint": ("open", "in_progress"),
    "suggestion": ("submitted", "under_review"),
}
OVERDUE_HOURS: dict[str, int] = {
    "complaint": int(os.getenv("COMPLAINT_OVERDUE_HOURS", "72") or "72"),
    "suggestion": int(os.getenv("SUGGESTION_OVERDUE_HOURS", "168") or "168"),
}

CATEGORIES: dict[str, tuple[str, ...]] = {
    "complaint": (
        "academic",
        "examination",
        "fees",
        "transport",
        "hostel",
        "library",
        "facilities",
        "staff_behaviour",
        "safety",
        "other",
    ),
    "suggestion": (
        "academic",
        "facilities",
        "transport",
        "hostel",
        "events",
        "administration",
        "other",
    ),
}
PRIORITIES: tuple[str, ...] = ("low", "medium", "high", "urgent")

MAX_TITLE = 160
MAX_DESCRIPTION = 5000
MAX_MESSAGE = 3000
MAX_ATTACHMENTS = 5
MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024
MAX_FILENAME = 255
ALLOWED_MIME_TYPES: tuple[str, ...] = (
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/webp",
    "text/plain",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
)

ADMIN_ROLE_KEYS: frozenset[str] = frozenset({"school_admin", "platform_admin", "admin"})
STAFF_ROLE_KEYS: frozenset[str] = frozenset({"teacher", "staff", "store_manager", "viewer"})

LEGACY_ROLE_KEYS: dict[str, str] = {
    "admin": "school_admin",
    "teacher": "teacher",
    "store_manager": "store_manager",
    "viewer": "viewer",
    "staff": "staff",
    "student": "student",
    "parent": "parent",
    "platform_admin": "platform_admin",
}

DEFAULT_LIST_LIMIT = 20
MAX_LIST_LIMIT = 100
TIMEZONE = timezone.utc
