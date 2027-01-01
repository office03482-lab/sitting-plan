"""Module-local configuration for the Notifications module.

Only additive, optional environment variables are read here. Existing application
settings, environment files and deployment configuration are never modified.
"""

from __future__ import annotations

import os

from app.config import BASE_DIR

CATEGORIES: tuple[str, ...] = (
    "general",
    "academic",
    "attendance",
    "exams",
    "fees",
    "events",
    "emergency",
)
PRIORITIES: tuple[str, ...] = ("normal", "high", "urgent")
CAMPAIGN_STATUSES: tuple[str, ...] = (
    "draft",
    "scheduled",
    "publishing",
    "published",
    "failed",
    "cancelled",
)
AUDIENCE_SCOPES: tuple[str, ...] = ("school", "roles", "batches", "users")
TARGET_ROLES: tuple[str, ...] = (
    "school_admin",
    "teacher",
    "staff",
    "store_manager",
    "viewer",
    "student",
    "parent",
)
EVENT_TYPES: tuple[str, ...] = (
    "fee.reminder",
    "attendance.absent",
    "exam.published",
    "meeting.scheduled",
)

MAX_TITLE = 160
MAX_BODY = 5000
MAX_ACTION_URL = 500
MAX_TEMPLATE_NAME = 80
MAX_AUDIENCE_USERS = 2000
MAX_RECIPIENTS = int(os.getenv("NOTIFICATION_MAX_RECIPIENTS", "5000") or "5000")
MAX_PUSH_SUBSCRIPTIONS_PER_USER = 10
PUSH_FAILURE_THRESHOLD = 5
PUSH_TTL_SECONDS = 3600
PUSH_RECORD_SIZE = 4096
PUSH_ENDPOINT_MAX_LENGTH = 2048

PUSH_ALLOWED_HOSTS: frozenset[str] = frozenset(
    {
        "fcm.googleapis.com",
        "updates.push.services.mozilla.com",
        "push.services.mozilla.com",
        "web.push.apple.com",
    }
)
PUSH_ALLOWED_HOST_SUFFIXES: tuple[str, ...] = (".notify.windows.com",)

SCHEDULER_PROCESS_LIMIT = int(os.getenv("NOTIFICATION_SCHEDULER_LIMIT", "25") or "25")
DISPATCH_BATCH_LIMIT = int(os.getenv("NOTIFICATION_DISPATCH_LIMIT", "200") or "200")
LAZY_PROCESS_INTERVAL_SECONDS = float(
    os.getenv("NOTIFICATION_LAZY_PROCESS_SECONDS", "30") or "30"
)

RATE_LIMITS: dict[str, tuple[int, int]] = {
    "manager_write": (60, 60),
    "inbox": (240, 60),
    "subscription": (20, 60),
    "event": (120, 60),
}

DEFAULT_VAPID_SUBJECT = "mailto:notifications@localhost"

_ENV_FILES = (BASE_DIR / ".env", BASE_DIR.parent / "frontend" / ".env")


def read_env_value(key: str) -> str:
    """Read an optional module env var from the process, then best-effort from existing env files.

    Existing env files are opened read-only and never modified.
    """
    value = (os.getenv(key) or "").strip()
    if value:
        return value
    for env_file in _ENV_FILES:
        try:
            if not env_file.exists():
                continue
            for raw_line in env_file.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                current_key, raw = line.split("=", 1)
                if current_key.strip() != key:
                    continue
                return raw.strip().strip('"').strip("'")
        except OSError:
            continue
    return ""
