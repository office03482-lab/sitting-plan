"""Idempotent notification events for internal module integrations."""

from __future__ import annotations

import logging
from typing import Any, Mapping

from fastapi import HTTPException

from app.modules.notifications import config as cfg
from app.modules.notifications import repository, rules, service

logger = logging.getLogger(__name__)


def serialize_event(row: Mapping[str, Any]) -> dict[str, Any]:
    data = dict(row)
    return {
        "id": data.get("id"),
        "event_type": data.get("event_type") or "",
        "idempotency_key": data.get("idempotency_key") or "",
        "status": data.get("status") or "received",
        "notification_id": data.get("notification_id"),
        "error": data.get("error"),
        "created_at": data.get("created_at"),
        "processed_at": data.get("processed_at"),
    }


def ingest_event(
    school_id: str,
    payload: Mapping[str, Any],
    *,
    actor: Mapping[str, Any] | None,
    client: Any = None,
    gateway: Any = None,
) -> dict[str, Any]:
    client = repository._client(client)
    event_type = rules.text(payload.get("event_type")).lower()
    idempotency_key = rules.text(payload.get("idempotency_key"))
    data = payload.get("payload")
    if not isinstance(data, Mapping):
        data = {}
    data = dict(data)
    if not idempotency_key:
        raise HTTPException(status_code=400, detail="An idempotency key is required")
    if len(idempotency_key) > 200:
        raise HTTPException(status_code=400, detail="Idempotency key is too long")

    existing = repository.get_event(client, school_id, idempotency_key)
    if existing:
        return {"event": serialize_event(existing), "notification": None, "duplicate": True}

    try:
        event_row = repository.insert_event(
            client,
            {
                "school_id": school_id,
                "event_type": event_type or "unknown",
                "idempotency_key": idempotency_key,
                "payload": data,
                "status": "received",
            },
        )
    except Exception as exc:  # noqa: BLE001 - concurrent duplicate event
        existing = repository.get_event(client, school_id, idempotency_key)
        if existing:
            return {"event": serialize_event(existing), "notification": None, "duplicate": True}
        logger.warning("notifications.event_store_failed")
        raise HTTPException(status_code=500, detail="Could not store the notification event") from exc

    event_id = event_row.get("id")
    try:
        if event_type not in cfg.EVENT_TYPES:
            raise ValueError("Unknown notification event type")
        content = rules.build_event_content(event_type, data)
        audience = rules.event_audience(data)
    except ValueError as exc:
        message = str(exc)
        repository.update_event(client, event_id, {"status": "failed", "error": message[:300]})
        raise HTTPException(status_code=400, detail=message) from exc

    try:
        campaign = service.create_campaign(
            school_id,
            {**content, "audience": audience, "scheduled_for": None},
            actor=actor,
            client=client,
        )
        published = service.publish_campaign(
            school_id,
            str(campaign["id"]),
            actor=actor,
            client=client,
            gateway=gateway,
        )
    except HTTPException as exc:
        repository.update_event(
            client,
            event_id,
            {"status": "failed", "error": str(exc.detail)[:300]},
        )
        raise
    except Exception as exc:  # noqa: BLE001
        repository.update_event(client, event_id, {"status": "failed", "error": "Event processing failed"})
        raise HTTPException(status_code=500, detail="Could not process the notification event") from exc

    processed_at = service._now_iso()
    repository.update_event(
        client,
        event_id,
        {
            "status": "processed",
            "notification_id": published.get("id"),
            "processed_at": processed_at,
            "error": None,
        },
    )
    saved_event = repository.get_event(client, school_id, idempotency_key) or {
        **event_row,
        "status": "processed",
        "notification_id": published.get("id"),
        "processed_at": processed_at,
    }
    return {"event": serialize_event(saved_event), "notification": published, "duplicate": False}
