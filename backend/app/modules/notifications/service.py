"""Notification service: campaign lifecycle, inbox, preferences, templates, delivery.

The module owns its dedicated ``public.notification_*`` tables only. Existing tables used
for audience resolution are read-only.
"""

from __future__ import annotations

import logging
import threading
import time
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any, Mapping
from uuid import UUID

from fastapi import HTTPException

from app.modules.notifications import audience as audience_service
from app.modules.notifications import authz
from app.modules.notifications import config as cfg
from app.modules.notifications import push
from app.modules.notifications import repository
from app.modules.notifications import rules
from app.modules.notifications.push import PushGateway, PushResult

logger = logging.getLogger(__name__)

# ── rate limiting (module-local, in-memory, fixed window) ─────────────────────

_RATE_LOCK = threading.Lock()
_RATE_BUCKETS: dict[tuple[str, str], list[float]] = {}


def reset_rate_limits() -> None:
    with _RATE_LOCK:
        _RATE_BUCKETS.clear()


def check_rate_limit(bucket: str, key: str) -> None:
    limit, window = cfg.RATE_LIMITS.get(bucket, (60, 60))
    now = time.monotonic()
    with _RATE_LOCK:
        hits = [stamp for stamp in _RATE_BUCKETS.get((bucket, key), []) if now - stamp < window]
        if len(hits) >= limit:
            _RATE_BUCKETS[(bucket, key)] = hits
            raise HTTPException(
                status_code=429,
                detail="Too many requests. Please wait a moment and try again.",
            )
        hits.append(now)
        _RATE_BUCKETS[(bucket, key)] = hits


# ── small helpers ─────────────────────────────────────────────────────────────

def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_uuid(value: Any) -> bool:
    try:
        UUID(str(value or "").strip())
        return True
    except (TypeError, ValueError, AttributeError):
        return False


def _bad(exc: Exception) -> HTTPException:
    return HTTPException(status_code=400, detail=str(exc))


def _require_profile(profile_id: str) -> str:
    value = str(profile_id or "").strip()
    if not value:
        raise HTTPException(status_code=403, detail="Your account is not linked to a profile yet")
    return value


def _parse_schedule(value: Any) -> str | None:
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if isinstance(value, datetime):
        parsed = value
    elif isinstance(value, str):
        raw = value.strip()
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        try:
            parsed = datetime.fromisoformat(raw)
        except ValueError as exc:
            raise ValueError("Scheduled time is not valid") from exc
    else:
        raise ValueError("Scheduled time is not valid")
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat()


def _audit(
    client: Any,
    school_id: str,
    actor: Mapping[str, Any] | None,
    action: str,
    target_type: str | None = None,
    target_id: str | None = None,
    metadata: Mapping[str, Any] | None = None,
) -> None:
    try:
        repository.insert_audit(
            client,
            {
                "school_id": school_id,
                "actor_profile_id": authz.actor_profile_id(actor) or None,
                "actor_name": authz.actor_name(actor, "System"),
                "action": action,
                "target_type": target_type,
                "target_id": str(target_id) if target_id else None,
                "metadata": dict(metadata or {}),
            },
        )
    except Exception:  # noqa: BLE001 - audit is best effort and must never block the action
        logger.warning("notifications.audit_write_failed", extra={"action": action})


# ── serialization ─────────────────────────────────────────────────────────────

def serialize_campaign(row: Mapping[str, Any]) -> dict[str, Any]:
    data = dict(row)
    return {
        "id": data.get("id"),
        "school_id": data.get("school_id"),
        "title": data.get("title") or "",
        "body": data.get("body") or "",
        "category": data.get("category") or "general",
        "priority": data.get("priority") or "normal",
        "audience": data.get("audience")
        or {"scope": "school", "roles": [], "batch_ids": [], "profile_ids": []},
        "action_url": data.get("action_url"),
        "status": data.get("status") or "draft",
        "scheduled_for": data.get("scheduled_for"),
        "published_at": data.get("published_at"),
        "cancelled_at": data.get("cancelled_at"),
        "created_by_profile_id": data.get("created_by_profile_id"),
        "created_by_name": data.get("created_by_name") or "",
        "published_by_profile_id": data.get("published_by_profile_id"),
        "recipient_count": int(data.get("recipient_count") or 0),
        "push_sent_count": int(data.get("push_sent_count") or 0),
        "push_failed_count": int(data.get("push_failed_count") or 0),
        "created_at": data.get("created_at"),
        "updated_at": data.get("updated_at"),
    }


def serialize_inbox_item(row: Mapping[str, Any]) -> dict[str, Any]:
    data = dict(row)
    campaign = data.get("notification_campaigns")
    if isinstance(campaign, list):
        campaign = campaign[0] if campaign else {}
    if not isinstance(campaign, dict):
        campaign = {}
    return {
        "id": data.get("id"),
        "notification_id": data.get("notification_id"),
        "title": campaign.get("title") or "",
        "body": campaign.get("body") or "",
        "category": data.get("category") or "general",
        "priority": campaign.get("priority") or "normal",
        "action_url": campaign.get("action_url"),
        "is_read": bool(data.get("is_read")),
        "read_at": data.get("read_at"),
        "created_at": data.get("created_at"),
        "published_at": campaign.get("published_at"),
        "sender_name": campaign.get("created_by_name") or "School",
    }


def serialize_preferences(rows: list[Mapping[str, Any]]) -> list[dict[str, Any]]:
    by_category = {str(row.get("category") or ""): dict(row) for row in rows}
    result: list[dict[str, Any]] = []
    for category in cfg.CATEGORIES:
        row = by_category.get(category)
        locked = category == "emergency"
        in_app = True if row is None else bool(row.get("in_app_enabled", True))
        push_enabled = True if row is None else bool(row.get("push_enabled", True))
        if locked:
            in_app = True
            push_enabled = True
        result.append(
            {
                "category": category,
                "in_app_enabled": in_app,
                "push_enabled": push_enabled,
                "is_default": row is None,
                "locked": locked,
            }
        )
    return result


def serialize_template(row: Mapping[str, Any]) -> dict[str, Any]:
    data = dict(row)
    return {
        "id": data.get("id"),
        "school_id": data.get("school_id"),
        "name": data.get("name") or "",
        "category": data.get("category") or "general",
        "priority": data.get("priority") or "normal",
        "title": data.get("title") or "",
        "body": data.get("body") or "",
        "action_url": data.get("action_url"),
        "created_by_profile_id": data.get("created_by_profile_id"),
        "created_at": data.get("created_at"),
        "updated_at": data.get("updated_at"),
    }


# ── campaigns ─────────────────────────────────────────────────────────────────

def _get_campaign_or_404(client: Any, school_id: str, campaign_id: str) -> dict[str, Any]:
    if not _is_uuid(campaign_id):
        raise HTTPException(status_code=404, detail="Notification not found")
    campaign = repository.get_campaign(client, school_id, campaign_id)
    if not campaign:
        raise HTTPException(status_code=404, detail="Notification not found")
    return campaign


def list_campaigns(
    school_id: str,
    *,
    status_filter: str | None = None,
    limit: int = 20,
    offset: int = 0,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    status_value = rules.text(status_filter).lower() or None
    if status_value and status_value not in cfg.CAMPAIGN_STATUSES:
        raise HTTPException(status_code=400, detail="Unknown notification status")
    limit = max(1, min(int(limit or 20), 100))
    offset = max(0, int(offset or 0))
    rows = repository.list_campaigns(
        client,
        school_id,
        status_filter=status_value,
        limit=limit,
        offset=offset,
    )
    return {
        "items": [serialize_campaign(row) for row in rows],
        "limit": limit,
        "offset": offset,
        "has_more": len(rows) == limit,
    }


def get_campaign(school_id: str, campaign_id: str, *, client: Any = None) -> dict[str, Any]:
    client = repository._client(client)
    return serialize_campaign(_get_campaign_or_404(client, school_id, campaign_id))


def create_campaign(
    school_id: str,
    payload: Mapping[str, Any],
    *,
    actor: Mapping[str, Any] | None,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    try:
        title = rules.clean_title(payload.get("title"))
        body = rules.clean_body(payload.get("body"))
        category = rules.normalize_category(payload.get("category"))
        priority = rules.normalize_priority(payload.get("priority"))
        audience = rules.normalize_audience(payload.get("audience"))
        action_url = rules.clean_action_url(payload.get("action_url"))
        scheduled_for = _parse_schedule(payload.get("scheduled_for"))
    except ValueError as exc:
        raise _bad(exc)

    row = {
        "school_id": school_id,
        "title": title,
        "body": body,
        "category": category,
        "priority": priority,
        "audience": audience,
        "action_url": action_url,
        "status": "scheduled" if scheduled_for else "draft",
        "scheduled_for": scheduled_for,
        "created_by_profile_id": authz.actor_profile_id(actor) or None,
        "created_by_name": authz.actor_name(actor, "School"),
    }
    created = repository.insert_campaign(client, row)
    _audit(
        client,
        school_id,
        actor,
        "campaign.created",
        "campaign",
        created.get("id"),
        {"status": created.get("status"), "category": category, "priority": priority},
    )
    return serialize_campaign(created)


def update_campaign(
    school_id: str,
    campaign_id: str,
    changes: Mapping[str, Any],
    *,
    actor: Mapping[str, Any] | None,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    campaign = _get_campaign_or_404(client, school_id, campaign_id)
    current_status = str(campaign.get("status") or "draft")
    if current_status not in ("draft", "scheduled"):
        raise HTTPException(
            status_code=409,
            detail="Only draft or scheduled notifications can be edited",
        )

    updates: dict[str, Any] = {}
    try:
        if "title" in changes:
            updates["title"] = rules.clean_title(changes.get("title"))
        if "body" in changes:
            updates["body"] = rules.clean_body(changes.get("body"))
        if "category" in changes:
            updates["category"] = rules.normalize_category(changes.get("category"))
        if "priority" in changes:
            updates["priority"] = rules.normalize_priority(changes.get("priority"))
        if "audience" in changes:
            updates["audience"] = rules.normalize_audience(changes.get("audience"))
        if "action_url" in changes:
            updates["action_url"] = rules.clean_action_url(changes.get("action_url"))
        if "scheduled_for" in changes or changes.get("clear_schedule"):
            scheduled_for = None if changes.get("clear_schedule") else _parse_schedule(changes.get("scheduled_for"))
            updates["scheduled_for"] = scheduled_for
            updates["status"] = "scheduled" if scheduled_for else "draft"
    except ValueError as exc:
        raise _bad(exc)

    if not updates:
        return serialize_campaign(campaign)

    updated = repository.update_campaign(
        client,
        school_id,
        campaign_id,
        updates,
        expected_status=current_status,
    )
    if not updated:
        raise HTTPException(
            status_code=409,
            detail="This notification changed in the meantime. Please refresh and try again.",
        )
    _audit(client, school_id, actor, "campaign.updated", "campaign", campaign_id, {"fields": sorted(updates)})
    return serialize_campaign(updated)


def _dispatch_queued_logs(
    client: Any,
    gateway: Any = None,
    *,
    school_id: str | None = None,
    notification_id: str | None = None,
    limit: int | None = None,
) -> dict[str, int]:
    gateway = gateway or PushGateway()
    logs = repository.list_queued_logs(
        client,
        school_id=school_id,
        notification_id=notification_id,
        limit=limit or cfg.DISPATCH_BATCH_LIMIT,
    )
    stats = {"processed": 0, "sent": 0, "failed": 0, "skipped": 0}
    if not logs:
        return stats

    recipient_ids = [log.get("recipient_id") for log in logs]
    campaign_ids = [log.get("notification_id") for log in logs]
    recipients = {
        str(row.get("id")): row
        for row in repository.fetch_by_ids(
            client,
            "notification_recipients",
            recipient_ids,
            select="id,notification_id,profile_id,push_enabled",
        )
    }
    campaigns = {
        str(row.get("id")): row
        for row in repository.fetch_by_ids(
            client,
            "notification_campaigns",
            campaign_ids,
            select="id,school_id,title,body,category,priority,action_url",
        )
    }

    profiles_by_school: dict[str, set[str]] = defaultdict(set)
    for log in logs:
        recipient = recipients.get(str(log.get("recipient_id")))
        if recipient and rules.text(recipient.get("profile_id")):
            profiles_by_school[str(log.get("school_id") or "")].add(str(recipient.get("profile_id")))
    subs_by_key: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for log_school, profile_ids in profiles_by_school.items():
        if not log_school:
            continue
        for subscription in repository.list_active_subscriptions_for_profiles(client, log_school, profile_ids):
            subs_by_key[(log_school, str(subscription.get("profile_id")))].append(subscription)

    try:
        vapid_keys = push.load_or_create_vapid(client)
    except Exception:  # noqa: BLE001 - missing config is handled per log
        logger.warning("notifications.vapid_unavailable", exc_info=False)
        vapid_keys = None

    now = _now_iso()
    touched_campaigns: set[str] = set()
    for log in logs:
        stats["processed"] += 1
        log_id = log.get("id")
        campaign = campaigns.get(str(log.get("notification_id"))) or {}
        recipient = recipients.get(str(log.get("recipient_id"))) or {}
        attempt_count = int(log.get("attempt_count") or 0) + 1
        base_update = {
            "attempt_count": attempt_count,
            "last_attempt_at": now,
            "provider": "webpush",
        }
        if not campaign or not recipient:
            repository.update_delivery_log(
                client,
                log_id,
                {**base_update, "status": "failed", "error": "Notification or recipient no longer exists"},
            )
            stats["failed"] += 1
            continue

        campaign_key = str(campaign.get("id"))
        touched_campaigns.add(campaign_key)
        if vapid_keys is None:
            repository.update_delivery_log(
                client,
                log_id,
                {**base_update, "status": "failed", "error": "Push notifications are not configured"},
            )
            stats["failed"] += 1
            continue

        log_school = str(log.get("school_id") or campaign.get("school_id") or "")
        profile_id = str(recipient.get("profile_id") or log.get("profile_id") or "")
        subscriptions = subs_by_key.get((log_school, profile_id), [])
        if not subscriptions or not bool(recipient.get("push_enabled", True)):
            repository.update_delivery_log(
                client,
                log_id,
                {**base_update, "status": "skipped", "error": "No active push subscription"},
            )
            stats["skipped"] += 1
            continue

        category = str(campaign.get("category") or "general")
        priority = str(campaign.get("priority") or "normal")
        payload = rules.build_push_payload(
            notification_id=campaign_key,
            recipient_id=str(recipient.get("id")),
            title=str(campaign.get("title") or ""),
            body=str(campaign.get("body") or ""),
            category=category,
            priority=priority,
            action_url=campaign.get("action_url"),
        )
        urgency = rules.push_urgency(category, priority)
        any_ok = False
        errors: list[str] = []
        for subscription in subscriptions:
            result = _safe_send(
                gateway,
                subscription,
                payload,
                urgency=urgency,
                ttl=cfg.PUSH_TTL_SECONDS,
                keys=vapid_keys,
            )
            subscription_id = subscription.get("id")
            if result.ok:
                any_ok = True
                try:
                    repository.update_push_subscription(
                        client,
                        subscription_id,
                        {"last_success_at": now, "failure_count": 0, "last_error": None, "is_active": True},
                    )
                except Exception:  # noqa: BLE001
                    logger.warning("notifications.subscription_update_failed")
            else:
                failure_count = int(subscription.get("failure_count") or 0) + 1
                changes: dict[str, Any] = {
                    "failure_count": failure_count,
                    "last_failure_at": now,
                    "last_error": (result.error or "Push failed")[:300],
                }
                if result.gone or failure_count >= cfg.PUSH_FAILURE_THRESHOLD:
                    changes["is_active"] = False
                try:
                    repository.update_push_subscription(client, subscription_id, changes)
                except Exception:  # noqa: BLE001
                    logger.warning("notifications.subscription_update_failed")
                errors.append(result.error or "Push failed")

        if any_ok:
            repository.update_delivery_log(
                client,
                log_id,
                {**base_update, "status": "sent", "delivered_at": now, "error": None},
            )
            stats["sent"] += 1
        else:
            repository.update_delivery_log(
                client,
                log_id,
                {**base_update, "status": "failed", "error": "; ".join(errors)[:500] or "Push failed"},
            )
            stats["failed"] += 1

    for campaign_key in touched_campaigns:
        campaign = campaigns.get(campaign_key) or {}
        campaign_school = str(campaign.get("school_id") or "")
        if not campaign_school:
            continue
        sent_count = repository.count_delivery_logs(client, campaign_key, channel="web_push", status="sent")
        failed_count = repository.count_delivery_logs(client, campaign_key, channel="web_push", status="failed")
        repository.update_campaign(
            client,
            campaign_school,
            campaign_key,
            {"push_sent_count": sent_count, "push_failed_count": failed_count},
        )
    return stats


def _safe_send(
    gateway: Any,
    subscription: Mapping[str, Any],
    payload: Mapping[str, Any],
    *,
    urgency: str,
    ttl: int,
    keys: push.VapidKeys,
) -> PushResult:
    try:
        result = gateway.send(subscription, payload, urgency=urgency, ttl=ttl, keys=keys)
    except Exception as exc:  # noqa: BLE001 - one bad endpoint must not stop the batch
        logger.warning("notifications.push_send_error", extra={"error_type": type(exc).__name__})
        return PushResult(ok=False, status_code=None, error="Push delivery failed", gone=False)
    if isinstance(result, PushResult):
        return result
    return PushResult(ok=bool(getattr(result, "ok", False)), status_code=getattr(result, "status_code", None), error=str(getattr(result, "error", "")), gone=bool(getattr(result, "gone", False)))


def publish_campaign(
    school_id: str,
    campaign_id: str,
    *,
    actor: Mapping[str, Any] | None,
    client: Any = None,
    gateway: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    campaign = _get_campaign_or_404(client, school_id, campaign_id)
    previous_status = str(campaign.get("status") or "draft")
    if previous_status not in ("draft", "scheduled", "failed"):
        if previous_status == "published":
            detail = "This notification is already published"
        elif previous_status == "publishing":
            detail = "This notification is already being processed. Please refresh."
        elif previous_status == "cancelled":
            detail = "A cancelled notification cannot be published"
        else:
            detail = "This notification cannot be published right now"
        raise HTTPException(status_code=409, detail=detail)

    try:
        normalized_audience = rules.normalize_audience(
            campaign.get("audience") or {"scope": "school"}
        )
        recipients = audience_service.resolve_audience(client, school_id, normalized_audience)
    except ValueError as exc:
        raise _bad(exc)
    if not recipients:
        raise HTTPException(status_code=400, detail="No recipients matched the selected audience")

    category = str(campaign.get("category") or "general")
    priority = str(campaign.get("priority") or "normal")
    preference_rows: list[dict[str, Any]] = []
    if not rules.is_urgent(category, priority):
        preference_rows = repository.list_preferences_for_profiles(
            client,
            school_id,
            category,
            [item["profile_id"] for item in recipients],
        )
    preferences = {str(row.get("profile_id")): row for row in preference_rows}

    recipient_rows: list[dict[str, Any]] = []
    for recipient in recipients:
        in_app_enabled, push_enabled = rules.resolve_channels(
            category,
            priority,
            preferences.get(recipient["profile_id"]),
        )
        if not in_app_enabled and not push_enabled:
            continue
        recipient_rows.append(
            {
                "notification_id": campaign_id,
                "school_id": school_id,
                "profile_id": recipient["profile_id"],
                "role_key": recipient.get("role_key") or "",
                "recipient_name": (recipient.get("recipient_name") or "")[:200],
                "category": category,
                "in_app_enabled": in_app_enabled,
                "push_enabled": push_enabled,
                "is_visible": False,
                "is_read": False,
                "read_at": None,
            }
        )
    if not recipient_rows:
        raise HTTPException(
            status_code=400,
            detail="All recipients have turned off notifications for this category",
        )

    claimed = repository.update_campaign(
        client,
        school_id,
        campaign_id,
        {"status": "publishing", "audience": normalized_audience},
        expected_status=previous_status,
    )
    if not claimed:
        raise HTTPException(
            status_code=409,
            detail="This notification is already being processed. Please refresh.",
        )

    try:
        saved = repository.upsert_recipients(client, recipient_rows)
        if not saved:
            raise RuntimeError("Recipients could not be stored")

        profile_ids = sorted({str(row.get("profile_id") or "") for row in saved if row.get("profile_id")})
        has_push_recipients = any(bool(row.get("push_enabled")) for row in saved)
        active_subscriptions = (
            repository.list_active_subscriptions_for_profiles(client, school_id, profile_ids)
            if has_push_recipients
            else []
        )
        profiles_with_push = {str(sub.get("profile_id")) for sub in active_subscriptions}

        published_at = _now_iso()
        logs: list[dict[str, Any]] = []
        for row in saved:
            recipient_id = row.get("id")
            profile_id = str(row.get("profile_id") or "")
            in_app_enabled = bool(row.get("in_app_enabled"))
            push_enabled = bool(row.get("push_enabled"))
            logs.append(
                {
                    "notification_id": campaign_id,
                    "recipient_id": recipient_id,
                    "school_id": school_id,
                    "profile_id": profile_id,
                    "channel": "in_app",
                    "status": "sent" if in_app_enabled else "skipped",
                    "provider": "in_app",
                    "attempt_count": 1 if in_app_enabled else 0,
                    "last_attempt_at": published_at if in_app_enabled else None,
                    "delivered_at": published_at if in_app_enabled else None,
                }
            )
            if not push_enabled:
                push_status, push_error = "skipped", "Push is turned off for this recipient"
            elif profile_id not in profiles_with_push:
                push_status, push_error = "skipped", "No active push subscription"
            else:
                push_status, push_error = "queued", None
            logs.append(
                {
                    "notification_id": campaign_id,
                    "recipient_id": recipient_id,
                    "school_id": school_id,
                    "profile_id": profile_id,
                    "channel": "web_push",
                    "status": push_status,
                    "provider": "webpush",
                    "attempt_count": 0,
                    "error": push_error,
                }
            )
        repository.upsert_delivery_logs(client, logs)

        updated = repository.update_campaign(
            client,
            school_id,
            campaign_id,
            {
                "status": "published",
                "published_at": published_at,
                "published_by_profile_id": authz.actor_profile_id(actor) or None,
                "recipient_count": len(saved),
                "push_sent_count": 0,
                "push_failed_count": 0,
                "audience": normalized_audience,
            },
            expected_status="publishing",
        )
        if not updated:
            raise RuntimeError("The notification could not be finalized")

        repository.set_recipients_visible(client, campaign_id, True)
    except Exception as exc:
        try:
            repository.update_campaign(
                client,
                school_id,
                campaign_id,
                {"status": previous_status},
                expected_status="publishing",
            )
        except Exception:  # noqa: BLE001
            logger.warning("notifications.publish_rollback_failed", extra={"campaign_id": campaign_id})
        if isinstance(exc, HTTPException):
            raise
        logger.warning("notifications.publish_failed", extra={"campaign_id": campaign_id}, exc_info=False)
        raise HTTPException(status_code=500, detail="Could not publish the notification. Please try again.") from exc

    try:
        _dispatch_queued_logs(client, gateway, school_id=school_id, notification_id=campaign_id)
    except Exception:  # noqa: BLE001 - in-app delivery is already complete; push retries later
        logger.warning("notifications.push_dispatch_deferred", extra={"campaign_id": campaign_id})

    refreshed = repository.get_campaign(client, school_id, campaign_id) or updated
    _audit(
        client,
        school_id,
        actor,
        "campaign.published",
        "campaign",
        campaign_id,
        {"recipients": len(saved), "category": category, "priority": priority},
    )
    return serialize_campaign(refreshed)


def cancel_campaign(
    school_id: str,
    campaign_id: str,
    *,
    actor: Mapping[str, Any] | None,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    campaign = _get_campaign_or_404(client, school_id, campaign_id)
    current_status = str(campaign.get("status") or "draft")
    if current_status not in ("draft", "scheduled"):
        raise HTTPException(
            status_code=409,
            detail="Only draft or scheduled notifications can be cancelled",
        )
    updated = repository.update_campaign(
        client,
        school_id,
        campaign_id,
        {"status": "cancelled", "cancelled_at": _now_iso()},
        expected_status=current_status,
    )
    if not updated:
        raise HTTPException(
            status_code=409,
            detail="This notification changed in the meantime. Please refresh and try again.",
        )
    _audit(client, school_id, actor, "campaign.cancelled", "campaign", campaign_id)
    return serialize_campaign(updated)


def retry_campaign(
    school_id: str,
    campaign_id: str,
    *,
    actor: Mapping[str, Any] | None,
    client: Any = None,
    gateway: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    campaign = _get_campaign_or_404(client, school_id, campaign_id)
    if str(campaign.get("status") or "") != "published":
        raise HTTPException(
            status_code=409,
            detail="Only a published notification can be retried",
        )
    repository.reset_failed_push_logs(client, campaign_id)
    try:
        stats = _dispatch_queued_logs(
            client,
            gateway,
            school_id=school_id,
            notification_id=campaign_id,
        )
    except Exception:  # noqa: BLE001
        logger.warning("notifications.retry_dispatch_failed", extra={"campaign_id": campaign_id})
        stats = {"processed": 0, "sent": 0, "failed": 0, "skipped": 0}
    refreshed = repository.get_campaign(client, school_id, campaign_id) or campaign
    _audit(
        client,
        school_id,
        actor,
        "campaign.retried",
        "campaign",
        campaign_id,
        {"sent": stats.get("sent", 0), "failed": stats.get("failed", 0)},
    )
    return {**serialize_campaign(refreshed), "retry_result": stats}


# ── inbox ─────────────────────────────────────────────────────────────────────

def list_inbox(
    school_id: str,
    profile_id: str,
    *,
    limit: int = 20,
    before: str | None = None,
    unread_only: bool = False,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    profile = _require_profile(profile_id)
    limit = max(1, min(int(limit or 20), 50))
    rows = repository.list_inbox(
        client,
        school_id,
        profile,
        limit=limit + 1,
        before=rules.text(before) or None,
        unread_only=bool(unread_only),
    )
    has_more = len(rows) > limit
    rows = rows[:limit]
    return {
        "items": [serialize_inbox_item(row) for row in rows],
        "next_cursor": rows[-1].get("created_at") if has_more and rows else None,
        "unread_count": repository.unread_count(client, school_id, profile),
    }


def get_unread_count(school_id: str, profile_id: str, *, client: Any = None) -> dict[str, Any]:
    client = repository._client(client)
    profile = _require_profile(profile_id)
    return {"unread_count": repository.unread_count(client, school_id, profile)}


def mark_read(
    school_id: str,
    profile_id: str,
    recipient_id: str,
    *,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    profile = _require_profile(profile_id)
    if not _is_uuid(recipient_id):
        raise HTTPException(status_code=404, detail="Notification not found")
    now = _now_iso()
    updated = repository.mark_recipient_read(
        client,
        school_id,
        profile,
        recipient_id,
        {"is_read": True, "read_at": now},
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {
        "id": updated.get("id"),
        "is_read": True,
        "read_at": updated.get("read_at") or now,
        "unread_count": repository.unread_count(client, school_id, profile),
    }


def mark_all_read(school_id: str, profile_id: str, *, client: Any = None) -> dict[str, Any]:
    client = repository._client(client)
    profile = _require_profile(profile_id)
    updated = repository.mark_all_recipients_read(
        client,
        school_id,
        profile,
        {"is_read": True, "read_at": _now_iso()},
    )
    return {"updated": updated, "unread_count": repository.unread_count(client, school_id, profile)}


# ── preferences ───────────────────────────────────────────────────────────────

def get_preferences(school_id: str, profile_id: str, *, client: Any = None) -> dict[str, Any]:
    client = repository._client(client)
    profile = _require_profile(profile_id)
    rows = repository.list_preferences(client, school_id, profile)
    return {"preferences": serialize_preferences(rows)}


def update_preferences(
    school_id: str,
    profile_id: str,
    items: list[Mapping[str, Any]],
    *,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    profile = _require_profile(profile_id)
    if not items:
        raise HTTPException(status_code=400, detail="Choose at least one category")
    rows: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in items:
        try:
            category = rules.normalize_category(item.get("category") if isinstance(item, Mapping) else None)
        except ValueError as exc:
            raise _bad(exc)
        if category in seen:
            continue
        seen.add(category)
        in_app_enabled = bool(item.get("in_app_enabled", True))
        push_enabled = bool(item.get("push_enabled", True))
        if category == "emergency":
            in_app_enabled = True
            push_enabled = True
        rows.append(
            {
                "school_id": school_id,
                "profile_id": profile,
                "category": category,
                "in_app_enabled": in_app_enabled,
                "push_enabled": push_enabled,
            }
        )
    repository.upsert_preferences(client, rows)
    return get_preferences(school_id, profile, client=client)


# ── push subscriptions ────────────────────────────────────────────────────────

def get_push_public_key(*, client: Any = None) -> dict[str, Any]:
    client = repository._client(client)
    keys = push.load_or_create_vapid(client)
    return {"public_key": keys.public_key, "enabled": True}


def save_push_subscription(
    school_id: str,
    profile_id: str,
    payload: Mapping[str, Any],
    *,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    profile = _require_profile(profile_id)
    keys_payload = payload.get("keys")
    if not isinstance(keys_payload, Mapping):
        keys_payload = {}
    try:
        endpoint = rules.validate_push_endpoint(payload.get("endpoint"))
        p256dh = rules.validate_p256dh(keys_payload.get("p256dh"))
        auth_secret = rules.validate_auth_secret(keys_payload.get("auth"))
    except ValueError as exc:
        raise _bad(exc)

    endpoint_hash = rules.endpoint_hash(endpoint)
    device_label = (rules.text(payload.get("device_label")) or "")[:80] or None
    saved = repository.upsert_push_subscription(
        client,
        {
            "school_id": school_id,
            "profile_id": profile,
            "endpoint": endpoint,
            "endpoint_hash": endpoint_hash,
            "p256dh": p256dh,
            "auth": auth_secret,
            "device_label": device_label,
            "is_active": True,
            "failure_count": 0,
            "last_error": None,
        },
    )

    active = repository.list_active_subscriptions_for_user(client, school_id, profile)
    others = [row for row in active if str(row.get("endpoint_hash")) != endpoint_hash]
    max_others = cfg.MAX_PUSH_SUBSCRIPTIONS_PER_USER - 1
    if len(others) > max_others:
        for extra in others[: len(others) - max_others]:
            repository.update_push_subscription(client, extra.get("id"), {"is_active": False})
        active = repository.list_active_subscriptions_for_user(client, school_id, profile)

    return {
        "subscription": {
            "id": saved.get("id"),
            "endpoint_hash": endpoint_hash,
            "device_label": saved.get("device_label") or device_label,
            "is_active": True,
        },
        "subscription_count": len(active),
    }


def remove_push_subscription(
    school_id: str,
    profile_id: str,
    endpoint: Any,
    *,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    profile = _require_profile(profile_id)
    raw_endpoint = rules.text(endpoint)
    if not raw_endpoint:
        raise HTTPException(status_code=400, detail="Missing push endpoint")
    endpoint_hash = rules.endpoint_hash(raw_endpoint)
    if not repository.find_own_subscription(client, school_id, profile, endpoint_hash):
        return {"unsubscribed": False}
    repository.deactivate_own_subscription(client, school_id, profile, endpoint_hash)
    return {"unsubscribed": True}


# ── templates ─────────────────────────────────────────────────────────────────

def _template_fields(payload: Mapping[str, Any]) -> dict[str, Any]:
    fields: dict[str, Any] = {}
    if "name" in payload:
        fields["name"] = rules.clean_template_name(payload.get("name"))
    if "category" in payload:
        fields["category"] = rules.normalize_category(payload.get("category"))
    if "priority" in payload:
        fields["priority"] = rules.normalize_priority(payload.get("priority"))
    if "title" in payload:
        fields["title"] = rules.clean_title(payload.get("title"))
    if "body" in payload:
        fields["body"] = rules.clean_body(payload.get("body"))
    if "action_url" in payload:
        fields["action_url"] = rules.clean_action_url(payload.get("action_url"))
    return fields


def list_templates(school_id: str, *, client: Any = None) -> dict[str, Any]:
    client = repository._client(client)
    rows = repository.list_templates(client, school_id)
    return {"items": [serialize_template(row) for row in rows]}


def create_template(
    school_id: str,
    payload: Mapping[str, Any],
    *,
    actor: Mapping[str, Any] | None,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    try:
        fields = _template_fields(
            {
                "name": payload.get("name"),
                "category": payload.get("category"),
                "priority": payload.get("priority"),
                "title": payload.get("title"),
                "body": payload.get("body"),
                "action_url": payload.get("action_url"),
            }
        )
    except ValueError as exc:
        raise _bad(exc)
    wanted_name = rules.text(fields.get("name")).lower()
    existing = repository.list_templates(client, school_id)
    if any(rules.text(row.get("name")).lower() == wanted_name for row in existing):
        raise HTTPException(status_code=409, detail="A template with this name already exists")
    try:
        created = repository.insert_template(
            client,
            {
                "school_id": school_id,
                **fields,
                "created_by_profile_id": authz.actor_profile_id(actor) or None,
            },
        )
    except Exception as exc:  # noqa: BLE001 - unique index race
        if "duplicate" in str(exc).lower() or "unique" in str(exc).lower():
            raise HTTPException(status_code=409, detail="A template with this name already exists") from exc
        raise
    _audit(client, school_id, actor, "template.created", "template", created.get("id"), {"name": fields.get("name")})
    return serialize_template(created)


def update_template(
    school_id: str,
    template_id: str,
    changes: Mapping[str, Any],
    *,
    actor: Mapping[str, Any] | None,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    if not _is_uuid(template_id):
        raise HTTPException(status_code=404, detail="Template not found")
    template = repository.get_template(client, school_id, template_id)
    if not template:
        raise HTTPException(status_code=404, detail="Template not found")
    try:
        fields = _template_fields(changes)
    except ValueError as exc:
        raise _bad(exc)
    if not fields:
        return serialize_template(template)
    if "name" in fields:
        wanted_name = rules.text(fields["name"]).lower()
        others = repository.list_templates(client, school_id)
        if any(
            str(row.get("id")) != str(template_id)
            and rules.text(row.get("name")).lower() == wanted_name
            for row in others
        ):
            raise HTTPException(status_code=409, detail="A template with this name already exists")
    updated = repository.update_template(client, school_id, template_id, fields)
    if not updated:
        raise HTTPException(status_code=404, detail="Template not found")
    _audit(client, school_id, actor, "template.updated", "template", template_id, {"fields": sorted(fields)})
    return serialize_template(updated)


# ── audience options and audit ────────────────────────────────────────────────

def audience_options(school_id: str, *, client: Any = None) -> dict[str, Any]:
    client = repository._client(client)
    batches = repository.list_active_batches(client, school_id)
    return {
        "roles": list(cfg.TARGET_ROLES),
        "batches": [
            {
                "id": row.get("id"),
                "name": row.get("name") or "",
                "batch_code": row.get("batch_code") or "",
                "class_name": row.get("class_name") or "",
                "section": row.get("section") or "",
            }
            for row in batches
        ],
        "categories": list(cfg.CATEGORIES),
        "priorities": list(cfg.PRIORITIES),
    }


def list_audit_logs(
    school_id: str,
    *,
    action: str | None = None,
    limit: int = 50,
    offset: int = 0,
    client: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    limit = max(1, min(int(limit or 50), 200))
    offset = max(0, int(offset or 0))
    rows = repository.list_audit_logs(
        client,
        school_id,
        action=rules.text(action) or None,
        limit=limit,
        offset=offset,
    )
    return {"items": rows, "limit": limit, "offset": offset, "has_more": len(rows) == limit}


# ── scheduled processing (worker + lazy tick) ─────────────────────────────────

_LAZY_LOCK = threading.Lock()
_LAST_LAZY_RUN = 0.0


def reset_scheduler_state() -> None:
    global _LAST_LAZY_RUN
    with _LAZY_LOCK:
        _LAST_LAZY_RUN = 0.0


def process_due_notifications(
    *,
    client: Any = None,
    gateway: Any = None,
    actor: Mapping[str, Any] | None = None,
) -> dict[str, Any]:
    client = repository._client(client)
    due = repository.list_due_campaigns(client, _now_iso(), cfg.SCHEDULER_PROCESS_LIMIT)
    system_actor = dict(actor or {"profile_id": "", "name": "Scheduler"})
    published_ids: list[str] = []
    failed: list[dict[str, Any]] = []
    for campaign in due:
        campaign_school = str(campaign.get("school_id") or "")
        campaign_id = str(campaign.get("id") or "")
        if not campaign_school or not campaign_id:
            continue
        try:
            result = publish_campaign(
                campaign_school,
                campaign_id,
                actor=system_actor,
                client=client,
                gateway=gateway,
            )
            published_ids.append(str(result.get("id")))
        except HTTPException as exc:
            detail = str(exc.detail)[:300]
            failed.append({"id": campaign_id, "detail": detail})
            if exc.status_code >= 500:
                try:
                    repository.update_campaign(
                        client,
                        campaign_school,
                        campaign_id,
                        {
                            "status": "failed",
                            "metadata": {**(campaign.get("metadata") or {}), "last_error": detail},
                        },
                        expected_status="scheduled",
                    )
                except Exception:  # noqa: BLE001
                    logger.warning("notifications.due_mark_failed_error")
        except Exception:  # noqa: BLE001 - one campaign must not stop the batch
            failed.append({"id": campaign_id, "detail": "Publishing failed"})
            logger.warning("notifications.due_publish_failed", extra={"campaign_id": campaign_id})
    try:
        dispatch = _dispatch_queued_logs(client, gateway, limit=cfg.DISPATCH_BATCH_LIMIT)
    except Exception:  # noqa: BLE001
        logger.warning("notifications.dispatch_failed")
        dispatch = {"processed": 0, "sent": 0, "failed": 0, "skipped": 0}
    return {"due": len(due), "published": published_ids, "failed": failed, "dispatch": dispatch}


def maybe_process_due(*, client: Any = None, gateway: Any = None) -> None:
    """Throttled opportunistic processing, triggered by ordinary GET requests."""
    global _LAST_LAZY_RUN
    now = time.monotonic()
    with _LAZY_LOCK:
        if now - _LAST_LAZY_RUN < cfg.LAZY_PROCESS_INTERVAL_SECONDS:
            return
        _LAST_LAZY_RUN = now
    try:
        process_due_notifications(client=client, gateway=gateway)
    except Exception:  # noqa: BLE001 - never break a normal request
        logger.warning("notifications.lazy_process_failed")
